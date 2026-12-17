// compiler/plan/lightPower.ts
// Plan-level light value resolution, emitted power, selection PDFs, and env selection probability.
// Shared by sceneData packing and lighting codegen without stage inversion.

import type { RenderPlan, PlannedLight } from './types.js';
import { projectRGB, radiometricValueDeps } from '../../components/color/values.js';
import { LIGHT_KINDS } from '../../components/lights/index.js';
import { PRIMITIVES } from '../../components/geometry/index.js';
import { ENV_CHARTS } from '../../components/env/index.js';

/** Evaluate a light's rows for RGB packing and power selection: an emission row becomes its
 *  RGB stand-in at the given slider values; geometry rows are constant by contract and pass
 *  through. */
export function resolveLightValues(
    l: Pick<PlannedLight, 'kind' | 'values'>,
    params: Record<string, unknown> = {},
): Record<string, number | number[]> {
    const out: Record<string, number | number[]> = {};
    for (const row of LIGHT_KINDS[l.kind].params) {
        const v = l.values[row.name];
        out[row.name] = row.role !== undefined ? projectRGB(v, params) : v as number | number[];
    }
    return out;
}

/** Emitted power for CDF selection — the kind descriptors carry the pbrt formulas
 *  (area-aware). Reads resolved values (driven rows substituted). */
export function lightPower(l: PlannedLight, params: Record<string, unknown> = {}): number {
    const d = LIGHT_KINDS[l.kind];
    return d !== undefined ? d.power(resolveLightValues(l, params), l.powerCtx) : 1e-8;
}

/** Distinct driven-emission parameter paths across all lights — the `parameterPaths` the
 *  selection arrays depend on (any one changing recomputes the whole CDF). */
export function drivenEmissionPaths(lights: PlannedLight[]): string[] {
    return [...new Set(lights.flatMap(l => Object.values(l.values).flatMap(radiometricValueDeps)))];
}

/** Cumulative sum — the selection CDF from per-light selection pdfs (shipped, not derived on the GPU). */
export function cumulative(sp: number[]): number[] {
    const out: number[] = [];
    let acc = 0;
    for (const s of sp) { acc += s; out.push(acc); }
    return out;
}

/** Plan-time scene-radius estimate from descriptor kinds: over analytic + SDF objects and
 *  lights, max of |point rows| + Σ length-row extents, floored at 1. */
function sceneRadiusEstimate(plan: RenderPlan): number {
    let r = 1;
    const consider = (params: Record<string, number | number[]>, rows: ReadonlyArray<{ name: string; kind?: string }>) => {
        let center = 0, extent = 0;
        for (const row of rows) {
            const v = params[row.name];
            if (v === undefined || typeof v === 'object' && !Array.isArray(v)) continue;
            if (row.kind === 'point' && Array.isArray(v)) center = Math.max(center, Math.hypot(v[0], v[1], v[2]));
            if (row.kind === 'length') extent += Array.isArray(v) ? Math.max(...v) : (v as number);
        }
        r = Math.max(r, center + extent);
    };
    for (const o of plan.objects) consider(o.parameters, PRIMITIVES[o.type]?.params ?? []);
    for (const l of plan.lights) consider(resolveLightValues(l), LIGHT_KINDS[l.kind]?.params ?? []);
    return r;
}

/** P(select env) in the two-stage NEE draw, by selection method:
 *  - 'uniform' -> 1/(N+1);
 *  - 'bvh' -> 1/2, the env against the whole tree;
 *  - 'power' -> Φ_env/(Φ_env + ΣΦ_light) with pbrt's infinite-light power Φ_env = 4π²r²·L̄·intensity.
 *  Clamped to [0.01, 0.99]. */
export function envSelectionProbability(plan: RenderPlan, params: Record<string, unknown> = {}): number {
    const clampP = (p: number) => Math.min(0.99, Math.max(0.01, p));
    const lighting = plan.program.estimator.lighting;
    if (lighting === null) return 0.5;
    if (lighting.selection === 'uniform') return clampP(1 / (plan.lights.length + 1));
    if (lighting.selection === 'bvh') return 0.5;

    const env = plan.program.environment;
    const intensity = (params['env.intensity'] as number)
        ?? (env.type !== 'none' ? env.intensity : 1.0);
    let meanL = 1.0;
    if (env.type === 'constant') {
        const arr = projectRGB(env.color, params);
        meanL = (arr[0] + arr[1] + arr[2]) / 3;
    } else if (env.type === 'image' || env.type === 'procedural') {
        const chartDesc = ENV_CHARTS[plan.program.estimator.envSampler.chart];
        const total = params['env.totalWeight'] as number | undefined;
        const size = params[chartDesc.sizeParam] as number[] | undefined;
        if (total !== undefined && size !== undefined && size[0] > 0 && size[1] > 0) {
            const [w, h] = size;
            meanL = chartDesc.meanLuminance(total, w, h);
        }
    }
    const r = sceneRadiusEstimate(plan);
    const phiEnv = 4 * Math.PI * Math.PI * r * r * meanL * intensity;
    const phiFin = plan.lights.reduce((acc, l) => acc + lightPower(l, params), 0);
    return clampP(phiEnv / Math.max(phiEnv + phiFin, 1e-20));
}

/** The parameter paths the derived p_env depends on (the closure's inputs). */
export function envSelectionDeps(plan: RenderPlan): string[] {
    const env = plan.program.environment;
    const deps = new Set<string>(['env.intensity']);
    if (env.type === 'constant') {
        for (const p of radiometricValueDeps(env.color)) deps.add(p);
    } else if (env.type === 'image' || env.type === 'procedural') {
        deps.add('env.totalWeight');
        deps.add(ENV_CHARTS[plan.program.estimator.envSampler.chart].sizeParam);
    }
    for (const p of drivenEmissionPaths(plan.lights)) deps.add(p);
    return [...deps];
}

/** Compile-time selection pdfs — shared by lighting_sample and lighting_pdf.
 *  ('bvh' never calls this — the tree walk is its selection pdf; any non-'uniform' id weighs by power.) */
export function computeSelectPdf(lights: PlannedLight[], selection: string, params: Record<string, unknown> = {}): number[] {
    if (lights.length === 0) return [];
    const weights = lights.map((l) => (selection === 'uniform' ? 1 : lightPower(l, params)));
    const total = weights.reduce((a, b) => a + b, 0);
    return weights.map((w) => w / total);
}
