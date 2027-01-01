import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import webpack from 'webpack'

// Bundle the real serializer without loading browser controls for formulas and units.
const directory = await mkdtemp(join(tmpdir(), 'efigenie-serializer-'))
let buildConfig
try {
    const stats = await promisify(webpack)({
        mode: 'development',
        target: 'node',
        entry: fileURLToPath(new URL('../src/buildConfig.js', import.meta.url)),
        resolve: { alias: { './UI/UIUnit$': false, './Calculation/Calculation_Formula$': false } },
        output: { path: directory, filename: 'config.cjs', library: { type: 'commonjs2', export: 'default' } }
    })
    assert.equal(stats.hasErrors(), false, stats.toString('errors-only'))
    buildConfig = (await import(pathToFileURL(join(directory, 'config.cjs')))).default
} finally {
    await rm(directory, { recursive: true, force: true })
}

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
        const view = new DataView(buildConfig(expander(), processor))
        const word = i => view.getUint32(i * 4, endian === 'little')
        const words = Array.from({ length: word(0) / 4 + 1 }, (_, i) => word(i))
        assert.deepEqual(words.slice(0, 22), [
            100, 2, 0x45030c14, 5, 10001, 10000, 20009, 20015, 20017,
            17, 2,                      // group with two direct children
            0x100004, 1, 1, 0x200001,  // package returning CurrentTick
            0x30000b, endian === 'little' ? 10 : 80, // CAN read
            0x100009, 2, 2, 0, 0x400005 // output ID, forwarded input, CAN parse
        ])
    })
}

test('the forwarded CAN input counts toward the 255-slot package limit', () => {
    assert.throws(() => buildConfig(expander(255)), /at most 255 variable IDs/)
})

function wideInputs() {
    const tick = { name: 'CurrentTick', type: 'tick' }
    const input = (name, selection, calculation) => ({
        name, translationConfig: { selection, calculation, outputTypes: ['float'] }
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
            return new DataView(buildConfig({ type: 'TopExpander', Inputs, CAN: [], Outputs: [] }, processor))
        }

        const aligned = encode(wideInputs(), 8)
        assert.equal(aligned.getUint32(80, little), 0x300008)
        assert.equal(aligned.getBigInt64(96, little), 1n << 32n)
        assert.equal(aligned.getBigInt64(104, little), 1n << 33n)
        assert.equal(aligned.getBigUint64(160, little), 1n << 63n)
        assert.equal(aligned.getBigInt64(216, little), -(1n << 32n))

        // Removing one operation ID shifts the lookup by a word, requiring padding.
        const [lookup, , constant] = wideInputs()
        const padded = encode([lookup, constant], 8)
        assert.equal(padded.getUint32(76, little), 0x300009)
        assert.equal(padded.getBigInt64(96, little), 1n << 32n)
        assert.equal(padded.getBigInt64(136, little), -(1n << 32n))

        const wordAligned = encode(wideInputs(), 4)
        assert.equal(wordAligned.getUint32(80, little), 0x300008)
        assert.equal(wordAligned.getBigInt64(96, little), 1n << 32n)
        assert.equal(wordAligned.getBigUint64(156, little), 1n << 63n)
        assert.equal(wordAligned.getBigInt64(208, little), -(1n << 32n))
    })
}

test('omitted processor settings use the defaults on each build', () => {
    // Specify DOUBLE directly because automatic numeric selection uses FLOAT for fractions.
    const encode = processor => {
        const Inputs = ['first', 'second'].map(name => ({
            name, translationConfig: {
                selection: 'Package', outputTypes: ['float'],
                calculation: { value: [
                    { type: 'UINT32', value: 10005 },
                    { type: 'UINT8', value: [10, 0, 0, 0] },
                    { type: 'DOUBLE', value: 3.25 }
                ] }
            }
        }))
        return new DataView(buildConfig({ type: 'TopExpander', Inputs, CAN: [], Outputs: [] }, processor))
    }
    const custom = encode([{ type: 'DOUBLE', align: 4, endian: 'big' }])
    assert.equal(custom.getFloat64(104, false), 3.25)
    const defaults = encode([])
    assert.equal(defaults.getFloat64(112, true), 3.25)
})

test('groups count direct instructions after disabled writes are omitted', () => {
    const write = (name, condition) => ({
        name, selection: 'CAN_WriteData',
        calculation: { canID: 11, canBus: 0, interval: 1, packData: [], condition }
    })
    const disabled = write('off', { selection: 'Calculation_StaticBoolean', calculation: false })
    const view = new DataView(buildConfig({
        type: 'TopExpander', Inputs: [], Outputs: [], CAN: [write('on'), disabled]
    }))
    const word = offset => view.getUint32(offset, true)
    const root = 16 + word(12) * 4
    assert.equal(word(root + 4), 2) // CurrentTick and Interval
    const interval = root + 8 + (word(root + 8) & 0xfffff) * 4
    const nested = interval + 8 // Interval header and period
    assert.equal(word(nested) >>> 20, 0) // Group
    assert.equal(word(nested + 4), 2) // Pack and Write
})

test('empty engine groups contain an explicit zero count', () => {
    const view = new DataView(buildConfig({ type: 'TopEngine', Inputs: [], Engine: [], Fuel: [], Ignition: [] }))
    const word = offset => view.getUint32(offset, true)
    let root = 16 + word(12) * 4
    for (const count of [1, 0, 2, 0]) {
        const words = word(root) & 0xfffff
        assert.equal(word(root + 4), count)
        if (!count) assert.equal(words, 2)
        root += words * 4
    }
    assert.equal(root, word(0) + 4)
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
    const view = new DataView(buildConfig(tune))
    const word = at => view.getUint32(at, true)
    const id = at => word(16 + (word(at) >>> 20) * 4)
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
    return { view, word, packages, ops: packages(16 + word(12) * 4) }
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
    assert.throws(() => buildConfig(tune), /separate input pin/)
})

test('building a tune rejects an air mass method with missing inputs', () => {
    assert.throws(() => buildConfig(airTune({}, 'CylinderAirmass_MAF')), /requires MAF/)
    assert.throws(() => buildConfig(airTune({}, 'CylinderAirmass_SpeedDensity')), /requires MAP, air temperature/)
    assert.throws(() => buildConfig(airTune({}, 'CylinderAirmass_AlphaN')), /requires TPS/)
})
