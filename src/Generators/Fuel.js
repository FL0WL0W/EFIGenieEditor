import { calculate } from './Calculations.js'
import { digitalOutput } from './Outputs.js'

function pulseWidth(builder, item, prefix, sequential) {
    const name = prefix + '.Injector Pulse Width'
    if (item?.selection !== 'InjectorPulseWidth_DeadTime')
        return calculate(builder, item, name, { unit: 's' })

    const config = item.calculation
    const mass = config.FuelMass?.selection
        ? calculate(builder, config.FuelMass, prefix + '.Injector Fuel Mass', { unit: 'g' })
        : builder.variable('FuelParameters.Cylinder Fuel Mass', { unit: 'g' })
    const rate = calculate(builder, config.FlowRate, prefix + '.Injector Flow Rate', { unit: 'g/s' })
    const deadTime = calculate(builder, config.DeadTime, prefix + '.Injector Dead Time', { unit: 's' })
    const squirts = builder.constant(builder.variable('SquirtsPerCycle'), 2)
    builder.emit('Subtract', {}, [squirts, sequential], [squirts])
    const width = builder.variable(name, { unit: 's' })
    return builder.emit('InjectorDeadTime', { MinInjectorFuelMass: config.MinInjectorFuelMass },
        [squirts, mass, rate, deadTime], [width])
}

export function generateFuel(builder, items, { position, sequential }) {
    for (const item of items) {
        if (item.AFR) {
            const afr = calculate(builder, item.AFR, 'FuelParameters.Air Fuel Ratio', { unit: ':1' })
            const air = builder.variable('EngineParameters.Cylinder Air Mass', { unit: 'g' })
            const fuel = builder.variable('FuelParameters.Cylinder Fuel Mass', { unit: 'g' })
            builder.emit('Divide', {}, [air, afr], [fuel])
        } else if (item.InjectorProperties) {
            const bank = item.InjectorProperties
            const prefix = bank.prefix
            calculate(builder, bank.InjectorEnable, prefix + '.Injector Enable', { type: 'bool' })
            pulseWidth(builder, bank.InjectorPulseWidth, prefix, sequential)
            calculate(builder, bank.InjectorPosition, prefix + '.Injector Position', { unit: '°' })
        } else if (item.InjectorOutputs) {
            for (const output of item.InjectorOutputs) {
                const enable = builder.variable(output.prefix + '.Injector Enable', { type: 'bool' })
                const width = builder.variable(output.prefix + '.Injector Pulse Width', { unit: 's' })
                const angle = builder.variable(output.prefix + '.Injector Position', { unit: '°' })
                const unused = builder.temporary()
                builder.emit('EngineScheduleInjection', { TDC: output.TDC, InjectAt: output.injectAt },
                    [position, enable, width, angle], [unused, unused], digitalOutput(output))
            }
        } else calculate(builder, item, 'FuelParameters.' + item.name)
    }
}
