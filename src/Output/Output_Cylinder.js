import UITemplate from "../JavascriptUI/UITemplate"
import UIPinSelection from "../UI/UIPinSelection"
import UICheckBox from "../JavascriptUI/UICheckBox"

export default class Output_Cylinder extends UITemplate {
    static template = `
        <span class="pinselectname" hidden></span>
        <div data-element="pin"></div>
        <label><input data-element="inverted">Inverted</label>
        <label><input data-element="highZ">High Z</label>`

    inverted = new UICheckBox()
    highZ = new UICheckBox()

    constructor(outputType) {
        super()
        this.pin = new UIPinSelection({ outputType, selectHidden: true, selectName: `Unassigned` })
        this.Setup()
        this.classList.add(`cylinder-output`)
        this.pin.addEventListener(`pinoutchange`, () => this.updateControls())
        this.pin.addEventListener(`change`, () => this.updateControls())
        this.updateControls()
    }

    setBank(bank, name, cylinder) {
        this.pin.bank = bank
        this.pin.bankName = name
        const label = `${name} ${cylinder}`
        this.querySelector(`.pinselectname`).textContent = label
        this.pin.setAttribute(`aria-label`, label)
    }

    get rules() { return this.pin.pinOut?.[this.pin.outputType] }

    updateControls() {
        const rules = this.rules
        this.inverted.parentElement.hidden = !rules?.allowInverted
        this.highZ.parentElement.hidden = !rules?.allowHighZ
        if (!rules?.allowInverted || this.pin.value === this.pin.selectValue) this.inverted.value = false
        if (!rules?.allowHighZ || this.pin.value === this.pin.selectValue) this.highZ.value = false
    }

    get value() {
        const pin = this.pin.value
        if (pin == null || pin === this.pin.selectValue) return undefined
        const output = { pin }
        if (this.rules?.allowInverted) output.inverted = this.inverted.value
        if (this.rules?.allowHighZ) output.highZ = this.highZ.value
        return output
    }

    set value(output) {
        this.pin.value = output?.pin ?? this.pin.selectValue
        this.inverted.value = !!output?.inverted
        this.highZ.value = !!output?.highZ
        this.updateControls()
    }

    get saveValue() { return this.value }
    set saveValue(output) { this.value = output }
}
customElements.define(`output-cylinder`, Output_Cylinder, { extends: `span` })
