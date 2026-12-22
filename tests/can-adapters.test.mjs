import test from 'node:test'
import assert from 'node:assert/strict'
import GSUSB, { gsUsbFilter } from '../src/CommunicationService/CommunicationService_GSUSB.js'
import ICommunicationService from '../src/CommunicationService/ICommunicationService.js'
import { WebCANService } from '../src/CommunicationService/CommunicationService_WebAssembly.js'

class USBAdapter {
    vendorId = gsUsbFilter.vendorId
    productId = gsUsbFilter.productId
    opened = false
    configuration = { interfaces: [{ interfaceNumber: 0, alternate: { interfaceClass: 255, endpoints: [
        { direction: 'in', endpointNumber: 1, type: 'bulk', packetSize: 32 },
        { direction: 'out', endpointNumber: 2, type: 'bulk', packetSize: 32 }
    ] } }] }
    pending = []
    queued = []
    messages = []
    frames = []
    controls = []
    opens = 0

    async open() { this.opened = true; this.opens++ }
    async claimInterface(number) { assert.equal(number, 0) }
    async close() {
        this.opened = false
        for (const resolve of this.pending.splice(0)) resolve({ status: 'stall' })
        this.queued = []
    }
    async controlTransferOut(setup, bytes) {
        this.controls.push(setup.request)
        return { status: 'ok', bytesWritten: bytes.length }
    }
    async controlTransferIn() {
        return { status: 'ok', data: new DataView(new Uint32Array([0, 48000000, 1, 16, 1, 8, 4, 1, 1024, 1]).buffer) }
    }
    transferIn() {
        return new Promise(resolve => {
            if (this.queued.length) resolve(this.queued.shift())
            else this.pending.push(resolve)
        })
    }
    receive(bytes) {
        const result = { status: 'ok', data: new DataView(bytes.buffer) }
        const resolve = this.pending.shift()
        if (resolve) resolve(result)
        else this.queued.push(result)
    }
    receiveCAN(id, data, flags = 0) {
        const frame = new Uint8Array(20)
        const view = new DataView(frame.buffer)
        view.setUint32(0, 0xFFFFFFFF, true)
        view.setUint32(4, id, true)
        frame[8] = data.length
        frame[10] = flags
        frame.set(data, 12)
        this.receive(frame)
    }
    async transferOut(endpoint, bytes) {
        if (this.holdWrite) await this.holdWrite
        assert.equal(endpoint, 2)
        assert.equal(bytes.length, 20)
        const id = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true)
        const can = bytes.slice(12, 12 + bytes[8])
        this.frames.push({ id, can })
        this.receive(bytes.slice())
        const kind = can[0] >> 4
        if (kind === 0) {
            this.messages.push({ id, data: can.slice(1, 1 + can[0]) })
        } else if (kind === 1) {
            this.expected = ((can[0] & 15) << 8) | can[1]
            this.data = Array.from(can.slice(2))
            this.sequence = 1
            this.receiveCAN(id + 8, [0x30, 0, 0])
        } else if (kind === 2) {
            assert.equal(can[0] & 15, this.sequence)
            this.sequence = (this.sequence + 1) & 15
            this.data.push(...can.slice(1))
            if (this.data.length === this.expected)
                this.messages.push({ id, data: Uint8Array.from(this.data) })
        }
        return { status: 'ok', bytesWritten: bytes.length }
    }
}

test('Candlelight shares one USB connection between E78 commands and printf, then reconnects', async () => {
    const device = new USBAdapter()
    const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { usb: { getDevices: async () => [device] } } })
    globalThis.document = { baseURI: new URL('../dist/', import.meta.url).href }
    const transport = new GSUSB()
    transport.Send = () => assert.fail('ISO-TP should send directly through the native USB transport')
    const owner = new WebCANService(transport)
    try {
        const command = owner.GetISOTPService(0x609, 0x601)
        const printf = owner.GetISOTPService(0x608, 0x600)
        const received = [], logs = []
        command.RegisterReceiveCallBack((_service, data) => { received.push(data.slice()); return data.length })
        printf.RegisterReceiveCallBack((_service, data) => { logs.push(data.slice()); return data.length })
        await Promise.all([command.Connect(), printf.Connect()])
        assert.equal(device.opens, 1)
        const write = Uint8Array.from({ length: 64 }, (_, i) => i)
        await command.Send(write)
        assert.deepEqual(device.messages, [{ id: 0x601, data: write }])
        device.receiveCAN(0x609, [2, 0x51, 0x01])
        device.receiveCAN(0x608, [3, 65, 66, 67])
        await new Promise(resolve => setImmediate(resolve))
        assert.deepEqual(received, [Uint8Array.of(0x51, 0x01)])
        assert.deepEqual(logs, [Uint8Array.of(65, 66, 67)])
        // Receiving a multi-frame logging sample queues a flow-control frame.
        // The command endpoint must remain connected while that write is pending.
        let releaseWrite
        device.holdWrite = new Promise(resolve => { releaseWrite = resolve })
        device.receiveCAN(0x609, [0x10, 12, 1, 2, 3, 4, 5, 6])
        await new Promise(resolve => setImmediate(resolve))
        try {
            assert.equal(command.Ready(), false)
            assert.equal(command.Connected(), true)
            assert.equal(printf.Connected(), true)
            assert.equal(command.connectionError, undefined)
        } finally {
            releaseWrite()
            device.holdWrite = undefined
        }
        await new Promise(resolve => setImmediate(resolve))
        device.receiveCAN(0x609, [0x21, 7, 8, 9, 10, 11, 12])
        await new Promise(resolve => setImmediate(resolve))
        assert.deepEqual(received.at(-1), Uint8Array.from({ length: 12 }, (_, i) => i + 1))
        await printf.Close()
        assert.ok(device.opened)
        await command.Send(Uint8Array.of(99))
        await command.Close()
        assert.equal(device.opened, false)
        await command.Connect()
        assert.equal(device.opens, 2)
        await command.Send(Uint8Array.of(100))
        assert.deepEqual(device.messages.at(-1), { id: 0x601, data: Uint8Array.of(100) })
        device.receiveCAN(0x609, [1, 0x51], 1)
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(command.Connected(), false)
        assert.match(command.connectionError.message, /receive queue overflow/)
        await assert.rejects(owner.Close(), /receive queue overflow/)
        assert.equal(device.opened, false)
    } finally {
        await owner.Close()
        if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator)
        else delete globalThis.navigator
        delete globalThis.document
    }
})

test('SLCAN still uses its serial commands and releases the port after disconnect', async () => {
    class SerialAdapter extends ICommunicationService {
        opened = false
        writes = []
        Ready() { return this.opened }
        async Connect() { this.opened = true }
        async Close() { this.opened = false }
        async Send(bytes) { this.writes.push(new TextDecoder().decode(bytes)) }
    }
    globalThis.document = { baseURI: new URL('../dist/', import.meta.url).href }
    const adapter = new SerialAdapter()
    const owner = new WebCANService(adapter)
    try {
        const service = owner.GetISOTPService(0x609, 0x601)
        const received = []
        service.RegisterReceiveCallBack((_service, bytes) => { received.push(bytes.slice()); return bytes.length })
        await service.Connect()
        assert.equal(adapter.writes[0], 'C\rS6\rO\r')
        await service.Send(Uint8Array.of(99))
        assert.equal(adapter.writes[1], 't60120163\r')
        adapter._ReceiveData(new TextEncoder().encode('t6093025101\r'))
        assert.deepEqual(received, [Uint8Array.of(0x51, 0x01)])
        await service.Close()
        assert.equal(adapter.writes.at(-1), 'C\r')
        assert.equal(adapter.opened, false)
    } finally {
        await owner.Close()
        delete globalThis.document
    }
})
