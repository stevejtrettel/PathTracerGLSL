// components/lights/power.ts — a helper the light kinds share. It lives here, not in index.ts,
// so that the kinds can import it without importing the registry (which imports them).

/** The mean RGB channel of an emission value (intensity, irradiance or Le): the scalar every
 *  kind's `power` formula weights by. It only steers light selection on the CPU, so a plain
 *  channel mean is enough; it is not a radiometric reduction in the shader. */
export function radiantScalar(product: number[]): number {
    return (product[0] + product[1] + product[2]) / 3;
}
