import { operators, parametersFromFormula, parseFormula } from "./formula.js"
import UITemplate from "../JavascriptUI/UITemplate"
import UIDialog from "../JavascriptUI/UIDialog"
import UIText from "../JavascriptUI/UIText"
import UIUnit from "../UI/UIUnit"
import GenericConfigs from "./GenericConfigs"
import CalculationOrVariableSelection from "./CalculationOrVariableSelection"
import { objectTester } from "../JavascriptUI/UIUtils"
export default class Calculation_Formula extends UITemplate {
    static operators = operators
    static parametersFromFormula = parametersFromFormula
    static parseFormula = parseFormula

    static displayName = `Formula`
    static outputTypes = [ `bool|float|enum` ]
    static template = `<div data-element="editFormula"></div><div data-element="editFormulaContent"><div style="display: flex; width: 100%"><div style="margin: auto; margin-right: 1em; width: fit-content; white-space: nowrap;"><div data-element="labelElement"></div> <div data-element="formulaUnit"></div> = </div><div data-element="formula"></div></div><div data-element="parameterElements"></div></div><div data-element="parameterValueElements"></div>`

    get outputUnits() { return [ this.formulaUnit.textContent ] }
    set outputUnits(outputUnits) { this.formulaUnit.textContent = outputUnits?.[0]; this.#refreshReference() }

    #outputTypes = undefined
    get outputTypes() { return this.#outputTypes }
    set outputTypes(outputTypes) { this.#outputTypes = outputTypes; this.#refreshReference() }

    labelElement = document.createElement(`span`)
    formulaUnit = document.createElement(`span`)
    editFormula = new UIDialog({ buttonLabel: `Edit Formula` })
    formula = new UIText({ class: `formula` })
    parameterElements = document.createElement(`div`)
    parameterValueElements = document.createElement(`div`)

    parameterValues = {}
    parameterSaveValueCache = {}
    parameterUnits = {}
    calculateFormula() {
        const parameters = this.parameters = Calculation_Formula.parametersFromFormula(this.formula.value)
        const parameterUnits = parameters.map(x => this.parameterValues[x]?.outputUnits?.[0])
        const operations = Calculation_Formula.parseFormula(this.formula.value, parameters)

        if(parameters.length === 0)
            return

        if(operations.length == 0 || (operations.length == 1 && operations[0].operator == undefined)) {
            this.formulaUnit.textContent = parameterUnits[0]
            return;
        }
    }
    get parameters() {
        return [...this.parameterValueElements.children].map(x => x.name)
    }
    set parameters(parameters) {
        for(let i in parameters){ 
            if(parameters[i] === ``) {
                parameters.splice(i, 1)
            }
        }
        while(parameters.length < this.parameterValueElements.children.length) { this.parameterValueElements.removeChild(this.parameterValueElements.lastChild) }
        while(parameters.length < this.parameterElements.children.length) { this.parameterElements.removeChild(this.parameterElements.lastChild) }
        for(let i = 0; i < parameters.length; i++) { 
            let parameterValue = this.parameterValues[parameters[i]]
            if(!parameterValue) {
                parameterValue = this.parameterValues[parameters[i]] = new CalculationOrVariableSelection({
                    label: parameters[i],
                    calculations: this.calculations,
                    outputTypes: [ `bool|float|enum` ],
                    displayUnits: this.outputUnits
                })
                parameterValue.style.display = `inline`
                parameterValue.addEventListener(`change`, this.#refreshReference)
            }
            let parameterUnit = this.parameterUnits[parameters[i]]
            if(!parameterUnit) {
                parameterUnit = this.parameterUnits[parameters[i]] = new UIUnit({
                    value: this.outputUnits?.[0]
                })
                parameterUnit.addEventListener(`change`, () => {
                    const subConfig = parameterValue.SubConfig
                    if(subConfig)
                        subConfig.displayUnits = subConfig.outputUnits = [ parameterUnit.value ]
                    this.calculateFormula();
                })
                parameterValue.selection.addEventListener(`change`, () => {
                    const subConfig = parameterValue.SubConfig
                    if(subConfig) {
                        subConfig.outputUnits = [ parameterUnit.value ?? this.outputUnits?.[0] ]
                    }
                })
                parameterValue.addEventListener(`change`, () => {
                    const subConfig = parameterValue.SubConfig
                    if(subConfig) {
                        if(subConfig.outputUnits?.[0] != undefined)
                            parameterUnit.value = subConfig.outputUnits?.[0]
                        parameterUnit.hidden = false
                    } else {
                        parameterUnit.hidden = true
                    }
                    this.calculateFormula();
                })
                if(!parameterValue.SubConfig)
                    parameterUnit.hidden = true
            }
            let formulaParameter = this.parameterElements.children[i]
            if(!formulaParameter) {
                formulaParameter = this.parameterElements.appendChild(document.createElement(`div`))
            }
            formulaParameter.replaceChildren(parameterValue)
            formulaParameter.appendChild(parameterUnit)
            let configParameter = this.parameterValueElements.children[i]
            if(!configParameter) {
                configParameter = this.parameterValueElements.appendChild(document.createElement(`span`))
                configParameter.style.display = "block"
                let label = configParameter.appendChild(document.createElement(`label`))
                label.append(document.createElement(`span`))
                Object.defineProperty(configParameter, `name`, {
                    get: function() {
                        return this._name
                    },
                    set: function(name) {
                        this._name = name
                        this.firstChild.firstChild.innerText = name
                    }
                })
                label.append(`:`)
                configParameter.append(document.createElement(`span`))
            }
            configParameter.name = parameters[i]
            configParameter.lastChild.replaceChildren(parameterValue.liveUpdate, parameterValue.calculationContent)
            if(parameterValue.calculationContent.innerHTML === ``)
                configParameter.hidden = true
            else
                configParameter.hidden = false
            parameterValue.selection.addEventListener(`change`, () => {
                if(parameterValue.calculationContent.innerHTML === ``)
                    configParameter.hidden = true
                else
                    configParameter.hidden = false
                if([...this.parameterValueElements.children].filter(x => !x.hidden).length === 0) {
                    this.parameterValueElements.classList.remove(`configContainer`)
                    this.parameterValueElementshidden = true
                } else {
                    this.parameterValueElements.classList.add(`configContainer`)
                    this.parameterValueElements.hidden = false
                }
            })
        }
        if([...this.parameterValueElements.children].filter(x => !x.hidden).length === 0) {
            this.parameterValueElements.classList.remove(`configContainer`)
            this.parameterValueElementshidden = true
        } else {
            this.parameterValueElements.classList.add(`configContainer`)
            this.parameterValueElements.hidden = false
        }
        this.#refreshReference()
    }

    get label() {
        return this.labelElement.textContent
    }
    set label(label){
        this.labelElement.textContent = label
        this.editFormula.title = label + ` Formula`
    }

    get value() {
        let value = super.value
        
        value.parameterValues = {}
        let parameters = this.parameters
        for(let parameterIndex in parameters) {
            value.parameterValues[parameters[parameterIndex]] = this.parameterValues[parameters[parameterIndex]]?.value
        }

        return value
    }
    set value(value) {
        value ??= {}
        super.value = value
        
        Object.keys(this.parameterValues).filter(p => value.parameterValues?.[p] == undefined).forEach(p => { delete this.parameterValues[p] })

        for(let parameter in value.parameterValues) {
            let parameterValue = this.parameterValues[parameter] ??= new CalculationOrVariableSelection({
                label: parameter,
                calculations: this.calculations,
                outputTypes: [ `bool|float|enum` ],
                displayUnits: this.outputUnits
            })
            parameterValue.style.display = `inline`
            parameterValue.addEventListener(`change`, this.#refreshReference)

            parameterValue.value = value.parameterValues[parameter]
            if(this.parameterUnits[parameter])
                this.parameterUnits[parameter].value = value.parameterValues[parameter].outputUnits?.[0]
            else if(value.parameterValues[parameter].outputUnits && parameterValue.SubConfig)
                parameterValue.SubConfig.outputUnits = value.parameterValues[parameter].outputUnits
        }
        this.calculateFormula()
        this.#refreshReference()
    }

    get saveValue() {
        let saveValue = super.saveValue ?? {}
        
        saveValue.parameterValues = {}
        saveValue.parameterUnits = {}
        for(let parameter in this.parameterValues) {
            saveValue.parameterValues[parameter] = this.parameterValues[parameter]?.saveValue
            saveValue.parameterUnits[parameter] = this.parameterUnits[parameter]?.value
        }

        return saveValue
    }
    set saveValue(saveValue) {
        saveValue ??= {}
        super.saveValue = saveValue
    
        Object.keys(this.parameterValues).filter(p => saveValue.parameterValues[p] == undefined).forEach(p => { delete this.parameterValues[p] })

        for(let parameter in saveValue.parameterValues) {
            let parameterValue = this.parameterValues[parameter] ??= new CalculationOrVariableSelection({
                label: parameter,
                calculations: this.calculations,
                outputTypes: [ `bool|float|enum` ],
                displayUnits: this.outputUnits,
            })
            parameterValue.style.display = `inline`
            parameterValue.addEventListener(`change`, this.#refreshReference)

            parameterValue.saveValue = saveValue.parameterValues[parameter]
            if(saveValue.parameterUnits?.[parameter] != undefined) {
                if(this.parameterUnits[parameter])
                    this.parameterUnits[parameter].value = saveValue.parameterUnits[parameter]
                else if(parameterValue.SubConfig)
                    parameterValue.SubConfig.outputUnits = [ saveValue.parameterUnits[parameter] ]
            }
            parameterValue.saveValue = saveValue.parameterValues[parameter]
        }
        this.calculateFormula()
        this.#refreshReference()
    }

    constructor(prop) {
        super()
        this.parameterElements.class = `configContainer`
        this.parameterElements.style.display = `block`
        this.parameterElements.style.minHeight = `200px`
        this.parameterValueElements.hidden = true
        this.formula.addEventListener(`change`, () => {
            this.calculateFormula();
        })
        this.Setup(prop)
    }
    
    Setup(prop) {
        super.Setup(prop)
        this.editFormula.content.innerHTML = ``
        this.editFormula.content.append(this.querySelector(`[data-element="editFormulaContent"]`))
    }

    connectedCallback() {
        this.#registerVariable()
    }

    disconnectedCallback() {
        VariableRegister.UnRegisterVariable(this.reference)
    }

    #refreshReference = () => {
        let reference = { ...this.#baseReference }

        reference.unit = this.outputUnits?.[0] ?? reference.unit
        if(reference.unit) {
            delete reference.type
        } else {
            delete reference.unit
            reference.type = this.outputTypes?.[0] ?? reference.type
        }

        if(!Calculation_Formula.operators.some(o => this.formula.value.indexOf(o) > -1)) {
            if(this.parameterValues[this.parameters[0]] != undefined)
                this.parameterValues[this.parameters[0]].reference = reference
        } else {
            const parameterReferences = this.parameters.flatMap(parameter => {
                const parameterValue = this.parameterValues[parameter]
                return parameterValue ? [{
                    parameterValue,
                    reference: { name: `${reference.name}_${parameterValue.label}` }
                }] : []
            })
            parameterReferences.forEach(({ parameterValue, reference }) => parameterValue.reference = reference)
        }

        if(objectTester(this.reference, reference)) return
        const previousReference = this.reference
        this.#reference = reference

        if(!this.isConnected) return
        this.#registerVariable(reference, previousReference)
    }

    #registerVariable(reference = this.reference, previousReference = undefined) {
        if(!Calculation_Formula.operators.some(o => this.formula.value.indexOf(o) > -1)) {
            VariableRegister.UnRegisterVariable(previousReference)
        } else {
            VariableRegister.RegisterVariable(reference, previousReference)
        }
    }

    #baseReference = undefined
    #reference = undefined
    get reference() { return this.#reference }
    set reference(reference) {
        if(objectTester(reference, this.#baseReference)) return
        this.#baseReference = reference
        this.#refreshReference()
    }
}
GenericConfigs.push(Calculation_Formula)
customElements.define(`calculation-formula`, Calculation_Formula, { extends: `span` })
