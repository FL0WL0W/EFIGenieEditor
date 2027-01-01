import { declarations } from './variables.js'
import { operations } from './operations.js'

function preserveSignedZero(key, value) {
    return Object.is(value, -0) ? JSON.rawJSON('-0') : value
}

export function printFiles(program) {
    const data = Object.create(null)
    const shared = new Map()
    const indent = depth => '    '.repeat(depth)
    function format(key, value, node) {
        const json = JSON.stringify(value, preserveSignedZero)
        if (!Array.isArray(value) || (!['XAxis','YAxis','Table'].includes(key) && json.length <= 80)) return json
        const identity = key + ':' + json
        if (shared.has(identity)) return '@' + shared.get(identity)
        const base = (node.outputs?.[0] ?? ('Data' + node.operation)) + '.' + key
        let name = base
        for (let i = 2; Object.hasOwn(data, name); ++i) name = base + i
        shared.set(identity, name)
        data[name] = value
        return '@' + name
    }
    function body(nodes, depth) {
        return '{\n' + nodes.map(node => indent(depth+1) + call(node, depth+1) + '\n').join('') + indent(depth) + '}'
    }
    function call(node, depth) {
        const { operation, inputs = [], outputs = [], config = {} } = node
        let line = (outputs.length ? outputs.join(', ') + ' = ' : '') + operation
        const fields = Object.entries(config).filter(([, value]) => value !== undefined)
            .map(([key, value]) => key + ': ' + format(key, value, node))
        if (node.child) fields.push(operations.get(operation).child + ': ' + call(node.child, depth + 1))
        if (node.body) line += ' ' + body(node.body, depth)
        else if (node.child || fields.join(', ').length > 96) {
            const newline = '\n' + indent(depth + 1)
            line += ' {' + newline + fields.join(',' + newline) + '\n' + indent(depth) + '}'
        } else if (fields.length) line += ' { ' + fields.join(', ') + ' }'
        if (inputs.length || (!fields.length && !node.body)) line += '(' + inputs.join(', ') + ')'
        return line
    }

    const blocks = program.blocks.map(({ phase, body: nodes }) =>
        'on ' + ['', 'Startup', 'Loop', 'Startup, Loop'][phase] + ' ' + body(nodes, 0))
    const variables = declarations(program.variables, program.aliases)
    const files = {}
    const header = []
    if (program.target) header.push('target ' + program.target)
    if (Object.keys(data).length) {
        header.push('data "Data.json"')
        files['Data.json'] = JSON.stringify(data, preserveSignedZero, 2) + '\n'
    }
    if (program.processor) {
        const fields = program.processor.map(({ type, ...settings }) => type + ': ' + JSON.stringify(settings))
        header.push('processor { ' + fields.join(', ') + ' }')
    }
    const sections = [header.join('\n'), variables, ...blocks]
    files['Program.efig'] = sections.filter(Boolean).join('\n\n') + '\n'
    return files
}
