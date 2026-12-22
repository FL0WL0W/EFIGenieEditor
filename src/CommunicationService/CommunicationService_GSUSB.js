import ICommunicationService from './ICommunicationService.js'
import { loadEmbeddedIOServices } from './CommunicationService_WebAssembly.js'
import { createGSUSBService, gsUsbFilter } from '../../libs/EmbeddedIOServices/HardwareAbstractions/GSUSB/Web/WebGSUSBService.js'

export { gsUsbFilter }
export default createGSUSBService(ICommunicationService, loadEmbeddedIOServices)
