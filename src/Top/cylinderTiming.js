export function evenTDC(count) {
    if (!Number.isInteger(count) || count < 1 || count > 255)
        throw new RangeError('Cylinder count must be an integer between 1 and 255')
    return Array.from({ length: count }, (_, index) => index * 720 / count)
}

// Convert the single-output cylinder format on the freshly parsed tune, before
// the Engine tab restores the pin selectors and Fuel and Ignition load their banks.
export function upgradeCylinderBanks(tune) {
    const rows = tune.Engine?.find(item => item.Cylinders)?.Cylinders.Rows
    if (!rows) return
    for (const [tab, role] of [[tune.Ignition, `Ignition`], [tune.Fuel, `Injector`]]) {
        const key = `${role}Properties`
        const item = tab?.find(item => item[key])
        if (!item) continue
        item[`${role}Banks`] = [{ Id: 1, Name: role, Properties: item[key] }]
        delete item[key]
        for (const row of rows) {
            if (!Array.isArray(row[role])) row[role] = [row[role] ?? null]
        }
    }
}

export function timedOutputs(rows, outputType, pinOut) {
    const rules = pinOut?.[outputType]
    return rows.flatMap((row, index) => {
        const output = row[outputType]
        const pin = output?.pin
        if (pin == null || pin === 0xFFFF) return []
        const modes = pinOut?.Pins.find(candidate => candidate.value === pin)?.supportedModes.split(` `)
        if (!rules || !modes?.includes(rules.pinType))
            throw new RangeError(`Invalid ${outputType} pin for cylinder ${index + 1}`)
        const TDC = row.TDC
        if (!Number.isFinite(TDC) || TDC < 0 || TDC > 720)
            throw new RangeError(`Check the TDC for cylinder ${index + 1}`)
        return [{
            TDC, pin,
            inverted: rules.allowInverted && !!output.inverted,
            highZ: rules.allowHighZ && !!output.highZ
        }]
    })
}

// A physical coil has one dwell state, even when several cylinders share it.
export function ignitionOutputs(rows, pinOut) {
    const coils = new Map()
    for (const { TDC, pin, inverted, highZ } of timedOutputs(rows, `Ignition`, pinOut)) {
        if (!coils.has(pin)) coils.set(pin, { pin, inverted, highZ, angles: [] })
        const coil = coils.get(pin)
        if (coil.inverted !== inverted || coil.highZ !== highZ)
            throw new RangeError(`Ignition pin ${pin} has conflicting output settings`)
        const angle = Math.fround(TDC)
        coil.angles.push(angle === 720 ? 0 : angle)
    }
    for (const coil of coils.values()) {
        coil.angles.sort((a, b) => a - b)
        if (new Set(coil.angles).size !== coil.angles.length)
            throw new RangeError(`Ignition pin ${coil.pin} has duplicate TDC angles`)
    }
    return [...coils.values()]
}

// User-facing names can change without invalidating formulas or dashboard references.
export function bankPrefix(role, id) {
    const root = role === `Injector` ? `FuelParameters` : `IgnitionParameters`
    return id === 1 ? root : `${root}.Bank ${id}`
}

export function bindBanks(items, role, rows, pinOut, usedPins) {
    const outputs = []
    const ids = new Set()
    const calculations = items.flatMap(item => {
        const banks = item[`${role}Banks`]
        if (!banks) return [item]
        return banks.map(({ Id, Name, Properties }, index) => {
            if (!Number.isSafeInteger(Id) || Id < 1 || ids.has(Id))
                throw new RangeError(`Invalid ${role} bank ID ${Id}`)
            ids.add(Id)
            const prefix = bankPrefix(role, Id)
            const assignments = rows.map(row => ({ TDC: row.TDC, [role]: row[role]?.[index] }))
            const pins = role === `Ignition` ? ignitionOutputs(assignments, pinOut) : timedOutputs(assignments, role, pinOut)
            for (const output of pins) {
                if (usedPins.has(output.pin))
                    throw new RangeError(`Pin ${output.pin} assigned more than once (${usedPins.get(output.pin)} and ${Name})`)
                usedPins.set(output.pin, Name)
                outputs.push({ ...output, prefix, injectAt: Properties.InjectorPositionAt })
            }
            return { [`${role}Properties`]: { ...Properties, prefix } }
        })
    })
    // Run schedulers after the tab's calculations, including any custom calculations.
    return [...calculations, { [`${role}Outputs`]: outputs }]
}
