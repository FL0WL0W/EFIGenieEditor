import { Writer, processorFor, processorBytes, formatVersion } from './binary.js'
import { operations, signatureFor } from './operations.js'
import { declarations, grouped, resolveAliases, walk } from './variables.js'

function fail(node, message) {
    throw new Error((node.location ? node.location + ': ' : '') + (node.operation ?? 'Program') + ': ' + message)
}

function lower(program) {
    const variables = [...program.variables]
    const names = new Set([...variables, ...(program.aliases ?? [])].map(v => v.name))
    const literals = new Map()
    const initializers = []
    for (const block of program.blocks) walk(block.body, node => {
        for (const name of node.outputs ?? []) {
            if (name === '_' || names.has(name)) continue
            names.add(name)
            variables.push({ name })
        }
    })
    // Reserve all producer names before creating constants for literal inputs.
    for (const block of program.blocks) walk(block.body, node => {
        for (const value of node.inputs ?? []) {
            if (typeof value === 'string' || literals.has(value)) continue
            if (typeof value !== 'boolean' && !Number.isFinite(value)) fail(node, 'Expected a variable or scalar input')
            let name = '_constant' + literals.size
            while (names.has(name)) name += '_'
            names.add(name)
            variables.push({ name, display: '' })
            literals.set(value, name)
            initializers.push({ operation: 'StaticVariable', config: { Value: value }, outputs: [name] })
        }
    })
    const aliases = resolveAliases(variables, program.aliases)
    const ordered = grouped(variables)
    const ids = new Map(ordered.map(({ name }, i) => [name, i + 1]))
    function variable(value, node) {
        if (value === '_') return 0
        const name = literals.get(value) ?? aliases.get(value)?.name ?? value
        if (!ids.has(name)) fail(node, 'Unknown variable ' + name)
        return ids.get(name)
    }

    function lowerCall(node) {
        const { operation, config = {}, inputs = [], outputs = [] } = node
        if (outputs.length + inputs.length > 255) fail(node, 'A package can contain at most 255 variable IDs')
        const spec = operations.get(operation)
        if (!spec) fail(node, 'Unknown operation')
        for (const key of Object.keys(config))
            if (!Object.hasOwn(spec.fields, key) && !spec.keys?.includes(key)) fail(node, 'Unknown config field ' + key)
        for (const key of Object.keys(spec.fields))
            if (config[key] == null) fail(node, 'Missing config field ' + key)
        if (!!spec.child !== !!node.child) fail(node, spec.child ? 'Missing ' + spec.child : 'Unexpected child')
        const children = (node.body ?? (node.child ? [node.child] : [])).map(lowerCall)
        let signature, id
        try {
            spec.validate?.(config)
            id = spec.select?.(config) ?? spec.id
            signature = signatureFor(spec, config, children)
        } catch (error) { fail(node, error.message) }
        if (program.target === 'E78' && (id === 40006 || id === 40007)) {
            const output = children[0]
            if (output.id !== 20007 || output.config.HighZ)
                fail(node, 'E78 needs a direct DigitalPinWrite output without HighZ')
        }
        const call = { id, signature, children, node, spec, config }
        if (!inputs.length && !outputs.length) return call
        const returns = signature.split('o').length - 1
        if (returns !== outputs.length || signature.length - returns !== inputs.length)
            fail(node, `Expected ${returns} outputs and ${signature.length - returns} inputs`)
        let i = 0, o = 0
        const bindings = Array.from(signature, kind => variable(kind === 'o' ? outputs[o++] : inputs[i++], node))
        const forwarded = Array.from(signature).filter((_, i) => !bindings[i]).join('')
        return { id: 10000, signature: forwarded, children: [call], bindings, node }
    }
    const group = block => {
        const root = lowerCall({ operation: 'Group', body: block.body, location: block.location })
        if (root.signature) fail(block.body.find((_, i) => root.children[i].signature), 'Unbound arguments at program root')
        return { phase: block.phase, root }
    }
    const roots = program.blocks.map(group)
    if (initializers.length) roots.unshift(group({ phase: 1, body: initializers }))
    if (!roots.length || roots.length > 16 || roots.some(x => ![1,2,3].includes(x.phase)))
        throw new Error('Expected 1 to 16 valid phase blocks including literal initialization')
    return { roots, ids, ordered }
}

export function assemble(program, processor = program.processor ?? processorFor(program.target)) {
    const { indexBits = 12, sizeBits = 32 - indexBits } = processor.find(x => x.type === 'Instruction') ?? {}
    const bits = indexBits + sizeBits
    if (!Number.isInteger(indexBits) || !Number.isInteger(sizeBits) || indexBits < 1 || sizeBits < 1 ||
        (bits !== 32 && bits !== 64)) throw new RangeError('Instruction fields must fill a 32-bit or 64-bit word')

    const { roots, ids, ordered } = lower(program)
    const indices = new Map()
    let instructions = 0
    function index(call) {
        ++instructions
        if (!indices.has(call.id)) indices.set(call.id, indices.size)
        call.children.forEach(index)
    }
    roots.forEach(({ root }) => index(root))
    if (indices.size > 2 ** indexBits) throw new RangeError(`Tune exceeds ${2 ** indexBits} distinct operation IDs`)
    const format = 0x45000000 | (formatVersion << 16) | (indexBits << 8) | sizeBits
    const writer = new Writer(processor)
    const prefix = processorBytes(program.target, processor)
    writer.reserve(prefix.length)
    new Uint8Array(writer.view.buffer).set(prefix)
    const put = writer.write.bind(writer)
    const word = value => put('UINT32', value)
    for (const value of [format, 0, ids.size, indices.size, ...indices.keys()]) word(value)
    word(roots.reduceRight((mask, block) => mask * 4 + block.phase, 0))
    const start = writer.offset
    function emit(call) {
        writer.align()
        const offset = writer.reserve(bits / 8)
        if (call.bindings) {
            word(call.bindings.length)
            call.bindings.forEach(word)
        } else if (call.id === 10001) word(call.children.length)
        else {
            try {
                for (const [key, type] of Object.entries(call.spec.fields)) put(type, call.config[key])
                call.spec.encode?.(call.config, put, writer)
            } catch (error) { fail(call.node, error.message) }
        }
        call.children.forEach(emit)
        writer.align()
        const words = (writer.offset - offset) / 4
        if (words >= 2 ** sizeBits) fail(call.node, `Operation ${call.id} needs ${words} words including its children, exceeding ${sizeBits} size bits`)
        const header = (BigInt(indices.get(call.id)) << BigInt(sizeBits)) | BigInt(words)
        put('UINT' + bits, bits === 32 ? Number(header) : header, offset)
    }
    roots.forEach(({ root }) => emit(root))
    const end = writer.offset
    const binary = writer.finish(declarations(ordered, program.aliases))
    if (program.target === 'E78' && binary.byteLength > 0x20000) throw new Error('E78 program exceeds 128 KiB')
    const stats = { variables: ids.size, instructions, distinctOperations: indices.size, roots: roots.length,
        instructionBytes: end - start, configBytes: end + 4, metadataBytes: binary.byteLength - end - 4,
        totalBytes: binary.byteLength }
    return { binary, stats }
}

export function compile(program, processor) {
    return assemble(program, processor).binary
}
