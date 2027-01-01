import UITemplate from "../JavascriptUI/UITemplate"
import CylinderAirmassConfigs from "./CylinderAirmassConfigs"

export default class CylinderAirmass_MAF extends UITemplate {
    static displayName = `Mass Air Flow`
    static outputUnits = [`g`]
    static template = ``
}
CylinderAirmassConfigs.push(CylinderAirmass_MAF)
customElements.define(`cylinderairmass-maf`, CylinderAirmass_MAF, { extends: `span` })
