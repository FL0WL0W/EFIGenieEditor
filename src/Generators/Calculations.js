import { GetUnitFromName, measurementFor } from '../units.js'
import { parametersFromFormula, parseFormula } from '../Calculation/formula.js'

const math = {
    '*': 'Multiply', '/': 'Divide', '+': 'Add', '-': 'Subtract', '!': 'Not',
    '>=': 'GreaterThanOrEqual', '<=': 'LessThanOrEqual', '>': 'GreaterThan',
    '<': 'LessThan', '=': 'Equal', '≠': 'NotEqual', '&': 'And', '|': 'Or'
}

const pinUnits = {
    Input_Analog: 'V', Input_Frequency: 'Hz', Input_DutyCycle: '%', Input_PulseWidth: 's',
    MAP_GM1Bar: 'Bar', MAP_GM2Bar: 'Bar', MAP_GM3Bar: 'Bar', TPS_Linear: '[0.0-1.0]'
}

function convert(builder, source, from, to, output) {
    const a = GetUnitFromName(from)
    const b = GetUnitFromName(to)
    const measurement = measurementFor(from)
    if (!a || !b || measurement !== measurementFor(to) || (measurement === 'None' && from !== to))
        throw new Error(`Cannot convert ${from} to ${to} for ${output}`)
    const Multiplier = b.SIMultiplier / a.SIMultiplier
    const Adder = b.SIOffset - a.SIOffset * Multiplier
    return builder.emit('UnitConversion', { Multiplier, Adder }, [source], [output])
}

// An ordinary reference can share storage. A scheduled sample must capture a
// separate value, even when the source already uses the requested unit.
function reference(builder, selection, output, unit, snapshot) {
    const source = builder.reference(selection)
    if (snapshot || (unit && selection.unit && unit !== selection.unit))
        return convert(builder, source, selection.unit, unit, output)
    return builder.alias(output, source)
}

function formula(builder, config, name, options) {
    const parameters = parametersFromFormula(config.formula)
    const steps = parseFormula(config.formula, parameters)
    if (!Array.isArray(steps)) throw new Error(steps)
    if (!steps[0]?.operator) {
        const single = config.parameterValues?.[parameters[0]]
        if (!single?.selection) throw new Error('Missing formula source for ' + name)
        return calculate(builder, single, name, options)
    }

    const last = steps.at(-1).operator
    const type = options.type ?? ('*/+-s'.includes(last) ? 'float' : 'bool')
    const output = builder.variable(name, { unit: options.unit, type })
    const operands = new Map([['self', output]])
    for (const parameter of new Set(parameters)) {
        const input = config.parameterValues?.[parameter]
        if (!input?.selection) throw new Error(`Missing parameter ${parameter} in ${name}`)
        const label = name + '_' + parameter.split('(')[0]
        operands.set(parameter, calculate(builder, input, label))
    }
    for (const { resultInto, operator, parameters: args } of steps) {
        const result = resultInto === 'return' ? output : builder.temporary(Number(resultInto.slice(4)))
        if (operator === 's') builder.constant(result, Number(args[0]))
        else {
            const inputs = (operator === '!' ? args.slice(1) : args).map(arg => operands.get(arg))
            if (!math[operator] || inputs.includes(undefined)) throw new Error('Invalid formula for ' + name)
            builder.emit(math[operator], {}, inputs, [result])
        }
        operands.set(resultInto, result)
    }
    return output
}

function polynomial(builder, config, input, output) {
    return builder.emit('Polynomial', {
        MinValue: config.minValue, MaxValue: config.maxValue, Coefficients: config.coeffecients
    }, [input], [output])
}

function analog(builder, pin, output) {
    return builder.emit('AnalogPinRead', { Pin: pin }, [], [output])
}

export function calculate(builder, item, name, options = {}) {
    if (!item?.selection) return
    const { selection, calculation: config } = item
    const unit = options.unit ?? item.outputUnits?.[0] ?? selection.unit ?? pinUnits[selection]
    if (typeof selection === 'object') {
        const output = builder.variable(name, { unit, type: options.type ?? selection.type })
        return reference(builder, selection, output, unit, options.snapshot)
    }
    if (selection === 'Calculation_Formula') return formula(builder, config, name, { ...options, unit })

    const result = (type = 'float') => builder.variable(name, { unit, type: options.type ?? type })
    function input(source) {
        if (!source) throw new Error('Missing input for ' + name)
        return typeof source === 'string' ? source : builder.reference(source)
    }
    switch (selection) {
        case 'Calculation_Static':
        case 'Calculation_StaticBoolean': {
            const value = config?.value ?? config
            return builder.constant(result(typeof value === 'boolean' ? 'bool' : 'float'),
                typeof value === 'string' ? Number(value) : value, config?.valueType)
        }
        case 'Calculation_Counter': {
            const one = builder.constant(builder.temporary(), 1)
            const counter = result()
            return builder.emit('Add', {}, [counter, one], [counter])
        }
        case 'Calculation_Polynomial':
            return polynomial(builder, config, input(options.input), result())
        case 'Calculation_LookupTable': {
            const x = config.parameterSelection ?? config.inputVariables?.[0]
            return builder.emit('LookupTable', { XAxis: config.table.xAxis, Table: config.table.value },
                [input(x ?? options.input)], [result()])
        }
        case 'Calculation_2AxisTable': {
            const x = config.XSelection ?? config.inputVariables?.[0]
            const y = config.YSelection ?? config.inputVariables?.[1]
            return builder.emit('2AxisTable', {
                XAxis: config.table.xAxis, YAxis: config.table.yAxis, Table: config.table.value
            }, [input(x ?? options.input), input(y)], [result()])
        }
        case 'Input_Analog':
            return analog(builder, config.pin, result())
        case 'Input_Digital':
            return builder.emit('DigitalPinRead', { Pin: config.pin, Inverted: !!config.inverted }, [], [result('bool')])
        case 'Input_DigitalRecord':
            return builder.emit('DigitalPinInterruptRecord', {
                Pin: config.pin, Inverted: !!config.inverted, Length: config.length
            }, [], [result('Record')])
        case 'Input_DutyCycle':
        case 'Input_Frequency':
        case 'Input_PulseWidth':
            return builder.emit(selection.slice(6) + 'PinRead', {
                Pin: config.pin, MinFrequency: config.minFrequency ?? 0
            }, [], [result()])
        case 'Input_AnalogPolynomial':
        case 'MAP_GM1Bar':
        case 'MAP_GM2Bar':
        case 'MAP_GM3Bar':
        case 'MAP_Linear':
        case 'TPS_Linear': {
            const voltage = analog(builder, config.analogInput.pin, builder.variable(name, { unit: 'V' }))
            return polynomial(builder, config.polynomial, voltage, result())
        }
        default:
            throw new Error(`Unsupported calculation ${selection} for ${name}`)
    }
}

export function generateInput(builder, item, name = 'Inputs.' + item.name, unit) {
    const { rawConfig, translationConfig } = item
    if (!translationConfig?.selection) return
    const input = rawConfig?.selection ? calculate(builder, rawConfig, name, {
        unit: rawConfig.outputUnits?.[0] ?? translationConfig.inputUnits?.[0]
    }) : undefined
    return calculate(builder, translationConfig, name, { unit, input })
}
