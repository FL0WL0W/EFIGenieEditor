import EngineSensorInput from "./EngineSensorInput"
import ReluctorConfigs from "../Reluctor/ReluctorConfigs"
import { defaultNoVariables } from "../VariableRegistry"

export function positionSensor(label) {
    return new EngineSensorInput({
        calculations: ReluctorConfigs,
        selectionFilter: defaultNoVariables,
        label,
        outputTypes: [`ReluctorResult`]
    })
}

function control(sensor, action, title, onClick) {
    const button = document.createElement(`button`)
    button.type = `button`
    button.className = `cam-control ${action}`
    button.title = title
    button.setAttribute(`aria-label`, title)
    button.addEventListener(`click`, onClick)
    sensor.selection.after(button)
}

// The primary cam keeps its original reference and is the only cam used for sync.
export default class CamSensors extends HTMLDivElement {
    constructor(primary) {
        super()
        primary.labelElement.title = `Primary cam for engine synchronization`
        control(primary, `controladd`, `Add cam sensor`, () => {
            let id = 2
            while ([...this.children].some(sensor => sensor.camId === id)) id++
            this.add(id)
            this.dispatchEvent(new Event(`change`, { bubbles: true }))
        })
    }

    add(id) {
        const sensor = positionSensor(`Cam Position ${id}`)
        sensor.camId = id
        sensor.reference = { name: `EngineParameters.${sensor.label}` }
        control(sensor, `controldelete`, `Remove cam ${id}`, () => {
            sensor.remove()
            this.dispatchEvent(new Event(`change`, { bubbles: true }))
        })
        this.append(sensor)
        return sensor
    }

    read(property) {
        return [...this.children].map(sensor => ({ Id: sensor.camId, ...sensor[property] }))
    }
    load(cams, property) {
        this.replaceChildren()
        for (const { Id, ...config } of cams) this.add(Id)[property] = config
    }
    get value() { return this.read(`value`) }
    set value(cams) { this.load(cams, `value`) }
    get saveValue() { return this.read(`saveValue`) }
    set saveValue(cams) { this.load(cams, `saveValue`) }
}
customElements.define(`additional-cam-sensors`, CamSensors, { extends: `div` })
