import { objectTester } from "../JavascriptUI/UIUtils"
import UISelection from "../JavascriptUI/UISelection"
import UIDialog from "../JavascriptUI/UIDialog"
import UIEnumEditor from "./UIEnumEditor"

import { Measurements, GetUnitFromName, measurementFor } from "../units.js"
export { Measurements, GetUnitFromName }

export function GetDefaultMinMaxStepRedlineFromUnit(unit) {
    switch(unit){
        case `%`:           return { min: 0,      max: 100,       step: 10,       lowRedline: undefined,    highRedline: undefined }
        case `[0.0-1.0]`:   return { min: 0,      max: 1,         step: 0.1,      lowRedline: undefined,    highRedline: undefined }
        case `RPM`:         return { min: 0,      max: 8000,      step: 1000,     lowRedline: undefined,    highRedline: 6500      }
        case `Bar`:         return { min: 0.2,    max: 3,         step: 0.2,      lowRedline: 0.25,         highRedline: undefined }
        case `kPa`:         return { min: 20,     max: 300,       step: 20,       lowRedline: 25,           highRedline: undefined }
        case `V`:           return { min: 0,      max: 5,         step: 1,        lowRedline: undefined,    highRedline: undefined }
        case `mV`:          return { min: 0,      max: 5000,      step: 1000,     lowRedline: undefined,    highRedline: undefined }
    }
}

export function GetMeasurementNameFromUnitName(unit) {
    if (Array.isArray(unit)) return unit.map(GetMeasurementNameFromUnitName)
    const measurement = measurementFor(unit)
    return measurement === 'None' && EnumRegister?.isEnum(unit) ? unit : measurement
}

export function ConvertValueFromUnitToUnit(value, fromUnit, toUnit) {
    let fromMeasurement = GetMeasurementNameFromUnitName(fromUnit)
    fromUnit = GetUnitFromName(fromUnit)
    let toMeasurement = GetMeasurementNameFromUnitName(toUnit)
    toUnit = GetUnitFromName(toUnit)
    if(value == undefined || fromUnit == undefined || toUnit == undefined || fromMeasurement !== toMeasurement || fromUnit === toUnit)
        return value
    if(Array.isArray(value))
        return value.map(x => x == undefined? x : (x - fromUnit.SIOffset) / fromUnit.SIMultiplier * toUnit.SIMultiplier + toUnit.SIOffset)
    return (value - fromUnit.SIOffset) / fromUnit.SIMultiplier * toUnit.SIMultiplier + toUnit.SIOffset
}

function GetDefaultUnitFromMeasurement(measurement) {
    if(Array.isArray(measurement)) measurement = measurement[0]
    // For an enum measurement the enum name itself is the sole "unit" value
    if(EnumRegister?.isEnum(measurement)) return measurement
    return Measurements[measurement]?.[0]?.name
}

export default class UIUnit extends UISelection {
    static allMeasurementOptions = Object.keys(Measurements).map(measurement => { 
        if(Measurements[measurement].length === 0 || (Measurements[measurement].length === 1 && Measurements[measurement][0].name === ``))
            return { name: measurement, value: `` }
        if(Measurements[measurement].length === 1)
            return { selectedName: Measurements[measurement][0].name, name: `${measurement} [${Measurements[measurement][0].name}]`, value: Measurements[measurement][0].name }

        return { group: measurement, options: Measurements[measurement]?.map(unit => { return { selectedName: unit.name, name: `${unit.name}`, value: unit.name } }) } 
    })

    /** Dynamically generated option entries for all registered user enum types.
     *  Grouped under a single "User Defined" group, always ending with a "+ New" option. */
    static get enumOptions() {
        const enumEntries = EnumRegister?.names?.map(name => ({ name, value: name })) ?? []
        return [{ group: `User Defined`, options: [...enumEntries, { name: `+ New`, value: `__new_enum__` }] }]
    }

    static enumDialog = null
    static enumEditor = null
    static openEnumEditorDialog(addNew = false) {
        if (!UIUnit.enumDialog) {
            const dialog = new UIDialog({ title: `User Defined Enums` })
            UIUnit.enumEditor = new UIEnumEditor()
            dialog.content.appendChild(UIUnit.enumEditor)
            UIUnit.enumDialog = dialog
        }
        UIUnit.enumDialog.show()
        if (addNew) UIUnit.enumEditor.addNewEnum()
    }

    _hidden = false
    get hidden() { return this._hidden }
    set hidden(hidden) {
        this._hidden = hidden
        if(hidden || this.options.length === 0) super.hidden = true
        else super.hidden = false
    }

    get value() { return super.value }
    set value(value) {
        if(!this.options || this.options.length === 0) this.options = [...UIUnit.allMeasurementOptions, ...UIUnit.enumOptions]
        if(value !== `__new_enum__`) this._previousValue = super.value
        super.value = value
    }

    _measurement
    get measurement() { return Array.isArray(this._measurement)? this._measurement.find(x => x === GetMeasurementNameFromUnitName(this.value)) : this._measurement }
    set measurement(measurement){
        if(objectTester(this._measurement, measurement)) return
        this._measurement = measurement
        this.refreshOptions()
        this.dispatchEvent(new Event(`change`, { bubbles: true }))
    }

    refreshOptions() {
        let measurement = this._measurement
        if(!measurement) {
            this.options = [...UIUnit.allMeasurementOptions, ...UIUnit.enumOptions]
        } else {
            // ── User-defined enum: the enum name is measurement and sole value ──\
            if(!Array.isArray(measurement) && EnumRegister?.isEnum(measurement)) {
                this.default = measurement
                this.options = [{ name: measurement, value: measurement }]
                if(this.selectedOption == undefined)
                    this.value = this.default
            } else {
                // ── Physical unit measurement ───────────────────────────────────
                if(GetMeasurementNameFromUnitName(this.default) !== measurement)
                    this.default = GetDefaultUnitFromMeasurement(measurement)
                if(!Array.isArray(measurement))
                    measurement = [measurement]
                measurement = measurement.filter((value, index, array) => { return array.indexOf(value) === index });
                if(measurement.length > 1)
                    this.options = UIUnit.allMeasurementOptions.filter(x => measurement.indexOf(x.group) !== -1 || measurement.some(y=>x.name?.indexOf(y) === 0))
                        .map(x=> x.group? { group: x.group, options: x.options.map(y=> { return { ...y, selectedName: undefined} } ) } : { ...x, selectedName: x.value === ``? x.selectedName : x.value } )
                else
                    this.options = Measurements[measurement[0]]?.map(unit => { return { name: unit.name, value: unit.name } })
                if(this.selectedOption == undefined)
                    this.value = this.default
            }
        }
        if(this.value == undefined || this.value === `` || this.value === null) this.value = this.default
        if(this.options.length === 0) super.hidden = true
        else if(!this.hidden) super.hidden = false
    }

    get saveValue() {
        if(this.value === this.default) return
        return super.saveValue
    }
    set saveValue(saveValue) {
        if(saveValue == undefined) return
        super.saveValue = saveValue
    }

    constructor(prop) {
        prop ??= {}
        prop.options ??= [...UIUnit.allMeasurementOptions, ...UIUnit.enumOptions]
        super(prop)
        if(prop?.measurement || prop?.value) this.default = this.value
        this.class = `ui unit`
        this.selectHidden = true
        EnumRegister?.addEventListener(`change`, () => {
            this.refreshOptions()
        })
        this.addEventListener(`change`, (e) => {
            if(this.value === `__new_enum__`) {
                const previous = this._previousValue
                this.value = previous
                UIUnit.openEnumEditorDialog(true)
            } else {
                this._previousValue = this.value
            }
        })
    }
}
customElements.define(`ui-unit`, UIUnit, { extends: `div` })