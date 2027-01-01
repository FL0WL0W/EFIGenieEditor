import { inferType, types } from './binary.js'

// Signatures follow firmware variable order. A forwarded return is "o", an input "i".
export const operations = new Map()
function define(id, name, signature, fields = {}, options = {}) {
    operations.set(name, { id, signature, fields, ...options })
}
const u8 = 'UINT8', u16 = 'UINT16', u32 = 'UINT32', f = 'FLOAT'
function list(values, name) {
    if (!Array.isArray(values) || !values.length) throw new Error('Expected nonempty ' + name)
    return values
}
function validatePeriod(c) {
    if (c.Period < 0 || c.Length === 0) throw new Error('Invalid period or record length')
}
function flag(value) {
    if (![undefined, false, true, 0, 1].includes(value)) throw new Error('Invalid flag')
    return Number(value ?? 0)
}

function readTable(two) {
    return (c, reader) => {
        const x = reader.read(u8)
        const y = two ? reader.read(u8) : 1
        c.TableType = reader.valueType()
        c.XAxis = reader.array(f, x)
        if (two) c.YAxis = reader.array(f, y)
        c.Table = reader.array(c.TableType, x * y)
    }
}

function table(two) {
    return (c, put) => {
        const x = list(c.XAxis, 'XAxis')
        const y = two ? list(c.YAxis, 'YAxis') : []
        const data = list(c.Table, 'Table')
        if (data.length !== x.length * (two ? y.length : 1)) throw new Error('Table dimensions do not match axes')
        const type = c.TableType ?? inferType(data)
        put(u8, x.length)
        if (two) put(u8, y.length)
        put(u8, types.indexOf(type))
        for (const axis of [x, y]) {
            axis.forEach((v, i) => {
                if (i && v < axis[i - 1]) throw new Error('Expected ascending axis')
                put(f, v)
            })
        }
        for (const value of data) put(type, value)
    }
}

define(10001, 'Group', '')
define(10002, '2AxisTable', 'oii', {}, { keys: ['XAxis', 'YAxis', 'Table', 'TableType'], encode: table(true), decode: readTable(true) })
define(10003, 'LookupTable', 'oi', {}, { keys: ['XAxis', 'Table', 'TableType'], encode: table(false), decode: readTable(false) })
define(10004, 'Polynomial', 'oi', { MinValue: f, MaxValue: f }, {
    keys: ['Coefficients'],
    decode(c, r) { c.Coefficients = r.array(f, r.read(u8)) },
    encode(c, put) {
        put(u8, list(c.Coefficients, 'Coefficients').length)
        for (const v of c.Coefficients) put(f, v)
    }
})
define(10005, 'StaticVariable', 'o', {}, {
    keys: ['Value', 'Type'],
    decode(c, r) {
        c.Type = r.valueType()
        r.align()
        c.Value = r.read(c.Type)
    },
    encode(c, put, writer) {
        const type = c.Type ?? inferType([c.Value])
        put(u8, types.indexOf(type))
        writer.align()
        put(type, c.Value)
    }
})
define(10006, 'FaultDetection', 'oi', { MinValue: f, MaxValue: f, DefaultValue: f })
const math = ['NotEqual', 'Add', 'Subtract', 'Multiply', 'Divide', 'And', 'Or', 'GreaterThan',
    'LessThan', 'Equal', 'GreaterThanOrEqual', 'LessThanOrEqual']
math.forEach((name, i) => define(10009 + i, name, 'oii'))
define(10021, 'Not', 'oi')
define(10022, 'UnitConversion', 'oi', { Multiplier: f, Adder: f })
define(10023, 'Condition', (_, child) => 'i' + child, {}, { child: 'Child' })
define(10024, 'SquareRoot', 'oi')
define(10025, 'Hysteresis', 'oiii')
define(10026, 'SlewRate', 'oiiii')
define(10027, 'Integrator', 'oiiiiii')
define(10028, 'ExponentialFilter', 'oiii')
define(10029, 'Derivative', 'oii')
define(10030, 'PID', 'oiiiiiiii')
define(10031, 'WeightedDerivative', 'oii', { SampleCount: u16 }, {
    keys: ['TimeAxis', 'Weights'],
    decode(c, r) {
        const points = r.read(u16)
        c.TimeAxis = r.array(f, points)
        c.Weights = r.array(f, points)
    },
    encode(c, put) {
        if (!c.SampleCount) throw new Error('Expected positive SampleCount')
        const times = list(c.TimeAxis, 'TimeAxis')
        const weights = list(c.Weights, 'Weights')
        if (times.length !== weights.length) throw new Error('TimeAxis and Weights must match')
        put(u16, times.length)
        let previous = -1
        for (const time of times) {
            const seconds = Math.fround(time)
            if (time < 0 || !(seconds > previous)) throw new Error('Expected strictly increasing nonnegative TimeAxis')
            put(f, time)
            previous = seconds
        }
        let total = 0
        for (const weight of weights) {
            if (weight < 0) throw new Error('Derivative weights must be nonnegative')
            put(f, weight)
            total = Math.fround(total + Math.fround(weight))
        }
        if (!(total > 0 && Number.isFinite(total))) throw new Error('Expected a positive finite weight sum')
    }
})

define(10032, 'Select', 'oiii')
define(10033, 'Minimum', 'oii')
define(10034, 'Maximum', 'oii')
define(10035, 'Clamp', 'oiii')
define(10036, 'Absolute', 'oi')
define(10037, 'IsFinite', 'oi')
define(10038, 'RisingEdge', 'oi')
define(10039, 'FallingEdge', 'oi')

function sampleWindow(minimum) {
    return {
        validate({ SampleCount }) {
            if (SampleCount < minimum) throw new Error('SampleCount must be at least ' + minimum)
        }
    }
}
const samples = { SampleCount: u16 }
define(10040, 'MovingAverage', 'oi', samples, sampleWindow(1))
define(10041, 'MovingMinimum', 'oi', samples, sampleWindow(1))
define(10042, 'MovingMaximum', 'oi', samples, sampleWindow(1))
define(10043, 'MaximumDelta', 'ooi', samples, sampleWindow(2))
define(10045, 'Modulo', 'oii')
define(10046, 'Copy', 'oi')

const pin = { Pin: u16 }
const pwm = { Pin: u16, MinFrequency: u16 }
function readDigital(c, r) {
    const flags = r.read(u8)
    c.Inverted = !!(flags & 1)
    if (flags & 2) c.HighZ = true
}
function digital(c, put) { put(u8, flag(c.Inverted) + 2 * flag(c.HighZ)) }
define(20001, 'AnalogPinRead', 'o', pin)
define(20002, 'DigitalPinRead', 'o', pin, { keys: ['Inverted'], encode: digital, decode: readDigital })
define(20003, 'DigitalPinInterruptRecord', 'o', pin, {
    keys: ['Inverted', 'Length'],
    decode(c, r) {
        c.Inverted = !!r.read(u8)
        c.Length = r.read(u16)
    },
    encode(c, put) {
        put(u8, flag(c.Inverted))
        if (!c.Length) throw new Error('Expected positive Length')
        put(u16, c.Length)
    }
})
define(20004, 'DutyCyclePinRead', 'o', pwm)
define(20005, 'FrequencyPinRead', 'o', pwm)
define(20006, 'PulseWidthPinRead', 'o', pwm)
define(20007, 'DigitalPinWrite', 'i', pin, { keys: ['Inverted', 'HighZ'], encode: digital, decode: readDigital })
define(20008, 'PwmPinWritePeriodAndPulseWidth', 'ii', pin)
define(20009, 'GetTick', 'o')
define(20010, 'SecondsToTicks', 'oi')
define(20011, 'TicksToSeconds', 'oi')
define(20012, 'RecordFloat', 'o', { Period: f, Length: u16 }, { child: 'SampleOperation', expects: 'o', validate: validatePeriod })
define(20013, 'FIRFilter', 'oi', { SampleRate: f }, {
    keys: ['Coefficients'],
    decode(c, r) { c.Coefficients = r.array(f, r.read(u16)) },
    encode(c, put) {
        if (c.SampleRate <= 0) throw new Error('Invalid SampleRate')
        put(u16, list(c.Coefficients, 'Coefficients').length)
        for (const v of c.Coefficients) put(f, v)
    }
})
define(20014, 'Interval', (_, child) => 'i' + child, { Period: f }, {
    child: 'Child', keys: ['RunImmediately'], validate: validatePeriod,
    encode(c, put) { put(u32, flag(c.RunImmediately)) },
    decode(c, r) { if (flag(r.read(u32))) c.RunImmediately = true }
})

function canId(bus = 0, id, big) {
    if (!Number.isInteger(bus) || bus < 0 || bus > 7 || !Number.isInteger(id) || id < 0 || id > 0x1fffffff)
        throw new Error('Invalid CAN bus or identifier')
    return big ? id * 8 + bus : bus * 2 ** 29 + id
}
function readIdentifier(c, r, key = 'Identifier') {
    const value = r.read(u32)
    c.Bus = r.big ? value & 7 : value >>> 29
    c[key] = r.big ? value >>> 3 : value & 0x1fffffff
}
function readFields(pack) {
    return (c, r) => {
        if (pack) c.BaseData = r.array(u8, 8)
        c.Fields = Array.from({ length: r.read(u8) }, () => {
            const field = {
                Multiplier: r.read(f), Adder: r.read(f),
                BitLocation: r.read(u8), BitLength: r.read(u8)
            }
            const flags = r.read(u8)
            if (flags & (r.big ? 128 : 1)) field.CastToBool = true
            if (!pack && (flags & (r.big ? 64 : 2))) field.CastToInt = true
            r.read(u8)
            return field
        })
    }
}
function identifier(c, put, writer) { put(u32, canId(c.Bus, c.Identifier, writer.big)) }
function canFields(pack) {
    return (c, put, writer) => {
        if (pack) {
            const bytes = c.BaseData ?? Array(8).fill(0)
            if (!Array.isArray(bytes) || bytes.length !== 8) throw new Error('Expected 8 base bytes')
            for (const b of bytes) put(u8, b)
        }
        put(u8, c.Fields.length)
        for (const field of c.Fields) {
            const keys = ['BitLocation', 'BitLength', 'Multiplier', 'Adder', 'CastToBool']
            if (!pack) keys.push('CastToInt')
            if (Object.keys(field).some(key => !keys.includes(key))) throw new Error('Unknown CAN field property')
            const { BitLocation, BitLength, Multiplier = 1, Adder = 0, CastToBool, CastToInt } = field
            if (!BitLength || BitLocation + BitLength > 64 || (pack && !CastToBool && !Multiplier))
                throw new Error('Invalid CAN field')
            put(f, Multiplier)
            put(f, Adder)
            put(u8, BitLocation)
            put(u8, BitLength)
            put(u8, flag(CastToBool) * (writer.big ? 128 : 1) + flag(CastToInt) * (writer.big ? 64 : 2))
            put(u8, 0)
        }
    }
}
function fieldCount(c) {
    if (!Array.isArray(c.Fields) || c.Fields.length > 254) throw new Error('Expected up to 254 CAN fields')
    return c.Fields.length
}
define(20015, 'CANReadData', '', {}, { keys: ['Bus', 'Identifier'], encode: identifier, decode: readIdentifier, child: 'OnReceive', expects: 'i' })
define(20016, 'CANWriteData', 'i', {}, { keys: ['Bus', 'Identifier'], encode: identifier, decode: readIdentifier })
define(20017, 'CANParseData', c => 'o'.repeat(fieldCount(c)) + 'i', {}, { keys: ['Fields'], encode: canFields(false), decode: readFields(false) })
define(20018, 'CANPackData', c => 'o' + 'i'.repeat(fieldCount(c)), {}, { keys: ['Fields', 'BaseData'], encode: canFields(true), decode: readFields(true) })
define(20019, 'CANCRCJ1850', 'i', { Start: u8, Length: u8, Offset: u8 }, {
    validate(c) {
        if (c.Offset > 56 || c.Start + 8 * Math.ceil(c.Length / 8) > 64) throw new Error('CRC outside CAN frame')
    }
})
define(20020, 'PwmPinWriteFrequency', 'i', { ...pin, DutyCycle: f })
define(20021, 'PwmPinWritePulseWidth', 'i', { ...pin, Frequency: f })
define(20022, 'PwmPinWriteDutyCycle', 'i', { ...pin, Frequency: f })
define(20023, 'PwmPinWriteFrequencyAndPulseWidth', 'ii', pin)
define(20024, 'PwmPinWriteFrequencyAndDutyCycle', 'ii', pin)
define(20025, 'PwmPinReadFrequencyAndPulseWidth', 'oo', pwm)
define(20026, 'PwmPinReadFrequencyAndDutyCycle', 'oo', pwm)
define(20027, 'PwmPinReadPeriod', 'o', pwm)
define(20028, 'PwmPinWritePeriod', 'i', { ...pin, DutyCycle: f })
define(20029, 'PwmPinReadPeriodAndDutyCycle', 'oo', pwm)
define(20030, 'PwmPinWritePeriodAndDutyCycle', 'ii', pin)
define(20031, 'PwmPinReadPeriodAndPulseWidth', 'oo', pwm)
define(20032, 'HBridgeWrite', 'ii', { PwmPin: u16, Direction1Pin: u16, Direction2Pin: u16, FrequencyHz: f, StateFlags: u8 })
define(20033, 'CreateISOTPService', '', { ServiceId: u32 }, {
    keys: ['Bus', 'ListenId', 'TransmitId'],
    decode(c, r) {
        readIdentifier(c, r, 'ListenId')
        readIdentifier(c, r, 'TransmitId')
    },
    encode(c, put, writer) {
        put(u32, canId(c.Bus, c.ListenId, writer.big))
        put(u32, canId(c.Bus, c.TransmitId, writer.big))
    }
})

define(20035, 'DeltaTime', 'oi', {}, {
    keys: ['Period'],
    decode(c, r) { c.Period = r.read(f) },
    encode(c, put) {
        const period = c.Period ?? 0
        if (!Number.isFinite(period) || period < 0) throw new Error('Invalid Period')
        put(f, period)
    }
})
define(20036, 'TickDifference', 'oii')

define(30001, 'ReluctorGM24x', 'oii')
define(30002, 'ReluctorUniversal1x', 'oii', { Mode: u8, First: f }, {
    keys: ['Second'],
    decode(c, r) { if (c.Mode === 0) c.Second = r.read(f) },
    encode(c, put) {
        if (c.Mode === 0) put(f, c.Second)
        else if (c.Mode > 2 || c.Second !== undefined) throw new Error('Invalid edge selection')
    }
})
define(30003, 'ReluctorUniversalMissingTeeth', 'oii',
    { FirstToothPosition: f, ToothWidth: f, NumberOfTeeth: u8, NumberOfTeethMissing: u8 }, {
        validate(c) {
            if (c.NumberOfTeeth <= c.NumberOfTeethMissing + 1) throw new Error('Too few teeth')
        }
    })
define(40001, 'CylinderAirMass_SD', 'oiii', { CylinderVolume: f })
const output = { child: 'Output', expects: 'i' }
define(40002, 'EngineInjectorPrime', 'i', {}, output)
define(40003, 'EnginePosition', 'oii', {}, { keys: ['CrankPriority'], select: c => flag(c.CrankPriority) ? 40003 : 40004 })
define(40005, 'EngineParameters', 'oooi')
function readAngles(c, r) { c.Angles = r.array(f, r.read(u32)) }
function angles(c, put) {
    put(u32, list(c.Angles, 'Angles').length)
    for (const angle of c.Angles) put(f, angle)
}
define(40006, 'EngineScheduleIgnition', 'ooiiiii', {}, {
    ...output, keys: ['Angles'], decode: readAngles, encode(c, put) {
        angles(c, put)
        if (c.Angles.some((v, i, a) => v < 0 || v >= 720 || (i && Math.fround(v) <= Math.fround(a[i-1]))))
            throw new Error('Expected increasing ignition angles in [0, 720)')
    }
})
define(40007, 'EngineScheduleInjection', 'ooiiii', { TDC: f, InjectAt: u8 }, {
    ...output, validate(c) {
        if (c.InjectAt > 2) throw new Error('Invalid InjectAt')
    }
})
define(40008, 'InjectorDeadTime', 'oiiii', { MinInjectorFuelMass: f })
define(40009, 'RegisterPID', '', { ResponderId: u32, PID: u8 }, { child: 'Source', expects: 'o' })
define(40010, 'RegisterDID', '', { ResponderId: u32, DID: u16 }, { child: 'Source', expects: 'o' })
define(40011, 'CreateOBD2PIDResponder', '', { ServiceId: u32, CommunicationServiceId: u32 })
define(40012, 'CreateUDSDIDResponder', '', { ServiceId: u32, CommunicationServiceId: u32 })
define(40013, 'EngineScheduleAngles', 'iii', { AngularDeviation: f }, {
    keys: ['Angles'], decode: readAngles, encode: angles, child: 'Child', expects: '',
    validate(c) {
        if (c.AngularDeviation < 0) throw new Error('Negative AngularDeviation')
        const cycle = list(c.Angles, 'Angles').map(v => (Math.fround(v) % 720 + 720) % 720)
        if (new Set(cycle).size !== cycle.length) throw new Error('Duplicate cycle angle')
    }
})
define(40014, 'EngineCycleCounter', 'ooi')

export function signatureFor(spec, config, children) {
    let shared = ''
    for (const child of children) {
        if (child.signature.startsWith(shared)) shared = child.signature
        else if (!shared.startsWith(child.signature)) throw new Error('Incompatible group signatures')
    }
    if (spec.expects !== undefined && shared !== spec.expects)
        throw new Error('Incorrect forwarded arguments for ' + spec.child)
    if (spec.id === 10001) return shared
    return typeof spec.signature === 'function' ? spec.signature(config, shared) : spec.signature
}
