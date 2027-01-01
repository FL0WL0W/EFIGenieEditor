import { downloadBin } from '../download.js'
import { generateIR } from '../generateIR.js'
import { printFiles } from './printer.js'
import { parseFiles } from './parser.js'
import { decompile } from './decompiler.js'
import { processorBytes } from './binary.js'
import { compile } from './compiler.js'

export function exportIR(gui) {
    const program = generateIR({ ...gui.value, type: gui.constructor.application })
    downloadProgram(program)
}

export function openBinary() {
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = '.bin'
    picker.onchange = async () => {
        if (!picker.files.length) return
        try {
            downloadProgram(decompile(await picker.files[0].arrayBuffer()))
        } catch (error) { alert(error.message ?? String(error)) }
    }
    picker.click()
}

function downloadProgram(program) {
    const files = printFiles(program)
    // Individual links avoid browsers blocking multiple automatic downloads.
    const dialog = document.createElement('dialog')
    const title = document.createElement('h3')
    title.textContent = files['Data.json'] ? 'Save these files in the same folder' : 'Save program'
    dialog.append(title)
    for (const name of Object.keys(files).reverse()) {
        const link = document.createElement('a')
        link.download = link.textContent = name
        link.href = URL.createObjectURL(new Blob([files[name]], { type: 'text/plain' }))
        dialog.append(link, document.createElement('br'))
    }
    const close = document.createElement('button')
    close.textContent = 'Close'
    close.onclick = () => dialog.close()
    dialog.append(document.createElement('br'), close)
    dialog.onclose = () => {
        dialog.querySelectorAll('a').forEach(link => URL.revokeObjectURL(link.href))
        dialog.remove()
    }
    document.body.append(dialog)
    dialog.showModal()
}

export function openIR(pinouts, burn) {
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.multiple = true
    picker.accept = '.efig,.json'
    picker.onchange = async () => {
        try {
            const files = Object.create(null)
            for (const file of picker.files) {
                if (Object.hasOwn(files, file.name)) throw new Error('Duplicate filename ' + file.name)
                files[file.name] = await file.text()
            }
            const entries = Object.keys(files).filter(name => name.endsWith('.efig') && /^\s*(?:target|on)\s/m.test(files[name]))
            const main = files['Program.efig'] ? 'Program.efig' : entries.length === 1 ? entries[0] : undefined
            if (!main) throw new Error('Select Program.efig together with its included files.')
            const program = parseFiles(files, main)
            const target = pinouts[program.target]
            if (!target?.ProcessorDefinition) throw new Error('Unknown or missing program target')
            const binary = compile(program, program.processor ?? target.ProcessorDefinition)
            if (!burn) return downloadBin(binary, main.replace(/\.efig$/, '.bin'))
            if (program.target !== window.b.TargetDevice.value)
                throw new Error('Select the matching target before burning ' + main)
            const expected = processorBytes(program.target, target.ProcessorDefinition)
            const layout = target.ProcessorDefinition.find(entry => entry.type === 'Instruction')
            const big = target.ProcessorDefinition.find(entry => entry.type === 'UINT32').endian === 'big'
            const bytes = new Uint8Array(binary)
            if (!expected.every((byte, i) => byte === bytes[i]))
                throw new Error('The program processor layout does not match the selected board')
            const format = new DataView(binary).getUint32(8, !big)
            if (((format >> 8) & 255) !== (layout?.indexBits ?? 12) || (format & 255) !== (layout?.sizeBits ?? 20))
                throw new Error('The program processor layout does not match the selected board')
            if (confirm(`Burn ${main} (${binary.byteLength} bytes) to ${program.target}? The open GUI tune will stay unchanged.`))
                burn(binary)
        } catch (error) { alert(error.message) }
    }
    picker.click()
}
