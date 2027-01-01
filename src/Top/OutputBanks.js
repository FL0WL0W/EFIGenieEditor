import { bankPrefix } from "./cylinderTiming"

export default class OutputBanks extends HTMLSpanElement {
    banks = []
    headers = document.createElement(`div`)
    addButton = document.createElement(`button`)

    constructor(role, Properties) {
        super()
        this.role = role
        this.Properties = Properties
        this.label = `${role} Banks`
        this.headers.className = `bank-headers`
        this.addButton.type = `button`
        this.addButton.className = `controladd`
        this.addButton.title = `Add ${role} Bank`
        this.addButton.setAttribute(`aria-label`, this.addButton.title)
        this.addButton.addEventListener(`click`, () => {
            this.add()
            this.update()
            this.banks.at(-1).input.select()
        })
        this.add()
        this.update()
    }

    get nextId() {
        const used = new Set(this.banks.map(bank => bank.Id))
        let id = 1
        while (used.has(id)) id++
        return id
    }

    add({ Id = this.nextId, Name, Properties } = {}, property = `value`) {
        if (!Name) {
            let number = Id
            Name = Id === 1 ? this.role : `${this.role} ${number}`
            while (this.banks.some(bank => bank.Name === Name)) Name = `${this.role} ${++number}`
        }
        const properties = new this.Properties()
        const header = document.createElement(`span`)
        header.className = `bank-header`
        const input = document.createElement(`input`)
        input.className = `ui text bank-name`
        input.maxLength = 32
        input.setAttribute(`aria-label`, `${this.role} bank ${Id} name`)
        const remove = document.createElement(`button`)
        remove.className = `controldelete`
        remove.type = `button`
        header.append(input, remove)
        this.headers.append(header)
        const bank = { Id, Name, properties, input, remove }
        input.value = bank.Name
        input.addEventListener(`keydown`, event => {
            if (event.key === `Escape`) input.value = bank.Name
            if (event.key === `Enter` || event.key === `Escape`) input.blur()
        })
        input.addEventListener(`change`, () => {
            const name = input.value.trim()
            if (name && !this.banks.some(other => other !== bank && other.Name === name))
                bank.Name = name
            input.value = bank.Name
            this.update()
        })
        remove.addEventListener(`click`, () => {
            if (this.banks.length === 1) return
            const index = this.banks.indexOf(bank)
            this.banks.splice(index, 1)
            header.remove()
            properties.remove()
            this.update(index)
        })
        properties.classList.add(`output-bank`)
        properties.reference = { name: bankPrefix(this.role, Id) }
        if (Properties) properties[property] = Properties
        this.banks.push(bank)
        this.append(properties)
    }

    update(removedIndex) {
        for (const bank of this.banks) {
            const label = `${this.role} Properties`
            bank.properties.label = bank.Name === this.role ? label : `${label} – ${bank.Name}`
            bank.input.title = `Rename ${this.role} bank ${bank.Id} (${bank.Name})`
            bank.remove.hidden = this.banks.length === 1
            bank.remove.title = `Remove ${bank.Name} bank and its pin assignments`
            bank.remove.setAttribute(`aria-label`, bank.remove.title)
        }
        const lastHeader = this.headers.lastElementChild
        if (this.addButton.parentElement !== lastHeader) lastHeader.append(this.addButton)
        this.onBanksChanged?.(this.banks.map(bank => bank.Name), removedIndex)
        this.dispatchEvent(new Event(`change`, { bubbles: true }))
    }

    load(banks, property) {
        for (const bank of this.banks) bank.properties.remove()
        this.headers.replaceChildren()
        this.banks = []
        for (const bank of banks) this.add(bank, property)
        if (!this.banks.length) this.add()
        this.update()
    }

    read(property) {
        return this.banks.map(({ Id, Name, properties }) => ({ Id, Name, Properties: properties[property] }))
    }
    get value() { return this.read(`value`) }
    set value(banks) { this.load(banks, `value`) }
    get saveValue() { return this.read(`saveValue`) }
    set saveValue(banks) { this.load(banks, `saveValue`) }
}
customElements.define(`top-output-banks`, OutputBanks, { extends: `span` })
