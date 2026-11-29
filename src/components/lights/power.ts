// components/lights/power.ts — shared radiometric helpers for the light kinds (a
// family-root shared part, like basis.ts/similarity.ts — occupants import from HERE,
// never from index.ts, so there is no registry↔occupant ESM cycle).

/** Mean channel of a precomputed radiometric product (intensity or Le) — the scalar
 *  the pbrt power formulas weight by. Shared by every kind's `power` (§2.5 note: a
 *  CPU-side selection heuristic, not a radiometric reduction in GLSL —
 *  spectrum_average's discipline doesn't apply here). */
export function radiantScalar(product: number[]): number {
    return (product[0] + product[1] + product[2]) / 3;
}
