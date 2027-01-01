import OutputBanks from "./OutputBanks"
import ConfigContainer from "../Top/ConfigContainer"
import GenericCalculation from "../Calculation/GenericCalculation"
import ConfigList from "./ConfigList"
import GenericConfigs from "../Calculation/GenericConfigs"
import InjectorPulseWidthConfigs from "../InjectorPulseWidth/InjectorPulseWidthConfigs"
import { InjectorEnableConfigs, AFRConfigs } from "./TopConfigs"
import CalculationOrVariableSelection from "../Calculation/CalculationOrVariableSelection"
import UISelection from "../JavascriptUI/UISelection"
class InjectorProperties extends ConfigContainer{
    static template = `<div data-element="InjectorEnable"></div><div data-element="InjectorPulseWidth"></div><div data-element="InjectorPosition"></div>`

    constructor(prop) {
        super()
        this.label = `Injector Properties`
        this.Setup(prop)
    }

    Setup(prop) {
        this.InjectorEnable = new CalculationOrVariableSelection({
            calculations:   InjectorEnableConfigs,
            label:          `Injector Enable`,
            outputTypes:    [ `bool` ],
        })
        this.InjectorPulseWidth = new CalculationOrVariableSelection({
            calculations:   InjectorPulseWidthConfigs,
            label:          `Injector Pulse Width`,
            outputUnits:    [ `s` ],
            displayUnits:   [ `ms` ]
        })
        this.InjectorPosition = new CalculationOrVariableSelection({
            calculations:   GenericConfigs,
            label:          `Injector Position`,
            outputUnits:    [ `°` ],
        })
        this.InjectorPositionAt = new UISelection({
            value:  2,
            options: [
                { name: `Begin`, value: 0 },
                { name: `Middle`, value: 1 },
                { name: `End`, value: 2 }
            ],
            class: `inject-at`
        })
        let span = document.createElement(`span`)
        span.append(`\xa0at`)
        span.append(this.InjectorPositionAt)
        super.Setup(prop)
        this.InjectorPosition.labelElement.parentElement.append(span)
    }
    
    #reference = undefined
    get reference() { return this.#reference }
    set reference(reference) {
        this.#reference = reference
        this.InjectorEnable.reference = { ...reference, name: reference?.name? `${reference.name}.Injector Enable` : `Injector Enable` }
        this.InjectorPulseWidth.reference = { ...reference, name: reference?.name? `${reference.name}.Injector Pulse Width` : `Injector Pulse Width` }
        this.InjectorPosition.reference = { ...reference, name: reference?.name? `${reference.name}.Injector Position` : `Injector Position` }
    }
}
customElements.define(`top-injector-properties`, InjectorProperties, { extends: `span` })

export default class Fuel extends ConfigList {
    constructor(prop) {
        const banks = new OutputBanks(`Injector`, InjectorProperties)
        prop = { ...prop,
            staticItems: [
                { name: `AFR`, item: new GenericCalculation({
                    calculations:   AFRConfigs,
                    name:          `Air Fuel Ratio`,
                    nameEditable:   false,
                    outputUnits:    [ `:1` ],
                })},
                { name: `InjectorBanks`, item: banks},
            ],
            itemConstructor: GenericCalculation
        }
        super(prop)
        this.banks = banks
    }

    static cylinderFuelMassReference = { name: `FuelParameters.Cylinder Fuel Mass`, unit: `g` }
    disconnectedCallback() {
        VariableRegister.UnRegisterVariable(Fuel.cylinderFuelMassReference)
    }
    connectedCallback() {
        VariableRegister.RegisterVariable(Fuel.cylinderFuelMassReference)
    }
}
customElements.define(`top-fuel`, Fuel, { extends: `div` })
