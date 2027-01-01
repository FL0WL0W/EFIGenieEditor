import { variableMetadata } from './variables.js'
import { operations } from './operations.js'

// The caller supplies file access. The browser can only see files explicitly selected.
export function parse(source, filename = 'Program.efig', read = () => undefined) {
    const program = { variables: [], aliases: [], blocks: [] }
    const data = new Map()
    const included = new Set()

    function parseFile(text, file) {
        if (included.has(file)) throw new Error(file + ':1:1: Duplicate or circular include')
        included.add(file)
        const tokens = []
        let line = 1, column = 1
        const lexer = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|2AxisTable\b|[a-zA-Z_][\w.]*|-?(?:0x[\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|./gy
        for (const [word] of text.matchAll(lexer)) {
            if (!/^(?:\s|\/\/|\/\*)/.test(word)) tokens.push({ word, line, column, location: `${file}:${line}:${column}` })
            const lines = word.split('\n')
            line += lines.length - 1
            column = lines.length === 1 ? column + word.length : 1 + lines.at(-1).length
        }
        tokens.push({ word: '', location: `${file}:${line}:${column}` })
        let i = 0
        const peek = () => tokens[i].word
        function error(message, at = i) { throw new SyntaxError(tokens[at].location + ': ' + message) }
        function take(word) {
            if (peek() !== word) return false
            ++i
            return true
        }
        function expect(word) {
            if (!take(word)) error(`Expected '${word}', got '${peek() || 'end of file'}'`)
        }
        function string() {
            if (!peek().startsWith('"')) error('Expected a quoted string')
            try { return JSON.parse(tokens[i++].word) } catch { error('Invalid string', i - 1) }
        }
        function name() {
            if (!/^(?:[a-zA-Z_][\w.]*|2AxisTable)$/.test(peek())) error('Expected name')
            return tokens[i++].word
        }
        function sequence(end, item) {
            const items = []
            while (!take(end)) {
                items.push(item())
                if (!take(',')) { expect(end); break }
            }
            return items
        }
        function literal() {
            if (take('true')) return true
            if (take('false')) return false
            if (peek().startsWith('"')) return string()
            if (take('@')) {
                const key = name()
                if (!data.has(key)) error('Unknown data @' + key, i - 1)
                return data.get(key)
            }
            if (take('[')) return sequence(']', literal)
            if (take('{')) return fields({})
            if (/^[\d.-]/.test(peek())) {
                const word = tokens[i++].word
                const number = word.startsWith('-0x') ? -Number(word.slice(1)) : Number(word)
                if (!Number.isFinite(number)) error('Invalid number', i - 1)
                return number
            }
            error('Expected literal or @data reference')
        }
        function fields(node) {
            const config = Object.create(null)
            sequence('}', () => {
                const key = peek().startsWith('"') ? string() : name()
                expect(':')
                if (Object.hasOwn(config, key)) error('Duplicate field ' + key)
                if (key === operations.get(node.operation)?.child) {
                    if (node.child) error('Duplicate child')
                    node.child = call()
                } else config[key] = literal()
            })
            return config
        }
        function body() {
            expect('{')
            const nodes = []
            while (!take('}')) {
                if (!peek()) error('Unclosed block')
                nodes.push(call())
                take(';')
            }
            return nodes
        }
        function call() {
            const node = { location: tokens[i].location, outputs: [], inputs: [], config: {} }
            if (tokens[i + 1]?.word === '=' || tokens[i + 1]?.word === ',') {
                do {
                    if (['true', 'false'].includes(peek())) error('Reserved literal')
                    node.outputs.push(name())
                } while (take(','))
                expect('=')
            }
            node.operation = name()
            if (!operations.has(node.operation)) error('Unknown operation ' + node.operation, i - 1)
            if (node.operation === 'Group') node.body = body()
            else if (take('{')) node.config = fields(node)
            if (take('(')) node.inputs = sequence(')', () =>
                /^(?:[a-zA-Z_])/.test(peek()) && !['true','false'].includes(peek()) ? name() : literal())
            return node
        }
        const parents = []
        function declaration() {
            const start = tokens[i]
            while (parents.length && start.column <= parents.at(-1).column) parents.pop()
            const parent = parents.at(-1)
            if (parent && start.column !== parent.indent) error('Inconsistent declaration indentation')
            const prefix = parent ? parent.name + '.' : ''
            let key = parent && /^\d/.test(peek()) ? tokens[i++].word : name()
            if (parent && /^\d/.test(key) && tokens[i].line === start.line &&
                tokens[i].column === start.column + key.length && /^\w/.test(peek())) key += name()
            const symbol = prefix + key
            if (tokens[i].line > start.line && tokens[i].column > start.column) {
                parents.push({ name: symbol, column: start.column, indent: tokens[i].column })
                return
            }
            if (['true', 'false', '_'].includes(symbol)) error('Reserved variable name', i - 1)
            const v = { name: symbol, location: start.location }
            if (take(':')) v.type = peek().startsWith('"') ? string() : name()
            if (take('[')) {
                const unit = []
                while (peek() && peek() !== ']') unit.push(peek().startsWith('"') ? string() : tokens[i++].word)
                expect(']')
                v.unit = unit.join('')
            }
            if (peek().startsWith('"')) {
                const label = string()
                v.display = !label || label.includes('.') ? label : prefix + label
            }
            if (take('=')) {
                v.alias = name()
                program.aliases.push(v)
            } else program.variables.push(v)
            if (tokens[i].line === start.line && peek() !== ';') error('Expected end of declaration')
        }
        const directive = keyword => peek() === keyword && tokens[i+1].line === tokens[i].line &&
            ![':', '[', '='].includes(tokens[i+1].word) && take(keyword)
        while (peek()) {
            const location = tokens[i].location
            if (directive('target')) {
                if (program.target) error('Duplicate target')
                program.target = peek().startsWith('"') ? string() : name()
            } else if (directive('include') || directive('data')) {
                const isData = tokens[i-1].word === 'data'
                const path = string()
                const contents = read(path, file)
                if (typeof contents !== 'string') error('Missing file ' + path, i - 1)
                if (isData) {
                    let object
                    try { object = JSON.parse(contents) } catch (e) { error(path + ': ' + e.message, i - 1) }
                    if (!object || typeof object !== 'object' || Array.isArray(object)) error('Expected data object')
                    for (const [key, value] of Object.entries(object)) {
                        if (data.has(key)) error('Duplicate data key ' + key)
                        data.set(key, value)
                    }
                } else parseFile(contents, path)
            } else if (directive('processor')) {
                if (program.processor) error('Duplicate processor definition')
                expect('{')
                program.processor = Object.entries(fields({})).map(([type, settings]) => ({ ...settings, type }))
            } else if (directive('on')) {
                let phase = 0
                do {
                    const bit = take('Startup') ? 1 : take('Loop') ? 2 : 0
                    if (!bit || (phase & bit)) error('Expected unique Startup or Loop phase')
                    phase |= bit
                } while (take(','))
                program.blocks.push({ location, phase, body: body() })
            } else declaration()
            take(';')
        }
    }
    parseFile(source, filename)
    return program
}

export function parseFiles(files, main = 'Program.efig') {
    if (!Object.hasOwn(files, main)) throw new Error('Missing ' + main)
    return parse(files[main], main, path => Object.hasOwn(files, path) ? files[path] : undefined)
}

export function parseDeclarations(text) {
    const program = parse(text, 'Variable metadata')
    if (program.blocks.length || program.target || program.processor)
        throw new Error('Expected variable declarations only')
    return program
}

export function parseVariableMetadata(text) {
    return variableMetadata(parseDeclarations(text))
}
