import { ungzip } from 'pako'
import { crc32, formatVersion, processorBytes, processorFor, readProcessor, Reader } from './binary.js'
import { operations, signatureFor } from './operations.js'
import { parseDeclarations } from './parser.js'
import { compile } from './compiler.js'

const byId = new Map([...operations].map(([name, spec]) => [spec.id, name]))
byId.set(40004, 'EnginePosition')

function decodeInstruction(reader, lookup, variables, bits, sizeBits) {
    reader.align()
    const start = reader.offset
    const header = BigInt(reader.read('UINT' + bits, 4))
    const index = Number(header >> BigInt(sizeBits))
    const words = Number(BigInt.asUintN(sizeBits, header))
    const end = start + 4 * words
    const limit = reader.limit
    if (!words || end < reader.offset || end > limit || index >= lookup.length)
        throw new Error('Invalid instruction at byte ' + start)
    reader.limit = end
    const id = lookup[index]
    const child = () => decodeInstruction(reader, lookup, variables, bits, sizeBits)
    let node, signature
    if (id === 10000) {
        const count = reader.read('UINT32')
        if (!count || count > 255) throw new Error('Invalid package binding count')
        const bindings = reader.array('UINT32', count)
        const inner = child()
        node = inner.node
        if (inner.signature.length !== count || node.inputs.length || node.outputs.length)
            throw new Error('Invalid package signature')
        signature = ''
        bindings.forEach((binding, i) => {
            if (binding > variables.length) throw new Error('Unknown variable ID ' + binding)
            const kind = inner.signature[i]
            const list = kind === 'o' ? node.outputs : node.inputs
            list.push(binding ? variables[binding - 1].name : '_')
            if (!binding) signature += kind
        })
    } else {
        const operation = byId.get(id)
        const spec = operations.get(operation)
        if (!spec) throw new Error('Unknown operation ID ' + id)
        const config = {}
        node = { operation, inputs: [], outputs: [], config }
        const children = []
        if (operation === 'Group') {
            const count = reader.read('UINT32')
            for (let i = 0; i < count; ++i) children.push(child())
            node.body = children.map(c => c.node)
        } else {
            for (const [key, type] of Object.entries(spec.fields)) config[key] = reader.read(type)
            if (operation === 'EnginePosition') config.CrankPriority = id === 40003
            spec.decode?.(config, reader)
            if (spec.child) {
                children.push(child())
                node.child = children[0].node
            }
        }
        signature = signatureFor(spec, config, children)
    }
    reader.align()
    if (reader.offset !== end) throw new Error('Wrong instruction length at byte ' + start)
    reader.limit = limit
    return { node, signature }
}

export function decompile(binary) {
    const bytes = ArrayBuffer.isView(binary)
        ? new Uint8Array(binary.buffer, binary.byteOffset, binary.byteLength) : new Uint8Array(binary)
    const { target, processor } = readProcessor(bytes)
    const reader = new Reader(bytes, processor)
    reader.offset = 8
    const word = () => reader.read('UINT32')
    const format = word()
    if ((format >>> 16) !== (0x4500 | formatVersion)) throw new Error('Unsupported program format')
    const indexBits = (format >>> 8) & 255
    const sizeBits = format & 255
    const bits = indexBits + sizeBits
    if (!indexBits || !sizeBits || ![32, 64].includes(bits)) throw new Error('Invalid instruction layout')
    const end = 16 + word()
    if (end % 4 || end + 12 > bytes.length) throw new Error('Invalid program length')
    reader.offset = end
    if (word() !== crc32(bytes.subarray(0, end))) throw new Error('Program CRC mismatch')
    const length = word()
    if (reader.offset + length + 4 !== bytes.length) throw new Error('Invalid variable metadata length')
    const compressed = bytes.subarray(reader.offset, reader.offset + length)
    reader.offset += length
    if (reader.read('UINT32', 1) !== crc32(bytes.subarray(end + 4, end + 8 + length)))
        throw new Error('Variable metadata CRC mismatch')
    const program = parseDeclarations(ungzip(compressed, { to: 'string' }))
    program.target = target
    if (!target || !processorBytes(target, processorFor(target)).every((v, i) => v === bytes[i]) || indexBits !== 12 || sizeBits !== 20) {
        program.processor = [...processor, { type: 'Instruction', indexBits, sizeBits }]
    }
    reader.offset = 16
    reader.limit = end
    if (word() !== program.variables.length) throw new Error('Variable count mismatch')
    const lookup = reader.array('UINT32', word())
    for (let phases = word(); phases; phases >>>= 2) {
        const { node, signature } = decodeInstruction(reader, lookup, program.variables, bits, sizeBits)
        if (!(phases & 3) || node.operation !== 'Group' || signature) throw new Error('Invalid program root')
        program.blocks.push({ phase: phases & 3, body: node.body })
    }
    if (reader.offset !== end) throw new Error('Unexpected trailing instructions')
    // Reject unsupported layouts and noncanonical encodings instead of silently
    // exporting a program with different instructions.
    const rebuilt = new Uint8Array(compile(program))
    if (!bytes.subarray(0, end + 4).every((v, i) => rebuilt[i] === v))
        throw new Error('Recovered program does not reproduce the executable bytes')
    return program
}
