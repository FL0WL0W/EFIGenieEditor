import { ECUResponseError } from './IECUService.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const hex = value => `0x${value.toString(16).toUpperCase()}`
const equal = (a, b) => a.length === b.length && a.every((value, i) => value === b[i])
const hash = async data => new Uint8Array(await crypto.subtle.digest('SHA-256', data))
const transferChunkSize = 432

export async function backupShadowPassword(ecu, { address, length, passwordOffset }, onPassword = () => {}) {
    // RequestUpload reads ECU memory. Use the existing generic request binding,
    // with compression disabled, so the transfer payload contains the raw block.
    const request = new Uint8Array(10)
    request[1] = 0x44
    const view = new DataView(request.buffer)
    view.setUint32(2, address)
    view.setUint32(6, length)
    await ecu.Request(0x35, request)
    const shadow = new Uint8Array(length)
    let received = 0, sequence = 1
    try {
        while(received < shadow.length) {
            const { payload } = await ecu.Request(0x36, [sequence])
            if(payload.length < 2 || payload[0] !== sequence || payload.length - 1 > shadow.length - received)
                throw new Error('Invalid shadow block transfer; flashing stopped')
            shadow.set(payload.subarray(1), received)
            received += payload.length - 1
            sequence = (sequence + 1) & 255
        }
    } catch(error) {
        await ecu.RequestTransferExit().catch(() => {})
        throw error
    }
    await ecu.RequestTransferExit()
    const bytes = shadow.subarray(passwordOffset, passwordOffset + 8)
    if(bytes.length !== 8) throw new Error('Incomplete shadow password read; flashing stopped')
    const password = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase()
    // Show the recovery value even if browser storage fails, so it can be copied.
    onPassword(password)
    try {
        const passwords = JSON.parse(localStorage.getItem('ShadowPasswords') ?? '[]')
        if(!Array.isArray(passwords)) throw new Error('ShadowPasswords is not an array')
        if(!passwords.some(saved => typeof saved === 'string' && saved.replace(/^0x/i, '').toUpperCase() === password)) {
            passwords.push(password)
            localStorage.setItem('ShadowPasswords', JSON.stringify(passwords))
        }
    } catch(error) {
        throw new Error(`Unable to save shadow password; flashing stopped: ${error.message}`, { cause: error })
    }
    return password
}

// The workflow uses the kernel's block map and delegates requests to the native
// service through IECUService.
export default async function flashFirmware(ecu, image, kernel, {
    address, offset = 0, length = image.length, kernelAddress,
    beforeFlash = () => {}, prepareBlock = () => {}, onProgress = () => {}
}) {
    if(!kernel.length) throw new Error('Kernel image is empty')
    onProgress({ message: `Connecting to ${ecu.typeName} diagnostic service`, progress: 0 })
    await ecu.Open()
    onProgress({ message: `Unlocking ${ecu.typeName}`, progress: 0 })
    await ecu.UnlockECU()
    await ecu.SuppressBroadcastMessages(true)
    onProgress({ message: `Entering the ${ecu.typeName} bootloader`, progress: 0 })
    await ecu.EnableProgrammingMode()
    onProgress({ message: `Loading ${ecu.typeName} kernel (${kernel.length} bytes)`, progress: 0 })
    await ecu.WriteMemory(kernelAddress, kernel)
    await ecu.ExecuteMemory(kernelAddress)
    await beforeFlash(ecu)
    onProgress({ message: `Reading ${ecu.typeName} flash block hashes`, progress: 0.1 })
    const blocks = await ecu.GetFlashBlockMap()
    const plan = []
    let selectedBlocks = 0
    for(const block of blocks) {
        const position = block.address - address
        if(position < 0 || position >= length) continue
        ++selectedBlocks
        const data = new Uint8Array(block.length).fill(255)
        data.set(image.subarray(offset + position, offset + Math.min(position + block.length, length)))
        prepareBlock(data, block)
        const sha256 = await hash(data)
        if(!equal(sha256, block.sha256)) plan.push({ block, data, sha256 })
    }
    const busyRequest = async (method, args, context) => {
        const deadline = Date.now() + ecu.operationTimeout
        let timeouts = 0
        for(;;) {
            try { return await ecu[method](...args) }
            catch(error) {
                const retry = error instanceof ECUResponseError && error.code === 0x21 || error.timeout && ++timeouts <= 2
                if(!retry || Date.now() >= deadline) {
                    error.message = `${context}: ${error.message}`
                    throw error
                }
                await sleep(10)
            }
        }
    }
    for(let i = 0; i < plan.length; ++i) {
        const { block, data } = plan[i]
        const report = bytes => onProgress({
            message: `Writing block ${block.id} at ${hex(block.address)} (${i + 1}/${plan.length})`,
            progress: 0.1 + 0.8 * (i + bytes / data.length) / plan.length
        })
        onProgress({ message: `Erasing block ${block.id} at ${hex(block.address)}`, progress: 0.1 + 0.8 * i / plan.length })
        try { await ecu.EraseFlashBlock(block.id, Math.min(30000, ecu.operationTimeout)) }
        catch(error) { error.message = `Erase failed for block ${block.id}: ${error.message}`; throw error }
        const response = await ecu.RequestDownload(block.address, block.length)
        const chunkSize = Math.min(transferChunkSize, Math.floor((Math.min(response.maximumBlockLength, 4095) - 2) / 8) * 8)
        if(chunkSize < 8) throw new Error('Download block length is too small')
        let sequence = 1
        for(let position = 0; position < data.length; position += chunkSize) {
            await busyRequest('TransferData', [sequence, data.subarray(position, position + chunkSize)],
                `writing block ${block.id} at ${hex(block.address + position)}, sequence ${sequence}`)
            sequence = (sequence + 1) & 255
            report(Math.min(position + chunkSize, data.length))
        }
        await busyRequest('RequestTransferExit', [], `finishing block ${block.id}`)
    }
    if(plan.length) {
        onProgress({ message: 'Verifying firmware SHA-256 hashes', progress: 0.9 })
        const verified = await ecu.GetFlashBlockMap()
        for(const { block, sha256 } of plan) {
            if(!equal(sha256, verified.find(candidate => candidate.id === block.id)?.sha256 ?? []))
                throw new Error(`Verification failed for block ${block.id}`)
        }
    }
    onProgress({ message: plan.length ? `Firmware flashed and verified. Power-cycle the ${ecu.typeName}, then reconnect.` :
        `Firmware already matches. Power-cycle the ${ecu.typeName}, then reconnect.`, progress: 1 })
    return { writtenBlocks: plan.length, skippedBlocks: selectedBlocks - plan.length }
}
