import test from 'node:test'
import assert from 'node:assert/strict'
import { bindBanks, evenTDC, ignitionOutputs, timedOutputs, upgradeCylinderBanks } from '../src/Top/cylinderTiming.js'

const board = {
    Ignition: { pinType: 'ignition', allowInverted: false, allowHighZ: false },
    Injector: { pinType: 'injector', allowInverted: false, allowHighZ: false },
    Pins: [
        { value: 201, supportedModes: 'digitalout ignition' },
        { value: 202, supportedModes: 'digitalout injector' },
        { value: 209, supportedModes: 'digitalout injector' },
        { value: 210, supportedModes: 'digitalout' },
        { value: 211, supportedModes: 'digitalout' },
        { value: 252, supportedModes: 'digitalout' }
    ]
}

test('cylinder defaults span one cycle in cylinder order', () => {
    assert.deepEqual(evenTDC(1), [0])
    assert.deepEqual(evenTDC(3), [0, 240, 480])
    for (const count of [0, -1, 2.5, 256, NaN]) assert.throws(() => evenTDC(count), RangeError)
})

test('unassigned outputs are skipped independently and keep each cylinder’s TDC', () => {
    const rows = [
        { TDC: 0, Injector: { pin: 202 } },
        { TDC: 540, Injector: { pin: 0xffff } },
        { TDC: 179.5, Injector: { pin: 209 }, Ignition: { pin: 201 } },
        { TDC: 360 }
    ]
    const pairs = type => timedOutputs(rows, type, board).map(output => [output.pin, output.TDC])
    assert.deepEqual(pairs('Injector'), [[202, 0], [209, 179.5]])
    assert.deepEqual(pairs('Ignition'), [[201, 179.5]])
    rows[2].TDC = NaN
    assert.throws(() => pairs('Ignition'), /TDC for cylinder 3/)
})

test('wrong output types and unsupported pins cannot be encoded', () => {
    for (const pin of [201, 210, 211, 252, 999])
        assert.throws(() => timedOutputs([{ TDC: 0, Injector: { pin } }], 'Injector', board), /Invalid Injector pin/)
    assert.throws(() => timedOutputs([{ TDC: 0, Ignition: { pin: 202 } }], 'Ignition', board), /Invalid Ignition pin/)
})

test('inversion and high Z permissions are independent of the digital input capability', () => {
    const output = { pin: 202, inverted: true, highZ: true }
    const rows = [{ TDC: 180, Injector: output }]
    for (const allowInverted of [false, true]) {
        for (const allowHighZ of [false, true]) {
            const target = { ...board, Injector: { ...board.Injector, allowInverted, allowHighZ } }
            assert.deepEqual(timedOutputs(rows, 'Injector', target),
                [{ TDC: 180, pin: 202, inverted: allowInverted, highZ: allowHighZ }])
        }
    }
})

test('one ignition operation per coil keeps all its firing angles in crank order', () => {
    const target = { ...board, Pins: [...board.Pins, { value: 217, supportedModes: 'digitalout ignition' }] }
    const rows = [360, 540, 0, 180].map((TDC, i) => ({ TDC, Ignition: { pin: i % 2 ? 217 : 201 } }))
    assert.deepEqual(ignitionOutputs(rows, target).map(coil => [coil.pin, coil.angles]),
        [[201, [0, 360]], [217, [180, 540]]])
    for (const row of rows) row.Ignition.pin = 201
    assert.deepEqual(ignitionOutputs(rows, target).map(coil => coil.angles), [[0, 180, 360, 540]])
    assert.equal(rows[0].TDC, 360)
})

test('shared outputs reject conflicting polarity or indistinguishable float angles', () => {
    const target = { ...board, Ignition: { ...board.Ignition, allowInverted: true, allowHighZ: true } }
    const pair = (a, b, options = {}) => ignitionOutputs([
        { TDC: a, Ignition: { pin: 201 } },
        { TDC: b, Ignition: { pin: 201, ...options } }
    ], target)
    assert.throws(() => pair(0, 360, { inverted: true }), /conflicting/)
    assert.throws(() => pair(0, 360, { highZ: true }), /conflicting/)
    assert.throws(() => pair(0, 720), /duplicate/)
    assert.throws(() => pair(180, 180.000001), /duplicate/)
})

test('bank names and positions can change without changing variable references', () => {
    const primary = { Id: 1, Name: 'Primary', Properties: { InjectorPositionAt: 0 } }
    const secondary = { Id: 3, Name: 'Secondary', Properties: { InjectorPositionAt: 2 } }
    const rows = [
        { TDC: 0, Injector: [null, { pin: 202 }] },
        { TDC: 360, Injector: [{ pin: 209 }, null] }
    ]
    const list = [{ AFR: {} }, { InjectorBanks: [primary, secondary] }, { name: 'custom' }]
    const result = bindBanks(list, 'Injector', rows, board, new Map())
    assert.equal(result[0], list[0])
    assert.equal(result[3], list[2])
    const outputs = result[4].InjectorOutputs
    assert.deepEqual(outputs.map(x => [x.pin, x.TDC, x.injectAt]), [[209, 360, 0], [202, 0, 2]])
    assert.equal(outputs[0].prefix, 'FuelParameters')
    assert.notEqual(outputs[1].prefix, outputs[0].prefix)
    assert.equal(result[2].InjectorProperties.prefix, outputs[1].prefix)
    const renamed = [{ InjectorBanks: [{ ...secondary, Name: 'Port' }] }]
    const remainingRows = rows.map(row => ({ ...row, Injector: row.Injector.slice(1) }))
    const [properties, remaining] = bindBanks(renamed, 'Injector', remainingRows, board, new Map())
    assert.equal(properties.InjectorProperties.prefix, outputs[1].prefix)
    assert.deepEqual(remaining.InjectorOutputs, [outputs[1]])
})

test('a shared coil belongs to one ignition bank and cannot be driven by a second scheduler', () => {
    const target = { ...board, Pins: [...board.Pins, { value: 217, supportedModes: 'ignition' }] }
    const banks = [{ IgnitionBanks: [
        { Id: 1, Name: 'Leading', Properties: {} },
        { Id: 2, Name: 'Trailing', Properties: {} }
    ] }]
    const rows = [360, 0].map(TDC => ({ TDC, Ignition: [{ pin: 201 }, { pin: 217 }] }))
    const bind = () => bindBanks(banks, 'Ignition', rows, target, new Map())
    const outputs = bind().at(-1).IgnitionOutputs
    assert.deepEqual(outputs.map(x => [x.pin, x.angles]), [[201, [0, 360]], [217, [0, 360]]])
    assert.notEqual(outputs[0].prefix, outputs[1].prefix)
    rows[0].Ignition[1].pin = 201
    assert.throws(bind, /Pin 201 assigned more than once/)
})

test('injectors cannot share pins with other injectors or ignition', () => {
    const target = { ...board, Injector: { pinType: 'digitalout' } }
    const injectors = [{ InjectorBanks: [{ Id: 1, Name: 'Primary', Properties: {} }] }]
    const ignition = [{ IgnitionBanks: [{ Id: 1, Name: 'Leading', Properties: {} }] }]
    const rows = [0, 360].map(TDC => ({ TDC, Injector: [{ pin: 201 }], Ignition: [{ pin: 201 }] }))
    const used = new Map()
    assert.throws(() => bindBanks(injectors, 'Injector', rows, target, new Map()), /assigned more than once/)
    bindBanks(ignition, 'Ignition', rows, target, used)
    assert.throws(() => bindBanks(injectors, 'Injector', rows.slice(0, 1), target, used), /assigned more than once/)
})

test('opening a single-bank tune preserves decoder links, injector settings and cylinder pins', () => {
    const sensors = {
        CrankPosition: { selection: { name: 'Inputs.Crank', type: 'ReluctorResult' } },
        CamPosition: { selection: { name: 'Inputs.Cam', type: 'ReluctorResult' } }
    }
    const fuel = { InjectorEnable: { selection: 'Calculation_StaticBoolean' }, InjectorPositionAt: 2 }
    const spark = { IgnitionDwell: { selection: 'Calculation_Static' } }
    const tune = {
        Engine: [{ Cylinders: { Count: 2, Rows: [
            { TDC: 0, Ignition: { pin: 201 }, Injector: { pin: 202 } },
            { TDC: 360, Ignition: { pin: 201 } }
        ] } }, { EngineSensors: structuredClone(sensors) }],
        Fuel: [{ AFR: {} }, { InjectorProperties: structuredClone(fuel) }],
        Ignition: [{ IgnitionProperties: structuredClone(spark) }]
    }
    upgradeCylinderBanks(tune)
    assert.deepEqual(tune.Engine[1].EngineSensors, sensors)
    assert.deepEqual(tune.Fuel[1], { InjectorBanks: [{ Id: 1, Name: 'Injector', Properties: fuel }] })
    assert.deepEqual(tune.Ignition[0], { IgnitionBanks: [{ Id: 1, Name: 'Ignition', Properties: spark }] })
    const rows = tune.Engine[0].Cylinders.Rows
    assert.deepEqual(rows[1].Injector, [null])
    const used = new Map()
    assert.deepEqual(bindBanks(tune.Ignition, 'Ignition', rows, board, used).at(-1).IgnitionOutputs[0].angles, [0, 360])
    assert.equal(bindBanks(tune.Fuel, 'Injector', rows, board, used).at(-1).InjectorOutputs[0].pin, 202)
    const converted = structuredClone(tune)
    upgradeCylinderBanks(tune)
    assert.deepEqual(tune, converted)
})
