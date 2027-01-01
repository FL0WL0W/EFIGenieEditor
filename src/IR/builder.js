import { grouped, walk } from './variables.js'

const phases = { Startup: 1, Loop: 2 }

export function operation(name, config = {}, inputs = [], outputs = [], child) {
    return { operation: name, config, inputs, outputs, ...(child && { child }) }
}

// GUI references are qualified by unit or type. IR references are always names.
// A declaration can be used before its producer, including across phase boundaries.
export class ProgramBuilder {
    #blocks = []
    #body
    #names = new Map()
    #variables = new Map()
    #aliases = new Map()
    #temporaries = new Map()
    #reserved = new Set(['true', 'false', '_', 'Group'])

    constructor(target, enums = {}) {
        this.target = target
        this.enums = enums
    }

    #unique(base) {
        let name = base
        for (let i = 2; this.#reserved.has(name); ++i) name = base + '_' + i
        this.#reserved.add(name)
        return name
    }

    variable(name, { unit, type } = {}) {
        if (!name) throw new Error('Missing variable name')
        if (unit) type = Object.hasOwn(this.enums, unit) ? 'enum' : undefined
        else unit = undefined
        // A selector can accept several types, while its producer knows the
        // concrete one. Match either order, including forward references.
        const candidates = this.#names.get(name) ?? []
        const existing = candidates.find(v => v.unit === unit && (
            v.type === type || !v.type || !type || v.type.split('|').some(t => type.split('|').includes(t))
        ))
        if (existing) {
            if (!existing.type || existing.type.includes('|')) existing.type = type ?? existing.type
            return existing.name
        }

        const suffix = type === 'Record' ? 'Record' : unit === 'V' ? 'Voltage' : ''
        const base = name.replace(/\s/g, '').replace(/[^\w.]/g, '_').replace(/^([^a-zA-Z_])/, '_$1')
        const symbol = this.#unique(base + suffix)
        const variable = { name: symbol, display: name, unit, type }
        candidates.push(variable)
        this.#names.set(name, candidates)
        this.#variables.set(symbol, variable)
        return symbol
    }

    reference(ref) {
        return this.variable(ref.name, ref)
    }

    alias(output, source) {
        if (output !== source) this.#aliases.set(output, source)
        return source
    }

    // Slots may be reused sequentially. Asynchronous children need their own pool.
    temporary(slot = 0) {
        if (!this.#temporaries.has(slot)) {
            const name = this.#unique('temp' + slot)
            this.#variables.set(name, { name, display: '' })
            this.#temporaries.set(slot, name)
        }
        return this.#temporaries.get(slot)
    }

    emit(name, config = {}, inputs = [], outputs = [], child) {
        this.#body.push(operation(name, config, inputs, outputs, child))
        return outputs[0]
    }

    constant(output, value, type) {
        return this.emit('StaticVariable', { Value: value, ...(type && { Type: type }) }, [], [output])
    }

    group(generate, { isolated = false } = {}) {
        const previous = this.#body
        const temporaries = this.#temporaries
        this.#body = []
        if (isolated) this.#temporaries = new Map()
        try {
            generate()
            return { operation: 'Group', body: this.#body }
        } finally {
            this.#body = previous
            this.#temporaries = temporaries
        }
    }

    condition(predicate, generate) {
        this.emit('Condition', {}, [predicate], [], this.group(generate))
    }

    on(events, generate) {
        let phase = 0
        for (const event of [events].flat()) {
            if (!Object.hasOwn(phases, event)) throw new Error('Unknown phase ' + event)
            phase |= phases[event]
        }
        const { body } = this.group(generate, { isolated: true })
        this.#blocks.push({ phase, body })
    }

    #resolve(name) {
        if (!this.#aliases.has(name)) return name
        const seen = new Set()
        while (this.#aliases.has(name)) {
            if (seen.has(name)) throw new Error('Circular variable alias ' + name)
            seen.add(name)
            name = this.#aliases.get(name)
        }
        return name
    }

    build() {
        // Preserve binding order even when a parent constructs its child first.
        const variables = new Map()
        const bind = name => {
            if (name === '_') return name
            const symbol = this.#resolve(name)
            const variable = this.#variables.get(symbol)
            if (!variable) throw new Error('Unknown variable ' + name)
            variables.set(symbol, variable)
            return symbol
        }
        for (const block of this.#blocks) walk(block.body, node => {
            if (node.outputs) node.outputs = node.outputs.map(bind)
            if (node.inputs) node.inputs = node.inputs.map(value => typeof value === 'boolean' || Number.isFinite(value) ? value : bind(value))
        })

        const aliases = []
        for (const name of this.#aliases.keys()) {
            const alias = this.#resolve(name)
            if (!variables.has(alias)) continue
            const { display } = this.#variables.get(name)
            aliases.push({ name, display, alias })
        }
        return { target: this.target, variables: grouped(variables.values()), aliases, blocks: this.#blocks }
    }
}
