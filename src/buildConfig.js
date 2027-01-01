import { gzip } from "pako"
import VariableRegistry from "./VariableRegistry"
import { GetUnitFromName } from "./UI/UIUnit"
import Calculation_Formula from "./Calculation/Calculation_Formula"
import { getCANBaseBytes } from "./CAN/CANPayload"
import Pinouts from "./Pinouts/Pinouts"
import { missingRequirements } from "./CylinderAirmass/requirements"
import { bindBanks } from "./Top/cylinderTiming"

const defaultAlignment = {
    INT8: 1, INT16: 2, INT32: 4, INT64: 8,
    UINT8: 1, UINT16: 2, UINT32: 4, UINT64: 8,
    BOOL: 1, FLOAT: 4, DOUBLE: 8
}

export default function buildConfig(obj, processorDefinition) {
    processorDefinition ??= []
    for (const type of types) {
        const alignment = defaultAlignment[type.type]
        if (alignment === undefined) continue
        const setting = processorDefinition.find(entry => entry.type === type.type)
        type.align = setting?.align ?? alignment
        type.endian = setting?.endian ?? `little`
    }
    const typeInfo = types.find(x => x.type === obj.type)
    return typeInfo.toArrayBuffer.call(obj, obj.endian ?? typeInfo.endian, processorDefinition)
}

var BuildRegister

let OperationArchitectureFactoryIDs = {
    Offset: 10000,
    Package: 0,
    Group: 1,
    Table: 2,
    LookupTable: 3,
    Polynomial: 4,
    Static: 5,
    FaultDetection: 6,
    NotEqual: 9,
    Add: 10,
    Subtract: 11,
    Multiply: 12,
    Divide: 13,
    And: 14,
    Or: 15,
    GreaterThan: 16,
    LessThan: 17,
    Equal: 18,
    GreaterThanOrEqual: 19,
    LessThanOrEqual: 20,
    Not: 21,
    UnitConversion: 22,
    ConditionExecute: 23
}
let EmbeddedOperationsFactoryIDs = {
    Offset: 20000,
    AnalogInput: 1,
    DigitalInput: 2,
    DigitalPinRecord: 3,
    DutyCyclePinRead: 4,
    FrequencyPinRead: 5,
    PulseWidthPinRead: 6,
    DigitalOutput: 7,
    PulseWidthPinWrite: 8,
    GetTick: 9,
    SecondsToTick: 10,
    TickToSeconds: 11,
    Record: 12,
    FIRFilter: 13,
    Interval: 14,
    CANReadData: 15,
    CANWriteData: 16,
    CANParseData: 17,
    CANPackData: 18,
    CANCRCJ1850: 19
}
let ReluctorFactoryIDs = {
    Offset: 30000,
    GM24X: 1,
    Universal1X: 2,
    UniversalMissintTooth: 3
}
let EngineFactoryIDs = {
    Offset : 40000,
    CylinderAirMass_SD: 1,
    InjectorPrime: 2,
    PositionCrankPriority: 3,
    PositionCamPriority: 4,
    EngineParameters: 5,
    ScheduleIgnition: 6,
    ScheduleInjection: 7,
    InjectorDeadTime: 8,
    ScheduleAngles: 13
}

Uint8Array.prototype.toHex = function() { // buffer is an ArrayBuffer
    var hexArray = Array.prototype.map.call(new Uint8Array(this), x => (`00` + x.toString(16)).slice(-2))
    var string = `${hexArray[0]}`
    for(var i = 1; i<hexArray.length; i++){
        if(i%16===0)
            string += `\n`
        else if(i%8===0)
            string += `  `
        else
            string += ` `
        string += hexArray[i]
    }
    return string
}

let crc32table = []
for (let i = 0; i < 256; ++i) {
    let b = i
    for (let i = 0; i < 8; ++i) {
        b = b & 1 ? 0xEDB88320 ^ (b >>> 1) : b >>> 1
    }
    crc32table[i] = b
}

ArrayBuffer.prototype.crc32 = function() {

    var crc = -1

    let uint8Array = new Uint8Array(this)
    for (let i = 0; i < uint8Array.length; ++i) {
        crc = crc32table[(crc ^ uint8Array[i]) & 0xFF] ^ (crc >>> 8)
    }

    crc ^= -1
    return crc
}

ArrayBuffer.prototype.concatArray = function(b) { // a, b TypedArray of same type
    var tmp = new Uint8Array(this.byteLength + b.byteLength)
    if(this.byteLength > 0)
        tmp.set(new Uint8Array(this), 0)
    tmp.set(new Uint8Array(b), this.byteLength)
    return tmp.buffer
}

ArrayBuffer.prototype.pad = function(bytes, padByte) {
    if(padByte == undefined){
        padByte = 0xFF
    }
    var array = []
    for(var i = 0; i < bytes; i++){
        array[i] = padByte
    }
    return this.concatArray(new Uint8Array(array).buffer)
}

ArrayBuffer.prototype.align = function(align, padByte, baseOffset = 0) {
    const remainder = (baseOffset + this.byteLength) % align
    return remainder ? this.pad(align - remainder, padByte) : this
}

function isEmptyObject(obj) {
    for(var prop in obj) {
        if(obj[prop] == undefined)
            continue
        if(Object.prototype.hasOwnProperty.call(obj, prop)) {
            return false
        }
    }
  
    return true
}

function GetArrayType(tableValue) {
    var min = 9000000000000000
    var max = -9000000000000000
    for (var i = 0; i < tableValue.length; i++) {
        if (tableValue[i] % 1 != 0) {
            return `FLOAT`
        }
        if (tableValue[i] < min) {
            min = tableValue[i]
        }
        if (tableValue[i] > max) {
            max = tableValue[i]
        }
    }
    if (typeof tableValue[0] === `boolean`) {
        return `BOOL`
    }
    if (min < 0) {
        if (max < 0 || min < -max)
            return GetType(min)
        return GetType(-max)
    }
    return GetType(max)
}

function GetType(value) {
    if(value == undefined)
        return `VOID`
    if(Array.isArray(value)) 
        return GetArrayType(value)
    if(typeof value === `boolean`)
        return `BOOL`
    if(value % 1 !== 0)
        return `FLOAT`

    if(value < 0) {
        if(value < 128 && value > -129)
            return `INT8`
        if(value < 32768 && value > -32759)
            return `INT16`
        if(value < 2147483648 && value > -2147483649)
            return `INT32`
        if(value < 9223372036854775807 && value > -9223372036854775808)
            return `INT64`

        throw `number too big`
    }

    if(value < 128)
        return `INT8`
    if(value < 256)
        return `UINT8`
    if(value < 32768)
        return `INT16`
    if(value < 65536)
        return `UINT16`
    if(value < 2147483648)
        return `INT32`
    if(value < 4294967295)
        return `UINT32`
    if(value < 9223372036854775807)
        return `INT64`
    if(value < 18446744073709551615)
        return `UINT64`
    throw `number too big`
}

function GetTypeId(type) {
    switch(type) {
        case `VOID`: return 0
        case `UINT8`: return 1
        case `UINT16`: return 2
        case `UINT32`: return 3
        case `UINT64`: return 4
        case `INT8`: return 5
        case `INT16`: return 6
        case `INT32`: return 7
        case `INT64`: return 8
        case `FLOAT`: return 9
        case `DOUBLE`: return 10
        case `BOOL`: return 11
    }
}

function Packagize(definition, val) {
    val = {...val}
    val.outputVariables ??= []
    val.outputUnits = (val.unit == undefined? val.outputUnits : [val.unit]) ?? []
    delete val.unit
    val.outputVariables = val.outputVariables?.map((ov, idx) => {
        if(typeof ov !== `string`)
            return ov

        let unit = ov.substring(ov.indexOf(`(`) > -1? ov.indexOf(`(`)+1 : ov.length)
        if(unit.indexOf(`)`) > 0)
        {
            unit = unit.substring(0, unit.indexOf(`)`))
            val.outputUnits[idx] ??= unit
        }

        let variableReference = ov.substring(0, ov.indexOf(`(`) > -1? ov.indexOf(`(`) : ov.length)
        return variableReference
    })
    val.inputVariables ??= []
    if( (val.outputVariables && val.outputVariables.some(x => x != undefined)) || 
        (val.inputVariables && val.inputVariables.some(x => x != undefined))) {
        definition.type = `Package`
        val.outputVariables.forEach(x => { BuildRegister.RegisterVariable(x) })
        definition.outputVariables = val.outputVariables
        definition.outputUnits = val.outputUnits
        definition.inputVariables = val.inputVariables
        return { type: `definition`, value: [ definition ] }
    }
    return { type: `Instruction`, value: definition.value }
}

function Calculation_Math(mathFactoryId, inputs = 2) {
    if(this.outputVariables || this.inputVariables){
        this.inputVariables ??= inputs === 2? [0,0] : [0]
        this.outputVariables ??= [0]
    }

    return Packagize({ type: `definition`, value: [ { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + mathFactoryId } ]}, this)
}

function engineSensor(sensor, name, unit) {
    const outputVariables = [{ name: `EngineParameters.${name}`, unit }]
    const calibration = sensor.calculation?.calibration
    if (!calibration)
        return { ...sensor, type: `CalculationOrVariableSelection`, outputVariables }

    return {
        type: `Input`,
        outputVariables,
        rawConfig: { ...sensor, outputUnits: calibration.inputUnits },
        translationConfig: calibration
    }
}

function scheduleAirSensors(rows, samples) {
    // EngineScheduleAngles expects unique firing TDCs in a 720-degree cycle.
    const angles = [...new Set(rows.map(({ TDC }) => {
        if (!Number.isFinite(TDC)) throw new RangeError(`Invalid cylinder TDC for air sampling`)
        const angle = Math.fround((TDC % 720 + 720) % 720)
        return angle === 720 ? 0 : angle
    }))]
    if (!angles.length) throw new RangeError(`Air sampling requires cylinder TDCs`)

    const offset = { name: `AirSampleAngle`, unit: `°` }
    const delay = { name: `AirSampleDelay`, unit: `s` }
    return [
        { type: `Calculation_Static`, value: -270, outputVariables: [offset] },
        { type: `Calculation_Static`, value: 0, outputVariables: [delay] },
        {
            type: `Package`,
            inputVariables: [{ name: `EnginePositionId`, type: `EnginePosition` }, offset, delay],
            value: [
                { type: `UINT32`, value: EngineFactoryIDs.Offset + EngineFactoryIDs.ScheduleAngles },
                { type: `FLOAT`, value: 0 }, // angular deviation
                { type: `UINT32`, value: angles.length },
                { type: `FLOAT`, value: angles },
                { type: `Group`, value: samples }
            ]
        }
    ]
}

function ReluctorTemplate(definition) {
    const recordVariable = { name: this.outputVariables?.[0]?.name, type: `Record` }
    return { type: `Group`, value: [
        { ...this, type: `Input_DigitalRecord`, outputVariables: [ recordVariable ] },
        Packagize( definition, { 
            ...this,
            inputVariables: [ 
                recordVariable,
                { name: `CurrentTick`, type: `tick` }
            ]
        })
    ]}
}

function mapDefinitionFromValue(value) {
    const typeInfo = this.types?.find(t => t.type == value.type)
    value = { ...value, ...typeInfo, align: value.align ?? typeInfo?.align }
    if(value.definition) return value.definition
    value.types ??= []
    for(let typeIndex in this.types){
        if(value.types.find(x => x.type === this.types[typeIndex].type) == undefined){
            value.types.push(this.types[typeIndex])
        }
    }    

    if(value.toDefinition) {
        let definition = value.toDefinition.call(value)
        if(definition == undefined)
            return
        if(definition.type !== `definition`)
            definition = { type: `definition`, value: [definition]}
        return definition.value.flatMap(v => mapDefinitionFromValue.call(value, v))
    }
    return value
}
function toDefinition() {
    let definitions = this.value.flatMap(v => mapDefinitionFromValue.call(this, v))
    return { type: `definition`, value: definitions, types: this.types }
}
function toArrayBuffer() {
    return encodeDefinition(toDefinition.call(this), 0)
}

function encodeDefinition(definition, baseOffset) {
    let buffer = new ArrayBuffer()
    for (const field of definition.value) {
        if (field == undefined) continue
        const typeInfo = definition.types.find(x => x.type === field.type)
        const align = field.align ?? typeInfo?.align
        if (align) buffer = buffer.align(align, 0, baseOffset)

        const encode = field.toArrayBuffer ?? (field.type !== `definition` ? typeInfo?.toArrayBuffer : undefined)
        if (encode) {
            const offset = baseOffset + buffer.byteLength
            buffer = buffer.concatArray(encode.call(field, field.endian ?? typeInfo?.endian, offset))
        }
    }
    return buffer
}

function numericArrayBuffer(value, byteLength, setter, endian, bigint = false) {
    const values = Array.isArray(value) ? value : [value]
    const buffer = new ArrayBuffer(values.length * byteLength)
    const view = new DataView(buffer)
    values.forEach((item, index) => {
        view[setter](index * byteLength, bigint ? BigInt(item) : item, endian !== `big`)
    })
    return buffer
}

function uint32ArrayBuffer(value) {
    const typeInfo = types.find(x => x.type === `UINT32`)
    return typeInfo.toArrayBuffer.call({ value }, typeInfo.endian)
}

function buildTune(_, processorDefinition) {
    // Optional ProcessorDefinition entry, e.g. { type: 'Instruction', indexBits: 12, sizeBits: 20 }.
    const { indexBits = 12, sizeBits = 32 - indexBits } = processorDefinition.find(x => x.type === `Instruction`) ?? {}
    const bits = indexBits + sizeBits
    if (!Number.isInteger(indexBits) || !Number.isInteger(sizeBits) || indexBits < 1 || sizeBits < 1 ||
        (bits !== 32 && bits !== 64)) throw new RangeError('Instruction fields must fill a 32-bit or 64-bit word')

    const wordType = types.find(x => x.type === `UINT${bits}`)
    const operationIndices = new Map()
    const instruction = { type: `Instruction`, toDefinition() {
        // Assign the index before serializing children so IDs follow first use.
        const [id, ...value] = this.value
        if (!operationIndices.has(id.value)) {
            if (operationIndices.size >= 2 ** indexBits) throw new RangeError(`Tune exceeds ${2 ** indexBits} distinct operation IDs`)
            operationIndices.set(id.value, operationIndices.size)
        }
        // Resolve variable IDs before later groups reuse temporary names.
        const fields = toDefinition.call({ value, types: this.types })
        if (id.value === OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Group) {
            // Count emitted children after flattening groups and omitting disabled operations.
            const count = fields.value.filter(child => child != undefined).length
            fields.value.unshift({ type: `UINT32`, value: count })
        }
        return { align: 4, toArrayBuffer(_, offset) {
            const payload = encodeDefinition(fields, offset + bits / 8).align(4, 0)
            const words = bits / 32 + payload.byteLength / 4
            if (words >= 2 ** sizeBits) throw new RangeError(`Operation ${id.value} needs ${words} words including its children, exceeding ${sizeBits} size bits`)
            const packed = (BigInt(operationIndices.get(id.value)) << BigInt(sizeBits)) | BigInt(words)
            const header = wordType.toArrayBuffer.call({ value: bits === 32 ? Number(packed) : packed }, wordType.endian)
            return header.concatArray(payload)
        }}
    }}
    // Resolve all IDs first. The ID list determines where the first instruction starts.
    const definitions = toDefinition.call({ value: [this], types: [...types, instruction] })
    const header = [
        BuildRegister.VariableIncrement ?? 0,
        0x45030000 | (indexBits << 8) | sizeBits, // E, version 3, index bits, size bits
        operationIndices.size,
        ...operationIndices.keys()
    ]
    const headerBytes = uint32ArrayBuffer(header)
    const instructions = encodeDefinition(definitions, 4 + headerBytes.byteLength) // include the length word
    const payload = headerBytes.concatArray(instructions)
    const tune = uint32ArrayBuffer(payload.byteLength).concatArray(payload)

    const metadata = gzip(new TextEncoder().encode(JSON.stringify(BuildRegister.variableReferences))).buffer
    const block = uint32ArrayBuffer(metadata.byteLength).concatArray(metadata)
    return tune.concatArray(uint32ArrayBuffer(tune.crc32())).concatArray(block).concatArray(uint32ArrayBuffer(block.crc32()))
}

// CANIdentifier_t and the field flags use native C++ bitfield order.
function canIdentifier(bus, id) {
    const bigEndian = types.find(x => x.type === `UINT32`).endian === `big`
    return bigEndian ? (id << 3) | bus : (bus << 29) | id
}

function canFieldFlags(isBool) {
    if(!isBool) return 0
    return types.find(x => x.type === `UINT8`).endian === `big` ? 0x80 : 0x01
}

let types = [
    { type: `definition`, toDefinition, toArrayBuffer},
    { type: `INT8`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 1, `setInt8`, endian) }},
    { type: `INT16`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 2, `setInt16`, endian) }},
    { type: `INT32`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 4, `setInt32`, endian) }},
    { type: `INT64`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 8, `setBigInt64`, endian, true) }},
    { type: `BOOL`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 1, `setUint8`, endian) }},
    { type: `UINT8`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 1, `setUint8`, endian) }},
    { type: `UINT16`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 2, `setUint16`, endian) }},
    { type: `UINT32`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 4, `setUint32`, endian) }},
    { type: `UINT64`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 8, `setBigUint64`, endian, true) }},
    { type: `FLOAT`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 4, `setFloat32`, endian) }},
    { type: `DOUBLE`, toArrayBuffer(endian) { return numericArrayBuffer(this.value, 8, `setFloat64`, endian) }},
    { type: `CompressedObject`, toArrayBuffer() { return gzip(new TextEncoder().encode(JSON.stringify(this.value))).buffer }},
    { type: `VariableId`, toDefinition() { 
        return { type: `definition`, value: [
            { type: `UINT32`, value: typeof this.value === `number`? this.value : BuildRegister.GetVariableId(this.value) }
        ]} 
    }},
    { type: `Package`, standalone: true, toDefinition() {
        const variables = [...(this.outputVariables ?? []), ...(this.inputVariables ?? [])]
        if (variables.length > 255) throw new RangeError('A package can contain at most 255 variable IDs')
        return { type: `Instruction`, value: [
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Package },
            { type: `UINT32`, value: variables.length },
            ...variables.map(variable => ({ type: `VariableId`, value: variable ?? 0 })),
            { type: `Instruction`, value: this.value }
        ]}
    }},
    { type: `Group`, standalone: true, toDefinition() {
        const thisGroup = this

        const removedTypes = [...this.types.filter(t => t.standalone === true)]
        this.types = this.types.filter(t => t.standalone !== true)
        function reduce(value) {
            if(isEmptyObject(value))
                return []
                
            let newValue = []
            let definition = mapDefinitionFromValue.call(thisGroup, value)
            if(!Array.isArray(definition))
                definition = [definition]
            for(let index in definition)
            {
                if(definition[index] == undefined)
                    continue
                //consolidate group
                if(definition[index].type === `Group`) {
                    for(var typeIndex in definition[index].types){
                        var typetypeInfo = thisGroup.types.find(x => x.type === definition[index].types[typeIndex].type)
                        if(typetypeInfo == undefined){
                            thisGroup.types.push(definition[index].types[typeIndex])
                        }
                    }
                    newValue.push(...definition[index].value.flatMap(reduce))
                } else {
                    newValue.push(definition[index])
                }
            }
            return newValue;
        }
        let newValue = this.value.flatMap(reduce).map(v => Array.isArray(v)? { type: `definition`, value: v } : v)
        this.types = [...this.types, ...removedTypes]

        newValue.unshift({ type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Group }) //Group
        this.value = newValue
        this.type = `definition`

        return Packagize(this, this)
    }},
    { type: `ConditionExecute`, toDefinition() {
        return Packagize({ type: `definition`, value: [ 
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.ConditionExecute},
            ...this.value
        ]}, this)
    }},
    { type: `Calculation_StaticBoolean`, toDefinition() {
        return { ...this, type: `Calculation_Static`, toDefinition: undefined }
    }},
    { type: `Calculation_Static`, toDefinition() {
        var type = GetType(this.value)
        var typeID = GetTypeId(type)
        return Packagize({ type: `definition`, value: [ 
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Static},
            { type: `UINT8`, value: [typeID, 0, 0, 0] },
            { type, value: this.value }
        ]}, this)
    }},
    { type: `Calculation_Counter`, toDefinition() {
        this.outputVariables[0].type ??= `float`
        return { type: `definition`, value: [
            { type: `Calculation_Static`, value: 1, outputVariables: [ { name: `temp0` }] }, //1
            { type: `Calculation_Add`, outputVariables: this.outputVariables, inputVariables: [ this.outputVariables[0], { name: `temp0` }] }, //adder
        ]}
    }},
    { type: `Calculation_2AxisTable`, inputs: 2, toDefinition() {
        this.inputVariables ??= [ undefined, undefined ]
        if(this.XSelection)
            this.inputVariables[0] = this.XSelection
        if(this.YSelection)
            this.inputVariables[1] = this.YSelection

        const type = GetArrayType(this.table.value)
        const typeId = GetTypeId(type)
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Table }, //factory ID
            { type: `UINT8`, value: this.table.xAxis.length }, //xResolution
            { type: `UINT8`, value: this.table.yAxis.length }, //yResolution
            { type: `UINT8`, value: typeId }, //Type
            { type: `UINT8`, value: 0 }, //Reserved
            { type: `FLOAT`, value: this.table.xAxis }, //xAxis
            { type: `FLOAT`, value: this.table.yAxis }, //yAxis
            { type: type, value: this.table.value }, //Table
        ]}, this)
    }},
    { type: `Calculation_LookupTable`, inputs: 1, toDefinition() {
        if(this.parameterSelection)
            this.inputVariables = [this.parameterSelection]

        const type = GetArrayType(this.table.value)
        const typeId = GetTypeId(type)
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.LookupTable }, //factory ID
            { type: `UINT8`, value: this.table.xAxis.length }, //xResolution
            { type: `UINT8`, value: typeId }, //Type
            { type: `UINT16`, value: 0 }, //Reserved
            { type: `FLOAT`, value: this.table.xAxis }, //xAxis
            { type: type, value: this.table.value }, //Table
        ]}, this)
    }},
    { type: `Calculation_Polynomial`, inputs: 1, toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Polynomial}, //factory ID
            { type: `FLOAT`, value: this.minValue}, //MinValue
            { type: `FLOAT`, value: this.maxValue}, //MaxValue
            { type: `UINT8`, value: this.coeffecients.length}, //Degree
            { type: `FLOAT`, value: this.coeffecients}, //coefficients
        ]}, this)
    }},
    { type: `Calculation_UnitConversion`, inputs: 1, toDefinition() {
        const fromUnit = GetUnitFromName(this.inputVariables?.[0]?.unit)
        const toUnit = GetUnitFromName(this.outputVariables?.[0]?.unit)
        const multiplier = toUnit.SIMultiplier / fromUnit.SIMultiplier
        const adder = -fromUnit.SIOffset * multiplier + toUnit.SIOffset
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.UnitConversion}, //factory ID
            { type: `FLOAT`, value: multiplier}, //Multiplier
            { type: `FLOAT`, value: adder}, //Adder
        ]}, this)
    }},
    { type: `CalculationOrVariableSelection`, toDefinition() {
        if(this.calculation !== undefined) return { ...this, toDefinition: undefined, ...( typeof this.calculation === `object`? this.calculation : { value: this.calculation }), type: this.selection }
        if(!this.selection 
            || (this.selection.unit == undefined && this.selection.type == undefined)) // temporary fix for formulas that don't have units
            return
        const outputUnit = this.outputVariables?.[0]?.unit ?? this.outputUnits?.[0]
        BuildRegister.RegisterVariable({ 
            ...this.selection, 
            ...this.outputVariables?.[0], 
            ...(this.selection?.name != undefined && { id: this.selection.name }),
            ...(outputUnit !== undefined && { unit: outputUnit })
        })
        if(outputUnit !== undefined && this.selection.unit !== outputUnit && !BuildRegister.GetVariableByReference({ ...this.selection, unit: outputUnit })) {
            return { outputVariables: [ { ...this.selection, unit: outputUnit } ], inputVariables: [ this.selection ], type: `Calculation_UnitConversion` }
        }
    }},
    { type: `GenericCalculation`, toDefinition() {
        const name = `${this.outputVariables?.[0]?.name?? ``}${this.name}`
        return { ...this, type: `CalculationOrVariableSelection`, name, outputVariables: (this.outputUnits?.[0] !== undefined || this.outputTypes?.[0] !== undefined) ? [ { name, unit: this.outputUnits?.[0], type: this.outputTypes?.[0] } ] : undefined }
    }},
    { type: `Calculation_Add`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Add) }},
    { type: `Calculation_Subtract`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Subtract) }},
    { type: `Calculation_Multiply`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Multiply) }},
    { type: `Calculation_Divide`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Divide) }},
    { type: `Calculation_And`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.And) }},
    { type: `Calculation_Or`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Or) }},
    { type: `Calculation_GreaterThan`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.GreaterThan) }},
    { type: `Calculation_LessThan`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.LessThan) }},
    { type: `Calculation_Equal`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Equal) }},
    { type: `Calculation_NotEqual`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.NotEqual) }},
    { type: `Calculation_GreaterThanOrEqual`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.GreaterThanOrEqual) }},
    { type: `Calculation_LessThanOrEqual`, inputs: 2, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.LessThanOrEqual) }},
    { type: `Calculation_Not`, inputs: 1, toDefinition() { return Calculation_Math.call(this, OperationArchitectureFactoryIDs.Not, 1) }},
    { type: `Calculation_Formula`, toDefinition() {
        const parameters = Calculation_Formula.parametersFromFormula(this.formula)

        const operations = Calculation_Formula.parseFormula(this.formula, parameters)
        if(operations.length == 0 || (operations.length == 1 && operations[0].operator == undefined)) {
            const source = this.parameterValues[parameters[0]]
            if (this.angleSample && source?.selection?.unit && this.outputVariables[0].unit)
                return { type: `Calculation_UnitConversion`, inputVariables: [source.selection], outputVariables: this.outputVariables }
            return { ...source, angleSample: this.angleSample, type: `CalculationOrVariableSelection`, outputVariables: this.outputVariables }
        }
        var group  = { 
            type: `Group`, 
            value: []
        }
        
        let resultName = this.outputVariables?.[0]?.name
        // The timer can interrupt a foreground formula between uses of temp0.
        const temporary = name => this.angleSample ? `${resultName}_${name}` : name
        let parameterMap = {}
        let tempIndex = Math.max(...parameters.filter(p => p.indexOf(`temp`) === 0).map(p => parseInt(p.substring(4))), -1) + 1
        parameters.forEach(parameter => { 
            if(parameterMap[parameter] !== undefined)
                return //parameter already mapped

            const parameterValue = this.parameterValues[parameter]
            if(parameterValue === undefined)
                throw `parameter ${parameter} has no value` //this shouldn't happen
            if(resultName.indexOf(`temp`) === 0) {
                if(parameterValue?.selection === undefined) 
                    throw `parameter ${parameter} has no selection` //not sure exactly what to do here, probably remove the parameter from the formula and it's associated operations
                if(parameterValue.calculation === undefined) {
                    parameterMap[parameter] = parameterValue.selection //variable selected, no reason to make a reference to it with a temp variable
                    return
                } else {
                    parameterMap[parameter] = { name: `temp${tempIndex++}` }
                }
            } else {
                const name = parameter.indexOf(`temp`) === 0 ? temporary(parameter) : `${resultName}_${parameter}`
                parameterMap[parameter] = { name: name.substring(0, name.indexOf(`(`) !== -1? name.indexOf(`(`) : name.length) }
            }
            group.value.push({ ...parameterValue, angleSample: this.angleSample, type: `CalculationOrVariableSelection`, outputVariables: [ parameterMap[parameter] ] })
        })
        operations.forEach(operation => {
            operation.parameters.forEach(parameter => { 
                if(parameterMap[parameter] !== undefined)
                    return
                parameterMap[parameter] = { name: temporary(parameter) }
            })
        })
        parameterMap[`self`] = this.outputVariables[0]
        for(let operationIndex in operations) {
            let operation = operations[operationIndex]
            let operationValue = { outputVariables: operation.resultInto === `return`? this.outputVariables : [ { name: temporary(operation.resultInto) } ] }
            if(operation.operator === `s`) {
                operationValue.type = `Calculation_Static`
                operationValue.value = operation.parameters[0]
            } else if(operation.operator === `!`) {
                operationValue.type = `Calculation_Not`
                operationValue.inputVariables = [ parameterMap[operation.parameters[1]] ]
            } else {
                operationValue.inputVariables = operation.parameters.map(parameter => parameterMap[parameter])
                switch(operation.operator) {
                    case `*`: 
                        operationValue.type = `Calculation_Multiply`
                        break
                    case `/`: 
                        operationValue.type = `Calculation_Divide`
                        break
                    case `+`: 
                        operationValue.type = `Calculation_Add`
                        break
                    case `-`: 
                        operationValue.type = `Calculation_Subtract`
                        break
                    case `>=`: 
                        operationValue.type = `Calculation_GreaterThanOrEqual`
                        break
                    case `<=`: 
                        operationValue.type = `Calculation_LessThanOrEqual`
                        break
                    case `>`: 
                        operationValue.type = `Calculation_GreaterThan`
                        break
                    case `<`: 
                        operationValue.type = `Calculation_LessThan`
                        break
                    case `=`: 
                        operationValue.type = `Calculation_Equal`
                        break
                    case `≠`: 
                        operationValue.type = `Calculation_NotEqual`
                        break
                    case `&`: 
                        operationValue.type = `Calculation_And`
                        break
                    case `|`: 
                        operationValue.type = `Calculation_Or`
                        break
                }
            }
            group.value.push(operationValue)
        }
        
        return group
    }},
    { type: `CAN_ReadData`, standalone: true, toDefinition() {
        return { type: `Instruction`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.CANReadData}, //read factory ID
            { type: `UINT32`, value: canIdentifier(this.canBus, this.canID)}, //bus and identifier
            { type: `Package`, //Package
                value: [
                    { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.CANParseData}, //parse factory ID
                    { type: `UINT8`, value: this.parseData.length }, //number of parse data values
                    ...this.parseData.map(x => { //parse data configuration
                        const isBool = x.bitLength < 2
                        return { type: `definition`, value: [
                            { type: `FLOAT`, value: x.multiplier}, //multiplier
                            { type: `FLOAT`, value: x.adder}, //adder
                            { type: `UINT8`, value: (x.bitLocation) }, //bitLocation
                            { type: `UINT8`, value: (x.bitLength) },
                            { type: `UINT8`, value: canFieldFlags(isBool) }, //CastToBool
                            { type: `UINT8`, value: 0 } //Reserved
                        ]}
                    })
                ],
                outputVariables: this.parseData.map(x =>  { 
                    const isBool = x.bitLength < 2
                    const type = isBool? `bool` : (x.unit === undefined? `float` : (EnumRegister.isEnum(x.unit)? `enum` : undefined))
                    const unit = isBool? undefined : x.unit
                    return { name: `${this.name }.${x.name}`, type, unit }
                }),
                inputVariables: [ 0 ] //input data from CAN_READ
            }
        ]}
    }},
    { type: `CAN_WriteData`, standalone: true, toDefinition() {
        let tempIndex = 0
        if(this.outputVariables?.[0] !== undefined) {
            this.outputVariables[0].name ??= this.name
        } else {
            this.outputVariables = [ { name: this.name } ]
        }
        const packData = this.packData.map(x => {
            if(x?.variable === undefined)
                return undefined; //skip if no variable
            if(x.variable.selection === undefined)
                return undefined; //skip if no selection
            if(x.variable.calculation === undefined && !x.name) {
                return { ...x, variable: { outputVariables: [ x.variable.selection ] } }
            }
            x.variable.outputVariables = [ { 
                name: x.name? `${this.outputVariables[0].name}.${x.name}` : `temp${tempIndex++}`,
                ...(x.variable.outputUnits?.[0] !== undefined && { unit: x.variable.outputUnits?.[0] })
            } ]
            return { ...x, variable: { ...x.variable, type: `CalculationOrVariableSelection` } }
        }).filter(x => x !== undefined)
        const interval = { type: `Instruction`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.Interval}, //interval factory ID
            { type: `FLOAT`, value: 1 / this.interval}, //interval time
            { type: `Group`, value: [//group operation to execute during interval
                ...packData.filter(x => x.variable.type === `CalculationOrVariableSelection` && !x.variable.calculation?.isCANCRC).map(x => x.variable),
                { type: `Package`, //Package
                    value: [
                        { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.CANPackData}, //pack factory ID
                        { type: `UINT8`, value: getCANBaseBytes(this.baseData) }, //base payload in frame order
                        { type: `UINT8`, value: packData.length }, //number of pack data values
                        ...packData.map(x => { //pack data configuration
                            const isBool = x.bitLength < 2
                            return { type: `definition`, value: [
                                { type: `FLOAT`, value: x.multiplier}, //muiltiplier
                                { type: `FLOAT`, value: x.adder}, //adder
                                { type: `UINT8`, value: (x.bitLocation) }, //bitLocation
                                { type: `UINT8`, value: (x.bitLength) },
                                { type: `UINT8`, value: canFieldFlags(isBool) }, //CastToBool
                                { type: `UINT8`, value: 0 } //Reserved
                            ]}
                        })
                    ],
                    outputVariables: this.outputVariables,
                    inputVariables: packData.map(x => x.variable.outputVariables[0])
                },
                ...packData.filter(x => x.variable.type === `CalculationOrVariableSelection` && x.variable.calculation?.isCANCRC).map(x => { 
                    return { ...x.variable, calculation: { ...x.variable.calculation, bitLocation: x.bitLocation } }
                }),
                { type: `Package`, //Package
                    value: [
                        { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.CANWriteData}, //write factory ID
                        { type: `UINT32`, value: canIdentifier(this.canBus, this.canID)}, //bus and identifier
                    ],
                    inputVariables: this.outputVariables,
                }
            ]}
        ]}

        //case no selection
        if(this.condition?.selection === undefined)
            return interval

        //case static condition
        if(this.condition.selection === `Calculation_Static` || this.condition.selection === `Calculation_StaticBoolean`) {
            if(this.condition.calculation)
                return interval
            return undefined
        }

        //case variable condition
        if(this.condition.calculation === undefined) {
            return { type: `ConditionExecute`, value: [interval], inputVariables: [ this.condition.selection ] }
        }

        //case calculation condition
        return { type: `Group`, value: [
            { ...this.condition, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `temp0` } ] },
            { type: `ConditionExecute`, value: [interval], inputVariables: [ { name: `temp0` } ] }
        ]}
    }},
    { type: `CAN_CRCJ1850`, toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.CANCRCJ1850 }, //factory ID
            { type: `UINT8`, value: this.startLocation}, //start
            { type: `UINT8`, value: this.endLocation - this.startLocation + 1 }, //length
            { type: `UINT8`, value: this.bitLocation}, //offset
        ]}, this)
    }},
    { type: `Input_Analog`, outputUnits: [`V`], toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.AnalogInput}, //factory ID
            { type: `UINT16`, value: this.pin}, //pin
        ]}, this)
    }},
    { type: `Input_AnalogPolynomial`, toDefinition() {
        const analogInputOutputVariable = { name: this.outputVariables[0].name, unit: `V` }
        return { type: `Group`, value: [
            { ...this.analogInput, type: `Input_Analog`, outputVariables: [ analogInputOutputVariable ]},
            { ...this.polynomial, type: `Calculation_Polynomial`, outputVariables: this.outputVariables, inputVariables: [ analogInputOutputVariable ] }
        ]}
    }},
    { type: `Input_Digital`, toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.DigitalInput}, //factory ID
            { type: `UINT16`, value: this.pin}, //pin
            { type: `BOOL`, value: this.inverted}, //inverted
        ]}, this)
    }},
    { type: `Input_DigitalRecord`, toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.DigitalPinRecord}, //factory ID
            { type: `UINT16`, value: this.pin}, //pin
            { type: `BOOL`, value: this.inverted}, //inverted
            { type: `UINT16`, value: this.length}, //length
        ]}, this)
    }},
    { type: `Input_DutyCycle`, outputUnits: [`%`], toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.DutyCyclePinRead}, //factory ID
            { type: `UINT16`, value: this.pin}, //pin
            { type: `UINT16`, value: this.minFrequency}, //minFrequency
        ]}, this)
    }},
    { type: `Input_Frequency`, outputUnits: [`Hz`], toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.FrequencyPinRead}, //factory ID
            { type: `UINT16`, value: this.pin}, //pin
            { type: `UINT16`, value: this.minFrequency}, //minFrequency
        ]}, this)
    }},
    { type: `Input_PulseWidth`, outputUnits: [`s`], toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.PulseWidthPinRead}, //factory ID
            { type: `UINT16`, value: this.pin}, //pin
            { type: `UINT16`, value: this.minFrequency}, //minFrequency
        ]}, this)
    }},
    { type: `Output_Digital`, toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.DigitalOutput }, //variable
            { type: `UINT16`, value: this.pin },
            { type: `UINT8`, value: (this.inverted? 0x01 : 0x00) | (this.highZ? 0x02 : 0x00) }
        ]}, this)
    }},
    { type: `GenericOutput_Digital`, toDefinition() {
        if(this.output.selection === undefined)
            return undefined; //skip if no selection
        if(this.output.calculation === undefined) {
            return { ...this, type: `Output_Digital`, inputVariables: [ this.output.selection ]}
        }

        return { type: `Group`, value: [
            { ...this.output, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `temp0` } ] },
            { ...this, type: `Output_Digital`, inputVariables: [ { name: `temp0` } ] }
        ]}
    }},
    { type: `Output_PWM`, toDefinition() {
        return Packagize({ type: `definition`, value: [
            { type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.PulseWidthPinWrite }, //variable
            { type: `UINT16`, value: this.pin },
            { type: `UINT16`, value: this.minFrequency }
        ]}, this)
    }},
    { type: `GenericOutput_PWM`, toDefinition() {
        if(this.period.selection === undefined || this.period.calculation === undefined) 
            return undefined; //skip if no selection
        this.inputVariables = [ { name: `temp0` }, { name: `temp1` } ]
        if(this.period.calculation === undefined) {
            this.inputVariables[0] = this.period.selection
        }
        if(this.pulseWidth.calculation === undefined) {
            this.inputVariables[1] = this.pulseWidth.selection
        }

        return { type: `Group`, value: [
            ...(this.period.calculation !== undefined ? [{ ...this.period, type: `CalculationOrVariableSelection`, outputVariables: [ this.inputVariables[0] ] }] : []),
            ...(this.pulseWidth.calculation !== undefined ? [{ ...this.pulseWidth, type: `CalculationOrVariableSelection`, outputVariables: [ this.inputVariables[1] ] }] : []),
            { ...this, type: `Output_PWM`, inputVariables: this.inputVariables }
        ]}
    }},
    { type: `Reluctor_GM24x`, toDefinition() {
        return ReluctorTemplate.call(
            this,
            { type: `definition`, value: [
                { type: `UINT32`, value: ReluctorFactoryIDs.Offset + ReluctorFactoryIDs.GM24X}, //factory ID
            ]}
        )
    }},
    { type: `Reluctor_Universal1x`, toDefinition() {
        let universal1X = { type: `definition`, value: [ 
            { type: `UINT32`, value: ReluctorFactoryIDs.Offset + ReluctorFactoryIDs.Universal1X}, //factory ID
            { type: `UINT8`, value: this.mode}, //mode
        ]}
        if(this.mode === 0 || this.mode === 1) 
            universal1X.value.push({ type: `FLOAT`, value: this.risingPosition})
        if(this.mode === 0 || this.mode === 2) 
            universal1X.value.push({ type: `FLOAT`, value: this.fallingPosition})
        return ReluctorTemplate.call(
            this,
            universal1X
        )
    }},
    { type: `Reluctor_UniversalMissingTeeth`, toDefinition() {
        return ReluctorTemplate.call(
            this,
            { type: `definition`, value: [ 
                { type: `UINT32`, value: ReluctorFactoryIDs.Offset + ReluctorFactoryIDs.UniversalMissintTooth}, //factory ID
                { type: `FLOAT`, value: this.firstToothPosition}, //FirstToothPosition
                { type: `FLOAT`, value: this.toothWidth}, //ToothWidth
                { type: `UINT8`, value: this.numberOfTeeth}, //NumberOfTeeth
                { type: `UINT8`, value: this.numberOfTeethMissing}, //NumberOfTeethMissing
                { type: `UINT16`, value: 0 }, //Reserved
            ]}
        )
    }},
    { type: `TPS_Linear`, toDefinition() {
        this.type = `Input_AnalogPolynomial`
        return this
    }},
    { type: `MAP_GM1Bar`, toDefinition() {
        this.type = `Input_AnalogPolynomial`
        return this
    }},
    { type: `MAP_GM2Bar`, toDefinition() {
        this.type = `Input_AnalogPolynomial`
        return this
    }},
    { type: `MAP_GM3Bar`, toDefinition() {
        this.type = `Input_AnalogPolynomial`
        return this
    }},
    { type: `MAP_Linear`, toDefinition() {
        this.type = `Input_AnalogPolynomial`
        return this
    }},
    { type: `Input`, toDefinition() {
        if(this.translationConfig == undefined)
            return
        const translationOutputVariable = this.outputVariables?.[0] ?? { name: `Inputs.${this.name}`, unit: this.translationConfig.outputUnits?.[0], type: this.translationConfig.outputTypes?.[0] }

        if((this.translationConfig.inputTypes?.length ?? 0) === 0 && (this.translationConfig.inputUnits?.length ?? 0) === 0)
            return { ...this.translationConfig, type: `CalculationOrVariableSelection`, outputVariables: [ translationOutputVariable ] }

        const rawOutputVariable = { name: translationOutputVariable.name, unit: this.rawConfig.outputUnits?.[0], type: this.rawConfig.outputTypes?.[0] }

        this.rawConfig = { ...this.rawConfig, type: `CalculationOrVariableSelection`, outputVariables: [ rawOutputVariable ] }
        
        return { type: `Group`, value: [
            { ...this.rawConfig, type: `CalculationOrVariableSelection` },
            { ...this.translationConfig, type: `CalculationOrVariableSelection`, outputVariables: [ translationOutputVariable ], inputVariables: [ rawOutputVariable ] }
        ]}
    }},
    { type: `Inputs`, toDefinition() {
        return { 
            type: `ConfigList`, 
            value: this.value,
            itemType: `Input`
        }
    }},
    { type: `CylinderAirmass_AlphaN`, outputUnits: [`g`], toDefinition() {
        return { ...this.Airmass, type: `CalculationOrVariableSelection`, outputVariables: this.outputVariables }
    }},
    { type: `CylinderAirmass_MAF`, toDefinition() {
        // Four-stroke engines have RPM * cylinders / 120 intake events per second.
        const scaledFlow = { name: `temp0` }
        const speed = { name: `EngineParameters.Engine Speed`, unit: `RPM` }
        return { type: `Group`, value: [
            { type: `Calculation_Static`, value: 120 / this.Count, outputVariables: [scaledFlow] },
            { type: `Calculation_Multiply`, outputVariables: [scaledFlow],
                inputVariables: [{ name: `EngineParameters.Mass Air Flow`, unit: `g/s` }, scaledFlow] },
            // Clear stale charge on loss of sync and never divide by stopped-engine RPM.
            { type: `Calculation_Static`, value: 0, outputVariables: this.outputVariables },
            { type: `Package`, inputVariables: [
                { name: `EngineSyncedId`, type: `bool` }, this.outputVariables[0], scaledFlow, speed
            ], value: [
                { type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.ConditionExecute },
                { type: `Instruction`, value: [{ type: `UINT32`, value: OperationArchitectureFactoryIDs.Offset + OperationArchitectureFactoryIDs.Divide }] }
            ]}
        ]}
    }},
    { type: `CylinderAirmass_SpeedDensity`, outputUnits: [`g`], toDefinition() {
        this.inputVariables = [ 
            { name: `EngineParameters.Cylinder Air Temperature`, unit: `°C` },
            { name: `EngineParameters.Manifold Absolute Pressure`, unit: `Bar` },
            { name: `EngineParameters.Volumetric Efficiency`, unit: `[0.0-1.0]` }
        ]
        return Packagize({ type: `definition`, value: [ 
            { type: `UINT32`, value: EngineFactoryIDs.Offset + EngineFactoryIDs.CylinderAirMass_SD },  //factory id
            { type: `FLOAT`, value: this.CylinderVolume }, //Cylinder Volume
        ]}, this)
    }},
    { type: `InjectorPulseWidth_DeadTime`, outputUnits: [`s`], toDefinition() {
        const fuelMass = this.FuelMass?.selection
            ? { name: `${this.prefix}.Injector Fuel Mass`, unit: `g` }
            : { name: `FuelParameters.Cylinder Fuel Mass`, unit: `g` }
        return { type: `Group`, value: [
            ...(this.FuelMass?.selection ? [
                { ...this.FuelMass, type: `CalculationOrVariableSelection`, outputVariables: [ fuelMass ] }
            ] : []),
            { ...this.FlowRate, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Injector Flow Rate`, unit: `g/s` } ] },
            { ...this.DeadTime, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Injector Dead Time`, unit: `s` } ] },
            //Store a value of 2 into the temporary variable which will be used for SquirtsPerCycle (2 squirts per cycle default)
            { type: `Calculation_Static`, value: 2, outputVariables: [ { name: `SquirtsPerCycle` } ] },//static value of 2
            //Subtract 1 to temporary variable if Engine is running sequentially. This will be used for SquirtsPerCycle (1 squirts per cycle when sequential)
            { 
                type: `Calculation_Subtract`,
                outputVariables: [ { name: `SquirtsPerCycle` } ], //Return
                inputVariables: [
                    { name: `SquirtsPerCycle` },
                    { name: `EngineSequentialId`, type: `bool` }
                ]
            },
            Packagize({ type: `definition`, value: [ 
                { type: `UINT32`, value: EngineFactoryIDs.Offset + EngineFactoryIDs.InjectorDeadTime },
                { type: `FLOAT`, value: this.MinInjectorFuelMass }
            ]},{
                ...this,
                inputVariables: [ 
                    { name: `SquirtsPerCycle` },
                    fuelMass,
                    { name: `${this.prefix}.Injector Flow Rate`, unit: `g/s` },
                    { name: `${this.prefix}.Injector Dead Time`, unit: `s` }
                ]
            })
        ]}
    }},
    { type: `ConfigList`, toDefinition() {
        return { type: `Group`, value: this.value.map(x => {
            const keys = Object.keys(x)
            const staticItem = this.staticItems?.find(x => x.name === keys[0])
            if(keys.length === 1 && staticItem !== undefined) {
                if(Array.isArray(x[staticItem.name]) || typeof x[staticItem.name] !== `object`)
                    return { value: x[staticItem.name], type: staticItem.type }
                return { ...x[staticItem.name], type: staticItem.type }
            }
            return { ...x, type: this.itemType }
        }), staticItems: undefined, itemType: undefined}
    }},
    { type: `Fuel`, toDefinition() {
        return { 
            types : [{ type: `Fuel_InjectorOutput`, toDefinition() {
                return { type: `definition`, value: [ {
                    type: `Package`,
                    value: [ 
                        { type: `UINT32`, value: EngineFactoryIDs.Offset + EngineFactoryIDs.ScheduleInjection }, //factory id
                        { type: `FLOAT`, value: this.TDC }, //tdc
                        { type: `UINT8`, value: this.injectAt },
                        { ...this, type: `Output_Digital` },
                    ],
                    outputVariables: [ 
                        { name: `temp0` }, //store in temp variable
                        { name: `temp0` } //store in temp variable
                    ],
                    inputVariables: [
                        { name: `EnginePositionId`, type: `EnginePosition` },
                        { name: `${this.prefix}.Injector Enable`, type: `bool` },
                        { name: `${this.prefix}.Injector Pulse Width`, unit: `s` },
                        { name: `${this.prefix}.Injector Position`, unit: `°` }
                    ]
                }]}
            }},
            { type: `Fuel_AFR`, toDefinition() {
                return { type: `Group`, value: [
                    { ...this, type: `Fuel_GenericCalculation` },
                    { 
                        type: `Calculation_Divide`,
                        outputVariables: [ { name: `FuelParameters.Cylinder Fuel Mass`, unit: `g` } ],
                        inputVariables: [
                            { name: `EngineParameters.Cylinder Air Mass`, unit: `g` },
                            { name: `FuelParameters.Air Fuel Ratio`, unit: `:1` }
                        ]
                    }
                ] }
            }}, 
            { type: `Fuel_InjectorProperties`, toDefinition() {
                return { type: `Group`, value: [
                    { ...this.InjectorEnable, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Injector Enable`, type: `bool` } ] },
                    { ...this.InjectorPulseWidth, prefix: this.prefix, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Injector Pulse Width`, unit: `s` } ] },
                    { ...this.InjectorPosition, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Injector Position`, unit: `°` } ] },
                ]}
            }}, 
            { type: `Fuel_InjectorOutputs`, toDefinition() {
                return { type: `Group`, value: this.value.map(x => { return { ...x, type: `Fuel_InjectorOutput` }}) }
            }}, 
            { type: `Fuel_GenericCalculation`, toDefinition() {
                return { ...this, type: `GenericCalculation`, outputVariables: [ { name: `FuelParameters.` } ] }
            }}],
            type: `ConfigList`, 
            value: this.value,
            itemType: `Fuel_GenericCalculation`,
            staticItems: [
                { name: `AFR`, type: `Fuel_AFR` },
                { name: `InjectorProperties`, type: `Fuel_InjectorProperties` },
                { name: `InjectorOutputs`, type: `Fuel_InjectorOutputs` }
            ]
        }
    }},
    { type: `Ignition`, toDefinition() {
        return { 
            types : [{ type: `Ignition_IgnitionOutput`, toDefinition() {
                return { type: `definition`, value: [ {
                    type: `Package`,
                    value: [ 
                        { type: `UINT32`, value: EngineFactoryIDs.Offset + EngineFactoryIDs.ScheduleIgnition }, //factory id
                        { type: `UINT32`, value: this.angles.length },
                        { type: `FLOAT`, value: this.angles },
                        { ...this, type: `Output_Digital` },
                    ],
                    outputVariables: [ 
                        { name: `temp0` }, //store in temp variable
                        { name: `temp0` } //store in temp variable
                    ],
                    inputVariables: [
                        { name: `EnginePositionId`, type: `EnginePosition` },
                        { name: `${this.prefix}.Ignition Enable`, type: `bool` },
                        { name: `${this.prefix}.Ignition Dwell`, unit: `s` },
                        { name: `${this.prefix}.Ignition Advance`, unit: `°` },
                        { name: `${this.prefix}.Ignition Dwell Deviation`, unit: `s` }
                    ]
                }]}
            }},
            { type: `Ignition_IgnitionProperties`, toDefinition() {
                return { type: `Group`, value: [
                    { ...this.IgnitionEnable, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Ignition Enable`, type: `bool` } ] },
                    { ...this.IgnitionAdvance, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Ignition Advance`, unit: `°` } ] },
                    { ...this.IgnitionDwell, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Ignition Dwell`, unit: `s` } ] },
                    { ...this.IgnitionDwellDeviation, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `${this.prefix}.Ignition Dwell Deviation`, unit: `s` } ] },
                ]}
            }},
            { type: `Ignition_IgnitionOutputs`, toDefinition() {
                return { type: `Group`, value: this.value.map(x => { return { ...x, type: `Ignition_IgnitionOutput` }}) }
            }}, 
            { type: `Ignition_GenericCalculation`, toDefinition() {
                return { ...this, type: `GenericCalculation`, outputVariables: [ { name: `IgnitionParameters.` } ] }
            }}],
            type: `ConfigList`, 
            value: this.value,
            itemType: `Ignition_GenericCalculation`,
            staticItems: [
                { name: `IgnitionProperties`, type: `Ignition_IgnitionProperties` },
                { name: `IgnitionOutputs`, type: `Ignition_IgnitionOutputs` }
            ]
        }
    }},
    { type: `Engine`, toDefinition() {
        const cylinders = this.value.find(item => item.Cylinders)?.Cylinders
        const sensors = this.value.find(item => item.EngineSensors)?.EngineSensors
        const sampledInputs = this.sampledInputs
        return { 
            types : [{ type: `Engine_EngineSensors`, toDefinition() {
                const cams = (this.AdditionalCams ?? []).filter(cam => cam.selection)
                const pins = new Set([this.CrankPosition?.calculation?.pin, this.CamPosition?.calculation?.pin])
                const ids = new Set()
                for (const cam of cams) {
                    const pin = cam.calculation?.pin
                    if (!Number.isInteger(cam.Id) || cam.Id < 2 || ids.has(cam.Id))
                        throw new Error(`Invalid cam sensor number ${cam.Id}`)
                    if (pin == null || pin === 0xffff || pins.has(pin))
                        throw new Error(`Cam Position ${cam.Id} needs a separate input pin`)
                    pins.add(pin)
                    ids.add(cam.Id)
                }
                let group = { type: `Group`, value: [
                    { ...this.CrankPosition, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `EngineParameters.Crank Position`, type: `ReluctorResult` } ] },
                    { ...this.CamPosition, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `EngineParameters.Cam Position`, type: `ReluctorResult` } ] },
        
                    ...cams.map(cam => ({
                        ...cam, type: `CalculationOrVariableSelection`,
                        outputVariables: [{ name: `EngineParameters.Cam Position ${cam.Id}`, type: `ReluctorResult` }]
                    })),

                    //CalculateEnginePosition
                    { 
                        type: `Package`,
                        value: [ 
                            { type: `UINT32`, value: EngineFactoryIDs.Offset + ( this.CrankPriority? EngineFactoryIDs.PositionCrankPriority : EngineFactoryIDs.PositionCamPriority) },  //factory id
                        ],
                        outputVariables: [ { name: `EnginePositionId`, type: `EnginePosition` } ],
                        inputVariables: [
                            { name: `EngineParameters.Crank Position`, type: `ReluctorResult` },
                            { name: `EngineParameters.Cam Position`, type: `ReluctorResult` }
                        ]
                    },
        
                    //EngineParameters
                    { 
                        type: `Package`,
                        value: [ 
                            { type: `UINT32`, value: EngineFactoryIDs.Offset + EngineFactoryIDs.EngineParameters },  //factory id
                        ],
                        outputVariables: [ 
                            { name: `EngineParameters.Engine Speed`, unit: `RPM` },
                            { name: `EngineSequentialId`, type: `bool` },
                            { name: `EngineSyncedId`, type: `bool` }
                        ],
                        inputVariables: [ { name: `EnginePositionId`, type: `EnginePosition` } ]
                    }
                ]}
        
                if (this.ThrottlePosition)
                    group.value.push(engineSensor(this.ThrottlePosition, `Throttle Position`, `[0.0-1.0]`))
                if (this.CylinderAirTemperature)
                    group.value.push(engineSensor(this.CylinderAirTemperature, `Cylinder Air Temperature`, `°C`))
                const samples = sampledInputs.map(input => ({ ...input, type: `Input` }))
                for (const [sensor, name, unit] of [
                    [this.ManifoldAbsolutePressure, `Manifold Absolute Pressure`, `Bar`],
                    [this.MassAirFlow, `Mass Air Flow`, `g/s`]
                ]) {
                    if (!sensor?.selection) continue
                    const operation = engineSensor(sensor, name, unit)
                    if (sensor.selection === `Calculation_Static`) {
                        // Fixed values are available even before the first crank edge.
                        group.value.push(operation)
                    } else if (sensor.selection.name && !sampledInputs.some(input => `Inputs.${input.name}` === sensor.selection.name)) {
                        // Snapshot an externally produced signal instead of aliasing its live value.
                        samples.push({ type: `Calculation_UnitConversion`, inputVariables: [sensor.selection], outputVariables: operation.outputVariables })
                    } else {
                        samples.push({ ...operation, angleSample: true })
                    }
                }
                if (samples.length) group.value.push(...scheduleAirSensors(cylinders.Rows, samples))
                return group
            }},
            { type: `Engine_EngineCalculations`, toDefinition() {
                let group = { type: `Group`, value: []}
        
                if(this.VolumetricEfficiency !== undefined) {
                    group.value.push({ ...this.VolumetricEfficiency, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `EngineParameters.Volumetric Efficiency`, unit: `[0.0-1.0]` } ] })
                }
                
                const air = this.CylinderAirmass
                const missing = missingRequirements(air.selection, key => (sensors?.[key] ?? this[key])?.selection)
                if (missing.length) throw new Error(`Cylinder air mass requires ${missing.join(`, `)}`)
                if (air.selection === `CylinderAirmass_AlphaN` && !air.calculation?.Airmass?.selection)
                    throw new Error(`Alpha N requires an air mass calculation`)
                let calculation = air.calculation
                if (air.selection === `CylinderAirmass_SpeedDensity`) calculation = { CylinderVolume: cylinders.CylinderVolume }
                if (air.selection === `CylinderAirmass_MAF`) calculation = { Count: cylinders.Count }
                group.value.push({ ...air, calculation, type: `CalculationOrVariableSelection`, outputVariables: [ { name: `EngineParameters.Cylinder Air Mass`, unit: `g` } ] })

                return group
            }}, 
            { type: `Engine_GenericCalculation`, toDefinition() {
                return { ...this, type: `GenericCalculation`, outputVariables: [ { name: `EngineParameters.` } ] }
            }}],
            type: `ConfigList`, 
            value: this.value.filter(item => !item.Cylinders),
            itemType: `Engine_GenericCalculation`,
            staticItems: [
                { name: `EngineSensors`, type: `Engine_EngineSensors` },
                { name: `EngineCalculations`, type: `Engine_EngineCalculations` }
            ]
        }
    }},
    { type: `CAN`, toDefinition() {
        return { 
            types : [{ type: `CAN_GenericCalculation`, toDefinition() {
                return { ...this, type: `GenericCalculation`, outputVariables: [ { name: `CANParameters.` } ] }
            }}],
            type: `ConfigList`, 
            value: this.value,
            itemType: `CAN_GenericCalculation`
        }
    }},
    { type: `Outputs`, toDefinition() {
        return { 
            types : [{ type: `Output_GenericCalculation`, toDefinition() {
                return { ...this, type: `GenericCalculation`, outputVariables: [ { name: `Outputs.` } ] }
            }}],
            type: `ConfigList`, 
            value: this.value,
            itemType: `Output_GenericCalculation`
        }
    }},
    { type: `TopEngine`, toDefinition() {
        BuildRegister = new VariableRegistry()
        BuildRegister.CreateIfNotFound = true;
        const rows = this.Engine.find(item => item.Cylinders)?.Cylinders.Rows ?? []
        // Existing tunes can reference a named input. Move its acquisition into
        // the timer group once, keeping the original name for tables and logging.
        const sensors = this.Engine.find(item => item.EngineSensors)?.EngineSensors
        const sources = [sensors?.ManifoldAbsolutePressure, sensors?.MassAirFlow].map(sensor => sensor?.selection?.name)
        const sampledInputs = this.Inputs.filter(input => sources.includes(`Inputs.${input.name}`) &&
            input.translationConfig?.selection !== `Calculation_Static`)
        const pinOut = Pinouts[this.TargetDevice]
        const usedPins = new Map()
        const fuel = bindBanks(this.Fuel, `Injector`, rows, pinOut, usedPins)
        const ignition = bindBanks(this.Ignition, `Ignition`, rows, pinOut, usedPins)
        return { type: `definition`, value: [
            //inputs
            { type: `Group`, value: [
                { type: `Package`, //Package
                    value: [{ type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.GetTick }], //GetTick factory ID
                    outputVariables: [ { name: `CurrentTick`, type: `tick` } ]
                }, 
                { type: `Inputs`, value: this.Inputs.filter(input => !sampledInputs.includes(input)) },
                this.CANAvailable? { type: `CAN`, value: this.CAN } : undefined,
                { type: `Engine`, value: this.Engine, sampledInputs },
            ]},

            //preSync
            { type: `Group`, value: [ ] },

            //sync condition
            { type: `Group`, value: [ 
                { type: `Calculation_Static`, value: false, outputVariables: [ { name: `temp0` } ] }, //store static variable in temp variable
                { type: `Calculation_Or`, inputVariables: [ { name: `EngineSyncedId` }, { name: `temp0` } ] },
            ]},

            //main loop execute
            { type: `Group`, value: [ 
                { type: `Fuel`, value: fuel },
                { type: `Ignition`, value: ignition }
            ]},
        ]}
    }, toArrayBuffer: buildTune },
    { type: `TopExpander`, toDefinition() {
        BuildRegister = new VariableRegistry()
        BuildRegister.CreateIfNotFound = true;
        return { type: `definition`, value: [
            //main loop execute
            { type: `Group`, value: [
                { type: `Package`, //Package
                    value: [{ type: `UINT32`, value: EmbeddedOperationsFactoryIDs.Offset + EmbeddedOperationsFactoryIDs.GetTick }], //GetTick factory ID
                    outputVariables: [ { name: `CurrentTick`, type: `tick` } ]
                }, 
                { type: `Inputs`, value: this.Inputs }, 
                { type: `CAN`, value: this.CAN },
                { type: `Outputs`, value: this.Outputs }
            ]},
        ]}
    }, toArrayBuffer: buildTune },
]
