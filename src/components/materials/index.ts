// Material-model registry (mix-many family, module-anatomy §5). Feature planners iterate
// the models PRESENT in the plan and look descriptors up here — adding a model is one
// GLSL file + one descriptor + one line below, and NOTHING else (true since the
// July 2026 union→string batch: model ids are strings like every other family;
// this registry + the Validator's unknown-model rejection gatekeep).

import type { MaterialModel } from '../../compiler/types.js';
import type { MaterialModelDescriptor, PropertySchema } from '../descriptors.js';
import { lambertDescriptor } from './lambert/lambert.js';
import { dielectricDescriptor } from './dielectric/dielectric.js';
import { ggxDescriptor } from './ggx/ggx.js';
import { roughDielectricDescriptor } from './rough_dielectric/rough_dielectric.js';
import { mirrorDescriptor } from './mirror/mirror.js';
import { checkerDescriptor } from './checker/checker.js';
import { emitterDescriptor } from './emitter/emitter.js';

export const MATERIAL_MODELS: Partial<Record<MaterialModel, MaterialModelDescriptor>> = {
    lambert: lambertDescriptor,
    dielectric: dielectricDescriptor,
    rough_dielectric: roughDielectricDescriptor,
    ggx: ggxDescriptor,
    mirror: mirrorDescriptor,
    checker: checkerDescriptor,
    emitter: emitterDescriptor,
};

/** The model's STRUCT surface (D4): its rows plus its derived fields as pseudo-rows —
 *  ONE list for the struct union, the lookup's default lines, and the resolver, so a
 *  derived field can never drift from the fields the occupant reads. Derived pseudo-rows
 *  carry the declared colour role, with default 0 outside the model's own arms. */
export function modelStructFields(d: MaterialModelDescriptor): PropertySchema[] {
    return [
        ...d.properties,
        ...(d.derived ?? []).map((s): PropertySchema => ({
            name: s.name,
            ...(s.glslType === 'Spectrum'
                ? { glslType: s.glslType, role: s.role }
                : { glslType: s.glslType }),
            source: s.name, default: 0, storage: 'field',
        })),
    ];
}

/** Lookup that throws on unregistered models — the Validator rejects them upstream
 *  (reject-not-remove), so this is an unreachable backstop, not a diagnostic. */
export function materialModel(id: MaterialModel): MaterialModelDescriptor {
    const d = MATERIAL_MODELS[id];
    if (!d) throw new Error(`material model '${id}' has no descriptor (Validator should have rejected it)`);
    return d;
}

/** A row albedo reads just that field. A procedural albedo (checker) gets its
 *  model's fields. Neither needs the BRDF's derived values or emission. */
export function albedoRows(mat: { model: string }) {
    const { properties, albedo } = materialModel(mat.model);
    return properties.filter(f => f.storage === 'field' && f.name !== 'emission'
        && (!('row' in albedo) || f.name === albedo.row));
}

/** Transmission capability, safe over 'none' (a boundary classification, not a model)
 *  and unregistered models — both transmit nothing. */
export function modelTransmission(id: MaterialModel): boolean {
    return id !== 'none' && (MATERIAL_MODELS[id]?.capabilities.transmission ?? false);
}

/** True when a hit on this model terminates the path right after scoring emission
 *  (no NEE shadow ray, no continuation bounce). Safe over 'none' and unregistered models. */
export function modelTerminatesOnHit(id: MaterialModel): boolean {
    return id !== 'none' && (MATERIAL_MODELS[id]?.capabilities.terminatesOnHit ?? false);
}

/** True when this model's sampler can emit a LOBE_DELTA event (smooth mirror/dielectric
 *  or rough_dielectric's index-matched pass-through). Fail-safe true for unregistered models. */
export function modelDeltaLobes(id: MaterialModel): boolean {
    if (id === 'none') return false;
    const d = MATERIAL_MODELS[id];
    return d === undefined ? true : d.capabilities.deltaLobes === true;
}

/** THE two-sided-shading predicate (fable-rough-dielectric §3.1) — the one place the
 *  `support` fact is combined with delta-ness, so no consumer re-spells the conjunction:
 *  a receiver can be lit from BELOW its shading normal exactly when its BSDF's support
 *  is the sphere AND NEE actually evaluates it (delta lobes are never NEE-sampled).
 *  Readers: the twoSidedShading decision (Planner) and the generated material_two_sided
 *  predicate. 'none' is a boundary classification, not a surface. FAIL-SAFE on
 *  unregistered models — an unknown model is assumed two-sided, which costs the horizon
 *  cull's variance win and can never introduce bias (the nondelta guard's polarity). */
export function modelTwoSidedShading(id: MaterialModel): boolean {
    if (id === 'none') return false;
    const d = MATERIAL_MODELS[id];
    if (d === undefined) return true;
    return d.capabilities.support === 'sphere' && d.capabilities.nonDeltaLobes;
}

/** The ONE property key compiler POLICY reads by name: emission feeds the light desugar,
 *  the sampleAsLight registry, and the emission gate — a cross-model concept paired with
 *  `capabilities.emissive` (an emissive-capable model declares a row with this source).
 *  Everything else is read only through schema rows; ior is found structurally (the
 *  declaring model's region-table row), never by name. */
export const EMISSION_KEY = 'emission';

/** The schema declares which surface models consume the adjacent regions' index. */
export function modelIndexRow(id: MaterialModel): PropertySchema | undefined {
    return MATERIAL_MODELS[id]?.properties.find(row => row.role === 'index' && row.storage === 'region-table');
}
