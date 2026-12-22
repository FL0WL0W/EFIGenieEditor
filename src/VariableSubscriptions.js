const types = [
    [0], [1, 'getUint8'], [2, 'getUint16'], [4, 'getUint32'], [8, 'getBigUint64'],
    [1, 'getInt8'], [2, 'getInt16'], [4, 'getInt32'], [8, 'getBigInt64'],
    [4, 'getFloat32'], [8, 'getFloat64'], [1, 'getUint8']
]

export const typeLength = type => types[type]?.[0]
export function parseVariable(buffer, endian = 'little') {
    const view = new DataView(buffer)
    const type = view.getUint8(0)
    if(type === 0) return undefined
    const getter = types[type]?.[1]
    if(!getter) throw new Error(`Unsupported variable type: ${type}`)
    const value = view[getter](1, endian !== 'big')
    return type === 11 ? value === 1 : value
}

// Wire enum values are the indexes of this array. Max uses -1 in the GUI.
export const subscriptionRefreshRates = Object.freeze([0.5, 1, 2, 10, 20, 25, 30, 40, 50, 60, 75, 100, 150, 200, 250, -1])

export function refreshRateInterval(refreshRate = 60) {
    if(refreshRate === -1) return 0
    if(!Number.isFinite(refreshRate) || refreshRate <= 0)
        throw new RangeError(`Invalid logged variable refresh rate: ${refreshRate}`)
    return 1 / refreshRate
}

export function subscriptionInterval(refreshRate = 60) {
    const interval = subscriptionRefreshRates.indexOf(refreshRate)
    if(interval < 0) throw new RangeError(`Unsupported subscription refresh rate: ${refreshRate}`)
    return interval
}

export function subscribeCommand(ids, interval, endian) {
    if(ids.length > 255) throw new RangeError(`Too many variables in one subscription interval`)
    if(!Number.isInteger(interval) || interval < 0 || interval > 15) throw new RangeError(`Invalid subscription interval`)
    const bytes = new Uint8Array(3 + ids.length * 4)
    const view = new DataView(bytes.buffer)
    bytes[0] = 100 // d: subscribe
    bytes[1] = ids.length
    bytes[2] = interval
    ids.forEach((id, index) => view.setUint32(3 + index * 4, id, endian !== 'big'))
    return bytes
}

export function unsubscribeCommand(interval) {
    if(!Number.isInteger(interval) || interval < 0 || interval > 15) throw new RangeError(`Invalid subscription interval`)
    return Uint8Array.of(101, interval)
}

/** Decode acknowledgments and d STX + capture tick + presence mask + type mask + values in subscription order. */
export class SubscriptionDecoder {
    #pending = new Uint8Array()
    #groups = new Map()
    constructor(endian, onSample, onAck) {
        this.endian = endian
        this.onSample = onSample
        this.onAck = onAck
    }
    setGroup(interval, ids) {
        if(ids.length) this.#groups.set(interval, { ids: ids.slice(), types: new Array(ids.length) })
        else this.#groups.delete(interval)
    }
    resetPending() {
        this.#pending = new Uint8Array()
    }
    receive(bytes, completeMessage = false) {
        const pending = new Uint8Array(this.#pending.length + bytes.length)
        pending.set(this.#pending)
        pending.set(bytes, this.#pending.length)
        const view = new DataView(pending.buffer)
        let offset = 0
        while(offset < pending.length) {
            const remaining = pending.length - offset
            if(pending[offset] === 21) {
                offset++
                this.onAck(undefined, 21)
                continue
            }
            if(remaining < 2) break
            const prefix = pending[offset], kind = pending[offset + 1]
            if((prefix === 100 || prefix === 101) && (kind === 6 || kind === 21)) {
                offset += 2
                this.onAck(prefix, kind)
                continue
            }
            if(prefix !== 100 || kind !== 2) throw new Error(`Unexpected subscription response: ${prefix}, ${kind}`)
            if(remaining < 7) break
            const maskOffset = offset + 6
            const interval = pending[maskOffset] & 0x0f
            const group = this.#groups.get(interval)
            if(!group) throw new Error(`Subscription response for unknown interval: ${interval}`)
            const { ids, types } = group
            const maskBits = 4 + ids.length
            const maskLength = Math.ceil(maskBits / 8)
            if(remaining < 6 + maskLength) break
            const tick = view.getUint32(offset + 2, this.endian !== 'big')
            const present = []
            for(let index = 0; index < ids.length; index++) {
                const bit = index + 4
                if(pending[maskOffset + (bit >> 3)] & (1 << (bit & 7))) present.push(index)
            }
            const totalMaskBits = maskBits + present.length
            const totalMaskLength = Math.ceil(totalMaskBits / 8)
            let cursor = maskOffset + totalMaskLength
            if(cursor > pending.length) break
            const unusedBits = totalMaskLength * 8 - totalMaskBits
            if(unusedBits && pending[cursor - 1] >> (8 - unusedBits))
                throw new Error(`Subscription mask contains unknown variables`)

            const records = new Map()
            const updatedTypes = []
            let incomplete = false
            for(let position = 0; position < present.length; position++) {
                const index = present[position]
                const typeBit = maskBits + position
                const typeChanged = pending[maskOffset + (typeBit >> 3)] & (1 << (typeBit & 7))
                if(typeChanged && cursor === pending.length) {
                    incomplete = true
                    break
                }
                const type = typeChanged ? pending[cursor++] : types[index]
                const length = typeLength(type)
                if(length === undefined) throw new Error(`Unsupported or missing subscription variable type: ${type}`)
                if(pending.length - cursor < length) {
                    incomplete = true
                    break
                }
                const record = new Uint8Array(1 + length)
                record[0] = type
                record.set(pending.subarray(cursor, cursor + length), 1)
                records.set(ids[index], record)
                if(typeChanged) updatedTypes.push([index, type])
                cursor += length
            }
            if(incomplete) break
            if(cursor - offset > 4095) throw new Error(`Subscription frame exceeds ISO-TP payload limit`)
            for(const [index, type] of updatedTypes) types[index] = type
            offset = cursor
            this.onSample(tick, records, interval)
        }
        this.#pending = pending.slice(offset)
        if (completeMessage && this.#pending.length) {
            this.resetPending()
            throw new Error(`Incomplete subscription response`)
        }
    }
}
