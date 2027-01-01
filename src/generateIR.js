import { ProgramBuilder } from './IR/builder.js'
import { generateInput } from './Generators/Calculations.js'
import { generateCAN } from './Generators/CAN.js'
import { generateEngineInputs, splitInputs } from './Generators/Engine.js'
import { generateFuel } from './Generators/Fuel.js'
import { generateIgnition } from './Generators/Ignition.js'
import { generateOutputs } from './Generators/Outputs.js'
import { bindBanks } from './Top/cylinderTiming.js'
import Pinouts from './Pinouts/Pinouts.js'

function engine(builder, config, pinout) {
    const rows = config.Engine.find(item => item.Cylinders)?.Cylinders.Rows ?? []
    const sensors = config.Engine.find(item => item.EngineSensors)?.EngineSensors
    const { regular, sampled } = splitInputs(config.Inputs, sensors)
    const usedPins = new Map()
    const fuel = bindBanks(config.Fuel, 'Injector', rows, pinout, usedPins)
    const ignition = bindBanks(config.Ignition, 'Ignition', rows, pinout, usedPins)
    const signals = {
        tick: builder.variable('CurrentTick', { type: 'tick' }),
        position: builder.variable('EnginePositionId', { type: 'EnginePosition' }),
        speed: builder.variable('EngineParameters.Engine Speed', { unit: 'RPM' }),
        sequential: builder.variable('EngineSequentialId', { type: 'bool' }),
        synced: builder.variable('EngineSyncedId', { type: 'bool' })
    }
    const syncedOnce = builder.variable('SyncedOnce', { type: 'bool' })

    builder.on(['Startup', 'Loop'], () => {
        builder.emit('GetTick', {}, [], [signals.tick])
        for (const input of regular) generateInput(builder, input)
        if (config.CANAvailable) generateCAN(builder, config.CAN ?? [], signals.tick)
        generateEngineInputs(builder, config.Engine, sampled, signals)
    })

    builder.on('Startup', () => builder.constant(syncedOnce, false))
    builder.on('Loop', () => {
        builder.emit('Or', {}, [syncedOnce, signals.synced], [syncedOnce])
        builder.condition(syncedOnce, () => {
            generateFuel(builder, fuel, signals)
            generateIgnition(builder, ignition, signals)
        })
    })
}

function expander(builder, config) {
    builder.on('Loop', () => {
        const tick = builder.emit('GetTick', {}, [], [builder.variable('CurrentTick', { type: 'tick' })])
        for (const input of config.Inputs) generateInput(builder, input)
        generateCAN(builder, config.CAN, tick)
        generateOutputs(builder, config.Outputs)
    })
}

export function generateIR(config, pinout = Pinouts[config.TargetDevice]) {
    const builder = new ProgramBuilder(config.TargetDevice, config.enums)
    if (config.type === 'TopEngine') engine(builder, config, pinout)
    else if (config.type === 'TopExpander') expander(builder, config)
    else throw new Error('Unknown application ' + config.type)
    return builder.build()
}
