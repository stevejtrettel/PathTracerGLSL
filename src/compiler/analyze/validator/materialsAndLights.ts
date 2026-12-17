// compiler/analyze/validator/materialsAndLights.ts
// Scene-level validation of lights, materials, media, and environment.

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { emissionMayBeNonzero } from '../../../components/color/values.js';
import { isRadiometric } from '../../../components/descriptors.js';
import { PRIMITIVES } from '../../../components/geometry/index.js';
import { applyAuthoredDefaults, LIGHT_KINDS } from '../../../components/lights/index.js';
import { EMISSION_KEY, MATERIAL_MODELS } from '../../../components/materials/index.js';
import { isMediumModelSupported } from '../../../components/volume_scattering/index.js';
import { regionLightKind } from '../../plan/dataTenants.js';
import {
    hasConstantNonzeroEmission,
    isEmissiveMedium,
    isGlslExpression,
    isHeterogeneousMedium,
    isValueParam,
    mediumIsDeflecting,
    mediumMayScatter,
    mediumSettingRole,
    SETTING_ROLES,
    type SceneDescription,
} from '../../types.js';
import { primitiveScaleLimit } from '../intrinsicScale.js';
import { constraintViolation, validateSceneProperties, valueProblems } from '../propertyValidation.js';
import type { SceneFeatures } from '../types.js';
import { samplableObjectUses } from './helpers.js';

/** HG anisotropy margin: |g| = 1 exactly is NaN in hg_sample/hg_eval. */
const MAX_PHASE_G = 0.99;

/** Models whose interaction_surface_emission dispatch reads mp.emission (the phantom-light
 *  rule) — DERIVED from the registry's capabilities.emissive, the same fact the emission
 *  gate compiles from. */
const EMITTING_MODELS = new Set<string>(
    Object.entries(MATERIAL_MODELS).filter(([, d]) => d?.capabilities.emissive).map(([id]) => id));

export function validateSceneLights(features: SceneFeatures, scene: SceneDescription, bag: DiagnosticBag): void {
    // --- Lights (impl-plan-area-lights A0; degeneracy rules registry-driven — A3) ---
    for (let i = 0; i < scene.lights.length; i++) {
        const light = scene.lights[i];
        const d = LIGHT_KINDS[light.kind];
        if (d === undefined) {
            bag.error('invalid-setting',
                `Light ${i}: unknown light kind '${light.kind}' (registered kinds: ${Object.keys(LIGHT_KINDS).join(', ')})`)
                .add();
            continue;
        }
        const authored = applyAuthoredDefaults(d, light as unknown as Record<string, unknown>);
        const known = new Set(['kind', 'emission', ...d.authoredParams.map((p) => p.name)]);
        for (const key of Object.keys(authored)) {
            if (!known.has(key)) {
                bag.warning('invalid-setting',
                    `Light ${i} (${light.kind}): unknown field '${key}' is ignored (valid: ${[...known].join(', ')})`)
                    .add();
            }
        }
        let shapesOk = true;
        for (const p of d.authoredParams) {
            const v = authored[p.name];
            if (v === undefined) {
                if (p.required) {
                    bag.error('invalid-setting', `Light ${i} (${light.kind}): required field '${p.name}' is missing`).add();
                    shapesOk = false;
                }
                continue;
            }
            const ok = p.shape === 'number'
                ? typeof v === 'number' && Number.isFinite(v)
                : Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === 'number' && Number.isFinite(c));
            if (!ok) {
                bag.error('invalid-setting',
                    `Light ${i} (${light.kind}): field '${p.name}' must be a ${p.shape === 'number' ? 'finite number' : 'vec3 of finite numbers'}`)
                    .add();
                shapesOk = false;
                continue;
            }
            if (p.constraint !== undefined) {
                const violation = constraintViolation(v as number | number[], p.constraint);
                if (violation !== null) {
                    bag.error('invalid-setting', `Light ${i} (${light.kind}): '${p.name}' ${violation}`).add();
                }
            }
        }
        const e = authored.emission;
        if (e === undefined) {
            bag.error('invalid-setting', `Light ${i} (${light.kind}): required field 'emission' is missing (Le for area kinds, radiant intensity for delta — scalar broadcasts)`).add();
        } else if (isGlslExpression(e)) {
            bag.error('invalid-setting', `Light ${i} (${light.kind}): emission cannot be a GLSL expression — a light takes a constant, a {param} or a blackbody`).add();
        } else {
            const emissionRow = d.params.find((r) => r.role !== undefined)!;
            for (const message of valueProblems(e, { shape: 'spectrum', role: emissionRow.role }, `Light ${i} (${light.kind}): emission`)) bag.error('invalid-setting', message).add();
        }
        if (shapesOk && d.validateAuthored !== undefined) {
            for (const msg of d.validateAuthored(authored)) {
                bag.error('invalid-setting', `Light ${i}: ${msg}`).add();
            }
        }
        if (shapesOk && d.region && d.intrinsic?.[features.ambientSpace]) {
            const limit = primitiveScaleLimit(features.ambientSpace, {
                type: d.region.primitive, parameters: d.region.parameters(authored),
            });
            if (limit && limit.below <= 1) {
                bag.error('invalid-setting', `Light ${i} (${light.kind}) needs ${limit.reason}.`).add();
            }
        }
    }
}

export function validateSceneMaterialsAndMedia(scene: SceneDescription, bag: DiagnosticBag): void {
    // Integer-like material names would silently reorder under JS key iteration.
    for (const name of Object.keys(scene.materials)) {
        if (/^(0|[1-9][0-9]*)$/.test(name)) {
            bag.error('invalid-setting',
                `Material name '${name}': integer-like names are reserved (JS iterates integer keys first, scrambling insertion-order material identity)`)
                .add();
        }
    }
    validateSceneProperties(scene, bag);

    for (const [name, mat] of Object.entries(scene.materials)) {
        if (mat.sampleAsLight !== true) continue;
        if (!samplableObjectUses(scene, name)) {
            bag.error('invalid-setting',
                `Material '${name}': sampleAsLight requires a samplable object using it — an analytic ${Object.keys(PRIMITIVES).filter((t) => regionLightKind(t) !== undefined).join('/')} with constant placement, or a constant-placement MESH (fable-mesh-lights) — V1-C2: emissive SDF/custom shapes are path-only and still glow`)
                .add();
        }
        if (!hasConstantNonzeroEmission(mat.emission)) {
            bag.error('invalid-setting',
                `Material '${name}': sampleAsLight requires CONSTANT nonzero emission in v1 — {param}/procedural emitter power needs the light-registry accessor (deferred)`)
                .add();
        }
    }

    // --- Emission model discipline (the phantom-light rule) ---
    for (const [name, mat] of Object.entries(scene.materials)) {
        if (name.startsWith('__light_')) {
            bag.error('invalid-setting',
                `Material '${name}': the '__light_' name prefix is reserved for desugared area-light materials — a user material with this prefix would be silently skipped by the light registry`)
                .add();
        }
        const e = mat.emission;
        if (e !== undefined && !(MATERIAL_MODELS[mat.model]?.properties ?? []).some((f) => f.source === EMISSION_KEY)) {
            for (const message of valueProblems(e, { shape: 'spectrum', role: SETTING_ROLES.materialEmission }, `Material '${name}': emission`)) bag.error('invalid-setting', message).add();
        }
        const constantEmission = hasConstantNonzeroEmission(e);
        if (!EMITTING_MODELS.has(mat.model)
            && (constantEmission || (mat.model !== 'none' && emissionMayBeNonzero(e)))) {
            const wouldRegister = constantEmission && mat.sampleAsLight !== false && samplableObjectUses(scene, name);
            if (wouldRegister) {
                bag.error('invalid-setting',
                    `Material '${name}': model '${mat.model}' carries emission but its emission dispatch returns zero — as a samplable light this adds NEE energy BSDF paths never see (pt/pt-nee diverge). Use an emissive-capable model (${[...EMITTING_MODELS].join(', ')}) or set sampleAsLight: false`)
                    .add();
            } else {
                bag.warning('invalid-setting',
                    `Material '${name}': emission is set but model '${mat.model}' cannot emit (its emission is identically zero) — the value is ignored`)
                    .add();
            }
        }
    }

    // Model registration
    for (const [name, mat] of Object.entries(scene.materials)) {
        if (mat.model === 'none' || MATERIAL_MODELS[mat.model] !== undefined) continue;
        if (mat.model === 'emissive') {
            bag.error('invalid-setting',
                `Material '${name}': model 'emissive' is not a model — use model 'emitter' for a pure light surface, emission on a surface model (e.g. lambert), or model 'none' with a medium block for a pure volume region`)
                .add();
        } else {
            bag.error('invalid-setting',
                `Material '${name}': unknown material model '${mat.model}' (registered models: ${Object.keys(MATERIAL_MODELS).join(', ')}; 'none' = no optical surface)`)
                .add();
        }
    }

    // --- Media ---
    for (const [name, mat] of Object.entries(scene.materials)) {
        if (mat.medium !== undefined) {
            for (const [prop, value] of Object.entries(mat.medium)) {
                if (!isGlslExpression(value)) continue;
                const role = mediumSettingRole(prop);
                if (isRadiometric(role)) {
                    if (mat.medium.majorant === undefined && !mediumIsDeflecting(mat.medium)) {
                        bag.error('invalid-setting',
                            `Material '${name}': medium.${prop} is a GLSL expression but the medium declares no majorant — heterogeneous media require a density ceiling σ̄ (D1: the rendered medium IS min(σ, σ̄); fable-heterogeneous-media.md). Add majorant: <finite number > 0>`)
                            .add();
                    }
                } else if (role === 'index') {
                    // Spatial refractive index n(x) is allowed for GRIN media without a majorant.
                } else {
                    bag.error('invalid-setting',
                        `Material '${name}': medium.${prop} cannot be a GLSL expression — only σ_a/σ_s/emission (and ior) may vary spatially; phase parameters are constants or {param}`)
                        .add();
                }
            }
            const maj = mat.medium.majorant;
            if (maj !== undefined) {
                if (typeof maj !== 'number' || !Number.isFinite(maj) || maj <= 0) {
                    bag.error('invalid-setting',
                        `Material '${name}': medium.majorant must be a finite number > 0 (got ${String(maj)})`)
                        .add();
                } else if (mediumIsDeflecting(mat.medium)) {
                    bag.warning('invalid-setting',
                        `Material '${name}': medium.majorant is declared on a DEFLECTING medium — the GRIN walker paces by the ODE, not σ̄, so the ceiling is ignored (impl-plan-grin-media)`)
                        .add();
                } else if (!isHeterogeneousMedium(mat.medium)) {
                    bag.warning('invalid-setting',
                        `Material '${name}': medium.majorant is declared but every coefficient is constant/{param} — σ̄ derives from the (live) values and the declaration is ignored`)
                        .add();
                }
            }
            if (mat.medium.model !== undefined && !isMediumModelSupported(mat.medium.model)) {
                bag.error('invalid-setting',
                    `Material '${name}': medium.model '${mat.medium.model}' is not a registered volume scattering model`)
                    .add();
            }
            if (mediumIsDeflecting(mat.medium) && mediumMayScatter(mat.medium) && isEmissiveMedium(mat.medium)) {
                bag.error('invalid-setting',
                    `Material '${name}': a deflecting medium cannot scatter AND emit in one region yet — remove sigma_s or emission (impl-plan-grin-media: emissive scattering along bent arcs is deferred)`)
                    .add();
            }
            if (mediumIsDeflecting(mat.medium) && mediumMayScatter(mat.medium)
                && (isGlslExpression(mat.medium.sigma_s) || isGlslExpression(mat.medium.sigma_a))) {
                bag.error('invalid-setting',
                    `Material '${name}': a scattering deflecting medium needs CONSTANT (or {param}) coefficients — expression σ along a bent arc is the null-collision-on-curves sequel (impl-plan-grin-media)`)
                    .add();
            }
            if (mediumIsDeflecting(mat.medium) && (mat as unknown as Record<string, unknown>).ior !== undefined) {
                bag.error('invalid-setting',
                    `Material '${name}': ior is authored on both the material and its medium — the medium's ior (the n(x) field) is the ONE interface index, evaluated at the wall point; remove the material-level ior (impl-plan-grin-interface)`)
                    .add();
            }
            const g = mat.medium.phase_g;
            const gParam = g !== undefined && !isGlslExpression(g) && isValueParam(g) ? g : undefined;
            const gConst = typeof g === 'number' ? g
                : gParam !== undefined && typeof gParam.default === 'number' ? gParam.default : undefined;
            if (gConst !== undefined && Math.abs(gConst) > MAX_PHASE_G) {
                bag.error('invalid-setting',
                    `Material '${name}': medium.phase_g = ${gConst} — |g| must be <= ${MAX_PHASE_G} (|g| = 1 NaN-poisons the frame)`)
                    .add();
            }
            if (gParam !== undefined && ((gParam.min !== undefined && gParam.min < -MAX_PHASE_G) || (gParam.max !== undefined && gParam.max > MAX_PHASE_G))) {
                bag.warning('invalid-setting',
                    `Material '${name}': medium.phase_g parameter range exceeds ±${MAX_PHASE_G} — runtime values near |g| = 1 produce NaN`)
                    .add();
            }
        }
        if (mat.model === 'none' && mat.medium === undefined) {
            bag.error('invalid-setting',
                `Material '${name}': model 'none' (no optical surface, §3.6) requires a medium block — an object that neither reflects nor participates is invisible, which is an authoring error`)
                .add();
        }
    }

    // Region-table (ior-class) constraints & schema discipline
    const regionTableSources = new Set(Object.values(MATERIAL_MODELS)
        .flatMap((d) => d?.properties.filter((p) => p.storage === 'region-table').map((p) => p.source as string) ?? []));
    const allModelSources = new Set(Object.values(MATERIAL_MODELS)
        .flatMap((d) => d?.properties.map((f) => f.source as string) ?? []));
    for (const [name, mat] of Object.entries(scene.materials)) {
        const ownRegionRow = MATERIAL_MODELS[mat.model]?.properties.find((p) => p.storage === 'region-table');
        if (ownRegionRow !== undefined && isGlslExpression((mat as unknown as Record<string, unknown>)[ownRegionRow.source])) {
            bag.error('invalid-setting',
                `Material '${name}': ${ownRegionRow.source} cannot be a GLSL expression on the surface row — a spatial index is a medium: author it as medium: { ior: <formula> } (fable-variable-ior; use a constant or {param} here)`)
                .add();
        }
        for (const source of regionTableSources) {
            if (ownRegionRow?.source === source) continue;
            if ((mat as unknown as Record<string, unknown>)[source] !== undefined) {
                bag.warning('invalid-setting',
                    `Material '${name}': ${source} is ignored for model '${mat.model}' (non-transmissive regions are pinned to 1.0 in ${source}_of)`)
                    .add();
            }
        }
        if (mat.model === 'ggx' && typeof mat.roughness === 'number') {
            if (mat.roughness < 0.032 || mat.roughness > 1.0) {
                bag.warning('invalid-setting',
                    `Material '${name}': ggx roughness ${mat.roughness} outside [0.032, 1] — below the alpha clamp it renders as 0.032; mirrors belong to a delta model (§3.1)`)
                    .add();
            }
        }
        if (mat.model !== 'none') {
            const declared = new Set(MATERIAL_MODELS[mat.model]?.properties.map((f) => f.source as string) ?? []);
            for (const prop of allModelSources) {
                const value = (mat as unknown as Record<string, unknown>)[prop];
                if (value !== undefined && isValueParam(value) && !declared.has(prop)) {
                    bag.warning('invalid-setting',
                        `Material '${name}': '${prop}' is {param}-driven but model '${mat.model}' does not read it — the knob would control nothing (schemas: fable-module-anatomy §3)`)
                        .add();
                }
            }
        }
    }
}

export function validateSceneEnvironment(scene: SceneDescription, bag: DiagnosticBag): void {
    const env = scene.environment;
    if (env?.type === 'constant') {
        if (isGlslExpression(env.color)) {
            bag.error('invalid-setting', 'environment.color cannot be a GLSL expression — a constant sky takes a constant, a {param} or a blackbody; a formula sky is `type: \'procedural\'`').add();
        } else {
            for (const message of valueProblems(env.color, { shape: 'spectrum', role: SETTING_ROLES.sky }, 'environment.color')) bag.error('invalid-setting', message).add();
        }
    }
    if (env && env.type !== 'none') {
        const I = env.intensity;
        if (I !== undefined && (typeof I !== 'number' || !Number.isFinite(I) || I < 0)) {
            bag.error('invalid-setting', `environment.intensity must be a finite number >= 0 (got ${String(I)})`).add();
        }
    }
    if (env?.type === 'procedural') {
        const params = (env.glsl as { params?: unknown }).params;
        if (params !== undefined && (typeof params !== 'object' || params === null || Object.keys(params).length > 0)) {
            bag.error('invalid-setting',
                'environment (procedural): the formula cannot declare params — the sky is baked once into its sampling table, so a live slider would change the radiance without changing the table. Bake-on-change is deferred')
                .add();
        }
        const ts = env.tableSize;
        if (ts !== undefined && (!Array.isArray(ts) || ts.length !== 2 || !ts.every((n) => Number.isInteger(n) && n > 0))) {
            bag.error('invalid-setting', `environment.tableSize must be two positive integers [width, height] (got ${JSON.stringify(ts)})`).add();
        }
    }

    if (scene.ambientMedium !== undefined) {
        const ambient = scene.materials[scene.ambientMedium];
        if (ambient === undefined) {
            bag.error('missing-material',
                `ambientMedium references unknown material '${scene.ambientMedium}'`)
                .suggest(`Available materials: ${Object.keys(scene.materials).join(', ')}`)
                .add();
        } else {
            if (ambient.medium === undefined) {
                bag.error('invalid-setting',
                    `ambientMedium '${scene.ambientMedium}' has no medium block — the ambient region's material only contributes its medium (§2.4)`)
                    .add();
            }
            if (ambient.model !== 'none') {
                bag.warning('invalid-setting',
                    `ambientMedium '${scene.ambientMedium}' has surface model '${ambient.model}' — the ambient region has no boundary, so the surface model never runs (declare it 'none')`)
                    .add();
            }
        }
    }
}
