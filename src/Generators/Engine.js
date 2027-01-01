import { operation } from '../IR/builder.js'
import { missingRequirements } from '../CylinderAirmass/requirements.js'
import { calculate, generateInput } from './Calculations.js'

const airSensors = [
    ['ManifoldAbsolutePressure', 'Manifold Absolute Pressure', 'Bar'],
    ['MassAirFlow', 'Mass Air Flow', 'g/s']
]

function reluctor(builder, sensor, name, tick) {
    const position = builder.variable(name, { type: 'ReluctorResult' })
    if (!sensor?.selection) return position
    const config = sensor.calculation
    const record = calculate(builder, { selection: 'Input_DigitalRecord', calculation: config }, name)
    const inputs = [record, tick]
    switch (sensor.selection) {
        case 'Reluctor_GM24x':
            return builder.emit('ReluctorGM24x', {}, inputs, [position])
        case 'Reluctor_Universal1x':
            return builder.emit('ReluctorUniversal1x', {
                Mode: config.mode, First: config.mode === 2 ? config.fallingPosition : config.risingPosition,
                Second: config.mode === 0 ? config.fallingPosition : undefined
            }, inputs, [position])
        case 'Reluctor_UniversalMissingTeeth':
            return builder.emit('ReluctorUniversalMissingTeeth', {
                FirstToothPosition: config.firstToothPosition, ToothWidth: config.toothWidth,
                NumberOfTeeth: config.numberOfTeeth, NumberOfTeethMissing: config.numberOfTeethMissing
            }, inputs, [position])
        default:
            throw new Error('Unsupported reluctor ' + sensor.selection)
    }
}

function positionSensors(builder, sensors, { tick, position, synced, sequential, speed }) {
    const crank = reluctor(builder, sensors.CrankPosition, 'EngineParameters.Crank Position', tick)
    const cam = reluctor(builder, sensors.CamPosition, 'EngineParameters.Cam Position', tick)
    const pins = new Set([sensors.CrankPosition?.calculation?.pin, sensors.CamPosition?.calculation?.pin])
    const ids = new Set()
    for (const extra of sensors.AdditionalCams ?? []) {
        if (!extra.selection) continue
        const pin = extra.calculation?.pin
        if (!Number.isInteger(extra.Id) || extra.Id < 2 || ids.has(extra.Id))
            throw new Error('Invalid cam sensor number ' + extra.Id)
        if (pin == null || pin === 0xffff || pins.has(pin))
            throw new Error(`Cam Position ${extra.Id} needs a separate input pin`)
        pins.add(pin)
        ids.add(extra.Id)
        reluctor(builder, extra, 'EngineParameters.Cam Position ' + extra.Id, tick)
    }
    builder.emit('EnginePosition', { CrankPriority: !!sensors.CrankPriority }, [crank, cam], [position])
    builder.emit('EngineParameters', {}, [position], [speed, sequential, synced])
}

function sensor(builder, item, label, unit, snapshot = false) {
    const name = 'EngineParameters.' + label
    const calibration = item?.calculation?.calibration
    if (!calibration) return calculate(builder, item, name, { unit, snapshot })
    const rawConfig = { ...item, outputUnits: calibration.inputUnits }
    return generateInput(builder, { rawConfig, translationConfig: calibration }, name, unit)
}

function sampleAir(builder, sensors, sampledInputs, cylinders, position) {
    const scheduled = []
    for (const [key, label, unit] of airSensors) {
        const item = sensors[key]
        if (!item?.selection) continue
        if (item.selection === 'Calculation_Static') sensor(builder, item, label, unit)
        else scheduled.push({ item, label, unit })
    }
    if (!scheduled.length) return

    const angles = new Set()
    for (const { TDC } of cylinders?.Rows ?? []) {
        if (!Number.isFinite(TDC)) throw new RangeError('Invalid cylinder TDC for air sampling')
        const angle = Math.fround((TDC % 720 + 720) % 720)
        angles.add(angle === 720 ? 0 : angle)
    }
    if (!angles.size) throw new RangeError('Air sampling requires cylinder TDCs')
    const offset = builder.constant(builder.variable('AirSampleAngle', { unit: '°' }), -270)
    const delay = builder.constant(builder.variable('AirSampleDelay', { unit: 's' }), 0)
    const samples = builder.group(() => {
        for (const input of sampledInputs) generateInput(builder, input)
        for (const { item, label, unit } of scheduled) {
            // An input already acquired inside this group can be aliased directly.
            const acquired = sampledInputs.some(input => 'Inputs.' + input.name === item.selection.name)
            sensor(builder, item, label, unit, !acquired)
        }
    }, { isolated: true })
    builder.emit('EngineScheduleAngles', { AngularDeviation: 0, Angles: [...angles] }, [position, offset, delay], [], samples)
}

function airMass(builder, calculations, sensors, cylinders, speed, synced) {
    const { CylinderAirmass: air, VolumetricEfficiency } = calculations
    const ve = calculate(builder, VolumetricEfficiency, 'EngineParameters.Volumetric Efficiency', { unit: '[0.0-1.0]' })
    if (!air?.selection) return
    const missing = missingRequirements(air.selection, key => (sensors?.[key] ?? calculations[key])?.selection)
    if (missing.length) throw new Error('Cylinder air mass requires ' + missing.join(', '))
    const name = 'EngineParameters.Cylinder Air Mass'
    switch (air.selection) {
        case 'CylinderAirmass_AlphaN':
            if (!air.calculation?.Airmass?.selection) throw new Error('Alpha N requires an air mass calculation')
            return calculate(builder, air.calculation.Airmass, name, { unit: 'g' })
        case 'CylinderAirmass_MAF': {
            // Four-stroke engines have RPM * cylinders / 120 intake events per second.
            const scaled = builder.constant(builder.temporary(), 120 / cylinders.Count)
            const flow = builder.variable('EngineParameters.Mass Air Flow', { unit: 'g/s' })
            builder.emit('Multiply', {}, [flow, scaled], [scaled])
            const mass = builder.constant(builder.variable(name, { unit: 'g' }), 0)
            return builder.emit('Condition', {}, [synced, scaled, speed], [mass], operation('Divide'))
        }
        case 'CylinderAirmass_SpeedDensity': {
            const temperature = builder.variable('EngineParameters.Cylinder Air Temperature', { unit: '°C' })
            const pressure = builder.variable('EngineParameters.Manifold Absolute Pressure', { unit: 'Bar' })
            const mass = builder.variable(name, { unit: 'g' })
            return builder.emit('CylinderAirMass_SD', { CylinderVolume: cylinders.CylinderVolume }, [temperature, pressure, ve], [mass])
        }
        default:
            return calculate(builder, air, name, { unit: 'g' })
    }
}

export function splitInputs(inputs, sensors) {
    const sources = new Set(airSensors.map(([key]) => sensors?.[key]?.selection?.name))
    const sampled = []
    const regular = []
    for (const input of inputs) {
        if (sources.has('Inputs.' + input.name) && input.translationConfig?.selection !== 'Calculation_Static')
            sampled.push(input)
        else regular.push(input)
    }
    return { regular, sampled }
}

export function generateEngineInputs(builder, items, sampled, signals) {
    const { position, synced, speed } = signals
    const cylinders = items.find(item => item.Cylinders)?.Cylinders
    const sensors = items.find(item => item.EngineSensors)?.EngineSensors
    for (const item of items) {
        if (item.EngineSensors) {
            positionSensors(builder, sensors, signals)
            sensor(builder, sensors.ThrottlePosition, 'Throttle Position', '[0.0-1.0]')
            sensor(builder, sensors.CylinderAirTemperature, 'Cylinder Air Temperature', '°C')
            sampleAir(builder, sensors, sampled, cylinders, position)
        } else if (item.EngineCalculations) airMass(builder, item.EngineCalculations, sensors, cylinders, speed, synced)
        else if (item.selection) calculate(builder, item, 'EngineParameters.' + item.name)
    }
}
