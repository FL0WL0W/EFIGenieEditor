import ConfigContainer from "./ConfigContainer"
import UINumberWithUnit from "../UI/UINumberWithUnit"
import UINumber from "../JavascriptUI/UINumber"
import UITemplate from "../JavascriptUI/UITemplate"
import Output_Cylinder from "../Output/Output_Cylinder"
import { evenTDC } from "./cylinderTiming"

const roles = [`Ignition`, `Injector`]

class CylinderRow extends UITemplate {
    static template = `<span class="cylinder-number"></span>
        <label><input data-element="TDC">°</label>
        <span class="Ignition"></span><span class="Injector"></span>`

    constructor(number, angle, banks, row) {
        super()
        this.number = number
        this.TDC = new UINumber({ min: 0, max: 720, step: `any`, value: row?.TDC ?? angle })
        this.Setup()
        this.classList.add(`cylinder-row`)
        this.querySelector(`.cylinder-number`).textContent = number
        this.TDC.setAttribute(`aria-label`, `Cylinder ${number} TDC`)
        for (const role of roles) {
            this[role] = []
            // Engine loads before the bank names in Fuel and Ignition.
            const assignments = row?.[role]
            this.setBanks(role, assignments?.map((_, i) => banks[role][i] ?? role) ?? banks[role])
            assignments?.forEach((output, i) => this[role][i].value = output)
        }
    }

    setBanks(role, names, removedIndex) {
        const outputs = this[role]
        if (removedIndex !== undefined) outputs.splice(removedIndex, 1)[0].remove()
        while (outputs.length > names.length) outputs.pop().remove()
        names.forEach((name, index) => {
            if (!outputs[index]) {
                outputs.push(new Output_Cylinder(role))
                this.querySelector(`.${role}`).append(outputs[index])
            }
            outputs[index].setBank(index, name, this.number)
        })
    }

    get value() {
        return {
            TDC: this.TDC.value,
            Ignition: this.Ignition.map(output => output.value ?? null),
            Injector: this.Injector.map(output => output.value ?? null)
        }
    }
}
customElements.define(`engine-cylinder-row`, CylinderRow, { extends: `span` })

export default class EngineCylinders extends ConfigContainer {
    static template = `<div class="engine-cylinders">
        <label><span>Number of cylinders</span><span data-element="count"></span></label>
        <label><span>Cylinder Volume</span><span data-element="CylinderVolume"></span></label>
        <div class="cylinder-rows">
            <strong class="cylinder-number">Cylinder</strong><strong>TDC</strong>
            <div data-element="headers"></div>
            <div data-element="rows"></div>
        </div>
    </div>`

    count = new UINumber({ min: 1, max: 255, step: 1, value: 1 })
    CylinderVolume = new UINumberWithUnit({
        measurement: `Volume`, valueUnit: `L`, displayUnit: `mL`,
        displayPrecision: 10, value: 0.66594, step: 0.001, min: 0.001
    })
    banks = { Ignition: [`Ignition`], Injector: [`Injector`] }
    headers = document.createElement(`div`)
    rows = document.createElement(`div`)

    constructor() {
        super()
        this.label = `Engine Cylinders`
        this.Setup()
        this.rows.append(new CylinderRow(1, 0, this.banks))
        this.count.addEventListener(`change`, () => this.resize())
    }

    connectBanks(banks) {
        this.headers.append(banks.headers)
        banks.onBanksChanged = (names, removedIndex) => {
            this.banks[banks.role] = names
            const columns = 2 + this.banks.Ignition.length + this.banks.Injector.length
            this.headers.parentElement.style.gridTemplateColumns = `repeat(${columns}, max-content)`
            for (const row of this.rows.children) row.setBanks(banks.role, names, removedIndex)
        }
        banks.update()
    }

    resize() {
        const count = this.count.value
        const rows = this.rows.children
        if (!Number.isInteger(count) || count < 1 || count > 255) {
            this.count.value = rows.length
            return
        }
        if (count === rows.length) return
        // Redistribute default angles while keeping custom timing and assigned pins.
        const even = evenTDC(rows.length).every((angle, i) => rows[i].TDC.value === angle)
        while (rows.length > count) this.rows.lastChild.remove()
        evenTDC(count).forEach((angle, i) => {
            if (!rows[i]) this.rows.append(new CylinderRow(i + 1, angle, this.banks))
            else if (even) rows[i].TDC.value = angle
        })
    }

    load({ Count, Rows, CylinderVolume }, property) {
        const rows = evenTDC(Count).map((angle, i) =>
            new CylinderRow(i + 1, angle, this.banks, Rows?.[i]))
        this.rows.replaceChildren(...rows)
        this.count.value = Count
        this.CylinderVolume[property] = CylinderVolume
    }

    get value() {
        return {
            Count: this.count.value,
            CylinderVolume: this.CylinderVolume.value,
            Rows: [...this.rows.children].map(row => row.value)
        }
    }
    set value(value) { this.load(value, `value`) }

    get saveValue() { return { ...this.value, CylinderVolume: this.CylinderVolume.saveValue } }
    set saveValue(value) { this.load(value, `saveValue`) }
}
customElements.define(`top-engine-cylinders`, EngineCylinders, { extends: `span` })
