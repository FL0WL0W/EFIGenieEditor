import { calculate } from './Calculations.js'
import { digitalOutput } from './Outputs.js'

export function generateIgnition(builder, items, { position }) {
    for (const item of items) {
        if (item.IgnitionProperties) {
            const bank = item.IgnitionProperties
            const prefix = bank.prefix
            calculate(builder, bank.IgnitionEnable, prefix + '.Ignition Enable', { type: 'bool' })
            calculate(builder, bank.IgnitionAdvance, prefix + '.Ignition Advance', { unit: '°' })
            calculate(builder, bank.IgnitionDwell, prefix + '.Ignition Dwell', { unit: 's' })
            calculate(builder, bank.IgnitionDwellDeviation, prefix + '.Ignition Dwell Deviation', { unit: 's' })
        } else if (item.IgnitionOutputs) {
            for (const output of item.IgnitionOutputs) {
                const enable = builder.variable(output.prefix + '.Ignition Enable', { type: 'bool' })
                const dwell = builder.variable(output.prefix + '.Ignition Dwell', { unit: 's' })
                const advance = builder.variable(output.prefix + '.Ignition Advance', { unit: '°' })
                const deviation = builder.variable(output.prefix + '.Ignition Dwell Deviation', { unit: 's' })
                const unused = builder.temporary()
                builder.emit('EngineScheduleIgnition', { Angles: output.angles },
                    [position, enable, dwell, advance, deviation], [unused, unused], digitalOutput(output))
            }
        } else calculate(builder, item, 'IgnitionParameters.' + item.name)
    }
}
