// Resolve the old input links before the editor filters decoders out of Inputs.
export default function upgradeEngineSensors(tune) {
    const sensors = tune.Engine?.find(item => item.EngineSensors)?.EngineSensors
    if (!sensors) return

    // Older static throttle values were saved in percent. The engine uses a fraction.
    const throttle = sensors.ThrottlePosition?.calculationValues?.Calculation_Static
    if (typeof throttle?.value === `number` && !throttle.unit) {
        throttle.value /= 100
        throttle.unit = `[0.0-1.0]`
    }

    if (!tune.Inputs) return

    const moved = new Map()
    for (const role of [`Crank`, `Cam`]) {
        const key = `${role}Position`
        const link = sensors[key]?.selection
        if (link?.type !== `ReluctorResult`) continue
        const input = tune.Inputs.find(item => `Inputs.${item.name}` === link.name)
        const decoder = input?.translationConfig
        if (typeof decoder?.selection !== `string` || !decoder.selection.startsWith(`Reluctor_`)) continue
        sensors[key] = decoder
        moved.set(link.name, `EngineParameters.${role} Position`)
    }
    if (!moved.size) return
    tune.Inputs = tune.Inputs.filter(input => !moved.has(`Inputs.${input.name}`))

    function updateReferences(value) {
        if (!value || typeof value !== `object`) return
        if ((value.type === `Record` || value.type === `ReluctorResult`) && moved.has(value.name))
            value.name = moved.get(value.name)
        for (const child of Object.values(value)) updateReferences(child)
    }
    updateReferences(tune)
}
