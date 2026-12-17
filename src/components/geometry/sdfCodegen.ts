// components/geometry/sdfCodegen.ts
// Schema-derived primitive constructor/call emission and generated SDF marching/normal GLSL
// (fable-sdf-contract §4). Pure functions over PrimitiveDescriptor — no registry coupling.

import type { PrimitiveDescriptor, PrimitiveEmitCtx, PrimitiveValues } from '../descriptors.js';
import { formatFloat, formatVec3, formatVec4 } from '../glsl-format.js';

/** GLSL struct name — the capitalized type ('sphere' → 'Sphere'). */
export function structName(d: PrimitiveDescriptor): string {
    return d.type[0].toUpperCase() + d.type.slice(1);
}

/** Row defaults applied once — descriptor functions and emitters receive COMPLETE
 *  values and never re-apply `?? default` themselves. */
export function resolvePrimitiveValues(d: PrimitiveDescriptor, values: PrimitiveValues): PrimitiveValues {
    const out: PrimitiveValues = { ...values };
    for (const f of d.params) {
        if (out[f.name] === undefined && f.default !== undefined) out[f.name] = f.default;
    }
    return out;
}

const formatValue = (v: number | number[]): string =>
    typeof v === 'number' ? formatFloat(v) : v.length === 4 ? formatVec4(v) : formatVec3(v);

/** `<Type>(…row[, …derived])` — the struct constructor: row values formatted by
 *  shape, ×scale under driven placement for every kind EXCEPT the invariants
 *  (direction, angle — fable-transforms §6.1: the rigid-frame query scales the
 *  PARAMS, never distances; derived from the kind, same table as the fold),
 *  derived compile-time fields (quad's baked normal) appended unscaled. */
export function emitCtor(d: PrimitiveDescriptor, values: PrimitiveValues, scale?: string, ambient?: string): string {
    const v = resolvePrimitiveValues(d, values);
    const args = d.params.map((f) => {
        const lit = formatValue(v[f.name]!);
        if (!scale) return lit;
        if (f.kind === 'point' && ambient && ambient !== 'euclidean') {
            const point = v[f.name] as number[];
            const r = Math.hypot(...point);
            const pole = ambient === 'spherical' ? 'vec4(0.0, 0.0, 0.0, 1.0)' : 'vec3(0.0)';
            if (r === 0) return pole;
            const direction = formatVec3(point.map(x => x / r));
            return `ambient_geodesic(${pole}, ${direction}, ${scale} * ${formatFloat(r)})`;
        }
        if (f.kind === 'direction' || f.kind === 'angle' || f.kind === 'scalar') return lit;   // invariant kinds
        if (f.kind === 'area') return `${scale} * ${scale} * ${lit}`;          // surface measure: ×s²
        return `${scale} * ${lit}`;
    });
    const derived = (d.derivedCtorFields?.(v) ?? []).map(formatValue);
    return `${structName(d)}(${[...args, ...derived].join(', ')})`;
}

/** `<type>_sdf(<point>, <ctor>)` — the signed-distance call (world-exact under
 *  driven scale: params absorb s, distances stay world values). */
export function emitSdfCall(d: PrimitiveDescriptor, values: PrimitiveValues, ctx: PrimitiveEmitCtx): string {
    return `${d.type}_sdf(${ctx.point}, ${emitCtor(d, values, ctx.scale, ctx.ambient)})`;
}

/** `<type>_intersect(<ray>, <ctor>, t)` — the closed-form intersection test. */
export function emitAnalyticTest(d: PrimitiveDescriptor, values: PrimitiveValues, rayVar: string, scale?: string): string {
    return `${d.type}_intersect(${rayVar}, ${emitCtor(d, values, scale)}, t)`;
}

/** `<type>_normal(<point>, <ctor>)` — the outward surface normal. */
export function emitNormalCall(d: PrimitiveDescriptor, values: PrimitiveValues, ctx: PrimitiveEmitCtx): string {
    return `${d.type}_normal(${ctx.point}, ${emitCtor(d, values, ctx.scale, ctx.ambient)})`;
}

/** Signed distance for point classification (§2.7): thin primitives never claim
 *  containment; everyone else reuses their own SDF body — one distance truth per
 *  primitive, shared by both backends. */
export function emitSignedDistance(d: PrimitiveDescriptor, values: PrimitiveValues, ctx: PrimitiveEmitCtx): string {
    if (d.thin) return '1.0e20';
    return emitSdfCall(d, values, ctx);
}

// ============================================================================
// Generated marching boilerplate (fable-sdf-contract §4) — an SDF occupant authors
// its FIELD; the loop and the gradient are POLICY over it and are emitted here,
// once, for exactly the types a program marches.
// ============================================================================

/**
 * The generated marching intersect — same signature shape as `<type>_intersect`,
 * plus the [t0, t1] interval its bound handed us. Nothing here knows about the
 * scene — no minimum over other objects, no region ids.
 *
 * The rules (fable-sdf-accel §3):
 *   · step by |sdf| (unsigned) so a ray INSIDE the shape marches to its exit —
 *     the field must never OVERESTIMATE true distance;
 *   · accept when the field falls under march_epsilon(t), then REFINE when `refine` is declared;
 *   · the far end is dilated by march_epsilon(t1) so tight bounds never clip silhouettes;
 *   · exhaustion inside the 16× band commits the graze (the stall rule); exhaustion farther
 *     away reports a miss with the rest of [t, t1] unexplored (taxonomy §4.1).
 */
export function emitSdfIntersect(d: PrimitiveDescriptor, ambient = 'euclidean'): string {
    const steps = d.stepBudget !== undefined ? String(d.stepBudget) : 'MAX_MARCH_STEPS';
    const f = (at: string) => `${d.type}_sdf(${marchPoint('ray', at, ambient)}, s)`;
    const accept = d.refine !== undefined
        ? `{ if (${d.type}_sdf_refine(ray, s, t, t)) return true; bound = march_epsilon(t); }`
        : 'return true;';
    const stall = d.refine !== undefined
        ? `    if (bound < 16.0 * march_epsilon(t) && t <= t_stop) { ${d.type}_sdf_refine(ray, s, t, t); return true; }\n    return false;`
        : `    return bound < 16.0 * march_epsilon(t) && t <= t_stop;`;
    const refine = d.refine === undefined ? [] : [
        `bool ${d.type}_sdf_refine(Ray ray, ${structName(d)} s, float t, out float tc) {`,
        `    bool neg0 = ${f('t')} < 0.0;`,
        `    float a = t, b = t, w = march_epsilon(t);`,
        `    bool crossed = false;`,
        `    for (int i = 0; i < ${Math.min(12, Math.max(2, Math.ceil(Math.log2(2 * d.refine + 1))))}; i++) {`,
        `        if (crossed) break;`,
        `        b = a + w;`,
        `        if ((${f('b')} < 0.0) != neg0) crossed = true;`,
        `        else { a = b; w *= 2.0; }`,
        `    }`,
        `    if (!crossed) { tc = t; return false; }`,
        `    for (int i = 0; i < 14; i++) {`,
        `        float m = 0.5 * (a + b);`,
        `        if ((${f('m')} < 0.0) == neg0) a = m; else b = m;`,
        `    }`,
        `    tc = a;`,
        `    return true;`,
        `}`,
    ];
    return [
        ...refine,
        `bool ${d.type}_sdf_intersect(Ray ray, ${structName(d)} s, float t0, float t1, out float t) {`,
        `    t = max(t0, MARCH_CLEARANCE);`,
        `    float t_stop = t1 + march_epsilon(t1);`,
        `    if (t > t_stop) return false;`,
        `    float t_prev = t;`,
        `    float dv = ${f('t')};`,
        `    float bound = abs(dv);`,
        `    for (int i = 0; i < ${steps}; i++) {`,
        `        if (bound < march_epsilon(t)) ${accept}`,
        `        t_prev = t;`,
        `        t += bound;`,
        `        if (t > t_stop) return false;`,
        `        float dn = ${f('t')};`,
        `        if ((dn < 0.0) != (dv < 0.0)) {`,
        `            float a = t_prev, b = t;`,
        `            bool negA = dv < 0.0;`,
        `            for (int j = 0; j < 12; j++) {`,
        `                float m = 0.5 * (a + b);`,
        `                if ((${f('m')} < 0.0) == negA) a = m; else b = m;`,
        `            }`,
        `            t = a;`,
        `            return true;`,
        `        }`,
        `        dv = dn;`,
        `        bound = abs(dv);`,
        `    }`,
        stall,
        `}`,
    ].join('\n');
}

/** Arc length along a geodesic. The flat specialization preserves the
 * marcher's original multiplication order. */
export function marchPoint(ray: string, t: string, ambient: string): string {
    return ambient === 'euclidean' ? `${ray}.origin + ${t} * ${ray}.direction`
        : `ambient_geodesic(${ray}.origin, ${ray}.direction, ${t})`;
}

/** The generated gradient normal — the 4-tap tetrahedral finite difference of THIS
 *  field (a field-defined shape has no other normal), tap radius NORMAL_EPSILON
 *  (0.5773 = 1/√3 normalizes the corner directions), in the shape's own frame; the
 *  caller rotates it to world. */
export function emitSdfNormal(d: PrimitiveDescriptor, ambient = 'euclidean'): string {
    const flat = ambient === 'euclidean';
    const tap = (sw: string) => flat ? `p + ${sw} * NORMAL_EPSILON` : `ambient_geodesic(p, ${sw}, NORMAL_EPSILON)`;
    const call = (sw: string) => `${sw} * ${d.type}_sdf(${tap(sw)}, s)`;
    return [
        `vec3 ${d.type}_sdf_normal(${flat ? 'vec3' : 'Point'} p, ${structName(d)} s) {`,
        `    vec2 k = vec2(0.5773, -0.5773);`,
        `    return normalize(${call('k.xyy')}`,
        `                   + ${call('k.yyx')}`,
        `                   + ${call('k.yxy')}`,
        `                   + ${call('k.xxx')});`,
        `}`,
    ].join('\n');
}
