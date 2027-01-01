import test from 'node:test'
import assert from 'node:assert/strict'
import { ungzip } from 'pako'
import { BurnESP32 } from '../src/Pinouts/BurnESP32.js'

test('ESP32 uploads the GUI project only when supplied with the program', async t => {
    const requests = []
    const binary = Uint8Array.of(0, 1, 2, 3).buffer
    const saveValue = { Application: 'TopExpander', TargetDevice: 'ESP32C6_Expander' }
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        requests.push({ url, body })
        return { ok: true }
    })
    const reload = t.mock.fn()
    globalThis.window = { location: { reload } }
    t.after(() => { delete globalThis.window })

    await BurnESP32(binary, { saveValue })
    assert.deepEqual(requests.map(r => r.url), ['/upload/config.json.gz', '/upload/config.bin', '/command/reset'])
    assert.deepEqual(JSON.parse(ungzip(requests[0].body, { to: 'string' })), saveValue)
    assert.equal(requests[1].body, binary)
    assert.equal(reload.mock.callCount(), 1)

    requests.length = 0
    await BurnESP32(binary)
    assert.deepEqual(requests.map(r => r.url), ['/upload/config.bin', '/command/reset'])
    assert.equal(requests[0].body, binary)
    assert.equal(reload.mock.callCount(), 1)
})
