import UISelection from "../JavascriptUI/UISelection"
export default class UIPinSelection extends UISelection {
    constructor(prop){
        super(prop)
        this.selectDisabled = prop.selectDisabled ?? true
        this.selectValue = prop.selectValue ?? 0xFFFF
        
        this.classList.add(`pinselect`)
        this.updateOptions(document.querySelectorAll(`.pinoverlay`)[0]?.pinOut)
    }

    get saveValue() { return super.saveValue }
    set saveValue(value) {
        super.saveValue = value
    }
    
    updateOptions(pinOut) {
        var options = []
        var endOptions = []
        if(!pinOut) return
        const pinOutChanged = this.pinOut !== pinOut
        this.pinOut = pinOut
        if (this.outputType) {
            this.pinType = pinOut[this.outputType]?.pinType
            // An explicit option also keeps a sole compatible pin from being auto-selected.
            options.push({ name: this.selectName, value: this.selectValue })
        }
        for(var i = 0; i < pinOut.Pins.length; i++) {
            const selected = this.value === pinOut.Pins[i].value
            if (!pinOut.Pins[i].supportedModes.split(` `).includes(this.pinType)) {
                if (this.outputType) continue
                endOptions.push({
                    name: pinOut.Pins[i].name,
                    value: pinOut.Pins[i].value,
                    class: selected? `incompatible` : undefined,
                    disabled: true
                })
            } else {
                options.push({
                    name: pinOut.Pins[i].name,
                    selectedName: this.outputType ? pinOut.Pins[i].shortName : undefined,
                    value: pinOut.Pins[i].value
                })
            }
        }
        options = options.concat(endOptions)

        this.options = options
        if (this.outputType && this.value == null) this.value = this.selectValue
        if(pinOutChanged)
            this.dispatchEvent(new Event(`pinoutchange`))
    }
}
customElements.define('ui-pinselection', UIPinSelection, { extends: `div` })
