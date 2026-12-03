const path = require('node:path')
const fs = require('node:fs/promises')
const { spawn } = require('node:child_process')

const sdkVersion = '4.0.19'

async function exists(file) {
    try { await fs.access(file); return true } catch { return false }
}

async function run(command, args, options = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
        let output = ''
        child.stdout.on('data', bytes => { output += bytes })
        child.stderr.on('data', bytes => { output += bytes })
        child.on('error', reject)
        child.on('close', code => {
            if(code === 0) resolve(output.trim())
            else reject(new Error(`${command} ${args.join(' ')} failed (${code})\n${output}`))
        })
    })
}

module.exports = class WebAssemblyPlugin {
    static async prepare(root) {
        const library = path.join(root, 'libs/EmbeddedIOServices')
        const cache = path.join(root, '.cache')
        await fs.mkdir(path.dirname(library), { recursive: true })
        await fs.mkdir(cache, { recursive: true })
        for(const name of ['EmbeddedIOServices', 'ECUService']) {
            const directory = path.join(root, 'libs', name)
            if(!await exists(path.join(directory, '.git')))
                await run('git', ['clone', '--depth', '1', `https://github.com/FL0WL0W/${name}`, directory])
            else {
                await run('git', ['fetch', '--depth', '1', 'origin', 'main'], { cwd: directory })
                const dirty = await run('git', ['status', '--porcelain'], { cwd: directory })
                if(dirty) console.log(`${name}: retaining local changes in libs/${name}`)
                else await run('git', ['merge', '--ff-only', 'FETCH_HEAD'], { cwd: directory })
            }
        }

        const locationFile = path.join(cache, 'emsdk-location.txt')
        let sdk = process.env.EMSDK
        if(!sdk && await exists(locationFile)) sdk = (await fs.readFile(locationFile, 'utf8')).trim()
        if(!sdk || !await exists(path.join(sdk, 'upstream/emscripten/emcc'))) {
            sdk = path.join(cache, 'emsdk')
            if(!await exists(path.join(sdk, 'emsdk.py')))
                await run('git', ['clone', '--depth', '1', 'https://github.com/emscripten-core/emsdk', sdk])
            console.log(`Installing Emscripten ${sdkVersion}; subsequent builds reuse the SDK`)
            await run('python3', [path.join(sdk, 'emsdk.py'), 'install', sdkVersion], { cwd: sdk })
            await run('python3', [path.join(sdk, 'emsdk.py'), 'activate', sdkVersion], { cwd: sdk })
        }
        sdk = path.resolve(sdk)
        await fs.writeFile(locationFile, sdk)
        const plugin = new WebAssemblyPlugin(root, library, sdk)
        await plugin.build(true)
        return plugin
    }

    constructor(root, library, sdk) {
        this.root = root
        this.library = library
        this.output = path.join(root, '.cache/wasm')
        this.sdk = sdk
        this.env = { ...process.env, EMSDK: sdk, EM_CONFIG: path.join(sdk, '.emscripten') }
    }

    async build(configure = false) {
        if(configure) await run('cmake', [
            '-S', path.join(this.root, 'wasm'), '-B', this.output,
            `-DCMAKE_TOOLCHAIN_FILE=${path.join(this.sdk, 'upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake')}`,
            '-DCMAKE_BUILD_TYPE=Release'
        ], { cwd: this.root, env: this.env })
        const output = await run('cmake', ['--build', this.output, '--parallel', '4'], { cwd: this.root, env: this.env })
        if(output.includes('Building ') || output.includes('Linking ')) console.log(output)
    }

    apply(compiler) {
        // prepare() built the first compilation. Rebuild C++ incrementally when
        // watch mode sees library, hardware-abstraction, or binding changes.
        compiler.hooks.watchRun.tapPromise('WebAssemblyPlugin', () => this.build())
        compiler.hooks.thisCompilation.tap('WebAssemblyPlugin', compilation => {
            compilation.hooks.processAssets.tapPromise({
                name: 'WebAssemblyPlugin', stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL
            }, async () => {
                for(const name of ['embedded-io.mjs', 'embedded-io.wasm', 'ecu-service.mjs', 'ecu-service.wasm']) {
                    compilation.emitAsset(`wasm/${name}`, new compiler.webpack.sources.RawSource(
                        await fs.readFile(path.join(this.output, name))))
                }
                compilation.fileDependencies.add(path.join(this.root, 'libs/ECUService/CMakeLists.txt'))
                for(const directory of [path.join(this.root, 'wasm'), path.join(this.library, 'src'),
                    path.join(this.library, 'include'), path.join(this.library, 'HardwareAbstractions/Web'),
                    path.join(this.root, 'libs/ECUService/src'), path.join(this.root, 'libs/ECUService/include'),
                    path.join(this.root, 'libs/ECUService/libs/sha-2'), path.join(this.root, 'libs/ECUService/libs/tiny-AES-c')]) {
                    compilation.contextDependencies.add(directory)
                    for(const file of await fs.readdir(directory, { recursive: true })) {
                        if(/\.(cpp|c|h|txt)$/.test(file)) compilation.fileDependencies.add(path.join(directory, file))
                    }
                }
            })
        })
    }
}

if(require.main === module)
    module.exports.prepare(path.resolve(__dirname, '..')).catch(error => { console.error(error); process.exitCode = 1 })
