// components/lights/table.ts — the layout of the light TABLE. Under lightSelection 'bvh' every
// light lives in a table in the `records` data texture, instead of in per-light GLSL functions
// (which would make the shader text grow with the number of lights). This file is the one place
// that decides the row layout; three readers use it: dataTenantsOf (how much space to reserve),
// the App's packer (the bytes) and the generated per-kind loaders (the float offsets).
//
// A row is 1 HEADER texel (the light-kind code, the packed spectrum-kind code, and that spectrum
// kind's two numbers; zeros for a plain RGB emission) followed by payload texels: the kind's
// rows in declared order, then its derived fields, which is the generated struct's constructor
// order, so a loader fills the struct by reading floats in sequence (a vec3 may straddle two
// texels; the generator emits the gather). Every row has the same stride, the largest over the
// kinds present, so the tree walk can find a row from the light id alone. Kind codes follow
// registry order over the kinds present.

import { LIGHT_KINDS } from './index.js';
import { packedEmissionHeader } from '../color/values.js';
import type { SpectrumValue } from '../../compiler/types.js';

export interface LightTableLayout {
    /** Texels per light row (header + widest present kind's payload). */
    strideTexels: number;
    /** kind → header code (registry order over PRESENT kinds). */
    codeOf: Map<string, number>;
    /** code → kind (the inverse, for the generator's dispatch arms). */
    kinds: string[];
}

/** Payload float count of one kind's row: schema rows + derived ctor fields. */
export function lightRowFloats(kind: string): number {
    const d = LIGHT_KINDS[kind];
    if (d === undefined) throw new Error(`light table: unregistered kind '${kind}'`);
    let f = 0;
    for (const row of d.params) f += row.shape === 'number' ? 1 : 3;
    for (const row of d.derivedFields ?? []) f += row.shape === 'number' ? 1 : 3;
    return f;
}

export function lightTableLayout(presentKinds: Iterable<string>): LightTableLayout {
    const present = new Set(presentKinds);
    const kinds = Object.keys(LIGHT_KINDS).filter((k) => present.has(k));
    const codeOf = new Map<string, number>(kinds.map((k, i) => [k, i]));
    let maxFloats = 0;
    for (const k of kinds) maxFloats = Math.max(maxFloats, lightRowFloats(k));
    return { strideTexels: 1 + Math.ceil(maxFloats / 4), codeOf, kinds };
}

/** One light to pack: its kind and its resolved values. They are constants: the Validator
 *  rejects slider-driven emission under the light tree. */
export interface LightTableEntry {
    kind: string;
    emission?: SpectrumValue;
    values: Record<string, number | number[]>;
}

/** Pack the whole table: n·stride texels, light order = row order = light id. */
export function packLightTable(lights: readonly LightTableEntry[], layout: LightTableLayout): Float32Array {
    const out = new Float32Array(lights.length * layout.strideTexels * 4);
    lights.forEach((l, li) => {
        const d = LIGHT_KINDS[l.kind];
        if (d === undefined) throw new Error(`light table: unregistered kind '${l.kind}'`);
        const code = layout.codeOf.get(l.kind);
        if (code === undefined) throw new Error(`light table: kind '${l.kind}' missing from the layout's present set`);
        const base = li * layout.strideTexels * 4;
        out[base] = code;
        // A spectrum kind kept whole (blackbody) stores its own numbers in the header; the
        // payload below still carries its RGB projection.
        const header = packedEmissionHeader(l.emission);
        if (header !== null) {
            out[base + 1] = header[0];
            out[base + 2] = header[1];
            out[base + 3] = header[2];
        }
        let f = base + 4;   // payload floats start at the second texel
        const put = (v: number | number[], vec3: boolean): void => {
            if (vec3) {
                const a = v as number[];
                out[f++] = a[0]; out[f++] = a[1]; out[f++] = a[2];
            } else {
                out[f++] = v as number;
            }
        };
        for (const row of d.params) put(l.values[row.name], row.shape === 'vec3');
        const derived = d.derivedCtorFields?.(l.values) ?? [];
        (d.derivedFields ?? []).forEach((row, i) => put(derived[i], row.shape === 'vec3'));
    });
    return out;
}
