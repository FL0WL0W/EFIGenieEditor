import test from 'node:test'
import assert from 'node:assert/strict'
import upgradeEngineSensors from '../src/Top/upgradeEngineSensors.js'

test('old position links move the decoder and pin settings into the correct engine sensor', () => {
    const crank = {
        selection: 'Reluctor_GM24x',
        calculationValues: { Reluctor_GM24x: { pin: 256, inverted: true, length: 100 } }
    }
    const cam = {
        selection: 'Reluctor_Universal1x',
        calculationValues: { Reluctor_Universal1x: { pin: 260, mode: 2, fallingPosition: { value: 234 } } }
    }
    const map = { name: 'MAP', translationConfig: { selection: 'MAP_GM1Bar' } }
    const mapLink = { selection: { name: 'Inputs.MAP', unit: 'Bar' } }
    const tune = {
        Inputs: [{ name: 'Phase', translationConfig: cam }, map, { name: 'Speed', translationConfig: crank }],
        Engine: [{ EngineSensors: {
            CrankPosition: { selection: { name: 'Inputs.Speed', type: 'ReluctorResult' } },
            CamPosition: { selection: { name: 'Inputs.Phase', type: 'ReluctorResult' } },
            ManifoldAbsolutePressure: mapLink
        } }],
        Dashboard: [{ name: 'Inputs.Phase', type: 'Record' }]
    }
    upgradeEngineSensors(tune)
    assert.deepEqual(tune.Inputs, [map])
    assert.deepEqual(tune.Engine[0].EngineSensors, {
        CrankPosition: crank, CamPosition: cam, ManifoldAbsolutePressure: mapLink
    })
    assert.equal(tune.Dashboard[0].name, 'EngineParameters.Cam Position')
    const saved = structuredClone(tune)
    upgradeEngineSensors(tune)
    assert.deepEqual(tune, saved)
})

test('unassigned sensors are never wired by input name alone', () => {
    const tune = {
        Inputs: [{ name: 'Cam', translationConfig: { selection: 'Reluctor_Universal1x' } }],
        Engine: [{ EngineSensors: { CamPosition: {}, CrankPosition: { selection: 'Reluctor_GM24x' } } }]
    }
    const saved = structuredClone(tune)
    upgradeEngineSensors(tune)
    assert.deepEqual(tune, saved)
})

test('legacy static throttle percentages convert to a fraction only once', () => {
    const throttle = { value: 50 }
    const ThrottlePosition = { selection: 'Calculation_Static', calculationValues: { Calculation_Static: throttle } }
    const tune = { Engine: [{ EngineSensors: { ThrottlePosition } }] }
    upgradeEngineSensors(tune)
    upgradeEngineSensors(tune)
    assert.deepEqual(throttle, { value: 0.5, unit: '[0.0-1.0]' })
})
