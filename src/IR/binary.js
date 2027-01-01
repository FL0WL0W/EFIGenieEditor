import { gzip } from 'pako'

export const types = ['VOID', 'UINT8', 'UINT16', 'UINT32', 'UINT64', 'INT8', 'INT16', 'INT32', 'INT64', 'FLOAT', 'DOUBLE', 'BOOL']
const sizes = [0, 1, 2, 4, 8, 1, 2, 4, 8, 4, 8, 1]
const setters = ['', 'Uint8', 'Uint16', 'Uint32', 'BigUint64', 'Int8', 'Int16', 'Int32', 'BigInt64', 'Float32', 'Float64', 'Uint8']

const targets = [undefined, 'E78', 'Purple_Pill_W806', 'ESP32C6_Expander']
export const formatVersion = 5

export function processorFor(target) {
    if (!target || !targets.includes(target))
        throw new Error('Unknown or missing target ' + (target ?? ''))
    const endian = target === 'E78' ? 'big' : 'little'
    return types.slice(1).map((type, i) => ({ type, align: sizes[i + 1], endian }))
}

// The first eight bytes have a fixed byte order. Each numeric type gets
// four bits in VariableType order, high nibble first. The last nibble is reserved.
export function processorBytes(target, processor) {
    const bytes = new Uint8Array(8)
    if (!targets.includes(target)) throw new Error('Unknown target ' + target)
    bytes[0] = 0xef
    bytes[1] = targets.indexOf(target)
    const settings = new Map(processor.map(entry => [entry.type, entry]))
    for (let i = 1; i < types.length; ++i) {
        const type = types[i]
        const { align = sizes[i], endian = 'little' } = settings.get(type) ?? {}
        if (![1, 2, 4, 8].includes(align) || align > sizes[i] || !['big','little'].includes(endian))
            throw new Error('Invalid processor settings for ' + type)
        const code = Math.log2(align) | (sizes[i] > 1 && endian === 'big' ? 8 : 0)
        bytes[2 + ((i - 1) >> 1)] |= code << (i % 2 ? 4 : 0)
    }
    return bytes
}

export function readProcessor(bytes) {
    if (bytes.length < 8 || bytes[0] !== 0xef || bytes[1] >= targets.length)
        throw new Error('Unknown processor header')
    const target = targets[bytes[1]]
    const processor = types.slice(1).map((type, i) => {
        const code = bytes[2 + (i >> 1)] >> (i % 2 ? 0 : 4) & 15
        return { type, align: 1 << (code & 7), endian: code & 8 ? 'big' : 'little' }
    })
    if (!processorBytes(target, processor).every((byte, i) => bytes[i] === byte))
        throw new Error('Invalid processor definition')
    return { target, processor }
}

export function inferType(values) {
    if (typeof values[0] === 'boolean') return 'BOOL'
    let min = 0, max = 0
    for (const value of values) {
        if (!Number.isInteger(value)) return 'FLOAT'
        min = Math.min(min, value)
        max = Math.max(max, value)
    }
    for (const bits of [8, 16, 32, 64]) {
        if (min >= -(2 ** (bits - 1)) && max < 2 ** (bits - 1)) return 'INT' + bits
        if (min >= 0 && max < 2 ** bits) return 'UINT' + bits
    }
    throw new Error('Integer out of range')
}

export function crc32(bytes) {
    let crc = -1
    for (const byte of bytes) {
        crc ^= byte
        for (let i = 0; i < 8; ++i) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
    }
    return (crc ^ -1) >>> 0
}

export class Writer {
    offset = 0
    view = new DataView(new ArrayBuffer(4096))
    constructor(processor) {
        this.settings = new Map(processor.map(entry => [entry.type, entry]))
        this.big = this.settings.get('UINT32')?.endian === 'big'
    }
    align(n = 4) {
        this.offset = Math.ceil(this.offset / n) * n
    }
    reserve(length) {
        const pos = this.offset
        this.offset += length
        if (this.view.byteLength < this.offset) {
            const bytes = new Uint8Array(Math.max(this.offset, 2 * this.view.byteLength))
            bytes.set(new Uint8Array(this.view.buffer))
            this.view = new DataView(bytes.buffer)
        }
        return pos
    }
    write(type, value, at) {
        const index = types.indexOf(type)
        if (index < 1) throw new Error('Unknown numeric type ' + type)
        const size = sizes[index]
        const { align = size, endian } = this.settings.get(type) ?? {}
        if (at === undefined) {
            this.align(align)
            at = this.reserve(size)
        }
        if (type === 'BOOL' && typeof value === 'boolean') value = +value
        const wide = size === 8 && type !== 'DOUBLE'
        if (wide && typeof value === 'string' && /^-?\d+$/.test(value)) value = BigInt(value)
        const signed = type.startsWith('INT')
        const limit = 2 ** (size * 8 - Number(signed))
        const valid = type === 'FLOAT' ? Number.isFinite(value) && Number.isFinite(Math.fround(value))
            : type === 'DOUBLE' ? Number.isFinite(value)
            : type === 'BOOL' ? value === 0 || value === 1
            : (Number.isInteger(value) || (wide && typeof value === 'bigint')) &&
                value >= (signed ? -limit : 0) && value < limit
        if (!valid) throw new Error('Invalid ' + type + ' value ' + String(value))
        this.view['set' + setters[index]](at, wide ? BigInt(value) : value, endian !== 'big')
    }
    finish(metadata) {
        this.write('UINT32', this.offset - 16, 12)
        this.write('UINT32', crc32(new Uint8Array(this.view.buffer, 0, this.offset)))
        const start = this.offset
        const bytes = gzip(new TextEncoder().encode(metadata))
        this.write('UINT32', bytes.length)
        const pos = this.reserve(bytes.length)
        new Uint8Array(this.view.buffer).set(bytes, pos)
        const crc = crc32(new Uint8Array(this.view.buffer, start, this.offset - start))
        this.write('UINT32', crc, this.reserve(4))
        return this.view.buffer.slice(0, this.offset)
    }
}

// Mirrors the writer's alignment and byte order, including the instruction
// header which is always word-aligned even when it occupies two words.
export class Reader {
    offset = 0
    constructor(bytes, processor) {
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
        this.settings = new Map(processor.map(entry => [entry.type, entry]))
        this.big = this.settings.get('UINT32')?.endian === 'big'
        this.limit = bytes.length
    }
    align(n = 4) {
        this.offset = Math.ceil(this.offset / n) * n
    }
    read(type, alignment) {
        const index = types.indexOf(type)
        if (index < 1) throw new Error('Invalid numeric type ' + type)
        const size = sizes[index]
        const { align = size, endian } = this.settings.get(type) ?? {}
        this.align(alignment ?? align)
        if (this.offset + size > this.limit) throw new Error('Truncated data at byte ' + this.offset)
        const value = this.view['get' + setters[index]](this.offset, endian !== 'big')
        this.offset += size
        if (typeof value === 'bigint') return String(value)
        if (!Number.isFinite(value) || (type === 'BOOL' && value > 1))
            throw new Error('Invalid ' + type + ' at byte ' + (this.offset - size))
        // Use the shortest readable decimal that writes the same float32.
        if (type === 'FLOAT' && !Number.isInteger(value)) {
            for (let digits = 1; digits <= 9; ++digits) {
                const decimal = Number(value.toPrecision(digits))
                if (Math.fround(decimal) === value) return decimal
            }
        }
        return type === 'BOOL' ? !!value : value
    }
    array(type, length) {
        if (length > this.limit - this.offset) throw new Error('Invalid array length')
        return Array.from({ length }, () => this.read(type))
    }
    valueType() {
        const type = types[this.read('UINT8')]
        if (!type || type === 'VOID') throw new Error('Invalid value type')
        return type
    }
}
