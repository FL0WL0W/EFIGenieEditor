import test from 'node:test'
import assert from 'node:assert/strict'
import { gzip } from 'pako'
import { EFIGenieCommunication } from '../src/communication.js'
import ICommunicationService from '../src/CommunicationService/ICommunicationService.js'

function sample(interval, value = 123) {
    const bytes = Uint8Array.of(100, 2, 0, 0, 0, 1, 0x30 | interval, 3, 0, 0, 0, 0)
    new DataView(bytes.buffer).setUint32(8, value)
    return bytes
}

class SubscriptionECU extends ICommunicationService {
    messageDelimited = true
    opened = false
    active = new Set([9, 15]) // left behind by a previous editor session
    unsubscribed = []
    subscribed = []
    metadataRequests = 0

    constructor() {
        super()
        const compressed = gzip('CurrentTick:tick\nTest:uint32\nReported = Test')
        this.metadata = new Uint8Array(Math.ceil((compressed.length + 4) / 64) * 64)
        new DataView(this.metadata.buffer).setUint32(0, compressed.length)
        this.metadata.set(compressed, 4)
    }

    Ready() { return this.opened }
    async Connect() {
        this.opened = true
        this._ReceiveData(sample(9))
        this._ReceiveData(Uint8Array.of(100, 6))
    }
    async Close() { this.opened = false }

    async Send(input) {
        const bytes = this._Bytes(input)
        if (bytes[0] === 101) {
            const interval = bytes[1]
            this.unsubscribed.push(interval)
            // Old groups keep transmitting until their unsubscribe is processed.
            for (const old of this.active) this._ReceiveData(sample(old))
            this.active.delete(interval)
            this._ReceiveData(Uint8Array.of(101, 6))
            this._ReceiveData(sample(interval)) // in-flight late sample
        } else if (bytes[0] === 109) {
            this.metadataRequests++
            assert.equal(this.active.size, 0, 'clear ECU subscriptions before retrieving metadata')
            const index = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1)
            this._ReceiveData(sample(9))
            this._ReceiveData(Uint8Array.of(100, 6))
            const response = new Uint8Array(65)
            response[0] = 109
            response.set(this.metadata.subarray(index * 64, (index + 1) * 64), 1)
            this._ReceiveData(response)
        } else if (bytes[0] === 100) {
            const interval = bytes[2]
            this.subscribed.push(interval)
            this.active.add(interval)
            this._ReceiveData(sample(interval === 9 ? 15 : 9))
            this._ReceiveData(Uint8Array.of(100, 6))
            this._ReceiveData(sample(interval, interval))
        } else assert.fail('Unexpected command ' + bytes[0])
    }
}

async function waitFor(condition, communication) {
    const deadline = Date.now() + 2000
    while (!condition()) {
        assert.equal(communication.connectionError, false, 'subscription session reported an error')
        if (Date.now() >= deadline) assert.fail('Timed out waiting for subscription data')
        await new Promise(resolve => setTimeout(resolve, 5))
    }
}

test('a prefixed start rejection after acknowledged writes identifies the failed burn stage', async () => {
    class BurnECU extends SubscriptionECU {
        commands = []
        async Send(input) {
            const command = this._Bytes(input)[0]
            if (command === 101) return super.Send(input)
            this.commands.push(command)
            if (command === 99) this._ReceiveData(Uint8Array.of(command, 0, 46, 0, 0))
            else this._ReceiveData(Uint8Array.of(command, command === 115 ? 21 : 6))
        }
    }
    const ecu = new BurnECU()
    const communication = new EFIGenieCommunication()
    communication.endian = 'big'
    await assert.rejects(communication.burnBin(new ArrayBuffer(55), ecu,
        { variableMode: 'subscribe', responsePrefixes: true }), /rejected the start command .*NAK 21/)
    assert.deepEqual(ecu.commands.slice(0, 5), [113, 99, 119, 119, 115])
})

test('reconnect clears all ECU intervals and discards late subscription packets during metadata and rate changes', async () => {
    const ecu = new SubscriptionECU()
    const communication = new EFIGenieCommunication()
    communication.endian = 'big'
    communication.setLoggedVariables([{ id: 2, refreshRate: 60 }])
    try {
        await communication.connect(ecu, { variableMode: 'subscribe', responsePrefixes: true })
        await waitFor(() => communication.loggedVariableValues.at(-1)?.[2] === 9, communication)
        assert.deepEqual(ecu.unsubscribed, Array.from({ length: 16 }, (_, i) => 15 - i))
        assert.ok(ecu.metadataRequests > 0)
        assert.equal(communication.variableMetadata.GetVariableId({ name: 'Reported' }), 2)
        assert.deepEqual(ecu.subscribed, [9])
        communication.setLoggedVariables([{ id: 2, refreshRate: -1 }])
        await waitFor(() => communication.loggedVariableValues.at(-1)?.[2] === 15, communication)
        assert.deepEqual(ecu.subscribed, [9, 15])
        ecu._ReceiveData(sample(9))
        ecu._ReceiveData(sample(15, 456))
        await waitFor(() => communication.loggedVariableValues.at(-1)?.[2] === 456, communication)

        await communication.disconnect()
        assert.equal(ecu.active.size, 0)
        ecu.active.add(9)
        ecu.unsubscribed = []
        await communication.connect(ecu, { variableMode: 'subscribe', responsePrefixes: true })
        await waitFor(() => communication.loggedVariableValues.at(-1)?.[2] === 15, communication)
        assert.deepEqual(ecu.unsubscribed, Array.from({ length: 16 }, (_, i) => 15 - i))
        assert.equal(communication.connectionError, false)
    } finally {
        await communication.disconnect()
    }
})
