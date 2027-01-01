const requirements = {
    CylinderAirmass_SpeedDensity: [`ManifoldAbsolutePressure`, `CylinderAirTemperature`, `VolumetricEfficiency`],
    CylinderAirmass_AlphaN: [`ThrottlePosition`],
    CylinderAirmass_MAF: [`MassAirFlow`]
}

const labels = {
    ManifoldAbsolutePressure: `MAP`,
    CylinderAirTemperature: `air temperature`,
    VolumetricEfficiency: `VE`,
    ThrottlePosition: `TPS`,
    MassAirFlow: `MAF`
}

export function missingRequirements(method, selected) {
    return (requirements[method] ?? [])
        .filter(key => !selected(key))
        .map(key => labels[key])
}
