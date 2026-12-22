import ICommunicationService from './ICommunicationService.js'

let modulePromise
export function loadEmbeddedIOServices() {
    const version = typeof WASM_ASSET_VERSION === 'string' ? WASM_ASSET_VERSION : ''
    const assetURL = name => {
        const url = new URL('wasm/' + name, document.baseURI)
        if (version) url.searchParams.set('v', version)
        return url.href
    }
    modulePromise ??= import(/* webpackIgnore: true */ assetURL('embedded-io.mjs'))
        .then(({ default: createModule }) => createModule(version ? { locateFile: assetURL } : {}))
        .catch(error => { modulePromise = undefined; throw error })
    return modulePromise
}

/** JavaScript lifetime/transport adapter; CAN and ISO-TP run in C++. */
export class WebCANService {
    #moduleFactory
    #module
    #communicationService
    #directUSB = false
    #can
    #timer
    #receiveCallback
    #endpoints = new Map()
    #openEndpoints = new Set()
    #connecting
    #closing
    #writes = new Set()
    #error
    #transmitProgress = 0

    constructor(transport, { bitRate = 500000, timeout = 1000, moduleFactory = loadEmbeddedIOServices } = {}) {
        if(!(transport instanceof ICommunicationService)) throw new TypeError('Expected an ICommunicationService')
        this.transport = transport
        this.bitRate = bitRate
        this.timeout = timeout
        this.#moduleFactory = moduleFactory
    }

    get lastError() { return this.#error ?? this.transport.lastError }
    get transmitProgress() {
        if (!this.#directUSB) return this.#transmitProgress
        const stats = this.transport.Stats()
        return stats.writesCompleted + stats.echoes + stats.flowControls
    }
    get diagnostics() {
        return { implementation: 'EmbeddedIOServices WebAssembly', bitRate: this.bitRate,
            ready: this.Ready(), connected: this.Connected(), pendingWrites: this.#writes.size + (this.#directUSB ? this.transport.PendingWrites() : 0), lastError: this.lastError }
    }

    Connected() { return !!this.#can && !this.#closing && !this.lastError && this.transport.Connected() }
    Ready() { return this.Connected() && this.#writes.size === 0 && (!this.#directUSB || this.transport.PendingWrites() === 0) && this.#can.Ready() }

    #send(bytes) {
        // C++ memory views are borrowed, including stack-backed SLCAN commands.
        const copy = bytes.slice()
        const write = Promise.resolve().then(() => this.transport.Send(copy))
        this.#writes.add(write)
        write.then(() => {
            this.#transmitProgress++
            this.#writes.delete(write)
        }, error => {
            this.#writes.delete(write)
            this.#error = error
        })
    }

    async flushWrites() {
        while(this.#writes.size) await Promise.all([...this.#writes])
        if (this.#directUSB) await this.transport.Flush()
        if(this.lastError) throw this.lastError
    }

    async Connect() {
        if(this.#closing) throw new Error('WebAssembly CAN service is closing')
        if(this.#connecting) return this.#connecting
        if(this.#can) {
            if(this.lastError) throw this.lastError
            return
        }
        // Start the device connection immediately, preserving the user gesture
        // for WebSerial permission prompts while WebAssembly loads in parallel.
        const task = (async () => {
            const [module] = await Promise.all([this.#moduleFactory(), this.transport.Connect()])
            this.#module = module
            this.#error = undefined
            const gsUsb = this.transport.protocol === 'gs_usb'
            const direct = gsUsb && this.transport.NativeTransport?.(module)
            this.#directUSB = !!direct
            this.#communicationService = direct || new module.WebCommunicationService({
                Send: bytes => this.#send(bytes),
                Ready: () => this.transport.Ready()
            })
            this.#timer = new module.WebTimerService()
            this.#can = gsUsb ? new module.CANService_GSUSB(this.#communicationService) :
                new module.CANService_SLCAN(this.#communicationService)
            if (!direct) this.#receiveCallback = this.transport.RegisterReceiveCallBack((_service, bytes) => {
                if (gsUsb && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) !== 0xFFFFFFFF)
                    this.#transmitProgress++
                return this.#communicationService.Receive(bytes)
            })
            if (gsUsb) await this.transport.Configure(this.bitRate)
            else if(!this.#can.Initialize(this.bitRate)) throw new RangeError(`Unsupported SLCAN bit rate: ${this.bitRate}`)
            await this.flushWrites()
        })()
        this.#connecting = task
        try { await task }
        catch(error) {
            this.#error = error
            this.#destroy()
            await this.transport.Close()
            throw error
        } finally { this.#connecting = undefined }
    }

    GetISOTPService(listenId, transmitId) {
        for(const id of [listenId, transmitId]) {
            if(!Number.isInteger(id) || id < 0 || id > 0x1FFFFFFF) throw new RangeError('Invalid CAN identifier')
        }
        const key = `${listenId}:${transmitId}`
        if(!this.#endpoints.has(key))
            this.#endpoints.set(key, new CommunicationService_WebAssembly(this, listenId, transmitId))
        return this.#endpoints.get(key)
    }

    nativeEndpoint(listenId, transmitId) { return this.#can.GetISOTPService(listenId, transmitId, this.#timer) }

    endpointOpened(endpoint) { this.#openEndpoints.add(endpoint) }

    async endpointClosed(endpoint) {
        if (!this.#openEndpoints.delete(endpoint)) return
        // The configuration and printf endpoints share a CAN adapter. Release
        // it only after both have closed.
        if (!this.#openEndpoints.size && !this.#closing) await this.Close()
    }

    #destroy() {
        if(this.#receiveCallback !== undefined) this.transport.UnRegisterReceiveCallBack(this.#receiveCallback)
        this.#receiveCallback = undefined
        this.#openEndpoints.clear()
        this.#can?.delete()
        if (this.#directUSB) this.transport.ReleaseNativeTransport()
        else this.#communicationService?.delete()
        this.#directUSB = false
        this.#timer?.delete()
        this.#can = this.#communicationService = this.#timer = this.#module = undefined
    }

    async Close() {
        if(this.#closing) return this.#closing
        const close = (async () => {
            await this.#connecting?.catch(() => {})
            await Promise.all([...this.#endpoints.values()].map(endpoint => endpoint.Close()))
            try {
                if (this.#can) await this.flushWrites()
                if (this.#can && this.transport.Ready() && this.transport.protocol !== 'gs_usb')
                    await this.transport.Send(new Uint8Array([67, 13]))
            }
            finally {
                this.#destroy()
                try { await this.transport.Close() }
                finally { this.#error = undefined }
            }
        })()
        this.#closing = close
        try { await close }
        finally { this.#closing = undefined }
    }
}

/** Exposes a borrowed C++ ISO-TP endpoint through the editor's JS interface. */
export default class CommunicationService_WebAssembly extends ICommunicationService {
    messageDelimited = true
    #owner
    #native
    #callback
    #connecting
    #sending = false
    #revision = 0

    constructor(owner, listenId, transmitId) {
        super()
        this.#owner = owner
        this.ListenId = listenId
        this.TransmitId = transmitId
    }

    get diagnostics() {
        return { listenId: this.ListenId, transmitId: this.TransmitId, lastError: this.connectionError,
            can: this.#owner.diagnostics }
    }

    async Connect() {
        if(this.#connecting) return this.#connecting
        const connect = (async () => {
            await this.#owner.Connect()
            if(this.#native) return
            this.#native = this.#owner.nativeEndpoint(this.ListenId, this.TransmitId)
            this.#callback = this.#native.RegisterReceiveCallBack(bytes => {
                this._ReceiveData(bytes)
                return bytes.length
            })
            this.lastError = undefined
            this.#owner.endpointOpened(this)
        })()
        this.#connecting = connect
        try { await connect }
        finally { this.#connecting = undefined }
    }

    get connectionError() { return this.#owner.lastError ?? this.lastError }
    Connected() { return !!this.#native && this.#owner.Connected() }
    Ready() { return this.Connected() && !this.#sending && this.#owner.Ready() && this.#native.Ready() }

    async Send(data) {
        const bytes = this._Bytes(data).slice()
        if(bytes.length < 1 || bytes.length > 4095) throw new RangeError('ISO-TP payload must be 1..4095 bytes')
        await this.Connect()
        if(this.#sending) throw new Error('ISO-TP transmitter is busy')
        const native = this.#native
        const revision = this.#revision
        const waitReady = async () => {
            const maximumDeadline = performance.now() + 30000
            let deadline = performance.now() + this.#owner.timeout
            let progress = this.#owner.transmitProgress
            for (;;) {
                if(this.#revision !== revision || this.#native !== native) throw new Error('ISO-TP endpoint closed')
                if(this.#owner.lastError) throw this.#owner.lastError
                if(this.#owner.Ready() && native.Ready()) return
                const now = performance.now()
                const current = this.#owner.transmitProgress
                if (current !== progress) {
                    progress = current
                    deadline = now + this.#owner.timeout
                }
                if(now >= deadline || now >= maximumDeadline) throw new Error('Timeout waiting for WebAssembly ISO-TP transport')
                await new Promise(resolve => setTimeout(resolve, 1))
            }
        }
        this.#sending = true
        try {
            await waitReady()
            if(this.#revision !== revision || this.#native !== native) throw new Error('ISO-TP endpoint closed')
            native.Send(bytes)
            await waitReady()
            await this.#owner.flushWrites()
        } catch(error) { this.lastError = error; throw error }
        finally { this.#sending = false }
    }

    async Close() {
        await this.#connecting?.catch(() => {})
        // Unregister after an in-progress native receive callback has returned.
        await Promise.resolve()
        this.#revision++
        if(this.#native) this.#native.UnRegisterReceiveCallBack(this.#callback)
        // The CAN service owns and deletes C++ ISO-TP endpoints.
        this.#native = this.#callback = undefined
        this._ClearReceiveBuffer()
        await this.#owner.endpointClosed(this)
    }
}
