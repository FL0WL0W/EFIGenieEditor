function PerSecond(units)
{
    return units.map(value => { return { name: value.name + (value.name.substring(value.name.length-2) == `/s`? `²` : `/s`), SIMultiplier: value.SIMultiplier, SIOffset: value.SIOffset } } )
}

let BlankUnits = [ { name: ``, SIMultiplier: 1, SIOffset: 0} ]
let PercentUnits = [ { name: `%`, SIMultiplier: 100, SIOffset: 0 }, { name: `[0.0-1.0]`, SIMultiplier: 1, SIOffset: 0} ]
let PercentageAccelerationUnits = PerSecond(PercentUnits)// [ { name: `(0.0-1.0)/s`, SIMultiplier: 1, SIOffset: 0}, { name: `%/s`, SIMultiplier: 100, SIOffset: 0 } ]
let TimeUnits = [ { name: `s`, SIMultiplier: 1, SIOffset: 0 }, { name: `ms`, SIMultiplier: 1000, SIOffset: 0 }, { name: `us`, SIMultiplier: 1000000, SIOffset: 0 }, { name: `ns`, SIMultiplier: 1000000000, SIOffset: 0 } ]
let FrequencyUnits = [ { name: `Hz`, SIMultiplier: 1, SIOffset: 0 }, { name: `KHz`, SIMultiplier: 0.001, SIOffset: 0 }, { name: `MHz`, SIMultiplier: 0.000001, SIOffset: 0 } ]
let AngleUnits = [ { name: `°`, SIMultiplier: 1, SIOffset: 0 } ]
let VoltageUnits = [ { name: `V`, SIMultiplier: 1, SIOffset: 0 }, { name: `mV`, SIMultiplier: 1000, SIOffset: 0 } ]
let PressureUnits = [ { name: `Bar`, SIMultiplier: 1, SIOffset: 0 }, { name: `kPa`, SIMultiplier: 100, SIOffset: 0 }, { name: `PSI`, SIMultiplier: 14.5038, SIOffset: 0 } ]
let AngularSpeedUnits = [ { name: `RPM`, SIMultiplier: 1, SIOffset: 0 }, { name: `°/s`, SIMultiplier: 6, SIOffset: 0 } ]
let SpeedUnits = [ { name: `KPH`, SIMultiplier: 3.6, SIOffset: 0 }, { name: `MPH`, SIMultiplier: 2.23694, SIOffset: 0 }, { name: `m/s`, SIMultiplier: 1, SIOffset: 0 } ]
let SpeedAccelerationUnits = PerSecond(SpeedUnits)
let TemperatureUnits = [ { name: `°C`, SIMultiplier: 1, SIOffset: 0 }, { name: `°F`, SIMultiplier: 1.8, SIOffset: 32 } ]
let GasConstantUnits = [ { name: `J/kg K`, SIMultiplier: 1, SIOffset: 0 }, { name: `kJ/kg K`, SIMultiplier: 0.1, SIOffset: 0 } ]
let MassUnits = [ { name: `g`, SIMultiplier: 1, SIOffset: 0 }, { name: `mg`, SIMultiplier: 1000, SIOffset: 0 }, { name: `kg`, SIMultiplier: 0.001, SIOffset: 0 } ]
let Ratio = [ { name: `:1`, SIMultiplier: 1, SIOffset: 0 } ]
let CycleUnits = [ { name: `Cycles`, SIMultiplier: 1, SIOffset: 0 } ]
let LambdaUnits = [ { name: `λ`, SIMultiplier: 1, SIOffset: 0 } ]
let VolumeUnits = [ { name: `L`, SIMultiplier: 1, SIOffset: 0 }, { name: `mL`, SIMultiplier: 1000, SIOffset: 0 }, { name: `μL`, SIMultiplier: 1000000, SIOffset: 0 } ]
let VolumeFlowUnits = [ { name: `L/s`, SIMultiplier: 1, SIOffset: 0 }, { name: `mL/s`, SIMultiplier: 1000, SIOffset: 0 }, { name: `μL/s`, SIMultiplier: 1000000, SIOffset: 0 } ]
let MassFlowUnits = [ { name: `g/s`, SIMultiplier: 1, SIOffset: 0 }, { name: `g/min`, SIMultiplier: 60, SIOffset: 0 } ]
let ResistanceUnits = [ { name: `Ω`, SIMultiplier: 1, SIOffset: 0 }, { name: `kΩ`, SIMultiplier: 0.001, SIOffset: 0 } ]
let TorqueUnits = [ { name: `Nm`, SIMultiplier: 1, SIOffset: 0 }, { name: `lb-ft`, SIMultiplier: 0.737562, SIOffset: 0 } ]

export let Measurements = {
    'No Unit': BlankUnits,
    Voltage: VoltageUnits,
    Temperature: TemperatureUnits,
    Pressure: PressureUnits,
    Mass: MassUnits,
    MassFlow: MassFlowUnits,
    Volume: VolumeUnits,
    VolumeFlow: VolumeFlowUnits,
    Speed: SpeedUnits,
    Acceleration: SpeedAccelerationUnits,
    Time: TimeUnits,
    Frequency: FrequencyUnits,
    Percentage: PercentUnits,
    PercentageAcceleration: PercentageAccelerationUnits,
    Lambda: LambdaUnits,
    Angle: AngleUnits,
    AngularSpeed: AngularSpeedUnits,
    Ratio: Ratio,
    Resistance: ResistanceUnits,
    TorqueUnits: TorqueUnits,
}

export function GetUnitFromName(unitName) { return unitName == undefined? undefined :
    Measurements[measurementFor(unitName)]?.find(u => u.name === unitName) ??
    Measurements[measurementFor(unitName)]?.find(u => u.name === `°${unitName}`) ??
    BlankUnits[0] }

export function measurementFor(unit){
    if(Array.isArray(unit))
        return unit.map(x => measurementFor(x))
    for(let measurementName in Measurements) {
        for(let measurementIndex in Measurements[measurementName]) {
            if(unit === Measurements[measurementName][measurementIndex].name)
                return measurementName
        }
    }
    for(let measurementName in Measurements) {
        for(let measurementIndex in Measurements[measurementName]) {
            if(`°${unit}` === Measurements[measurementName][measurementIndex].name)
                return measurementName
        }
    }
    return 'None'
}
