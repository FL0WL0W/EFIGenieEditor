import EngineCylinders from "./EngineCylinders"
import CalculationOrVariableSelection from "../Calculation/CalculationOrVariableSelection"
import GenericCalculation from "../Calculation/GenericCalculation"
import ConfigContainer from "./ConfigContainer"
import ConfigList from "./ConfigList"
import { CylinderAirTemperatureConfigs, ManifoldAbsolutePressureConfigs, MassAirFlowConfigs, VolumetricEfficiencyConfigs, ThrottlePositionConfigs } from "./TopConfigs"
import CylinderAirmassConfigs from "../CylinderAirmass/CylinderAirmassConfigs"
import CamSensors, { positionSensor } from "./CamSensors"
import { missingRequirements } from "../CylinderAirmass/requirements"
import EngineSensorInput from "./EngineSensorInput"

class EngineSensors extends ConfigContainer
{
    static template = `
        <div data-element="CrankPosition"></div>
        <div data-element="CamPosition"></div>
        <div data-element="AdditionalCams"></div>
        <div data-element="CylinderAirTemperature"></div>
        <div data-element="ManifoldAbsolutePressure"></div>
        <div data-element="MassAirFlow"></div>
        <div data-element="ThrottlePosition"></div>`

    CrankPosition = positionSensor(`Crank Position`)
    CamPosition = positionSensor(`Cam Position`)
    AdditionalCams = new CamSensors(this.CamPosition)
    CylinderAirTemperature = new EngineSensorInput({
        calculations:   CylinderAirTemperatureConfigs,
        label:          `Cylinder Air Temperature`,
        outputUnits:    [ `°C` ],
    })
    ManifoldAbsolutePressure = new EngineSensorInput({
        calculations:   ManifoldAbsolutePressureConfigs,
        label:          `Manifold Absolute Pressure`,
        outputUnits:    [ `Bar` ],
    })
    MassAirFlow = new EngineSensorInput({
        calculations:   MassAirFlowConfigs,
        label:          `Mass Air Flow`,
        outputUnits:    [ `g/s` ],
    })
    ThrottlePosition = new EngineSensorInput({
        calculations:   ThrottlePositionConfigs,
        label:          `Throttle Position`,
        outputUnits:    [ `[0.0-1.0]` ],
        displayUnits:   [ `%` ],
    })
    constructor(prop) {
        super()
        this.label = `Engine Sensor`
        this.Setup(prop)
    }
    get saveValue() {
        const value = super.saveValue
        const throttle = value.ThrottlePosition?.calculationValues?.Calculation_Static
        if (throttle) throttle.unit = this.ThrottlePosition.outputUnits[0]
        return value
    }
    set saveValue(value) {
        // The same controls are reused when opening another tune. An empty sensor means None.
        for (const [key, sensor] of Object.entries(this)) {
            if (sensor instanceof EngineSensorInput && !value?.[key]?.selection)
                sensor.selection.value = undefined
        }
        super.saveValue = { AdditionalCams: [], ...value }
    }

    get value() {
        let value = super.value
        value.CrankPriority = 1
        return value;
    }
    set value(value) { super.value = { AdditionalCams: [], ...value } }

    #reference = undefined
    get reference() { return this.#reference }
    set reference(reference) {
        this.#reference = reference
        this.CrankPosition.reference = { ...reference, name: reference?.name? `${reference.name}.Crank Position` : `Crank Position` }
        this.CamPosition.reference = { ...reference, name: reference?.name? `${reference.name}.Cam Position` : `Cam Position` }
        this.ManifoldAbsolutePressure.reference = { ...reference, name: reference?.name? `${reference.name}.Manifold Absolute Pressure` : `Manifold Absolute Pressure` }
        this.MassAirFlow.reference = { ...reference, name: reference?.name? `${reference.name}.Mass Air Flow` : `Mass Air Flow` }
        this.ThrottlePosition.reference = { ...reference, name: reference?.name? `${reference.name}.Throttle Position` : `Throttle Position` }
        this.CylinderAirTemperature.reference = { ...reference, name: reference?.name? `${reference.name}.Cylinder Air Temperature` : `Cylinder Air Temperature` }
    }
}
customElements.define(`top-engine-sensors`, EngineSensors, { extends: `span` })

class AirMassSelection extends CalculationOrVariableSelection {
    get options() { return super.options }
    set options(options) {
        const check = option => {
            if (option.group) return { ...option, options: option.options.map(check) }
            const missing = this.missing?.(option.value) ?? []
            if (!missing.length) return option
            return { ...option, disabled: true, name: `${option.name} (needs ${missing.join(`, `)})` }
        }
        super.options = options.map(check)
    }
}
customElements.define(`air-mass-selection`, AirMassSelection, { extends: `span` })

class EngineCalculations extends ConfigContainer
{
    static template = `<div data-element="CylinderAirmass"></div><div data-element="VolumetricEfficiency"></div>`

    CylinderAirmass = new AirMassSelection({
        calculations:   CylinderAirmassConfigs,
        label:          `Cylinder Air Mass`,
        selectName:     `No Calculation`,
        outputUnits:    [ `g` ],
        value:          { selection: `CylinderAirmass_SpeedDensity` }
    })
    VolumetricEfficiency = new CalculationOrVariableSelection({
        calculations:   VolumetricEfficiencyConfigs,
        label:          `Volumetric Efficiency`,
        outputUnits:    [ `[0.0-1.0]` ],
        displayUnits:   [ `%` ]
    })
    constructor(sensors) {
        super()
        this.label = `Engine Calculations`
        this.Setup()
        const air = this.CylinderAirmass
        air.missing = method => missingRequirements(method, key => (sensors[key] ?? this[key]).selection.value)
        sensors.addEventListener(`change`, air.RefreshOptions)
        this.VolumetricEfficiency.selection.addEventListener(`change`, air.RefreshOptions)
        air.RefreshOptions()
    }

    #reference = undefined
    get reference() { return this.#reference }
    set reference(reference) {
        this.#reference = reference
        this.CylinderAirmass.reference = { ...reference, name: reference?.name? `${reference.name}.Cylinder Air Mass` : `Cylinder Air Mass` }
        this.VolumetricEfficiency.reference = { ...reference, name: reference?.name? `${reference.name}.Volumetric Efficiency` : `Volumetric Efficiency` }
    }
}
customElements.define(`top-engine-calculations`, EngineCalculations, { extends: `span` })
export default class Engine extends ConfigList {
    constructor(prop) {
        const cylinders = new EngineCylinders()
        const sensors = new EngineSensors()
        prop = { ...prop,
            staticItems: [
                { name: `Cylinders`, item: cylinders},
                { name: `EngineSensors`, item: sensors},
                { name: `EngineCalculations`, item: new EngineCalculations(sensors)},
            ],
            itemConstructor: GenericCalculation
        }
        super(prop)
        this.cylinders = cylinders
    }

    static engineSpeedReference = { name: `EngineParameters.Engine Speed`, unit: `RPM` }
    disconnectedCallback() {
        VariableRegister.UnRegisterVariable(Engine.engineSpeedReference)
    }
    connectedCallback() {
        VariableRegister.RegisterVariable(Engine.engineSpeedReference)
    }
}
customElements.define(`top-engine`, Engine, { extends: `div` })