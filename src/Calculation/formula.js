export const operators = [`!`,`*`,`/`,`+`,`-`,`>=`,`<=`,`>`,`<`,`≠`,`=`,`&`,`|`,`!`]
export function parametersFromFormula(formula) {
    formula = formula.replaceAll(` `, ``).replaceAll(`!=`, `≠`)
    let parameters = formula
    for(let operatorIndex in operators) {
        let operator = operators[operatorIndex]
        parameters = parameters.split(operator).join(`,`)
    }
    let parameterSplit = parameters.split(`,`)
    let operatorSplit = formula
    for(let i = 0; i < parameterSplit.length; i++) {
        let loc = operatorSplit.indexOf(parameterSplit[i])
        operatorSplit = operatorSplit.substring(0, loc) + `,` + operatorSplit.substring(loc + parameterSplit[i].length)
    }
    operatorSplit = operatorSplit.split(`,`)
    //allow parenthesis in parameter names
    parameters = ``
    for(let i = 0; i < parameterSplit.length; i++) {
        if(parameters !== ``) parameters += `,`
        parameters += parameterSplit[i]

        if(parameterSplit[i].match(/[^,()][(]/) && parameterSplit[i][parameterSplit[i].length - 1] !== `)`) {
            while(++i < parameterSplit.length) {
                parameters += operatorSplit[i] + parameterSplit[i]
                if(parameterSplit[i][parameterSplit[i].length - 1] === `)`) break
            }
        }
    }
    parameters = parameters.split(`,`)
    //remove parenthesis operator from parameters
    parameters = parameters.map(s => s.replace(/^\(+/, ``))
    parameters = parameters.map(s => {
        while(s[s.length-1] === `)` && s.split(`)`).length > s.split(`(`).length)
            s = s.substring(0, s.length-1)
        return s
    })
    //filter out static values
    parameters = parameters.filter(s => !s.match(/^[0-9]+(\.[0-9]+)?$/))
    //filter out null parameters
    parameters = parameters.filter(s => s.length !== 0)
    //filter out self
    parameters = parameters.filter(s => s !== `self`)

    return parameters
}
export function parseFormula(formula, parameters) {
    formula = formula.replaceAll(` `, ``).replaceAll(`!=`, `≠`)
    for(let i = 0; i < parameters.length; i++) {
        formula = formula.replaceAll(parameters[i], `param${i}`)
    }
    let operations = []
    let tempIndex = 0

    //do parenthesis
    let parenthesisDepth = 0
    for(const character of formula) {
        if(character === `(`) parenthesisDepth++
        if(character === `)`) parenthesisDepth--
        if(parenthesisDepth < 0) return `Parenthesis start and end not matching`
    }
    if(parenthesisDepth !== 0) return `Parenthesis start and end not matching`

    let parenthesisFormula
    while((parenthesisFormula = formula.match(/\(([^()]*)\)/))) {
        const tempFormula = parenthesisFormula[1]
        // Parentheses around a single operand do not need an operation.
        if(parenthesisFormula[0] === formula || !operators.some(o => tempFormula.includes(o))) {
            formula = formula.replace(parenthesisFormula[0], tempFormula)
            continue
        }
        tempIndex++
        operations.push({
            resultInto: `$temp${tempIndex}`,
            parameters: [tempFormula]
        })
        formula = formula.replace(parenthesisFormula[0], `$temp${tempIndex}`)
    }
    if(operations.length > 0 && operations[operations.length - 1].resultInto === formula) {
        operations[operations.length - 1].resultInto = `return`
    } else {
        operations.push({
            resultInto: `return`,
            parameters: [formula]
        })
    }

    //do operators
    function splitOnOperators(s) {
        for(let operatorIndex in operators) {
            let operator = operators[operatorIndex]
            s = s.split(operator).join(`,`)
        }
        return s.split(`,`)
    }

    for(let operatorIndex in operators) {
        let operator = operators[operatorIndex]
        let operationIndex
        while((operationIndex = operations.findIndex(f => f.parameters.find(p => p.indexOf(operator) > -1))) > -1) {
            const formula = operations[operationIndex]
            const parameterIndex = formula.parameters.findIndex(p => p.indexOf(operator) > -1)
            const parameter = formula.parameters[parameterIndex]
            const firstParameter = splitOnOperators(parameter.split(operator)[0]).pop()
            const secondParameter = splitOnOperators(parameter.split(operator)[1])[0]
            if(formula.parameters.length > 1 || splitOnOperators(formula.parameters[0].replace(`${firstParameter}${operator}${secondParameter}`, `temp`)).length > 1) {
                tempIndex++
                formula.parameters[parameterIndex] = parameter.replace(`${firstParameter}${operator}${secondParameter}`, `$temp${tempIndex}`)
                operations.splice(operationIndex, 0, {
                    operator,
                    resultInto: `$temp${tempIndex}`,
                    parameters: [firstParameter, secondParameter]
                })
            } else {
                operations[operationIndex].operator = operator
                operations[operationIndex].parameters = [firstParameter, secondParameter]
            }
        }
    }

    //statics
    let operationIndex
    while((operationIndex = operations.findIndex(f => f.operator !== `s` && f.parameters.find(p => p.match(/^[0-9]+(\.[0-9]+)?$/)))) > -1) {
        const formula = operations[operationIndex]
        const parameterIndex = formula.parameters.findIndex(p => p.match(/^[0-9]+(\.[0-9]+)?$/))
        const parameter = formula.parameters[parameterIndex]

        tempIndex++
        operations[operationIndex].parameters[parameterIndex] = `$temp${tempIndex}`
        //static only formula check
        if(operations.length === 1 && operations[0].operator === undefined) {
            operations[0].operator = `s`
            operations[0].resultInto = `return`
            operations[0].parameters = [parameter]
            continue
        }
        operations.splice(operationIndex, 0, {
            operator: `s`,
            resultInto: `$temp${tempIndex}`,
            parameters: [parameter]
        })
    }

    //consolidate temp variables
    tempIndex = 0
    for(let operationIndex in operations) {
        operationIndex = parseInt(operationIndex)
        let formula = operations[operationIndex]
        if(formula.resultInto.indexOf(`$temp`) !== 0)
            continue
        let nextFormulaParameterIndex
        if  (operations.filter(f => f.parameters.findIndex(p => p === formula.resultInto) > -1).length < 2 &&
            (nextFormulaParameterIndex = operations[operationIndex+1]?.parameters?.findIndex(p => p === formula.resultInto)) > -1) {
                operations[operationIndex+1].parameters[nextFormulaParameterIndex] = formula.resultInto = `temp0`
        } else {
            tempIndex++
            operations.filter(f => f.parameters.findIndex(p => p === formula.resultInto) > -1).forEach(f => { for(let parameterIndex in f.parameters) {
                if(f.parameters[parameterIndex] === formula.resultInto)
                    f.parameters[parameterIndex] = `temp${tempIndex}`
            } })
            formula.resultInto = `temp${tempIndex}`
        }
    }

    for(let i = 0; i < operations.length; i++) {
        operations[i].parameters
        for(let p = 0; p < operations[i].parameters.length; p++) {
            if(operations[i].parameters[p].indexOf(`param`) === 0) {
                operations[i].parameters[p] = parameters[parseInt(operations[i].parameters[p].substring(5))]
            }
        }
    }

    return operations
}
