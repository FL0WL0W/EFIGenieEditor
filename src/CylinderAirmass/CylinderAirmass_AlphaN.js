import CalculationOrVariableSelection from "../Calculation/CalculationOrVariableSelection"
import UITemplate from "../JavascriptUI/UITemplate"
import CylinderAirmassConfigs from "./CylinderAirmassConfigs"
import AirmassConfigs from "./AirmassConfigs"
export default class CylinderAirmass_AlphaN extends UITemplate {
    static displayName = `Alpha N`
    static outputUnits = [`g`]
    static template = `<div data-element="Airmass"></div>`

    Airmass = new CalculationOrVariableSelection({
        calculations:   AirmassConfigs,
        label:          `Air Mass`,
        outputUnits:    [ `g` ],
        displayUnits:   [ `g` ]
    })
    constructor(prop) {
        super()
        this.style.display = `block`
        this.Setup(prop)
    }
}
CylinderAirmassConfigs.push(CylinderAirmass_AlphaN)
customElements.define(`cylinderairmass-alphan`, CylinderAirmass_AlphaN, { extends: `span` })