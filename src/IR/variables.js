export function walk(nodes, visit) {
    for (const node of nodes) {
        visit(node)
        if (node.child) walk([node.child], visit)
        if (node.body) walk(node.body, visit)
    }
}

function parentOf(name) {
    return name.substring(0, name.lastIndexOf('.'))
}

// The display label defaults to the words of the final component.
// Only overrides need space in the binary. The IR identifier stays intact.
function defaultDisplay(name) {
    const parent = parentOf(name)
    if (!parent) return name
    const key = name.slice(parent.length + 1)
    return parent + '.' + key.replace(/([a-z])([A-Z])/g, '$1 $2')
}

// Keep each parent's original order. Root variables come first.
export function grouped(variables) {
    const groups = new Map([['', []]])
    for (const variable of variables) {
        const parent = parentOf(variable.name)
        if (!groups.has(parent)) groups.set(parent, [])
        groups.get(parent).push(variable)
    }
    return [...groups.values()].flat()
}

export function declarations(variables, aliases = []) {
    const lines = []
    let previous = ''
    for (const v of grouped([...variables, ...aliases])) {
        const parent = parentOf(v.name)
        if (parent !== previous) lines.push(parent)
        previous = parent
        let line = parent ? '    ' + v.name.slice(parent.length + 1) : v.name
        if (v.type) line += ':' + (/^[a-zA-Z_][\w.]*$/.test(v.type) ? v.type : JSON.stringify(v.type))
        if (v.unit != null) line += '[' + (/^[\w/%°]+$/.test(v.unit) ? v.unit : JSON.stringify(v.unit)) + ']'
        if (v.display != null && v.display !== defaultDisplay(v.name)) {
            const label = parent && parentOf(v.display) === parent ? v.display.slice(parent.length + 1) : v.display
            line += ' ' + JSON.stringify(label)
        }
        if (v.alias) line += ' = ' + v.alias
        lines.push(line)
    }
    return lines.join('\n')
}

// Aliases never allocate an ID. Resolve after collecting all names so a group
// can reference a later group, including through another alias.
export function resolveAliases(variables, aliases = []) {
    const names = new Map()
    for (const v of [...variables, ...aliases]) {
        if (names.has(v.name) || ['_', 'true', 'false'].includes(v.name))
            throw new Error((v.location ?? 'Program') + ': Invalid or duplicate variable ' + v.name)
        names.set(v.name, v)
    }
    const resolved = new Map()
    for (const alias of aliases) {
        const path = new Set()
        let current = alias
        while (current.alias) {
            if (path.has(current.name)) throw new Error('Circular variable alias ' + current.name)
            path.add(current.name)
            const next = names.get(current.alias)
            if (!next) throw new Error((current.location ?? 'Program') + ': Unknown variable ' + current.alias)
            current = resolved.get(next.name) ?? next
        }
        for (const name of path) resolved.set(name, current)
    }
    return resolved
}

// Rebuild the editor's nested registry from the declarations in wire order.
export function variableMetadata({ variables, aliases = [] }) {
    const resolved = resolveAliases(variables, aliases)
    const metadata = Object.create(null)
    function add(v, id) {
        const display = v.display ?? defaultDisplay(v.name)
        if (!display) return
        const path = display.split('.')
        const key = path.pop()
        let group = metadata
        for (const part of path) group = group[part] ??= Object.create(null)
        const entry = { id }
        if (v.type) entry.type = v.type
        if (v.unit != null) entry.unit = v.unit
        group[key] = group[key] ? [group[key], entry].flat() : entry
    }
    variables.forEach((v, i) => add(v, i + 1))
    for (const alias of aliases) {
        const source = resolved.get(alias.name)
        const display = source.display ?? defaultDisplay(source.name)
        add({ ...source, ...alias, display: alias.display }, display || variables.indexOf(source) + 1)
    }
    metadata.VariableIncrement = variables.length
    return metadata
}
