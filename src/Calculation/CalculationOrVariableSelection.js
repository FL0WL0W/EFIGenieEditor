import UITemplate from "../JavascriptUI/UITemplate"
import UIDisplayLiveUpdate from "../UI/UIDisplayLiveUpdate"
import UIParameterWithUnit from "../UI/UIParameterWithUnit"
import { GetMeasurementNameFromUnitName } from "../UI/UIUnit"
import { defaultFilter } from "../VariableRegistry"
import { objectTester } from "../JavascriptUI/UIUtils"
export default class CalculationOrVariableSelection extends UITemplate {
    static template = `<label><span data-element="labelElement"></span>:</label><div data-element="selection"></div><div data-element="liveUpdate"></div><span data-element="calculationContent"></span>`
    calculationContent = document.createElement(`span`)
    calculationValues = []
    calculationSaveValueCache = []

    get required() { return this.selection.selectDisabled }
    set required(required) { this.selection.selectHidden = this.selection.selectDisabled = required }

    get selectName() { return this.selection.selectName }
    set selectName(selectName) { this.selection.selectName = selectName}

    labelElement = document.createElement(`span`)
    get label() { return this.labelElement.textContent }
    set label(label) {
        if(this.label === label) return
        this.labelElement.textContent = label
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => { calculationValue.label = label })
    }

    _xLabel = `X`
    get xLabel() { return this._xLabel }
    set xLabel(xLabel) {
        if(this._xLabel === xLabel) return
        this._xLabel = xLabel
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => { calculationValue.xLabel = xLabel })
    }

    _yLabel = `Y`
    get yLabel() { return this._yLabel }
    set yLabel(yLabel) {
        if(this._yLabel === yLabel) return
        this._yLabel = yLabel
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => { calculationValue.yLabel = yLabel })
    }

    selectionFilter = defaultFilter

    get outputTypes() {
        return  this._outputUnits? undefined : (
                    this._outputTypes ??                 
                    this.GetSubConfigProperty(`outputTypes`) ?? 
                    (this.selection.value?.unit !== undefined || this.selection.value?.type == undefined? undefined : (
                        [ this.selection.value?.type ]
                    ))
                )
    }
    set outputTypes(outputTypes) {
        this._outputTypes = outputTypes
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => {
            if(`outputTypes` in calculationValue)
                calculationValue.outputTypes = outputTypes
        })
        this.RefreshOptions()
        this.#refreshReference()
    }

    get outputUnits() {
        return  this._outputUnits ?? 
                this.GetSubConfigProperty(`outputUnits`) ??      
                (this.selection.displayUnit != undefined? (
                    [ this.selection.displayUnit ]
                ) : undefined)
    }
    set outputUnits(outputUnits) {
        this._outputUnits = outputUnits
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => {
            if(`outputUnits` in calculationValue)
                calculationValue.outputUnits = outputUnits
        })
        this.RefreshOptions()
        this.#refreshReference()
    }

    get inputTypes() {
        return  this._inputUnits? undefined : (
                    this._inputTypes ??                 
                    this.GetSubConfigProperty(`inputTypes`)
                )
    }
    set inputTypes(inputTypes) {
        this._inputTypes = inputTypes
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => {
            if(`inputTypes` in calculationValue)
                calculationValue.inputTypes = inputTypes
        })
        this.RefreshOptions()
    }

    get inputUnits() {
        return  this._inputUnits ?? 
                this.GetSubConfigProperty(`inputUnits`)
    }
    set inputUnits(inputUnits) {
        this._inputUnits = inputUnits
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => {
            if(`inputUnits` in calculationValue)
                calculationValue.inputUnits = inputUnits
        })
        this.RefreshOptions()
    }

    get options() { return this.selection.options }    
    set options(options) {
        this.selection.options = options
    }

    selection = new UIParameterWithUnit({ selectDisabled: false, selectName: `None` })
    constructor(prop) {
        super()
        prop ??= {}
        this.liveUpdate = new UIDisplayLiveUpdate({
            valueUnit: prop.outputUnits?.[0],
            displayUnit: prop.displayUnits?.[0]
        })
        this.liveUpdate.style.float = `right`
        this.selection.addEventListener(`change`, () => {
            this.calculationContent.replaceChildren(this.SubConfig ?? ``)
            this.liveUpdate.measurement = GetMeasurementNameFromUnitName(this.outputUnits?.[0])
            if(this._outputUnits?.[0] == undefined)
                this.selection.unitHidden = false
            else
                this.selection.unitHidden = true
            this.#refreshReference()
        })
        this.style.display = `block`
        this.Setup(prop)
        this.RefreshOptions()
    }

    Setup(...args) {
        super.Setup(...args)
        this.RefreshOptions()
    }

    static SaveOnlyActive = false
    get saveValue() {
        let saveValue = super.saveValue ?? {}
        saveValue.calculationValues = {}

        if(CalculationOrVariableSelection.SaveOnlyActive) {
            let subConfigSaveValue = subConfig?.saveValue
            if(subConfigSaveValue != undefined) 
                saveValue.calculationValues[this.selection.value] = subConfigSaveValue
        } else {
            for(const className in this.calculationValues) {
                saveValue.calculationValues[className] = this.calculationValues[className].saveValue
            }
            for(const className in this.calculationSaveValueCache) {
                saveValue.calculationValues[className] = this.calculationSaveValueCache[className]
            }
        }
        if(Object.keys(saveValue.calculationValues).length < 1)
            delete saveValue.calculationValues

        if(typeof this.selection.value !== `string`)
            saveValue.displayUnit = this.selection.displayUnit

        return saveValue
    }

    set saveValue(saveValue) {
        saveValue ??= {}

        //legacy save files used an array of calculation values instead of an object with keys
        if(Array.isArray(saveValue.calculationValues)) {
            for (const i in saveValue.calculationValues) {
                const className = saveValue.calculationValues[i]?.className
                if(className == undefined)
                    continue

                if(this.calculationValues[className])
                    this.calculationValues[className].saveValue = saveValue.calculationValues[i]
                else
                    this.calculationSaveValueCache[className] = saveValue.calculationValues[i]
            }
        } else if (saveValue.calculationValues) {
            for(const className in saveValue.calculationValues) {
                if(this.calculationValues[className])
                    this.calculationValues[className].saveValue = saveValue.calculationValues[className]
                else
                    this.calculationSaveValueCache[className] = saveValue.calculationValues[className]
            }
        }

        super.saveValue = saveValue

        this.selection.displayUnit = saveValue.displayUnit
    }

    get value() {
        const subConfig = this.SubConfig
        return {
            ...super.value,
            ...(this.outputTypes !== undefined && this.outputTypes?.length > 0) && {outputTypes: this.outputTypes },
            ...(this.outputUnits !== undefined && this.outputUnits?.length > 0) && {outputUnits: this.outputUnits },
            ...(this.inputTypes !== undefined && this.inputTypes?.length > 0) && {inputTypes: this.inputTypes },
            ...(this.inputUnits !== undefined && this.inputUnits?.length > 0) && {inputUnits: this.inputUnits },
            ...(subConfig != undefined) && {calculation: subConfig.value}
        }
    }

    set value(value) {
        this.selection.value = value?.selection
        const subConfig = this.SubConfig
        if(subConfig)
            subConfig.value = value?.calculation
        this.selection.displayUnit = value?.outputUnits?.[0]
    }

    RefreshOptions = () => {
        const outputReferenceName = this.reference?.name
        const filterSelfReference = options => options?.flatMap(option => {
            if(option.group) {
                const filteredOptions = filterSelfReference(option.options ?? [])
                return filteredOptions.length > 0? [{ ...option, options: filteredOptions }] : []
            }
            const optionValueName = option.value?.name
            return optionValueName !== undefined && outputReferenceName !== undefined && optionValueName === outputReferenceName ? [] : [option]
        })
        const options = filterSelfReference(VariableRegister.GetSelections(
            this.calculations,
            this.selectionFilter(this._outputUnits, this._outputTypes, this._inputTypes, this._inputUnits)
        ))
        this.options = options
    }

    #refreshReference = () => {
        if(this.#baseReference?.name == undefined) return
        if(this.selection.value == undefined) {
            if (this.isConnected) VariableRegister.UnRegisterVariable(this.reference)
            this.liveUpdate.reference = this.#reference = undefined
            this.liveUpdate.superHidden = true
            return
        }
        let reference = { ...this.#baseReference, unit: this.outputUnits?.[0] ?? this.#baseReference.unit }

        if(reference.unit) {
            if(reference.type !== `enum`)
                delete reference.type
        } else {
            delete reference.unit
            reference.type = this.outputTypes?.[0] ?? reference.type
        }

        const subConfig = this.SubConfig
        Object.keys(this.calculationValues).map(x=>this.calculationValues[x]).forEach(calculationValue => { calculationValue.reference = reference })
        if(subConfig == undefined) reference = { ...this.selection.value, name: reference.name, id: this.selection.value.name }
        
        if(objectTester(this.reference, reference)) return
        this.RefreshOptions()

        const previousReference = this.reference
        this.liveUpdate.reference = this.#reference = reference

        if(!this.isConnected) return
        this.#registerVariable(reference, previousReference)
    }

    #registerVariable(reference = this.reference, previousReference = undefined) {
        const subConfig = this.SubConfig
        if(subConfig != undefined) {
            const o = (this.GetSubConfigProperty(`outputUnits`) ?? this.GetSubConfigProperty(`outputTypes`))
            const hasOutput = o != undefined && o.length > 0
            if (hasOutput)
                VariableRegister.RegisterVariable(reference, previousReference)
            else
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

    connectedCallback() {
        VariableRegister.addEventListener(`change`, this.RefreshOptions)
        this.#registerVariable()
    }

    disconnectedCallback() {
        VariableRegister.removeEventListener(`change`, this.RefreshOptions)
        VariableRegister.UnRegisterVariable(this.reference)
    }

    get SubConfig() {
        if (typeof this.selection.value !== `string` || !this.calculations) return undefined
        if (this.calculationValues[this.selection.value])
            return this.calculationValues[this.selection.value]

        //create if it does not exist
        let calculationGroups = this.calculations
        if(!this.calculations[0]?.group && !this.calculations[0]?.calculations)
            calculationGroups = [{ group: `Calculations`, calculations: this.calculations }]
        for(const c in calculationGroups) {
            const calculations = calculationGroups[c].calculations
    
            for (const i in calculations) {
                if (calculations[i] == undefined || calculations[i].name !== this.selection.value)
                    continue

                this.calculationValues[this.selection.value] = new calculations[i]()
                this.SetupCalculation(this.calculationValues[this.selection.value])
                if(this.calculationSaveValueCache[this.selection.value] != undefined)
                    this.calculationValues[this.selection.value].saveValue = this.calculationSaveValueCache[this.selection.value]
                delete this.calculationSaveValueCache[this.selection.value]
                this.calculationValues[this.selection.value].addEventListener(`change`, this.#refreshReference)
                this.#refreshReference()
                return this.calculationValues[this.selection.value]
            }
        }
    }

    SetupCalculation(calculation) {
        calculation.Setup({
            noParameterSelection: this.noParameterSelection,
            label: this.label,
            xLabel: this.xLabel,
            yLabel: this.yLabel,
            ...(this._outputUnits && { outputUnits: this._outputUnits }),
            displayUnits: this.displayUnits,
            calculations: this.calculations
        })
    }

    GetSubConfigProperty(prop) {
        const cl = this.SubConfig
        return cl?.[prop] ?? cl?.constructor?.[prop]
    }
}
customElements.define(`calculation-orvariableselection`, CalculationOrVariableSelection, { extends: `span` })
