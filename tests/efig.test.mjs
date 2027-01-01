import test from 'node:test'
import assert from 'node:assert/strict'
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
