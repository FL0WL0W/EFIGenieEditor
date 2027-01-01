import Input_Analog from "../Input/Input_Analog"
import RawInputConfigs from "../Input/RawInputConfigs"
import MAPConfigs from "../MAP/MAPConfigs"
import TPSConfigs from "../TPS/TPSConfigs"
import Calculation_Static from "../Calculation/Calculation_Static"
import Calculation_StaticBoolean from "../Calculation/Calculation_StaticBoolean"
import Calculation_LookupTable from "../Calculation/Calculation_LookupTable"
import Calculation_2AxisTable from "../Calculation/Calculation_2AxisTable"
import Calculation_Formula from "../Calculation/Calculation_Formula"

export let AFRConfigs = []
AFRConfigs.push(Calculation_Static)
AFRConfigs.push(Calculation_LookupTable)
AFRConfigs.push(Calculation_2AxisTable)
AFRConfigs.push(Calculation_Formula)

export let InjectorEnableConfigs = []
InjectorEnableConfigs.push(Calculation_Static)
InjectorEnableConfigs.push(Calculation_StaticBoolean)
InjectorEnableConfigs.push(Calculation_Formula)

export let IgnitionEnableConfigs = []
IgnitionEnableConfigs.push(Calculation_Static)
IgnitionEnableConfigs.push(Calculation_StaticBoolean)
IgnitionEnableConfigs.push(Calculation_Formula)

export let IgnitionAdvanceConfigs = []
IgnitionAdvanceConfigs.push(Calculation_Static)
IgnitionAdvanceConfigs.push(Calculation_LookupTable)
IgnitionAdvanceConfigs.push(Calculation_2AxisTable)
IgnitionAdvanceConfigs.push(Calculation_Formula)

export let IgnitionDwellConfigs = []
IgnitionDwellConfigs.push(Calculation_Static)
IgnitionDwellConfigs.push(Calculation_LookupTable)
IgnitionDwellConfigs.push(Calculation_2AxisTable)
IgnitionDwellConfigs.push(Calculation_Formula)

const customSensorConfigs = { group: `Custom Input`, calculations: [Calculation_Static, Calculation_Formula] }
const genericSensorConfigs = [
    { group: `Generic Pin Input`, calculations: RawInputConfigs },
    customSensorConfigs
]

export const CylinderAirTemperatureConfigs = genericSensorConfigs
export const MassAirFlowConfigs = [
    { group: `Generic Pin Input`, calculations: [Input_Analog] },
    customSensorConfigs
]
export const ManifoldAbsolutePressureConfigs = [
    { group: `MAP Sensors`, calculations: MAPConfigs },
    ...genericSensorConfigs
]
export const ThrottlePositionConfigs = [
    { group: `TPS Sensors`, calculations: TPSConfigs },
    ...genericSensorConfigs
]

export let VolumetricEfficiencyConfigs = []
VolumetricEfficiencyConfigs.push(Calculation_Static)
VolumetricEfficiencyConfigs.push(Calculation_LookupTable)
VolumetricEfficiencyConfigs.push(Calculation_2AxisTable)
VolumetricEfficiencyConfigs.push(Calculation_Formula)
