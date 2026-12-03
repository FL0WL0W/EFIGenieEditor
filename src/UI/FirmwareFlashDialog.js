export default function showFirmwareFlashDialog(target, getCurrentTarget) {
    const dialog = document.createElement('dialog')
    dialog.className = 'firmware-flash-dialog'
    dialog.innerHTML = `
        <h2>Flash Firmware</h2>
        <p class="firmware-target"></p>
        <p class="firmware-kernel"></p>
        <label>Firmware image (.bin)<input class="firmware-file" type="file" accept=".bin"></label>
        <label>Flash area<select class="firmware-area">
            <option value="full">Full image, including bootloader (3 MiB)</option>
            <option value="application">Application only (starts at 0x80000)</option>
        </select></label>
        <p class="firmware-range">Select a firmware image to continue.</p>
        <p>Keep the ECU powered throughout flashing. Power-cycle it after verification completes.</p>
        <progress max="1" value="0"></progress>
        <p class="firmware-status" role="status" aria-live="polite"></p>
        <div class="firmware-actions">
            <button type="button" class="firmware-close">Close</button>
            <button type="button" class="firmware-start" disabled>Flash Firmware</button>
        </div>`
    const file = dialog.querySelector('.firmware-file')
    const area = dialog.querySelector('.firmware-area')
    const range = dialog.querySelector('.firmware-range')
    const status = dialog.querySelector('.firmware-status')
    const progress = dialog.querySelector('progress')
    const start = dialog.querySelector('.firmware-start')
    const close = dialog.querySelector('.firmware-close')
    dialog.querySelector('.firmware-target').textContent = `Target: ${target.name}`
    dialog.querySelector('.firmware-kernel').textContent = `Bundled kernel: ${target.FirmwareKernel.version}`
    let busy = false
    const update = () => {
        status.textContent = ''
        status.classList.remove('error')
        progress.value = 0
        start.disabled = true
        if(!file.files[0]) { range.textContent = 'Select a firmware image to continue.'; return }
        try {
            const selected = target.FirmwareImageRange({ byteLength: file.files[0].size }, area.value === 'application')
            const end = Math.ceil((selected.address + selected.length) / 0x20000) * 0x20000
            range.textContent = `${file.files[0].name}: 0x${selected.address.toString(16).toUpperCase()}–0x${(end - 1).toString(16).toUpperCase()}. ` +
                (area.value === 'full' ? 'Includes the bootloader. ' : 'Preserves the bootloader. ') +
                (end > selected.address + selected.length ? 'The final block will be padded with 0xFF.' : '')
            start.disabled = false
        } catch(error) { range.textContent = error.message }
    }
    file.addEventListener('change', update)
    area.addEventListener('change', update)
    close.addEventListener('click', () => dialog.close())
    dialog.addEventListener('cancel', event => { if(busy) event.preventDefault() })
    dialog.addEventListener('close', () => dialog.remove())
    start.addEventListener('click', async () => {
        if(busy || !file.files[0]) return
        busy = true
        file.disabled = area.disabled = start.disabled = close.disabled = true
        status.classList.remove('error')
        try {
            if(getCurrentTarget() !== target) throw new Error('The selected target changed. Reopen Flash Firmware.')
            const image = new Uint8Array(await file.files[0].arrayBuffer())
            await target.FlashFirmware(image, {
                applicationOnly: area.value === 'application',
                onProgress: event => {
                    status.textContent = event.message
                    progress.value = event.progress
                }
            })
        } catch(error) {
            status.textContent = `Flash failed: ${error.message}`
            status.classList.add('error')
            console.error('Firmware flashing failed', error)
            if(error.diagnostics) console.error('E78 transfer diagnostics', error.diagnostics)
        } finally {
            busy = false
            file.disabled = area.disabled = close.disabled = false
            start.disabled = false
        }
    })
    document.body.append(dialog)
    dialog.showModal()
}
