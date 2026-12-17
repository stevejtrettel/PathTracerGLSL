// compiler/generate/features/media.ts
// Volumetric media codegen: capability tables, medium-properties lookup, IOR gradient
// accessor, free-flight / tracking / GRIN dispatch, survival, and shadow transmittance.

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { COLOR_MODELS, type ColorModelDescriptor } from '../../../components/color/index.js';
import { emitSpectrum, emitIndex, glslValue, type SpectrumSite } from '../color.js';
import {
    isHeterogeneousMedium,
    isEmissiveMedium,
    mediumRoutesToTracking,
    mediumWeightsAbsorption,
    mediumMayScatter,
    mediumIsDeflecting,
    isValueParam,
    SETTING_ROLES,
    mediumSettingRole,
    type Vec3,
    type ValueParam,
    type GlslExpression,
    type IndexProperty,
    type ParameterMetadata,
} from '../../types.js';
import type { RenderPlan, PlannedMaterial, PlannedMedium, PlannedUniform } from '../../plan/types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { formatFloat, formatVec3 } from '../../../components/glsl-format.js';
import { emitValue, mintValueUniform, type ParamValue } from '../values.js';
import { isRadiometric, type PropertySchema } from '../../../components/descriptors.js';
import { VOLUME_SCATTERING_MODELS } from '../../../components/volume_scattering/index.js';
import { unionFields, defaultExpr } from '../schema.js';

import mediumEmissionGLSL from '../../../components/transport/volume/analytic/emission.glsl?raw';
import mediumAnalyticGLSL from '../../../components/transport/volume/analytic/analytic.glsl?raw';
import mediumDeltaTrackingGLSL from '../../../components/transport/volume/delta_tracking/delta_tracking.glsl?raw';
import mediumGrinGLSL from '../../../components/transport/volume/grin/grin.glsl?raw';

export interface MediaCodegenResult {
    blocks: ShaderBlock[];
    majorantUniforms: PlannedUniform[];
    provides: Array<{ name: string; signature: string }>;
    requires: string[];
}

export function usesDensityCeiling(med: PlannedMedium): boolean {
    return isHeterogeneousMedium(med) && !mediumIsDeflecting(med);
}

/** Mint live uniforms for one interior medium in authored material order. */
export function mintMediumUniforms(
    mat: PlannedMaterial,
    media: RenderPlan['program']['media'],
    uniforms: PlannedUniform[],
    parameters: Record<string, ParameterMetadata>,
    bag: DiagnosticBag,
): void {
    if (mat.medium === null) return;
    const scatters = media.scatteringMedia.includes(mat.id);
    // E2: RTE coefficients are magnitudes (σ > 1 is routine) — HDR widgets.
    mintValueUniform(mat.medium.sigma_a, 'vec3', 'color', uniforms, parameters, bag, true);
    // The heterogeneous ceiling rescales absorption and emission by
    // sigma_a + sigma_s, even when the walk ignores scattering.
    if (scatters || usesDensityCeiling(mat.medium)) {
        mintValueUniform(mat.medium.sigma_s, 'vec3', 'color', uniforms, parameters, bag, true);
    }
    // ε rides the same machinery ({param} → vec3 uniform; expression → declared
    // float params) — but only when the field has a reader (media.emission, C5).
    if (media.emission) mintValueUniform(mat.medium.emission, 'vec3', 'color', uniforms, parameters, bag, true);   // ε: HDR
    // GRIN n(x) — a scalar {param}/formula mints its slider(s) (fable-variable-ior).
    if (media.deflecting && mat.medium.ior !== undefined) mintValueUniform(mat.medium.ior, 'float', 'float', uniforms, parameters, bag);
    // Even if another medium uses this phase model, only an event
    // in this medium can read its particular phase parameters.
    const phaseRows = scatters
        ? VOLUME_SCATTERING_MODELS[mat.medium.model]?.properties ?? []
        : [];
    for (const f of phaseRows) {
        mintValueUniform(
            mat.medium.values[f.source] as number | ValueParam<number>,
            f.glslType === 'Spectrum' ? 'vec3' : 'float',
            isRadiometric(f.role) ? 'color' : 'float',
            uniforms, parameters, bag,
        );
    }
}

/** Emit volumetric media GLSL blocks, derived majorant uniforms, and seam declarations. */
export function emitMediaCodegen(
    plan: RenderPlan,
    site: SpectrumSite,
    pointType: 'vec3' | 'vec4',
): MediaCodegenResult {
    const blocks: ShaderBlock[] = [];
    const majorantUniforms: PlannedUniform[] = [];
    const provides: Array<{ name: string; signature: string }> = [];
    const requires: string[] = [];

    const media = plan.program.media;
    const scatteringLive = media.scatteringArms;
    const wantsShadowMedia = media.shadowWalker;
    // Phase-parameter fields = the union of the PRESENT scattering models' schemas (§3.4)
    // — shared by the lookup codegen and the {param} scan (one truth, two readers;
    // core.ts builds the MediumProperties struct from the same union).
    const phaseFields = unionFields(media.models.map((m) => VOLUME_SCATTERING_MODELS[m]?.properties ?? []));
    // is_null_interface is only needed when the scene has null interfaces (the walk's null
    // branch and the multi-segment shadow_media walker; no-null-interface scenes use the
    // single-segment scene_intersect_any shadow form and never call is_null_interface).
    const wantsNullTable = media.nullInterfaces;

    // Resolve each tracking rate once for main/shadow dispatch and uniform bindings.
    const color = COLOR_MODELS[plan.program.measurement.color];
    const majorants = new Map<number, MajorantSpec>();
    for (const mat of plan.mediumMaterials) {
        if (mat.medium === null) continue;
        const scatters = media.scatteringMedia.includes(mat.id);   // the Planner's record
        if (mediumRoutesToTracking(mat.medium, scatters)) majorants.set(mat.id, majorantSpec(mat, color));
    }
    for (const m of majorants.values()) if (m.uniform) majorantUniforms.push(m.uniform);

    const uniformAmbientOnly = media.present && plan.program.intersection.containment === 'none' && plan.ambientMedium >= 0;
    if (!media.present) {
        return { blocks, majorantUniforms, provides, requires };
    }

    blocks.push({ origin: 'generated:media-tables', source: generateMediaTables(plan, wantsNullTable, uniformAmbientOnly) });
    blocks.push({ origin: 'generated:medium-properties', source: generateMediumProperties(plan.mediumMaterials, media, phaseFields, color, site, pointType, uniformAmbientOnly ? plan.ambientMedium : -1) });
    // IOR is consumed by its GRADIENT (the ray bends by ∇n), evaluated at many nearby points
    // per GRIN step — so it gets its OWN cheap accessor, NOT a MediumProperties field (which
    // bundles the value-consumed σ_a/σ_s/ε, read once per collision). fable-variable-ior.
    if (media.deflecting) {
        blocks.push({ origin: 'generated:ior-at', source: generateIorAt(plan.mediumMaterials, site.color) });
    }
    // The 'analytic' strategy bodies (volumetric-component §4) — needed by the scattering
    // arms (seam 1) and by the spectral shadow walker's per-segment form (seam 2).
    if (scatteringLive || wantsShadowMedia) {
        blocks.push({ origin: 'components/transport/volume/analytic/analytic.glsl', source: mediumAnalyticGLSL });
    }
    if (media.deflecting || plan.mediumMaterials.some(m => m.medium !== null && isEmissiveMedium(m.medium)
        && !mediumIsDeflecting(m.medium)
        && !mediumRoutesToTracking(m.medium, media.scatteringMedia.includes(m.id)))) {
        blocks.push({ origin: 'components/transport/volume/analytic/emission.glsl', source: mediumEmissionGLSL });
    }
    // The null-collision bodies (fable-heterogeneous-media.md): included wholesale
    // (§2.12) iff some medium routes to them — a Planner decision. Must follow the
    // generated properties lookup (the loops re-fetch at every tentative collision).
    if (media.heterogeneousArms || media.deflecting) {
        // medium_emission (generated, impl-plan-medium-emission): the occupants' ONE
        // program-dependent field access, behind a generated body per the static-file
        // rule — ε when emissive media exist, the folded constant ZERO otherwise
        // (the combiner-weight pattern). Precedes the occupants that call it: the
        // null-collision loops AND the GRIN walker's per-step collection
        // (impl-plan-grin-media batch 1).
        blocks.push({
            origin: 'generated:medium-emission',
            source: [
                'Spectrum medium_emission(MediumProperties m) {',
                media.emission
                    ? '    return m.emission;   // volume emission coefficient ε (P1)'
                    : '    return SPECTRUM_ZERO;   // no emissive media in this program — folds out',
                '}',
            ].join('\n'),
        });
    }
    if (media.heterogeneousArms) {
        blocks.push({ origin: 'components/transport/volume/delta_tracking/delta_tracking.glsl', source: mediumDeltaTrackingGLSL });
    }
    if (scatteringLive) {
        // Emit each present scattering model's GLSL, then the dispatch that routes by
        // mp.model (twin of the surface interaction dispatch; eval/pdf are seam
        // decisions like the surface ops).
        for (const m of plan.program.media.models) {
            blocks.push({ origin: `components/volume_scattering/${m}/${m}.glsl`, source: VOLUME_SCATTERING_MODELS[m].glsl });
        }
        blocks.push({ origin: 'generated:medium-dispatch', source: generateMediumDispatch(plan.program.media.models, media.mediumEval, media.mediumPdf) });
    }
    // The GRIN region walker (fable-variable-ior): the ODE integrator behind the deflecting
    // arm of medium_sample. Wholesale (§2.12), iff a deflecting medium exists. Precedes the
    // dispatch that calls it; reads the generated medium-properties (.ior/.sigma_a) above.
    if (media.deflecting) {
        blocks.push({ origin: 'components/transport/volume/grin/grin.glsl', source: mediumGrinGLSL });
    }
    blocks.push({ origin: 'generated:medium-sample', source: generateMediumSample(plan, majorants) });
    // The interior rule's survival source (docs/fable-subsurface.md §6) — emitted beside the
    // seam whose per-medium routing it mirrors, and only where a weighted arm owes one.
    if (media.weightedAbsorptionArms) {
        blocks.push({ origin: 'generated:medium-survival', source: generateMediumSurvival(plan) });
    }
    // Seam 2 dispatch — its only caller is shadow_media (lighting selects it when media+NEE).
    if (wantsShadowMedia) {
        blocks.push({ origin: 'generated:medium-transmittance', source: generateMediumTransmittance(plan.mediumMaterials, plan.program.media.scatteringMedia, majorants, uniformAmbientOnly ? plan.ambientMedium : -1) });
    }

    requires.push('scene_medium_properties');
    provides.push(
        { name: 'material_has_medium', signature: 'bool material_has_medium(int mat)' },
        { name: 'scene_medium_properties', signature: `MediumProperties scene_medium_properties(int mat, ${pointType} p, Wavelengths wl)` },
        { name: 'medium_sample', signature: 'MediumSample medium_sample(int med, Ray ray, float t_max, vec2 xi)' },
    );
    if (media.deflecting) {
        // The GRIN arm (grin.glsl) calls ior_at (self-provided) + scene_region_at and
        // material_of (its exit test: has the MEDIUM changed?) — honest linkage.
        provides.push({ name: 'ior_at', signature: 'float ior_at(int med, vec3 p, Wavelengths wl)' });
        requires.push('ior_at', 'scene_region_at', 'material_of');
    }
    if (wantsNullTable) {
        provides.push({ name: 'is_null_interface', signature: 'bool is_null_interface(int mat)' });
    }
    if (wantsShadowMedia) {
        provides.push({ name: 'medium_transmittance', signature: 'Spectrum medium_transmittance(int med, Ray ray, float len)' });
    }
    if (scatteringLive) {
        // The dispatch is the public seam (transport calls it); the per-model funcs
        // (hg_*/rayleigh_*) are internal, called only by the dispatch in this feature.
        provides.push(
            { name: 'interaction_medium_sample', signature: 'InteractionSample interaction_medium_sample(Direction wo, MediumProperties mp, vec2 xi)' },
        );
        if (media.mediumEval) {
            provides.push({ name: 'interaction_medium_eval', signature: 'Spectrum interaction_medium_eval(Direction wi, Direction wo, MediumProperties mp)' });
        }
        if (media.mediumPdf) {
            provides.push({ name: 'interaction_medium_pdf', signature: 'float interaction_medium_pdf(Direction wi, Direction wo, MediumProperties mp)' });
        }
        if (media.weightedAbsorptionArms) {
            // Exists ONLY where a weighted arm leaves a survival owed — an all-tracked
            // program links neither this nor transport's roulette_interior (§2.12).
            provides.push({ name: 'medium_survival', signature: 'Spectrum medium_survival(int med, Point p, Wavelengths wl)' });
        }
    }

    return { blocks, majorantUniforms, provides, requires };
}

function generateMediaTables(plan: RenderPlan, wantsNullTable: boolean, uniformAmbientOnly = false): string {
    const lines: string[] = ['// Generated media capability tables (§3.5/§3.6)'];

    // Null interfaces: model 'none' — transport passes through, no optical event.
    // Emitted for the walk's null branch OR the shadow_media walker (its static body
    // probes it even in scenes with no 'none' material — the constant-false fold).
    if (wantsNullTable) {
        const nullIds = plan.boundaryMaterials.filter((m) => m.model === 'none').map((m) => m.id);
        lines.push('bool is_null_interface(int mat) {');
        lines.push(nullIds.length === 0
            ? '    return false;'
            : `    return ${nullIds.map((id) => `mat == ${id}`).join(' || ')};`);
        lines.push('}');
    }

    // Media presence: gates the per-segment volumetric call site so it constant-folds away
    // whenever current_medium's material has no medium block (vacuum, plain solids' interiors).
    // Under uniformAmbientOnly, every segment is always in the ambient medium -> constant true.
    const mediumIds = plan.mediumMaterials.map((m) => m.id);
    lines.push('bool material_has_medium(int mat) {');
    lines.push(uniformAmbientOnly
        ? '    return true;'
        : mediumIds.length === 0
            ? '    return false;'
            : `    return ${mediumIds.map((id) => `mat == ${id}`).join(' || ')};`);
    lines.push('}');

    return lines.join('\n');
}

// The constant/driven split is emitValue's; this adapter adds only the MEDIUM's expression
// policy (the third axis): a coefficient formula gets the nonnegativity floor, a phase-param
// formula is rejected (the Validator already guarantees phase params never vary spatially).
function mediumPropertyExpr(prop: ParamValue, name: string, format: (v: never) => string): string {
    const isCoefficient = isRadiometric(mediumSettingRole(name));
    return emitValue(prop, format, { exprFormat: (e) => {
        if (isCoefficient) {
            // Heterogeneous coefficient (fable-heterogeneous-media.md D4): the authored
            // formula of `p` (+ declared-param uniforms). vec3(...) broadcasts a scalar
            // source and passes a vec3 one through; the max(…, 0.0) floor makes coefficients
            // nonnegative by definition (σ < 0 would poison probabilities and weights).
            return `max(vec3(${e.source}), 0.0)`;
        }
        throw new Error(`materials: medium.${name} cannot be a GLSL expression (only sigma_a/sigma_s may vary spatially)`);
    } });
}

function generateMediumProperties(materials: PlannedMaterial[], media: RenderPlan['program']['media'], phaseFields: PropertySchema[], colorModel: ColorModelDescriptor, site: SpectrumSite, pointType: 'vec3' | 'vec4', uniformAmbientId = -1): string {
    const withMedium = uniformAmbientId >= 0
        ? materials.filter((m) => m.id === uniformAmbientId && m.medium !== null)
        : materials.filter((m) => m.medium !== null);
    const singleUnconditional = uniformAmbientId >= 0 && withMedium.length === 1;
    const { models, emission: wantsEmission, scatteringMedia } = media;
    const hasModel = models.length > 0;         // the `model` field exists only when scattering is live
    // Field set = the PRESENT scattering models' schema union (§3.4 literal — the same
    // union core.ts builds the struct from). An absorbing-only program has extinction
    // fields and nothing else.
    const lines: string[] = ['// Generated medium-properties lookup (§3.5; heterogeneous media read p)'];
    lines.push(`MediumProperties scene_medium_properties(int mat, ${pointType} p, Wavelengths wl) {`);
    lines.push('    MediumProperties m;');
    lines.push('    m.wl = wl;');
    lines.push('    m.sigma_a = SPECTRUM_ZERO;');
    lines.push('    m.sigma_s = SPECTRUM_ZERO;');
    if (wantsEmission) lines.push('    m.emission = SPECTRUM_ZERO;');
    for (const f of phaseFields) lines.push(`    m.${f.name} = ${defaultExpr(f, site)};`);
    if (hasModel) lines.push('    m.model = 0;');
    for (let i = 0; i < withMedium.length; i++) {
        const mat = withMedium[i];
        const med = mat.medium!;
        const pad = singleUnconditional ? '    ' : '        ';
        if (!singleUnconditional) {
            const cond = i === 0 ? 'if' : 'else if';
            lines.push(`    ${cond} (mat == ${mat.id}) {   // '${mat.name}'`);
        }
        const scatters = scatteringMedia.includes(mat.id);
        if (usesDensityCeiling(med)) {
            lines.push(`${pad}vec3 sigma_a = ${mediumPropertyExpr(med.sigma_a, 'sigma_a', formatVec3)};`);
            lines.push(`${pad}vec3 sigma_s = ${mediumPropertyExpr(med.sigma_s, 'sigma_s', formatVec3)};`);
            if (wantsEmission && isEmissiveMedium(med)) {
                lines.push(`${pad}vec3 emission = ${mediumPropertyExpr(med.emission, 'emission', formatVec3)};`);
            }
            const maj = med.majorant === undefined ? undefined : colorModel.mediumBound(med.majorant).ceiling;
            if (maj === undefined) {
                throw new Error(`materials: medium of '${mat.name}' has expression coefficients but no majorant`);
            }
            lines.push(`${pad}vec3 sigma_t = sigma_a + sigma_s;`);
            lines.push(`${pad}float sigma_max = max(sigma_t.x, max(sigma_t.y, sigma_t.z));`);
            lines.push(`${pad}float sigma_scale = sigma_max > ${formatFloat(maj)} ? ${formatFloat(maj)} / sigma_max : 1.0;`);
            lines.push(`${pad}sigma_a *= sigma_scale;`);
            lines.push(`${pad}sigma_s *= sigma_scale;`);
            if (wantsEmission && isEmissiveMedium(med)) {
                lines.push(`${pad}emission *= sigma_scale;`);
            }
            lines.push(`${pad}m.sigma_a = ${emitSpectrum(glslValue('sigma_a'), SETTING_ROLES.medium.sigma_a, site)};`);
            lines.push(`${pad}m.sigma_s = ${emitSpectrum(glslValue('sigma_s'), SETTING_ROLES.medium.sigma_s, site)};`);
            if (wantsEmission && isEmissiveMedium(med)) {
                lines.push(`${pad}m.emission = ${emitSpectrum(glslValue('emission'), SETTING_ROLES.medium.emission, site)};`);
            }
        } else {
            // Unclamped (homogeneous or GRIN): constant RGB coefficients go straight through
            // emitSpectrum so spectral programs get precomputed spectral_eval_cell / exact-grey
            // folding instead of runtime color_lift_coefficient binary searches.
            const emitMedCoeff = (prop: ParamValue, name: 'sigma_a' | 'sigma_s' | 'emission'): string =>
                Array.isArray(prop)
                    ? emitSpectrum(prop, SETTING_ROLES.medium[name], site)
                    : emitSpectrum(glslValue(mediumPropertyExpr(prop, name, formatVec3)), SETTING_ROLES.medium[name], site);
            lines.push(`${pad}m.sigma_a = ${emitMedCoeff(med.sigma_a, 'sigma_a')};`);
            if (scatters) lines.push(`${pad}m.sigma_s = ${emitMedCoeff(med.sigma_s, 'sigma_s')};`);
            if (wantsEmission && isEmissiveMedium(med)) {
                lines.push(`${pad}m.emission = ${emitMedCoeff(med.emission, 'emission')};`);
            }
        }
        for (const f of scatters ? phaseFields : []) {
            const value = med.values[f.source] as number | GlslExpression | ValueParam<number> | undefined;
            if (value === undefined) continue;
            const resolved = isRadiometric(f.role)
                ? emitSpectrum(value, f.role, site)
                : mediumPropertyExpr(value, f.name, formatFloat as (v: never) => string);
            lines.push(`${pad}m.${f.name} = ${resolved};`);
        }
        if (scatters) lines.push(`${pad}m.model = ${models.indexOf(med.model)};   // '${med.model}'`);
        if (!singleUnconditional) lines.push('    }');
    }
    lines.push('    return m;');
    lines.push('}');
    return lines.join('\n');
}

// Generated volume-scattering dispatch — the twin of the surface interaction dispatch.
// interaction_medium_{sample,eval,pdf} route to the medium's model (hg_*/rayleigh_*/…) by
// mp.model (the registry index set in scene_medium_properties). One arm ⇒ a direct call,
// no branch. Called by the transport techniques (kernel/light/equiangular).
function generateMediumDispatch(models: string[], wantsEval: boolean, wantsPdf: boolean): string {
    const arms = (call: (m: string) => string): string[] => {
        const out: string[] = [];
        for (let i = 0; i < models.length - 1; i++) out.push(`    if (mp.model == ${i}) return ${call(models[i])};`);
        out.push(`    return ${call(models[models.length - 1])};`);
        return out;
    };
    const lines: string[] = ['// Generated volume-scattering dispatch (interaction_medium_* over mp.model)'];
    lines.push('InteractionSample interaction_medium_sample(Direction wo, MediumProperties mp, vec2 xi) {');
    lines.push(...arms((m) => `${m}_sample(wo, mp, xi)`));
    lines.push('}');
    if (wantsEval) {
        lines.push('Spectrum interaction_medium_eval(Direction wi, Direction wo, MediumProperties mp) {');
        lines.push(...arms((m) => `${m}_eval(wi, wo, mp)`));
        lines.push('}');
    }
    if (wantsPdf) {
        lines.push('float interaction_medium_pdf(Direction wi, Direction wo, MediumProperties mp) {');
        lines.push(...arms((m) => `${m}_pdf(wi, wo, mp)`));
        lines.push('}');
    }
    return lines.join('\n');
}

// Generated IOR accessor (fable-variable-ior): the refractive index n(x) of a deflecting (GRIN)
// medium — a scalar formula over `p` (raw: no Spectrum wrap, no clamp; the walker floors its own
// divisions). SEPARATE from scene_medium_properties because ior is consumed by its GRADIENT (the
// ray bends by ∇n, sampled at many nearby points per step), not by value alongside σ_a/σ_s/ε.
// Default 1.0 = vacuum / non-deflecting. Wavelengths stay fixed across gradient queries.
function generateIorAt(materials: PlannedMaterial[], color: 'rgb' | 'spectral'): string {
    const deflecting = materials.filter((m) => m.medium !== null && m.medium.ior !== undefined);
    const lines: string[] = ['// Generated IOR accessor (fable-variable-ior; consumed by ∇n, so NOT a MediumProperties field)'];
    lines.push('float ior_at(int med, vec3 p, Wavelengths wl) {');
    deflecting.forEach((mat, i) => {
        const cond = i === 0 ? 'if' : 'else if';
        lines.push(`    ${cond} (med == ${mat.id}) return ${emitIndex(mat.medium!.ior as IndexProperty, color)};   // '${mat.name}'`);
    });
    lines.push('    return 1.0;   // vacuum / non-deflecting');
    lines.push('}');
    return lines.join('\n');
}

/** If sigma_a and sigma_s are constant grey Vec3s (all channels equal), return their
 *  scalar values. Exact in both RGB and spectral modes (exact grey lifts to uniform Spectrum(v)). */
function grayscaleConstantMedium(med: PlannedMedium): { sigmaA: number; sigmaS: number; sigmaT: number; albedo: number } | null {
    if (!Array.isArray(med.sigma_a) || !Array.isArray(med.sigma_s)) return null;
    const [ar, ag, ab] = med.sigma_a;
    const [sr, sg, sb] = med.sigma_s;
    if (ar !== ag || ag !== ab || sr !== sg || sg !== sb) return null;
    const sigmaT = ar + sr;
    return { sigmaA: ar, sigmaS: sr, sigmaT, albedo: sigmaT > 0 ? sr / sigmaT : 0 };
}

function generateMediumSample(plan: RenderPlan, majorants: Map<number, MajorantSpec>): string {
    const uniformAmbientOnly = plan.program.media.present && plan.program.intersection.containment === 'none' && plan.ambientMedium >= 0;
    const withMedium = uniformAmbientOnly
        ? plan.mediumMaterials.filter((m) => m.id === plan.ambientMedium && m.medium !== null)
        : plan.mediumMaterials.filter((m) => m.medium !== null);
    const scatteringMedia = plan.program.media.scatteringMedia;   // the Planner's record
    const wantsEmission = plan.program.media.emission;

    const lines: string[] = ['// Generated volumetric-component dispatch (seam 1, fable-volumetric-component §2)'];
    lines.push('MediumSample medium_sample(int med, Ray ray, float t_max, vec2 xi) {');
    // Fast direct single-return form for uniform ambient medium scenes (e.g. fog-area, haze):
    // skips dead fallback initialization and if (med == k) check so it inlines cleanly.
    if (uniformAmbientOnly && withMedium.length === 1) {
        const mat = withMedium[0];
        const med = mat.medium!;
        const scatters = scatteringMedia.includes(mat.id);
        if (mediumIsDeflecting(med)) {
            lines.push(`    return ${scatters ? 'medium_sample_grin_scatter' : 'medium_sample_grin'}(${mat.id}, ray, t_max, xi);`);
            lines.push('}');
            return lines.join('\n');
        }
        if (mediumRoutesToTracking(med, scatters)) {
            const maj = majorants.get(mat.id)!.expr;
            lines.push(scatters
                ? `    return medium_sample_delta(${mat.id}, ${maj}, ray, t_max, xi);`
                : `    return medium_sample_ratio_absorb(${mat.id}, ${maj}, ray, t_max);`);
            lines.push('}');
            return lines.join('\n');
        }
        if (scatters) {
            const gray = grayscaleConstantMedium(med);
            lines.push(gray !== null
                ? `    return medium_sample_analytic_gray(${formatFloat(gray.sigmaT)}, ${formatFloat(gray.albedo)}, ray, t_max, xi.y);`
                : `    return medium_sample_analytic(scene_medium_properties(${mat.id}, ray.origin, ray.wl), ray, t_max, xi);`);
            lines.push('}');
            return lines.join('\n');
        }
    }

    lines.push('    MediumSample ms;');
    lines.push('    ms.scattered = false;');
    lines.push('    ms.deflected = false;   // every arm assigns it (structs_media rule) — this ms serves the inline arms + fallthrough');
    lines.push('    ms.eta_scale = 1.0;     // ditto (impl-plan-grin-interface): only the GRIN arm folds an η² factor');
    lines.push('    ms.t = t_max;');
    lines.push('    ms.weight = SPECTRUM_ONE;');
    lines.push('    ms.radiance = SPECTRUM_ZERO;');
    for (const mat of withMedium) {
        const med = mat.medium!;
        if (mediumIsDeflecting(med)) {
            // Deflecting (GRIN, fable-variable-ior / impl-plan-grin-media): the ODE walker.
            // Absorbing(+emitting) media take the deterministic walker; scattering media take
            // the arc-length channel-MIS sampler (compile-time routing — policy generated,
            // math static in grin.glsl). Precedes the straight scatter/absorb routing.
            const grinScatters = scatteringMedia.includes(mat.id);
            lines.push(`    if (med == ${mat.id}) return ${grinScatters ? 'medium_sample_grin_scatter' : 'medium_sample_grin'}(${mat.id}, ray, t_max, xi);   // '${mat.name}' — variable-IOR (GRIN, ${grinScatters ? 'scattering' : 'deterministic'})`);
            continue;
        }
        const scatters = scatteringMedia.includes(mat.id);
        if (mediumRoutesToTracking(med, scatters)) {
            const maj = majorants.get(mat.id)!.expr;
            lines.push(`    if (med == ${mat.id}) {   // '${mat.name}' — tracking arms, ${scatters ? 'scattering (delta tracking)' : 'absorbing-only (ratio-tracked pass-through)'}`);
            lines.push(scatters
                ? `        return medium_sample_delta(${mat.id}, ${maj}, ray, t_max, xi);`
                : `        return medium_sample_ratio_absorb(${mat.id}, ${maj}, ray, t_max);`);
        } else {
            const gray = grayscaleConstantMedium(med);
            if (scatters) {
                if (gray !== null) {
                    lines.push(`    if (med == ${mat.id}) {   // '${mat.name}' — scattering (grayscale scalar free-flight)`);
                    lines.push(`        return medium_sample_analytic_gray(${formatFloat(gray.sigmaT)}, ${formatFloat(gray.albedo)}, ray, t_max, xi.y);`);
                } else {
                    lines.push(`    if (med == ${mat.id}) {   // '${mat.name}' — scattering (analytic channel-MIS)`);
                    lines.push(`        return medium_sample_analytic(scene_medium_properties(${mat.id}, ray.origin, ray.wl), ray, t_max, xi);`);
                }
            } else if (gray !== null && !(wantsEmission && isEmissiveMedium(med))) {
                lines.push(`    if (med == ${mat.id}) {   // '${mat.name}' — absorbing-only (grayscale scalar Beer-Lambert)`);
                lines.push(gray.sigmaA === 0
                    ? '        ms.weight = SPECTRUM_ONE;'
                    : `        ms.weight = Spectrum(exp(-${formatFloat(gray.sigmaA)} * t_max));`);
            } else {
                lines.push(`    if (med == ${mat.id}) {   // '${mat.name}' — absorbing-only (deterministic)`);
                lines.push(`        MediumProperties m = scene_medium_properties(${mat.id}, ray.origin, ray.wl);`);
                if (wantsEmission && isEmissiveMedium(med)) {
                    // Attenuation uses the authored absorption, including exact vacuum.
                    // The source integral evaluates its zero-extinction limit without cancellation.
                    lines.push('        ms.weight = spectrum_exp(-m.sigma_a * t_max);');
                    lines.push('        ms.radiance = m.emission * medium_absorption_integral(m.sigma_a, t_max);');
                } else {
                    lines.push('        ms.weight = spectrum_exp(-m.sigma_a * t_max);');
                }
            }
        }
        lines.push('    }');
    }
    lines.push('    return ms;');
    lines.push('}');
    return lines.join('\n');
}

function generateMediumSurvival(plan: RenderPlan): string {
    const uniformAmbientOnly = plan.program.media.present && plan.program.intersection.containment === 'none' && plan.ambientMedium >= 0;
    const scatteringMedia = plan.program.media.scatteringMedia;   // the Planner's record
    const lines: string[] = [
        '// Generated interior survival (docs/fable-subsurface.md §6): the physical continuation',
        '// probability of a scattering collision — σ_s/σ_t on the WEIGHTED arms, 1 where the',
        '// tracking lottery already settled absorption. No clamp: this is a probability by',
        '// construction, unlike the event weight it replaced.',
        'Spectrum medium_survival(int med, Point p, Wavelengths wl) {',
    ];
    if (uniformAmbientOnly) {
        const amb = plan.mediumMaterials.find((m) => m.id === plan.ambientMedium);
        if (amb?.medium !== null && amb !== undefined) {
            const scatters = scatteringMedia.includes(amb.id);
            if (mediumWeightsAbsorption(amb.medium, scatters)) {
                const gray = grayscaleConstantMedium(amb.medium);
                if (gray !== null) {
                    lines.push(`    return Spectrum(${formatFloat(gray.albedo)});`);
                } else {
                    lines.push(`    MediumProperties m = scene_medium_properties(${amb.id}, p, wl);`);
                    lines.push('    return m.sigma_s / max(m.sigma_s + m.sigma_a, Spectrum(1e-9));');
                }
                lines.push('}');
                return lines.join('\n');
            }
        }
    }
    for (const mat of plan.mediumMaterials) {
        if (mat.medium === null) continue;
        const scatters = scatteringMedia.includes(mat.id);
        if (!mediumWeightsAbsorption(mat.medium, scatters)) continue;
        const gray = grayscaleConstantMedium(mat.medium);
        lines.push(`    if (med == ${mat.id}) {   // '${mat.name}' — weighted absorption`);
        if (gray !== null) {
            lines.push(`        return Spectrum(${formatFloat(gray.albedo)});`);
        } else {
            lines.push(`        MediumProperties m = scene_medium_properties(${mat.id}, p, wl);`);
            lines.push('        return m.sigma_s / max(m.sigma_s + m.sigma_a, Spectrum(1e-9));');
        }
        lines.push('    }');
    }
    lines.push('    return SPECTRUM_ONE;   // tracking arms + non-scattering media: nothing owed');
    lines.push('}');
    return lines.join('\n');
}

/** Live RGB max-channel extinction before the colour model's sampling bound.
 * The positive floor paces emission even when driven extinction reaches zero;
 * it changes only the sampling rate, never the resolved medium coefficients. */
export function derivedMajorant(med: PlannedMedium, params: Record<string, unknown> = {}): number {
    const resolve = (v: Vec3 | GlslExpression | ValueParam<Vec3>): number[] => {
        if (isValueParam(v)) {
            const raw = params[v.param] ?? v.default;
            return typeof raw === 'number' ? [raw, raw, raw] : (raw as number[]) ?? [0, 0, 0];
        }
        return v as Vec3;   // expression media never reach here (authored-σ̄ route)
    };
    const a = resolve(med.sigma_a);
    const s = resolve(med.sigma_s);
    return Math.max(1e-6, ...a.map((x, i) => x + s[i]));
}

/** The colour model bounds either the ceiling-clamped field or live homogeneous
 * extinction. Driven rates carry dependencies so coefficient edits update the rate. */
type MajorantSpec = { expr: string; uniform?: PlannedUniform };

function majorantSpec(mat: PlannedMaterial, color: ColorModelDescriptor): MajorantSpec {
    const med = mat.medium!;
    if (isHeterogeneousMedium(med)) {
        if (med.majorant === undefined) {
            // Backstop — the Validator pairs expression coefficients with a declared σ̄.
            throw new Error(`materials: medium of '${mat.name}' has expression coefficients but no majorant`);
        }
        return { expr: formatFloat(color.mediumBound(med.majorant).majorant) };
    }
    const deps = [med.sigma_a, med.sigma_s].filter((v) => isValueParam(v)).map((v) => (v as ValueParam<Vec3>).param);
    const rate = (params: Record<string, unknown> = {}) => color.mediumBound(derivedMajorant(med, params)).majorant;
    if (deps.length === 0) return { expr: formatFloat(rate()) };
    const name = `u_majorant_${mat.id}`;
    return {
        expr: name,
        uniform: {
            name, type: 'float',
            parameterPath: deps[0], parameterPaths: deps,
            default: rate(),
            compute: rate,
        },
    };
}

function generateMediumTransmittance(materials: PlannedMaterial[], scatteringMedia: number[], majorants: Map<number, MajorantSpec>, uniformAmbientId = -1): string {
    const withMedium = uniformAmbientId >= 0
        ? materials.filter((m) => m.id === uniformAmbientId && m.medium !== null)
        : materials.filter((m) => m.medium !== null);
    const singleUnconditional = uniformAmbientId >= 0 && withMedium.length === 1;
    const lines: string[] = ['// Generated volumetric-component dispatch (seam 2, fable-volumetric-component §2)'];
    lines.push('Spectrum medium_transmittance(int med, Ray ray, float len) {');
    for (const mat of withMedium) {
        const pad = singleUnconditional ? '    ' : '        ';
        if (mediumIsDeflecting(mat.medium!)) {
            lines.push(singleUnconditional
                ? '    return SPECTRUM_ZERO;'
                : `    if (med == ${mat.id}) return SPECTRUM_ZERO;   // '${mat.name}' — deflecting (GRIN): opaque to shadow rays`);
            continue;
        }
        const scatteringDropped = mediumMayScatter(mat.medium!) && !scatteringMedia.includes(mat.id);   // σ_s authored, not computed
        const gray = grayscaleConstantMedium(mat.medium!);
        if (!singleUnconditional) lines.push(`    if (med == ${mat.id}) {   // '${mat.name}'`);
        if (isHeterogeneousMedium(mat.medium!)) {
            const maj = majorants.get(mat.id)!.expr;
            lines.push(scatteringDropped
                ? `${pad}return medium_sample_ratio_absorb(${mat.id}, ${maj}, ray, len).weight;`
                : `${pad}return medium_transmittance_ratio(${mat.id}, ${maj}, ray, len);`);
        } else if (gray !== null) {
            const st = scatteringDropped ? gray.sigmaA : gray.sigmaT;
            lines.push(st === 0
                ? `${pad}return SPECTRUM_ONE;`
                : `${pad}return Spectrum(exp(-${formatFloat(st)} * len));`);
        } else if (scatteringDropped) {
            lines.push(`${pad}return spectrum_exp(-scene_medium_properties(${mat.id}, ray.origin, ray.wl).sigma_a * len);`);
        } else {
            lines.push(`${pad}return medium_transmittance_analytic(scene_medium_properties(${mat.id}, ray.origin, ray.wl), len);`);
        }
        if (!singleUnconditional) lines.push('    }');
    }
    if (!singleUnconditional) lines.push('    return SPECTRUM_ONE;');
    lines.push('}');
    return lines.join('\n');
}
