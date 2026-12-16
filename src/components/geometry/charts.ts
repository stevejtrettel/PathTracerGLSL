import type { IntrinsicPrimitive } from '../descriptors.js';

/** Share the Point-based chart while keeping each metric's field and bound together. */
export function charted(glsl: string, chart: string, variants: Record<string, IntrinsicPrimitive>) {
    const append = (source: string) => source + '\n' + chart;
    const intrinsic: Record<string, IntrinsicPrimitive> = {};
    for (const [space, variant] of Object.entries(variants)) {
        intrinsic[space] = { ...variant, glsl: append(variant.glsl) };
    }
    return { glsl: append(glsl), intrinsic, uvChart: true };
}
