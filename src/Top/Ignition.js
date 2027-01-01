import OutputBanks from "./OutputBanks"
import GenericCalculation from "../Calculation/GenericCalculation"
import ConfigContainer from "./ConfigContainer"
import ConfigList from "./ConfigList"
import { IgnitionEnableConfigs, IgnitionAdvanceConfigs, IgnitionDwellConfigs } from "./TopConfigs"
import CalculationOrVariableSelection from "../Calculation/CalculationOrVariableSelection"
class IgnitionProperties extends ConfigContainer{
    static template = `<div data-element="IgnitionEnable"></div><div data-element="IgnitionAdvance"></div><div data-element="IgnitionDwell"></div><div data-element="IgnitionDwellDeviation"></div>`
    IgnitionEnable = new CalculationOrVariableSelection({
        calculations:   IgnitionEnableConfigs,
        label:          `Ignition Enable`,
        outputTypes:    [ `bool` ],
    })
    IgnitionAdvance = new CalculationOrVariableSelection({
        calculations:   IgnitionAdvanceConfigs,
        label:          `Ignition Advance`,
        outputUnits:    [ `°` ],
    })
    IgnitionDwell = new CalculationOrVariableSelection({
        calculations:   IgnitionDwellConfigs,
        label:          `Ignition Dwell`,
        outputUnits:    [ `s` ],
        displayUnits:   [ `ms` ]
    })
    IgnitionDwellDeviation = new CalculationOrVariableSelection({
        calculations:   IgnitionDwellConfigs,
        label:          `Ignition Dwell Deviation`,
        outputUnits:    [ `s` ],
        displayUnits:   [ `ms` ]
    })

    constructor(prop) {
        super()
        this.label = `Ignition Properties`
        this.Setup(prop)
    }

    #reference = undefined
    get reference() { return this.#reference }
    set reference(reference) {
        this.#reference = reference
        this.IgnitionEnable.reference = { ...reference, name: reference?.name? `${reference.name}.Ignition Enable` : `Ignition Enable` }
        this.IgnitionAdvance.reference = { ...reference, name: reference?.name? `${reference.name}.Ignition Advance` : `Ignition Advance` }
        this.IgnitionDwell.reference = { ...reference, name: reference?.name? `${reference.name}.Ignition Dwell` : `Ignition Dwell` }
        this.IgnitionDwellDeviation.reference = { ...reference, name: reference?.name? `${reference.name}.Ignition Dwell Deviation` : `Ignition Dwell Deviation` }

    }
}
customElements.define(`top-ignition-properties`, IgnitionProperties, { extends: `span` })
export default class Ignition extends ConfigList {
    constructor(prop) {
        const banks = new OutputBanks(`Ignition`, IgnitionProperties)
        prop = { ...prop,
            staticItems: [
                { name: `IgnitionBanks`, item: banks},
            ],
            itemConstructor: GenericCalculation
        }
        super(prop)
        this.banks = banks
    }
}
customElements.define(`top-ignition`, Ignition, { extends: `div` })