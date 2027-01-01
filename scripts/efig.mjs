#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { decompile } from '../src/IR/decompiler.js'
import { printFiles } from '../src/IR/printer.js'
import { parse } from '../src/IR/parser.js'
import { assemble } from '../src/IR/compiler.js'

const [command, filename, output] = process.argv.slice(2)
try {
    if (command === 'decompile' && filename?.endsWith('.bin')) {
        const files = printFiles(decompile(readFileSync(filename)))
        const dir = output ?? filename.slice(0, -4)
        mkdirSync(dir, { recursive: true })
        for (const [name, text] of Object.entries(files)) {
            const path = resolve(dir, name)
            writeFileSync(path, text, { flag: 'wx' })
            console.log(path)
        }
        process.exit(0)
    }
    if (!['compile', 'validate', 'analyze'].includes(command) || !filename || !filename.endsWith('.efig'))
        throw new Error('Usage: efig <compile|validate|analyze> Program.efig [output.bin] or efig decompile input.bin [directory]')
    const read = file => readFileSync(file, 'utf8')
    const program = parse(read(filename), filename, file => read(resolve(dirname(filename), file)))
    const { binary, stats } = assemble(program)
    if (command === 'compile') {
        const path = output ?? filename.replace(/\.efig$/, '.bin')
        if (!path.endsWith('.bin')) throw new Error('Expected a .bin output filename')
        writeFileSync(path, new Uint8Array(binary))
        console.log(`${path} (${binary.byteLength} bytes)`)
    } else if (command === 'analyze') console.log(JSON.stringify(stats, null, 2))
    else console.log('Valid for ' + program.target)
} catch (error) {
    console.error(error.message)
    process.exitCode = 1
}
