const { createHash } = require('node:crypto')

// Resolve once per webpack invocation, including webpack-dev-server/watch.
module.exports = class ReleaseAssetPlugin {
    static async download(url, { assetName, outputPath = assetName,
        manifestPath = `${outputPath}.json`, define, maxSize = Infinity }) {
        const endpoint = new URL(url)
        if(endpoint.hostname === 'github.com') {
            const [owner, repository] = endpoint.pathname.split('/').filter(Boolean)
            endpoint.href = `https://api.github.com/repos/${owner}/${repository.replace(/\.git$/, '')}/releases/latest`
        }
        const get = async url => {
            const response = await fetch(url, {
                headers: { 'User-Agent': 'ReleaseAssetPlugin', Accept: 'application/vnd.github+json' },
                signal: AbortSignal.timeout(60000)
            })
            if(!response.ok) throw new Error(`Release asset download failed: ${response.status} ${url}`)
            return response
        }
        const release = await (await get(endpoint.href)).json()
        const asset = release.assets?.find(asset => asset.name === assetName)
        if(!asset) throw new Error(`${assetName} is missing from release ${release.tag_name}`)
        const bytes = Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer())
        const sha256 = createHash('sha256').update(bytes).digest('hex')
        if(!bytes.length || bytes.length !== asset.size)
            throw new Error(`Invalid downloaded size for ${assetName}`)
        if(bytes.length > maxSize)
            throw new Error(`${assetName} exceeds the maximum size of ${maxSize} bytes`)
        if(asset.digest && asset.digest !== `sha256:${sha256}`)
            throw new Error(`Release checksum does not match ${assetName}`)
        return new ReleaseAssetPlugin(bytes, {
            path: outputPath, version: release.tag_name,
            releaseURL: release.html_url, sha256, size: bytes.length
        }, { define, manifestPath })
    }

    constructor(bytes, metadata, { define, manifestPath }) {
        this.bytes = bytes
        this.metadata = metadata
        this.define = define
        this.manifestPath = manifestPath
    }

    apply(compiler) {
        if(this.define)
            new compiler.webpack.DefinePlugin({ [this.define]: JSON.stringify(this.metadata) }).apply(compiler)
        compiler.hooks.thisCompilation.tap('ReleaseAssetPlugin', compilation => {
            compilation.hooks.processAssets.tap({
                name: 'ReleaseAssetPlugin', stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL
            }, () => {
                const { RawSource } = compiler.webpack.sources
                compilation.emitAsset(this.metadata.path, new RawSource(this.bytes))
                compilation.emitAsset(this.manifestPath, new RawSource(JSON.stringify(this.metadata, null, 2)))
            })
        })
    }
}
