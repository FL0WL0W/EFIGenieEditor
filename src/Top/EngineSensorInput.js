import CalculationOrVariableSelection from "../Calculation/CalculationOrVariableSelection"
import Calculation_LookupTable from "../Calculation/Calculation_LookupTable"
import Calculation_Polynomial from "../Calculation/Calculation_Polynomial"
import RawInputConfigs from "../Input/RawInputConfigs"
import { GetMeasurementNameFromUnitName } from "../UI/UIUnit"
import { defaultFilter, defaultNoVariables } from "../VariableRegistry"

function sensorFilter(...args) {
    const matches = defaultFilter(...args)
    return option => RawInputConfigs.includes(option) ? !!option.outputUnits?.length : matches(option)
}

export default class EngineSensorInput extends CalculationOrVariableSelection {
    constructor(prop) {
        super({ selectionFilter: sensorFilter, ...prop })
        this.labelElement.classList.add(`pinselectname`)
    }

    SetupCalculation(calculation) {
        if (calculation.pin || calculation.analogInput)
            calculation.classList.add(`configContainer`, `engine-sensor-settings`)

        const source = calculation.constructor
        if (!RawInputConfigs.includes(source) || source.outputUnits[0] === this.outputUnits[0])
            return super.SetupCalculation(calculation)

        // Keep the calibration with the pin so changing source types preserves each curve.
        calculation.calibration = new CalculationOrVariableSelection({
            label: `Calibration`,
            calculations: [Calculation_LookupTable, Calculation_Polynomial],
            selectionFilter: defaultNoVariables,
            noParameterSelection: true,
            required: true,
            xLabel: GetMeasurementNameFromUnitName(source.outputUnits[0]),
            outputUnits: this.outputUnits,
            displayUnits: this.outputUnits
        })
        calculation.calibration.selection.value = `Calculation_LookupTable`
        calculation.calibration.inputUnits = source.outputUnits
        calculation.append(calculation.calibration)
    }
}
customElements.define(`engine-sensor-input`, EngineSensorInput, { extends: `span` })
