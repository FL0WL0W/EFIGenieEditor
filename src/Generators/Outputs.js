import { operation } from '../IR/builder.js'
import { calculate } from './Calculations.js'

function digitalConfig({ pin, inverted, highZ }) {
    return { Pin: pin, Inverted: !!inverted, HighZ: !!highZ }
}

export function digitalOutput(config) {
    return operation('DigitalPinWrite', digitalConfig(config))
}

export function generateOutputs(builder, items) {
    for (const item of items) {
        const name = 'Outputs.' + item.name
        const config = item.calculation
        if (item.selection === 'GenericOutput_Digital') {
            if (!config.output?.selection) continue
            const value = calculate(builder, config.output, name, { type: 'bool' })
            builder.emit('DigitalPinWrite', digitalConfig(config), [value])
        } else if (item.selection === 'GenericOutput_PWM') {
            if (!config.period?.selection || !config.pulseWidth?.selection) continue
            const period = calculate(builder, config.period, name + '.Period', { unit: 's' })
            const width = calculate(builder, config.pulseWidth, name + '.Pulse Width', { unit: 's' })
            builder.emit('PwmPinWritePeriodAndPulseWidth', { Pin: config.pin }, [period, width])
        } else calculate(builder, item, name)
    }
}
