import { processorFor } from "../IR/binary.js"
import CommunicationService_WebSocket from "../CommunicationService/CommunicationService_WebSocket.js"
import { communication } from '../communication';
import TopExpander from '../Top/TopExpander';
import { BurnESP32 } from './BurnESP32';
import overlayURL from './ESP32C6_Expander.svg';
import Pinouts from "./Pinouts"
Pinouts.ESP32C6_Expander = { 
    name: `ESP32C6 Expander`,
    Overlay: overlayURL,
    OverlayWidth: 200,
    OverlayElementHeight: 6,
    CANBusCount: 2,
    ProcessorDefinition: processorFor('ESP32C6_Expander'),
    Pins: [
        { name: `1`, value: 1, supportedModes: `digitalin digitalout analog pwmout`, overlayX: 62, overlayY: 112, align: `right`},
        { name: `3`, value: 3, supportedModes: `digitalin digitalout analog pwmout`, overlayX: 62, overlayY: 126, align: `right`},
        { name: `4`, value: 4, supportedModes: `digitalin digitalout analog pwmout`, overlayX: 62, overlayY: 133, align: `right`},
        { name: `5`, value: 5, supportedModes: `digitalin digitalout digitalinterrupt analog pwmout`, overlayX: 62, overlayY: 140, align: `right`},
        { name: `6`, value: 6, supportedModes: `digitalin digitalout digitalinterrupt analog pwmout`, overlayX: 62, overlayY: 147, align: `right`},
        { name: `7`, value: 7, supportedModes: `digitalin digitalout digitalinterrupt analog pwmout`, overlayX: 62, overlayY: 154, align: `right`},
        { name: `10`, value: 10, supportedModes: `digitalout pwmout`, overlayX: 140, overlayY: 112, align: `left`},
        { name: `13`, value: 13, supportedModes: `digitalin digitalout`, overlayX: 140, overlayY: 133, align: `left`},
        { name: `14`, value: 14, supportedModes: `digitalin digitalout`, overlayX: 140, overlayY: 140, align: `left`},
        { name: `16`,  value: 16,  supportedModes: `digitalin digitalout digitalinterrupt analog pwmout`, overlayX: 140, overlayY: 154, align: `left`},
    ],
    Type: "TopExpander",
    Top: TopExpander,
    Burn: BurnESP32,
    Connect: function() {
        const service = communication.communicationService instanceof CommunicationService_WebSocket
            ? communication.communicationService
            : new CommunicationService_WebSocket("/EFIGenieCommunication")
        communication.endian = `little`
        return communication.connect(service)
    }
}
