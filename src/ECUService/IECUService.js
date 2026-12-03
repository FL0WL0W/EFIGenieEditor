let modulePromise
export function loadECUService() {
    modulePromise ??= import(/* webpackIgnore: true */ new URL('wasm/ecu-service.mjs', document.baseURI).href)
        .then(({ default: createModule }) => createModule())
        .catch(error => { modulePromise = undefined; throw error })
    return modulePromise
}

const hex = value => `0x${value.toString(16).toUpperCase()}`

export const ECUServiceType = Object.freeze({ GMCAN: 0, E38: 1, E78: 2, E92: 3 })

// Asyncify allows one suspended C++ call per module; receive callbacks remain synchronous.
const operations = new WeakMap()
function nativeOperation(module, action) {
    const call = (operations.get(module) ?? Promise.resolve()).catch(() => {}).then(action)
    operations.set(module, call.catch(() => {}))
    return call
}

export class ECUResponseError extends Error {
    constructor(service, code, name = 'ECU') {
        super(`${name} rejected ${hex(service)}: NRC ${hex(code)}`)
        this.code = code
        this.service = service
    }
}

/** Shared browser bridge for the C++ IECUService implementations. */
export default class IECUService {
    #type
    #transport
    #moduleFactory
    #module
    #communicationService
    #native
    #callback
    #connecting
    #closing = false
    #pending = new Set()
    #writes = new Set()
    #error
    #lastRequest

    constructor(type, transport, { timeout = 1000, transferTimeout = 5000, pendingTimeout = 5000,
        operationTimeout = 120000, moduleFactory = loadECUService } = {}) {
        if(!Object.values(ECUServiceType).includes(type)) throw new RangeError('Unknown ECUService type')
        this.#type = type
        this.#transport = transport
        this.#moduleFactory = moduleFactory
        this.timeout = timeout
        this.transferTimeout = transferTimeout
        this.pendingTimeout = pendingTimeout
        this.operationTimeout = operationTimeout
    }

    get type() { return this.#type }
    get typeName() { return Object.keys(ECUServiceType).find(name => ECUServiceType[name] === this.#type) }

    async #ensure() {
        if(this.#closing) throw new Error(`${this.typeName} service is closing`)
        if(this.#connecting) return this.#connecting
        if(this.#native) return
        this.#connecting = (async () => {
            const [module] = await Promise.all([this.#moduleFactory(), this.#transport.Connect()])
            this.#module = module
            await nativeOperation(module, () => {
                this.#communicationService = new module.WebCommunicationService({
                    Ready: () => !this.#error && this.#writes.size === 0 && this.#transport.Ready(),
                    Send: bytes => {
                        const copy = bytes.slice()
                        this.#lastRequest = copy
                        const write = Promise.resolve().then(() => this.#transport.Send(copy))
                        this.#writes.add(write)
                        write.then(() => this.#writes.delete(write), error => {
                            this.#writes.delete(write)
                            this.#error = error
                        })
                    }
                })
                const address = module.CommunicationServiceAddress(this.#communicationService)
                this.#callback = this.#transport.RegisterReceiveCallBack((_service, bytes) => {
                    const pointer = module._malloc(bytes.length)
                    try {
                        module.HEAPU8.set(bytes, pointer)
                        module._ECUReceive(address, pointer, bytes.length)
                    } finally { module._free(pointer) }
                    return bytes.length
                })
                this.#native = new module.ECUService(this.#type, this.#communicationService,
                    this.timeout, this.transferTimeout, this.pendingTimeout)
            })
        })()
        try { await this.#connecting }
        finally { this.#connecting = undefined }
    }

    async #call(method, args = []) {
        await this.#ensure()
        const call = nativeOperation(this.#module, async () => {
            if(this.#closing) throw new Error(`${this.typeName} service is closing`)
            const result = await this.#native[method](...args)
            while(this.#writes.size) await Promise.all([...this.#writes])
            if(this.#error) throw this.#error
            const errorCode = typeof result === 'number' ? result : result?.errorCode
            if(errorCode === 0 || result?.status === 0) return result
            const request = this.#lastRequest
            const command = request?.[0] ?? 0
            if(result?.status === 2) throw new ECUResponseError(command, result.code, this.typeName)
            const error = new Error(errorCode === 2 || result?.status === 1
                ? `Timeout waiting for ${this.typeName} command ${hex(command)}`
                : `${this.typeName} ${method} failed (status ${errorCode ?? result?.status})`)
            error.code = errorCode ?? result?.status
            error.timeout = errorCode === 2 || result?.status === 1
            error.diagnostics = { request: request?.slice(0, 8), length: request?.length,
                transport: this.#transport.diagnostics }
            throw error
        })
        this.#pending.add(call)
        try { return await call }
        finally { this.#pending.delete(call) }
    }

    async Close() {
        this.#closing = true
        await this.#connecting?.catch(() => {})
        await Promise.allSettled([...this.#pending])
        await Promise.allSettled([...this.#writes])
        if(this.#callback !== undefined) this.#transport.UnRegisterReceiveCallBack(this.#callback)
        if(this.#module) await nativeOperation(this.#module, () => {
            this.#native?.delete()
            this.#communicationService?.delete()
            this.#native = this.#communicationService = undefined
        })
        await this.#transport.Close()
    }

    // Open the byte transport without running the ECU's diagnostic Connect command.
    Open() { return this.#ensure() }
    Connect() { return this.#call('Connect') }
    Disconnect() { return this.#call('Disconnect') }
    SuppressBroadcastMessages(suppress) { return this.#call('SuppressBroadcastMessages', [suppress]) }
    async QueryInformation() {
        const { ECUVin } = await this.#call('QueryInformation')
        return { ECUVin }
    }
    IncreaseCommunicationSpeed() { return this.#call('IncreaseCommunicationSpeed') }
    DecreaseCommunicationSpeed() { return this.#call('DecreaseCommunicationSpeed') }
    UnlockECU() { return this.#call('UnlockECU') }
    EnableProgrammingMode() { return this.#call('EnableProgrammingMode') }
    async ReadMemory(address, length) {
        if(!Number.isInteger(length) || length < 0 || length > 0xFFFFFFFF)
            throw new RangeError('Invalid memory read length')
        return (await this.#call('ReadMemory', [address, length])).bytes
    }
    WriteMemory(address, data) { return this.#call('WriteMemory', [address, data]) }
    ExecuteMemory(address) { return this.#call('ExecuteMemory', [address]) }
    ResetECU() { return this.#call('ResetECU') }

    Request(command, data = []) { return this.#call('Request', [command, data]) }
    async GetFlashBlockMap() { return (await this.#call('GetFlashBlockMap')).blocks }
    EraseFlashBlock(id, timeout = 30000) { return this.#call('EraseFlashBlock', [id, timeout]) }
    RequestDownload(address, length) { return this.#call('RequestDownload', [address, length]) }
    TransferData(sequence, data) { return this.#call('TransferData', [sequence, data]) }
    RequestTransferExit() { return this.#call('RequestTransferExit') }
}

export function createECUService(type, transport, options) {
    return new IECUService(type, transport, options)
}
