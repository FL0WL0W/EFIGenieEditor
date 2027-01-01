import test from 'node:test'
import assert from 'node:assert/strict'
import { generateIR } from '../src/generateIR.js'
import { variableMetadata } from '../src/IR/variables.js'
import { ProgramBuilder } from '../src/IR/builder.js'
import { compile } from '../src/IR/compiler.js'
import { decompile } from '../src/IR/decompiler.js'
import { printFiles } from '../src/IR/printer.js'
import { parseFiles } from '../src/IR/parser.js'

function expander(fields = 1) {
    const parseData = Array.from({ length: fields }, (_, i) => ({
        name: 'field' + i, bitLocation: 0, bitLength: 8, adder: 0, multiplier: 1
    }))
    return {
        type: 'TopExpander', Inputs: [], Outputs: [],
        CAN: [{ name: 'demo', selection: 'CAN_ReadData', calculation: { canID: 10, canBus: 0, parseData } }]
    }
}

for (const endian of ['little', 'big']) {
    test(endian + '-endian packages store the count and IDs before the child', () => {
        const processor = ['UINT8', 'UINT32', 'FLOAT'].map(type => ({
            type, endian, align: type === 'UINT8' ? 1 : 4
        }))
        const view = new DataView(compile(generateIR(expander()), processor))
        const word = i => view.getUint32(i * 4, endian === 'little')
        const words = Array.from({ length: word(3) / 4 + 4 }, (_, i) => word(i))
        assert.deepEqual(words.slice(2, 25), [
            0x45050c14, 100, 2, 5, 10001, 10000, 20009, 20015, 20017, 2,
            17, 2,                      // group with two direct children
            0x100004, 1, 1, 0x200001,  // package returning CurrentTick
            0x30000b, endian === 'little' ? 10 : 80, // CAN read
            0x100009, 2, 2, 0, 0x400005 // output ID, forwarded input, CAN parse
        ])
    })
}

test('the forwarded CAN input counts toward the 255-slot package limit', () => {
    assert.throws(() => compile(generateIR(expander(255)), []), /at most 255 variable IDs/)
})

function wideInputs() {
    const tick = { name: 'CurrentTick', type: 'tick' }
    const input = (name, selection, calculation) => ({
        name, translationConfig: { selection, calculation }
    })
    return [
        input('lookup', 'Calculation_LookupTable', {
            table: { xAxis: [0, 1], value: [2 ** 32, 2 ** 33] }, inputVariables: [tick]
        }),
        input('table', 'Calculation_2AxisTable', {
            table: { xAxis: [0, 1], yAxis: [0, 1], value: Array(4).fill(2 ** 63) }, inputVariables: [tick, tick]
        }),
        input('constant', 'Calculation_Static', { value: -(2 ** 32) })
    ]
}

for (const endian of ['little', 'big']) {
    test(endian + '-endian alignment includes the tune header and parent instructions', () => {
        const little = endian === 'little'
        const encode = (Inputs, alignment) => {
            const sizes = { UINT8: 1, UINT16: 2, UINT32: 4, FLOAT: 4, INT64: alignment, UINT64: alignment }
            const processor = Object.entries(sizes).map(([type, align]) => ({ type, align, endian }))
            return new DataView(compile(generateIR({ type: 'TopExpander', Inputs, CAN: [], Outputs: [] }), processor))
        }

        const aligned = encode(wideInputs(), 8)
        assert.equal(aligned.getUint32(92, little), 0x300009)
        assert.equal(aligned.getBigInt64(112, little), 1n << 32n)
        assert.equal(aligned.getBigInt64(120, little), 1n << 33n)
        assert.equal(aligned.getBigUint64(176, little), 1n << 63n)
        assert.equal(aligned.getBigInt64(232, little), -(1n << 32n))

        // Removing one operation ID shifts the lookup by a word, removing padding.
        const [lookup, , constant] = wideInputs()
        const padded = encode([lookup, constant], 8)
        assert.equal(padded.getUint32(88, little), 0x300008)
        assert.equal(padded.getBigInt64(104, little), 1n << 32n)
        assert.equal(padded.getBigInt64(144, little), -(1n << 32n))

        const wordAligned = encode(wideInputs(), 4)
        assert.equal(wordAligned.getUint32(92, little), 0x300008)
        assert.equal(wordAligned.getBigInt64(108, little), 1n << 32n)
        assert.equal(wordAligned.getBigUint64(168, little), 1n << 63n)
        assert.equal(wordAligned.getBigInt64(220, little), -(1n << 32n))
    })
}

test('omitted processor settings use the defaults on each build', () => {
    // Specify DOUBLE directly because automatic numeric selection uses FLOAT for fractions.
    const encode = processor => {
        const Inputs = ['first', 'second'].map(name => ({
            name, translationConfig: {
                selection: 'Calculation_Static',
                calculation: { valueType: 'DOUBLE', value: 3.25 }
            }
        }))
        return new DataView(compile(generateIR({ type: 'TopExpander', Inputs, CAN: [], Outputs: [] }), processor))
    }
    const custom = encode([{ type: 'DOUBLE', align: 4, endian: 'big' }])
    assert.equal(custom.getFloat64(116, false), 3.25)
    const defaults = encode([])
    assert.equal(defaults.getFloat64(120, true), 3.25)
})

test('groups count direct instructions after disabled writes are omitted', () => {
    const write = (name, condition) => ({
        name, selection: 'CAN_WriteData',
        calculation: { canID: 11, canBus: 0, interval: 1, packData: [], condition }
    })
    const disabled = write('off', { selection: 'Calculation_StaticBoolean', calculation: false })
    const view = new DataView(compile(generateIR({
        type: 'TopExpander', Inputs: [], Outputs: [], CAN: [write('on'), disabled]
    }), []))
    const word = offset => view.getUint32(offset, true)
    const root = 28 + word(20) * 4
    assert.equal(word(root + 4), 2) // CurrentTick and Interval
    const binding = root + 8 + (word(root + 8) & 0xfffff) * 4
    assert.equal(word(binding + 4), 1)
    assert.equal(word(binding + 8), word(root + 16)) // GetTick output
    const interval = binding + 12
    assert.equal(word(interval + 8), 0) // Keep phased CAN deadlines
    const nested = interval + 12
    assert.equal(word(nested) >>> 20, 0) // Group
    assert.equal(word(nested + 4), 2) // Pack and Write
})

test('engine and expander CAN sends share the loop tick and keep the condition outside the interval', () => {
    const write = (name, condition) => ({
        name, selection: 'CAN_WriteData',
        calculation: { canID: 42, canBus: 0, interval: 100, packData: [], condition }
    })
    for (const type of ['TopEngine', 'TopExpander']) {
        const config = {
            type, TargetDevice: 'E78', Inputs: [], Engine: [], Fuel: [], Ignition: [], Outputs: [],
            CANAvailable: true, CAN: [write('regular'), write('gated', { selection: 'Input_Digital', calculation: { pin: 103 } })]
        }
        const program = generateIR(config)
        const body = program.blocks[0].body
        assert.equal(body.filter(n => n.operation === 'GetTick').length, 1)
        const tick = body[0].outputs[0]
        assert.deepEqual(body[1].inputs, [tick])
        assert.deepEqual(body[3].inputs, [body[2].outputs[0], tick])
        assert.equal(body[3].operation, 'Condition')
        for (const interval of [body[1], body[3].child]) {
            assert.equal(interval.operation, 'Interval')
            assert.deepEqual(interval.config, { Period: 0.01 })
            assert.deepEqual(interval.child.body.map(n => n.operation), ['CANPackData', 'CANWriteData'])
        }
        const image = compile(parseFiles(printFiles(program)))
        assert.deepEqual(compile(parseFiles(printFiles(decompile(image)))), image)
    }
})

test('engine has shared inputs, startup latch and gated loop', () => {
    const view = new DataView(compile(generateIR({ type: 'TopEngine', Inputs: [], Engine: [], Fuel: [], Ignition: [] }), []))
    const word = offset => view.getUint32(offset, true)
    let root = 24 + word(20) * 4
    assert.equal(word(8), 0x45050c14)
    assert.equal(word(root), 3 | (1 << 2) | (2 << 4))
    root += 4
    for (const count of [1, 1, 2]) {
        const words = word(root) & 0xfffff
        assert.equal(word(root + 4), count)
        if (count === 2) {
            const firstPackage = root + 8
            const latch = word(firstPackage + 8)
            assert.equal(latch, word(root - 16)) // Startup StaticVariable output
            assert.equal(latch, word(firstPackage + 12)) // Or input
            assert.equal(latch, word(firstPackage + (word(firstPackage) & 0xfffff) * 4 + 8)) // Condition input
        }
        root += words * 4
    }
    assert.equal(root, word(12) + 16)
})

function airTune(sensors, method, Inputs = []) {
    const Rows = [0, 133.5, 360, 507, 720].map(TDC => ({ TDC }))
    return {
        type: 'TopEngine', Inputs, Fuel: [], Ignition: [],
        Engine: [
            { Cylinders: { Count: Rows.length, Rows, CylinderVolume: 0.5 } },
            { EngineSensors: { CrankPriority: 1, ...sensors } },
            { EngineCalculations: { CylinderAirmass: { selection: method },
                VolumetricEfficiency: { selection: 'Calculation_Static', calculation: 1 } } }
        ]
    }
}

function inputOperations(tune) {
    const view = new DataView(compile(generateIR(tune), []))
    const word = at => view.getUint32(at, true)
    const id = at => word(24 + (word(at) >>> 20) * 4)
    const packages = group => {
        assert.equal(id(group), 10001)
        let pos = group + 8
        return Array.from({ length: word(group + 4) }, () => {
            assert.equal(id(pos), 10000)
            const args = Array.from({ length: word(pos + 4) }, (_, i) => word(pos + 8 + i * 4))
            const child = pos + 8 + args.length * 4
            pos += (word(pos) & 0xfffff) * 4
            return { op: id(child), data: child + 4, args }
        })
    }
    return { view, word, packages, ops: packages(28 + word(20) * 4) }
}

test('MAP and MAF share one scheduled group with unique TDCs and a negative 270 degree offset', () => {
    const tune = airTune({
        ManifoldAbsolutePressure: { selection: { name: 'Inputs.MAP', unit: 'Bar' } },
        MassAirFlow: { selection: 'Input_Analog', calculation: { pin: 347, calibration: {
            selection: 'Calculation_Polynomial', inputUnits: ['V'], outputUnits: ['g/s'],
            calculation: { coeffecients: [1, 2], minValue: 0, maxValue: 100 }
        } } }
    }, 'CylinderAirmass_MAF', [{ name: 'MAP', translationConfig: {
        selection: 'MAP_GM1Bar', outputUnits: ['Bar'], calculation: {
            analogInput: { pin: 345 }, polynomial: { coeffecients: [0, 1], minValue: 0, maxValue: 1 }
        }
    } }])
    const { view, word, packages, ops } = inputOperations(tune)
    assert.equal(ops.filter(item => item.op === 40013).length, 1)
    assert.equal(ops.some(item => item.op === 20001), false)
    const { data, args } = ops.find(item => item.op === 40013)
    const constant = id => ops.find(item => item.op === 10005 && item.args[0] === id).data + 4
    assert.equal(args[0], ops.find(item => item.op === 40003).args[0])
    assert.equal(view.getInt16(constant(args[1]), true), -270)
    assert.equal(view.getInt8(constant(args[2])), 0)
    assert.equal(word(data + 4), 4)
    assert.deepEqual(Array.from({ length: 4 }, (_, i) => view.getFloat32(data + 8 + 4 * i, true)), [0, 133.5, 360, 507])
    const samples = packages(data + 24)
    assert.deepEqual(samples.map(item => item.op), [20001, 10004, 20001, 10004])
    assert.deepEqual([samples[0], samples[2]].map(item => view.getUint16(item.data, true)), [345, 347])
    assert.equal(ops.find(item => item.op === 10012).args[1], samples[3].args[0])
})

test('only the primary cam supplies engine sync and additional cams require separate pins', () => {
    const cam = pin => ({ selection: 'Reluctor_Universal1x', calculation: { pin, length: 8, mode: 1, risingPosition: 0 } })
    const tune = airTune({ CamPosition: cam(260), AdditionalCams: [{ Id: 2, ...cam(257) }] })
    const { ops } = inputOperations(tune)
    const cams = ops.filter(item => item.op === 30002)
    assert.equal(cams.length, 2)
    assert.notEqual(cams[0].args[0], cams[1].args[0])
    assert.equal(ops.find(item => item.op === 40003).args[2], cams[0].args[0])
    assert.equal(ops.some(item => item.op === 40013), false)
    tune.Engine[1].EngineSensors.AdditionalCams[0].calculation.pin = 260
    assert.throws(() => generateIR(tune), /separate input pin/)
})

test('building a tune rejects an air mass method with missing inputs', () => {
    assert.throws(() => generateIR(airTune({}, 'CylinderAirmass_MAF')), /requires MAF/)
    assert.throws(() => generateIR(airTune({}, 'CylinderAirmass_SpeedDensity')), /requires MAP, air temperature/)
    assert.throws(() => generateIR(airTune({}, 'CylinderAirmass_AlphaN')), /requires TPS/)
})

test('GUI engine and expander projects round trip including aliases, CAN and variable metadata', () => {
    const engine = airTune({
        CamPosition: { selection: 'Reluctor_Universal1x', calculation: { pin: 260, length: 8, mode: 1, risingPosition: 0 } }
    })
    for (const template of [engine, expander(3)]) {
        for (const TargetDevice of ['E78', 'ESP32C6_Expander']) {
            const input = { ...template, TargetDevice }
            const program = generateIR(structuredClone(input))
            const files = printFiles(program)
            assert.ok(files['Program.efig'])
            if (files['Data.json']) assert.equal(JSON.parse(files['Data.json']).Logging, undefined)
            const header = files['Program.efig'].split(/^on /m)[0]
            assert.doesNotMatch(header, /^variable |^metadata /m)
            assert.deepEqual(parseFiles(files).variables.map(v => v.name), program.variables.map(v => v.name))
            assert.deepEqual(compile(parseFiles(files)), compile(program))
            if (template === engine) {
                assert.match(files['Program.efig'], /SyncedOnce = StaticVariable/)
                assert.match(files['Program.efig'], /SyncedOnce = Or\(SyncedOnce, EngineSyncedId\)/)
            }
        }
    }
})

test('raw inputs, aliases and conversions use symbolic declarations without type arrays', () => {
    const tune = {
        type: 'TopExpander', TargetDevice: 'E78', CAN: [],
        Inputs: [{
            name: 'pressure', rawConfig: { selection: 'Input_Analog', calculation: { pin: 345 } },
            translationConfig: {
                selection: 'Calculation_Polynomial', inputUnits: ['V'], outputUnits: ['Bar'],
                calculation: { minValue: 0, maxValue: 1, coeffecients: [0, 1] }
            }
        }],
        Outputs: [
            { name: 'copy', selection: { name: 'Inputs.pressure', unit: 'Bar' } },
            { name: 'converted', selection: { name: 'Outputs.copy', unit: 'Bar' }, outputUnits: ['kPa'] }
        ]
    }
    const program = generateIR(tune)
    const [, read, polynomial, conversion] = program.blocks[0].body
    assert.deepEqual(polynomial.inputs, read.outputs)
    assert.deepEqual(conversion.inputs, polynomial.outputs)
    assert.equal(conversion.operation, 'UnitConversion')
    assert.deepEqual(conversion.config, { Multiplier: 100, Adder: 0 })
    assert.equal(program.variables.length, 4)
    assert.equal(variableMetadata(program).Outputs.copy.id, 'Inputs.pressure')
    assert.deepEqual(variableMetadata(program).Outputs.converted.id, program.variables.findIndex(v => v.name === conversion.outputs[0]) + 1)
    assert.deepEqual(compile(parseFiles(printFiles(program))), compile(program))
    tune.Outputs[1].outputUnits = ['s']
    assert.throws(() => generateIR(tune), /Cannot convert Bar to s/)
})

test('formulas infer boolean and numeric outputs and reuse scratch storage', () => {
    const tune = {
        type: 'TopExpander', TargetDevice: 'E78', CAN: [],
        Inputs: [{ name: 'RPM', translationConfig: {
            selection: 'Calculation_Static', calculation: 500, outputUnits: ['RPM']
        } }],
        Outputs: ['rpm > 100', 'rpm + 20'].map((formula, i) => ({
            name: 'result' + i, selection: 'Calculation_Formula',
            calculation: { formula, parameterValues: { rpm: { selection: { name: 'Inputs.RPM', unit: 'RPM' } } } }
        }))
    }
    const program = generateIR(tune)
    const [, rpm, first, comparison, second, sum] = program.blocks[0].body
    assert.equal(comparison.operation, 'GreaterThan')
    assert.equal(sum.operation, 'Add')
    assert.deepEqual(first.outputs, second.outputs)
    assert.deepEqual(comparison.inputs, [...rpm.outputs, ...first.outputs])
    assert.equal(variableMetadata(program).Outputs.result0.type, 'bool')
    assert.equal(variableMetadata(program).Outputs.result1.type, 'float')
    assert.equal(variableMetadata(program)[first.outputs[0]], undefined)
    assert.deepEqual(compile(parseFiles(printFiles(program))), compile(program))
})

test('CAN generation is repeatable with frozen values and per-tune enums', () => {
    const tune = expander()
    tune.TargetDevice = 'E78'
    tune.enums = { Gear: [{ value: 0, label: 'Neutral' }] }
    tune.CAN[0].calculation.parseData[0].unit = 'Gear'
    tune.CAN.push({
        name: 'Test', selection: 'CAN_WriteData',
        calculation: { canID: 12, canBus: 0, interval: 1, packData: [{
            variable: { selection: 'Calculation_Static', calculation: 4 },
            bitLocation: 0, bitLength: 8, multiplier: 1, adder: 0
        }] }
    })
    function freeze(object) {
        for (const entry of Object.values(object)) if (entry && typeof entry === 'object') freeze(entry)
        Object.freeze(object)
    }
    freeze(tune)
    const program = generateIR(tune)
    assert.equal(variableMetadata(program).CANParameters.demo.field0.type, 'enum')
    assert.equal(variableMetadata(generateIR({ ...tune, enums: {} })).CANParameters.demo.field0.type, undefined)
    assert.deepEqual(generateIR(tune), program)
    assert.deepEqual(compile(parseFiles(printFiles(program))), compile(program))
})

test('the IR builder preserves numeric and boolean literals alongside variable references', () => {
    const builder = new ProgramBuilder('E78')
    const input = builder.variable('Input')
    const output = builder.variable('Output')
    builder.on('Loop', () => builder.emit('Select', {}, [false, input, 0], [output]))
    const program = builder.build()
    assert.deepEqual(program.blocks[0].body[0].inputs, [false, input, 0])
    assert.deepEqual(compile(parseFiles(printFiles(program))), compile(program))
})

test('asynchronous children use separate temporaries and circular aliases fail', () => {
    const builder = new ProgramBuilder('E78')
    const outer = builder.temporary()
    builder.group(() => assert.notEqual(builder.temporary(), outer), { isolated: true })
    assert.equal(builder.temporary(), outer)
    const a = builder.variable('A')
    const b = builder.variable('B')
    builder.alias(a, b)
    builder.alias(b, a)
    assert.throws(() => builder.build(), /Circular variable alias/)
})

test('broad GUI type filters resolve to a single concrete variable in either order', () => {
    const builder = new ProgramBuilder('E78')
    const before = builder.reference({ name: 'Ready', type: 'bool|float|enum' })
    const ready = builder.variable('Ready', { type: 'bool' })
    assert.equal(ready, before)
    assert.equal(builder.reference({ name: 'Ready', type: 'bool|float' }), ready)
    builder.on('Loop', () => builder.constant(ready, true))
    const program = builder.build()
    assert.equal(program.variables.length, 1)
    assert.equal(program.variables[0].type, 'bool')
})

test('a counter needs only its selection and a polynomial needs a source', () => {
    const tune = { type: 'TopExpander', TargetDevice: 'E78', Inputs: [], CAN: [],
        Outputs: [{ name: 'count', selection: 'Calculation_Counter' }] }
    const program = generateIR(tune)
    const add = program.blocks[0].body.at(-1)
    assert.equal(add.operation, 'Add')
    assert.equal(add.inputs[0], add.outputs[0])
    assert.deepEqual(compile(parseFiles(printFiles(program))), compile(program))
    tune.Inputs.push({ name: 'MAP', translationConfig: { selection: 'Calculation_Polynomial' } })
    assert.throws(() => generateIR(tune), /Missing input for Inputs.MAP/)
})
