import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ungzip } from 'pako'
import { parse, parseFiles, parseVariableMetadata } from '../src/IR/parser.js'
import { printFiles } from '../src/IR/printer.js'
import { decompile } from '../src/IR/decompiler.js'
import { assemble, compile } from '../src/IR/compiler.js'

function roundTrip(program) {
    const files = printFiles(program)
    const reparsed = parseFiles(files)
    assert.deepEqual(compile(reparsed), compile(program))
    assert.deepEqual(compile(parseFiles(printFiles(decompile(compile(program))))), compile(program))
    return files
}

test('standalone IR includes declarations, external data, comments and a shared root', () => {
    const program = parseFiles({
        'Program.efig': `target E78
            include "Variables.efig"
            data "Tables.json"
            on Startup, Loop {
                now = GetTick()
                /* shared calibration */
                a = 2AxisTable { XAxis: @rpm, YAxis: [10,20], Table: @ve }(RPM, Load)
                b = LookupTable { XAxis: @rpm, Table: [1, 2] }(RPM)
            }
            on Loop {
                Condition { Child: Group { result = Add(a, b) } }(Enable)
            }`,
        'Variables.efig': 'RPM:float[RPM]\nLoad[kPa]\nEnable:bool',
        'Tables.json': '{"rpm":[500,1000],"ve":[0.5,0.7,0.6,0.8]}'
    })
    const files = roundTrip(program)
    assert.equal(Object.keys(JSON.parse(files['Data.json'])).filter(k => k.endsWith('XAxis')).length, 1)
    const { binary, stats } = assemble(program)
    const view = new DataView(binary)
    assert.equal(view.getUint32(8), 0x45050c14)
    assert.equal(view.getUint32(24 + 4 * stats.distinctOperations), 3 | (2 << 2))
    const metadata = parseVariableMetadata(ungzip(new Uint8Array(binary, stats.configBytes + 4, stats.metadataBytes - 8), { to: 'string' }))
    assert.deepEqual(metadata.RPM, { type: 'float', unit: 'RPM', id: 1 })
    assert.equal(metadata.VariableIncrement, 7)
})

test('SquareRoot round trips as a unary operation without configuration', () => {
    const program = parse(`target E78
        PressureRatio
        on Loop { FlowRatio = SquareRoot(PressureRatio) }`)
    roundTrip(program)
    const { binary, stats } = assemble(program)
    const view = new DataView(binary)
    const ids = Array.from({ length: stats.distinctOperations }, (_, i) => view.getUint32(24 + i * 4))
    assert.ok(ids.includes(10024))
})

test('Hysteresis binds the previous state only through its output', () => {
    const program = parse(`target E78
        CoolantTemperature
        FanEnabled:bool
        on Loop { FanEnabled = Hysteresis(CoolantTemperature, 90, 95) }`)
    roundTrip(program)
    const decoded = decompile(compile(program))
    const call = decoded.blocks.find(block => block.phase === 2).body[0]
    assert.equal(call.operation, 'Hysteresis')
    assert.deepEqual(call.outputs, ['FanEnabled'])
    assert.equal(call.inputs.length, 3)
    assert.equal(call.inputs[0], 'CoolantTemperature')
    assert.ok(!call.inputs.includes('FanEnabled'))
})

test('timed control operations round trip with independent PID terms', () => {
    const source = readFileSync(new URL('../examples/Controls.efig', import.meta.url), 'utf8')
    const program = parse(source)
    roundTrip(program)
    const calls = decompile(compile(program)).blocks.find(block => block.phase === 2).body
    assert.equal(calls.filter(call => call.operation === 'GetTick').length, 1)
    const clocks = calls.filter(call => call.operation === 'DeltaTime')
    assert.deepEqual(clocks.map(call => call.inputs), [['CurrentTick'], ['CurrentTick']])
    assert.deepEqual(clocks.map(call => call.outputs), [['DeltaTime5ms'], ['DeltaTime10ms']])
    assert.deepEqual(clocks.map(call => call.config.Period), [0.005, 0.01])
    assert.deepEqual(calls.find(call => call.operation === 'Derivative').inputs, ['Filtered', 'DeltaTime5ms'])
    assert.deepEqual(calls.find(call => call.operation === 'PID').inputs.slice(0, 3),
        ['Error', 'AccumulatedError', 'SpeedRate'])
    roundTrip(parse('target E78\ntick:tick\non Loop { dt = DeltaTime(tick) }'))
    assert.throws(() => compile(parse('target E78\non Loop { tick, dt = DeltaTime() }')), /Expected 1 outputs and 1 inputs/)
    assert.throws(() => compile(parse('target E78\ntick:tick\non Loop { dt = DeltaTime { Period: -1 }(tick) }')), /Invalid Period/)
    assert.throws(() => compile(parse('target E78\ntick:tick\non Loop { dt = DeltaTime { MinimumPeriod: 1 }(tick) }')), /Unknown config field/)
})

test('WeightedDerivative keeps its sample capacity independent of its time curve', () => {
    const program = config => parse(`target E78
        Speed
        dt
        on Loop { Rate = WeightedDerivative { ${config} }(Speed, dt) }`)
    const example = program('SampleCount: 16, TimeAxis: [0, 0.005, 0.02], Weights: [0, 0.5, 2]')
    roundTrip(example)
    const call = decompile(compile(example)).blocks[0].body[0]
    assert.equal(call.config.SampleCount, 16)
    assert.deepEqual(call.config.TimeAxis, [0, 0.005, 0.02])
    assert.deepEqual(call.config.Weights, [0, 0.5, 2])
    assert.deepEqual(call.inputs, ['Speed', 'dt'])
    assert.deepEqual(call.outputs, ['Rate'])
    assert.throws(() => compile(program('Weights: [1]')), /SampleCount/)
    assert.throws(() => compile(program('SampleCount: 1, Weights: [1]')), /TimeAxis/)
    assert.throws(() => compile(program('SampleCount: 0, TimeAxis: [0], Weights: [1]')), /SampleCount/)
    for (const times of ['', '0', '-1, 0', '0.2, 0.1', '1, 1.000000001'])
        assert.throws(() => compile(program(`SampleCount: 8, TimeAxis: [${times}], Weights: [1, 2]`)), /TimeAxis/)
    for (const weights of ['', '0, 0', '-1, 2', '3e38, 3e38'])
        assert.throws(() => compile(program(`SampleCount: 8, TimeAxis: [0, 1], Weights: [${weights}]`)), /weight/i)
})

test('condition places its predicate before the returned variable', () => {
    const program = parse(`target E78
        enabled
        a
        b
        on Loop { result = Condition { Child: Divide() }(enabled, a, b) }`)
    roundTrip(program)
    const { binary, stats } = assemble(program)
    const view = new DataView(binary)
    const root = 28 + stats.distinctOperations * 4
    assert.deepEqual(Array.from({ length: 5 }, (_, i) => view.getUint32(root + 12 + i * 4)), [4, 1, 4, 2, 3])
})

test('callbacks forward child arguments and literal operands are initialized once', () => {
    const program = parse(`target E78
        position : EnginePosition
        on Loop {
            EngineScheduleAngles {
                AngularDeviation: 0, Angles: [0, 360],
                Child: Group { map = AnalogPinRead { Pin: 345 } }
            }(position, -270, 0)
            CANReadData {
                Bus: 1, Identifier: 0x123,
                OnReceive: first, second = CANParseData {
                    Fields: [{BitLocation: 0, BitLength: 8}, {BitLocation: 8, BitLength: 8}]
                }(_)
            }
            result = Add(first, 0) // reuse the zero
        }`)
    roundTrip(program)
    const { stats } = assemble(program)
    assert.equal(stats.variables, 7)
    assert.equal(stats.roots, 2)
})

test('reports source locations for invalid programs and included files', () => {
    for (const [body, pattern] of [
        ['x = Misspelled()', /Unknown operation/],
        ['x = Add(typo, 2)', /Unknown variable typo/],
        ['x = Add(1)', /Expected 1 outputs and 2 inputs/],
        ['GetTick()', /Unbound/],
        ['x = AnalogPinRead { Pin: 65536 }', /Invalid UINT16/],
        ['x = AnalogPinRead { Pin: 1, Pin: 2 }', /Duplicate field/],
        ['x = AnalogPinRead { Number: 1 }', /Unknown config field/],
        ['x = LookupTable { XAxis: [1, 2], Table: [3] }(1)', /dimensions/],
        ['x = LookupTable { XAxis: [2, 1], Table: [3, 4] }(1)', /ascending/],
        ['Condition { Child: Group {} }(true]', /Expected/],
        ['EngineScheduleAngles { AngularDeviation: 0, Angles: [0], Child: GetTick() }(0,0,0)', /forwarded/],
        ['x = StaticVariable { Value: @missing }', /Unknown data/]
    ]) {
        assert.throws(() => compile(parse(`target E78\non Loop {\n    ${body}\n}`, 'test.efig')),
            e => /test\.efig:3:\d+/.test(e.message) && pattern.test(e.message), body)
    }
    assert.throws(() => parseFiles({ 'Program.efig': 'include "cycle.efig"', 'cycle.efig': 'include "Program.efig"' }), /circular/)
    assert.throws(() => parse('include "missing"'), /Missing file/)
    assert.throws(() => compile(parse('target E78\n' + 'on Loop {}\n'.repeat(17))), /16/)
})

test('group headings and forward aliases take no IDs and preserve display names', () => {
    const program = parse(`target E78
CurrentTick:tick
EngineParameters
    CrankPositionRecord:Record "Crank Position"
    CrankPosition:ReluctorResult
    ManifoldAbsolutePressure = Inputs.MAP
temp0 ""
EngineParameters
    EngineSpeed[RPM]
Inputs
    MAPVoltage[V] "MAP"
    MAP[Bar]
alias = EngineParameters.ManifoldAbsolutePressure
on Loop {
    temp0 = Add(alias, EngineParameters.ManifoldAbsolutePressure)
}`)
    const { binary, stats } = assemble(program)
    assert.equal(stats.variables, 7)
    const text = ungzip(new Uint8Array(binary, stats.configBytes + 4, stats.metadataBytes - 8), { to: 'string' })
    assert.equal(text.match(/^EngineParameters$/gm).length, 1)
    const refs = parseVariableMetadata(text)
    assert.equal(refs.CurrentTick.id, 1)
    assert.equal(refs.temp0, undefined)
    assert.equal(refs.EngineParameters['Engine Speed'].id, 5)
    assert.equal(refs.EngineParameters['Manifold Absolute Pressure'].id, 'Inputs.MAP')
    assert.equal(refs.alias.id, 'Inputs.MAP')
    assert.deepEqual(refs.Inputs.MAP, [{ id: 6, unit: 'V' }, { id: 7, unit: 'Bar' }])
    const recovered = decompile(binary)
    assert.deepEqual(recovered.blocks[0].body[0].inputs, ['Inputs.MAP', 'Inputs.MAP'])
    assert.deepEqual(compile(parseFiles(printFiles(recovered))), binary)
    assert.throws(() => compile(parse('target E78\na = b\nb = a\non Loop {}')), /Circular/)
    assert.throws(() => compile(parse('target E78\na = b\non Loop {}')), /Unknown variable b/)
    assert.throws(() => compile(parse('target E78\na\na = a\non Loop {}')), /duplicate/)
})

for (const target of ['E78', 'ESP32C6_Expander', 'Purple_Pill_W806']) {
    test('binary recovery identifies ' + target + ' and reconstructs config-specific fields', () => {
        const program = parse(`target ${target}
on Startup {
    CreateISOTPService { ServiceId: 3, Bus: 2, ListenId: 123, TransmitId: 987 }
    Enabled = StaticVariable { Value: true }
    Zero = StaticVariable { Type: "FLOAT", Value: -0 }
    Large = StaticVariable { Type: "UINT64", Value: "18446744073709551615" }
}
on Loop {
    First = DigitalPinInterruptRecord { Pin: 347, Inverted: true, Length: 15 }
    Edge = ReluctorUniversal1x { Mode: 0, First: 50, Second: 180 }(First, Large)
    Pos = EnginePosition { CrankPriority: false }(Edge, Edge)
    Pos2 = EnginePosition { CrankPriority: true }(Edge, Edge)
    Dwell, Spark = EngineScheduleIgnition {
        Angles: [0, 360], Output: DigitalPinWrite { Pin: 201, Inverted: true }
    }(Pos, Enabled, 0.003, 10, 0)
    v = Polynomial { MinValue: -2, MaxValue: 2, Coefficients: [0.002, 0.3] }(Large)
    filtered = FIRFilter { SampleRate: 500, Coefficients: [0.5, 0.5] }(v)
    map = LookupTable { XAxis: [1, 2], TableType: "INT64", Table: ["-9223372036854775808", 42] }(v)
    CANReadData { Bus: 3, Identifier: 0x1234, OnReceive: x = CANParseData {
        Fields: [{ BitLocation: 2, BitLength: 8, CastToInt: true, Multiplier: 0.1 }]
    }(_) }
    packed = CANPackData { BaseData: [4, 5, 6, 0, 0, 0, 0, 0],
        Fields: [{ BitLocation: 7, BitLength: 1, CastToBool: true }] }(Enabled)
    CANWriteData { Bus: 2, Identifier: 0x1fffffff }(packed)
}`)
        const binary = compile(program)
        const recovered = decompile(binary)
        assert.equal(recovered.target, target)
        assert.deepEqual(compile(parseFiles(printFiles(recovered))), binary)
    })
}

test('processor bytes encode per-type alignment, byte order and a custom instruction split', () => {
    const program = parse(`target Purple_Pill_W806
on Loop {
    a = StaticVariable { Type: "DOUBLE", Value: 0.125 }
    b = StaticVariable { Type: "INT64", Value: "-4000000000000" }
    c = Add(a,b)
}`)
    const processor = [
        { type: 'Instruction', indexBits: 16, sizeBits: 48 },
        { type: 'DOUBLE', endian: 'big', align: 4 },
        { type: 'INT64', endian: 'little', align: 4 }
    ]
    const binary = compile(program, processor)
    const recovered = decompile(binary)
    assert.deepEqual(recovered.processor.find(v => v.type === 'DOUBLE'), processor[1])
    assert.deepEqual(compile(parseFiles(printFiles(recovered))), binary)
})

test('rejects malformed processor definitions before length, and checks both CRCs', () => {
    const {binary, stats} = assemble(parse('target E78\non Loop { tick = GetTick() }'))
    const bytes = new Uint8Array(binary)
    assert.deepEqual([...bytes.slice(0, 12)], [0xef, 1, 9, 0xab, 9, 0xab, 0xab, 0, 0x45, 5, 12, 20])
    for (const [offset, message] of [[0, /processor/], [7, /processor/], [9, /format/], [12, /length/],
        [16, /Program CRC/], [stats.configBytes + 5, /metadata CRC/]]) {
        const bad = bytes.slice()
        bad[offset] ^= 1
        assert.throws(() => decompile(bad), message)
    }
    assert.throws(() => decompile(bytes.slice(0,-1)), /length/)
})

test('selection, transitions and sample windows round trip with firmware signatures', () => {
    const program = parse(`target E78
        Raw
        Fallback
        on Loop {
            Valid = IsFinite(Raw)
            Restored = RisingEdge(Valid)
            Lost = FallingEdge(Valid)
            Signal = Select(Valid, Raw, Fallback)
            Limit = Maximum(Signal, 1)
            Lower = Minimum(Signal, 0)
            Magnitude = Absolute(Signal)
            Value = Clamp(Magnitude, Lower, Limit)
            Mean = MovingAverage { SampleCount: 4 }(Value)
            Low = MovingMinimum { SampleCount: 3 }(Value)
            High = MovingMaximum { SampleCount: 2 }(Value)
            From, To = MaximumDelta { SampleCount: 8 }(Value)
        }`)
    roundTrip(program)
    const calls = decompile(compile(program)).blocks.find(b => b.phase === 2).body
    assert.deepEqual(calls.slice(-4).map(c => c.config.SampleCount), [4, 3, 2, 8])
    assert.deepEqual(calls.at(-1).outputs, ['From', 'To'])
    const { binary, stats } = assemble(program)
    const view = new DataView(binary)
    const ids = Array.from({ length: stats.distinctOperations }, (_, i) => view.getUint32(24 + i * 4))
    for (let id = 10032; id <= 10043; id++) assert.ok(ids.includes(id))
})

test('sample windows reject invalid capacities and mismatched return counts', () => {
    const build = call => compile(parse(`target E78\nx\non Loop { ${call} }`))
    for (const name of ['MovingAverage', 'MovingMinimum', 'MovingMaximum']) {
        assert.throws(() => build(`y = ${name} { SampleCount: 0 }(x)`), /SampleCount/)
        assert.throws(() => build(`y = ${name} { SampleCount: 65536 }(x)`), /UINT16/)
    }
    assert.throws(() => build('a, b = MaximumDelta { SampleCount: 1 }(x)'), /SampleCount/)
    assert.throws(() => build('a = MaximumDelta { SampleCount: 2 }(x)'), /Expected 2 outputs/)
})

test('cycle counting and completed pulse measurements round trip without timer reads', () => {
    const program = parse(`target E78
        Position:EnginePosition
        OpenTick:tick
        CloseTick:tick
        on Startup { LastClose = StaticVariable { Type: "UINT32", Value: 0 } }
        on Loop {
            Revolutions, Cycles = EngineCycleCounter(Position)
            Bank = Modulo(Cycles, 2)
            NewPulse = NotEqual(LastClose, CloseTick)
            LastClose = Copy(CloseTick)
            Width = TickDifference(CloseTick, OpenTick)
        }`)
    roundTrip(program)
    const { binary, stats } = assemble(program)
    const view = new DataView(binary)
    const ids = Array.from({ length: stats.distinctOperations }, (_, i) => view.getUint32(24 + i * 4))
    for (const id of [10045, 10046, 20036, 40014]) assert.ok(ids.includes(id))
    assert.ok(!ids.includes(20009))
    const calls = decompile(binary).blocks.find(b => b.phase === 2).body
    assert.deepEqual(calls[0].outputs, ['Revolutions', 'Cycles'])
    assert.deepEqual(calls[0].inputs, ['Position'])
    assert.equal(calls[2].operation, 'NotEqual')
    assert.deepEqual(calls[2].inputs, ['LastClose', 'CloseTick'])
    assert.equal(calls[3].operation, 'Copy')
    assert.deepEqual(calls[3].inputs, ['CloseTick'])
    assert.deepEqual(calls[3].outputs, ['LastClose'])
    assert.deepEqual(calls[4].inputs, ['CloseTick', 'OpenTick'])
})

test('cycle counter and tick difference reject incorrect signatures', () => {
    const build = call => compile(parse(`target E78\nPosition:EnginePosition\non Loop { ${call} }`))
    assert.throws(() => build('Count = EngineCycleCounter(Position)'), /Expected 2 outputs and 1 inputs/)
    assert.throws(() => build('Width = TickDifference(0)'), /Expected 1 outputs and 2 inputs/)
})
