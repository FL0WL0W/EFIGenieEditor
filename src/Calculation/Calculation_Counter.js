import UITemplate from "../JavascriptUI/UITemplate"
import GenericConfigs from "./GenericConfigs"
export default class Calculation_Counter extends UITemplate {
    static displayName = `Counter`
    static outputTypes = [ `float` ]
    static template = ``

    get value() { return undefined }
    set value(value) { }
}
GenericConfigs.push(Calculation_Counter)
customElements.define(`calculation-counter`, Calculation_Counter, { extends: `span` })
