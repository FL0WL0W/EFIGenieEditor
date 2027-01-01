import { gzip } from "pako"

export async function BurnESP32(binary, { saveValue } = {}) {
    if (saveValue !== undefined) {
        const data = gzip(new TextEncoder().encode(JSON.stringify(saveValue)))
        const result = await fetch('/upload/config.json.gz', { method: 'POST', body: data })
        if (!result.ok) throw new Error('Failed to upload configuration')
    }

    const result = await fetch('/upload/config.bin', { method: 'POST', body: binary,
        headers: { 'Content-Type': 'application/octet-stream' } })
    if (!result.ok) throw new Error('Failed to upload program')
    await fetch('/command/reset', { method: 'POST' })
    if (saveValue !== undefined) window.location.reload()
}
