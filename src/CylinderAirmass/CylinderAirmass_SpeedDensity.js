import UITemplate from "../JavascriptUI/UITemplate"
import CylinderAirmassConfigs from "./CylinderAirmassConfigs"
export default class CylinderAirmass_SpeedDensity extends UITemplate {
    static displayName = `Speed Density`
    static outputUnits = [`g`]
    static template = ``
}
CylinderAirmassConfigs.push(CylinderAirmass_SpeedDensity)
customElements.define(`cylinderairmass-speeddensity`, CylinderAirmass_SpeedDensity, { extends: `span` })