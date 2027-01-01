import { operation } from '../IR/builder.js'
import { getCANBaseBytes } from '../CAN/CANPayload.js'
import { calculate } from './Calculations.js'

function field(item) {
    return {
        Multiplier: item.multiplier, Adder: item.adder, BitLocation: item.bitLocation,
        BitLength: item.bitLength, CastToBool: item.bitLength < 2
    }
}

function receive(builder, name, config) {
    const outputs = config.parseData.map(item => builder.variable(name + '.' + item.name,
        item.bitLength < 2 ? { type: 'bool' } : { type: 'float', unit: item.unit }))
    const parse = operation('CANParseData', { Fields: config.parseData.map(field) }, ['_'], outputs)
    builder.emit('CANReadData', { Bus: config.canBus, Identifier: config.canID }, [], [], parse)
}

function transmit(builder, name, config, tick) {
    const condition = config.condition
    const fixed = ['Calculation_Static', 'Calculation_StaticBoolean'].includes(condition?.selection)
    if (fixed && !condition.calculation) return
    const predicate = condition?.selection && !fixed
        ? calculate(builder, condition, name + '.Condition', { type: 'bool' }) : undefined

    const group = builder.group(() => {
        const fields = config.packData.filter(item => item?.variable?.selection)
        const frame = builder.variable(name, { type: 'CANData' })
        let zero
        const inputs = fields.map((item, index) => {
            if (item.variable.selection === 'CAN_CRCJ1850') return zero ??= builder.constant(builder.temporary('CRC'), 0)
            if (!item.name && item.variable.selection.name) return builder.reference(item.variable.selection)
            return calculate(builder, item.variable, name + '.' + (item.name || 'Field' + index))
        })
        builder.emit('CANPackData', {
            BaseData: Array.from(getCANBaseBytes(config.baseData)), Fields: fields.map(field)
        }, inputs, [frame])
        for (const item of fields) {
            if (item.variable.selection !== 'CAN_CRCJ1850') continue
            const { startLocation, endLocation } = item.variable.calculation
            builder.emit('CANCRCJ1850', {
                Start: startLocation, Length: endLocation - startLocation + 1, Offset: item.bitLocation
            }, [frame])
        }
        builder.emit('CANWriteData', { Bus: config.canBus, Identifier: config.canID }, [frame])
    })
    const period = { Period: 1 / config.interval }
    if (predicate) builder.emit('Condition', {}, [predicate, tick], [], operation('Interval', period, [], [], group))
    else builder.emit('Interval', period, [tick], [], group)
}

export function generateCAN(builder, items, tick) {
    for (const item of items) {
        const name = 'CANParameters.' + item.name
        if (item.selection === 'CAN_ReadData') receive(builder, name, item.calculation)
        else if (item.selection === 'CAN_WriteData') transmit(builder, name, item.calculation, tick)
        else calculate(builder, item, name)
    }
}
