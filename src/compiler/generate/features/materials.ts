// compiler/generate/features/materials.ts
// Material models: fixed BRDF snippets + the per-scene material-property lookup.
// A material property that is a { param } (§2.8) becomes a uniform named from its
// parameter path (e.g. clay.albedo → u_clay_albedo) — live-editable, no recompile.

import { pointTypeFor } from '../../../components/ambient/index.js';
import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { emissionMayBeNonzero } from '../../../components/color/values.js';
import { COLOR_MODELS, type ColorModelDescriptor } from '../../../components/color/index.js';
import { emitSpectrum, emitIndex, glslValue, type SpectrumSite } from '../color.js';
import { isHeterogeneousMedium, isEmissiveMedium, mediumRoutesToTracking, mediumWeightsAbsorption, mediumMayScatter, mediumIsDeflecting, isValueParam, isGlslExpression, SETTING_ROLES, mediumSettingRole, type Vec3, type ValueParam, type MaterialModel, type GlslExpression, type IndexProperty } from '../../types.js';
import { isAttributeValue, type RenderPlan, type PlannedMaterial, type PlannedMedium, type PlannedUniform } from '../../plan/types.js';
import { regionMaterials } from '../../plan/regionMaterials.js';
import type { ParameterMetadata } from '../../types.js';
import { emptyContribution, type FeatureContribution } from './types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { formatFloat, formatVec3 } from '../../../components/glsl-format.js';
import { emitValue, mintValueUniform, type ParamValue } from '../values.js';

import { MATERIAL_MODELS, albedoRows, materialModel, modelStructFields, modelTwoSidedShading, modelTerminatesOnHit, modelTransmission, EMISSION_KEY } from '../../../components/materials/index.js';
import type { MaterialDerivedSpec } from '../../../components/descriptors.js';
import { isRadiometric } from '../../../components/descriptors.js';
import { VOLUME_SCATTERING_MODELS } from '../../../components/volume_scattering/index.js';
import { unionFields, defaultExpr } from '../schema.js';
import type { PropertySchema } from '../../../components/descriptors.js';
import mediumEmissionGLSL from '../../../components/transport/volume/analytic/emission.glsl?raw';
import mediumAnalyticGLSL from '../../../components/transport/volume/analytic/analytic.glsl?raw';
import mediumDeltaTrackingGLSL from '../../../components/transport/volume/delta_tracking/delta_tracking.glsl?raw';
import mediumGrinGLSL from '../../../components/transport/volume/grin/grin.glsl?raw';

/** Capability lookup over the descriptor registry (R1a — replaces the inline
 *  MODEL_HAS_NONDELTA_LOBES map). 'none' is a boundary classification, not a model:
 *  no surface, no lobes (§3.6). Unregistered models return undefined so callers keep
 *  the fail-safe polarity they need. */
function modelNonDeltaLobes(model: PlannedMaterial['model']): boolean | undefined {
    if (model === 'none') return false;
    return MATERIAL_MODELS[model]?.capabilities.nonDeltaLobes;
}

/** 'none' is a boundary classification (§3.6), never a surface-dispatch arm. */
function surfaceMaterials(materials: PlannedMaterial[]): PlannedMaterial[] {
    return materials.filter((m) => m.model !== 'none');
}

/**
 * Emissive at compile time: positive constant, or {param}/expression (may be nonzero at runtime).
 * `> 0` (not `!== 0`) so the gate can never disagree with the emission lookup, which only
 * fetches positive constants — negatives are Validator-rejected anyway (audit H1.3).
 */
function isEmissive(mat: PlannedMaterial): boolean {
    return (MATERIAL_MODELS[mat.model]?.capabilities.emissive ?? false)
        && emissionMayBeNonzero(mat.values[EMISSION_KEY]);
}

export function contributeMaterials(plan: RenderPlan, bag: DiagnosticBag): FeatureContribution {
    if (plan.program.illustration) return illustrationMaterials(plan, bag);
    const pointType = pointTypeFor(plan.program.measurement.ambient);
    // The union the resolver assigns = the union the struct declares (core emits the
    // struct from the same registry + models — one truth, two readers; rows + D4
    // derived pseudo-rows via modelStructFields).
    const structFields = unionFields(
        plan.program.materials.models.map((m) => {
            const d = MATERIAL_MODELS[m];
            return d !== undefined ? modelStructFields(d) : [];
        }),
    );
    // DERIVED material fields (D4): per-material expressions — a baked literal for
    // constant inputs, a `u_<name>_<id>` compute-closure uniform for driven ones.
    const site: SpectrumSite = { wl: 'wl', color: plan.program.measurement.color };
    const derivedByMat = new Map<number, DerivedExpr[]>();
    for (const mat of plan.boundaryMaterials) {
        const specs = mat.model === 'none' ? [] : (MATERIAL_MODELS[mat.model]?.derived ?? []);
        if (specs.length > 0) derivedByMat.set(mat.id, specs.map((s) => materialDerivedExpr(mat, s, site)));
    }
    const blocks: ShaderBlock[] = [
        { origin: 'generated:material-lookup', source: generateMaterialLookup(plan.program, plan.boundaryMaterials, structFields, derivedByMat, site) },
    ];

    // Model includes from the registry (R1a): one line per model PRESENT, no per-model ifs.
    for (const model of plan.program.materials.models) {
        blocks.push({ origin: `components/materials/${model}/${model}.glsl`, source: materialModel(model).glsl });
    }

    // The generated §3.3 dispatch, after the model libraries it calls. Ops are seam
    // decisions (impl-plan-exact-linkage): eval's only caller is the light technique,
    // pdf's the surface MIS weight — a dispatch nothing links is not emitted.
    const { surfaceEval, surfacePdf } = plan.program.materials;
    const surfaces = surfaceMaterials(plan.boundaryMaterials);
    const emissive = surfaces.filter(isEmissive);
    blocks.push({ origin: 'generated:interaction-dispatch', source: generateInteractionDispatch(surfaces, emissive, plan.program.materials, site) });
    // The albedo guide's per-model fact (components/aov/albedo), only where an AOV calls it.
    if (plan.program.materials.albedo) {
        blocks.push({ origin: 'generated:albedo-dispatch', source: generateAlbedoDispatch(plan.boundaryMaterials) });
    }

    // NEE guard (§6.2 / reference loop): at a pure-delta hit the eval is zero — transport skips
    // the shadow march. Constant-folds when the scene's materials are uniform in delta-ness.
    // Rides the eval decision: its only caller is the same light technique.
    if (surfaceEval) {
        blocks.push({ origin: 'generated:nondelta-guard', source: generateNondeltaGuard(plan.boundaryMaterials) });
    }

    // Two-sided shading predicate (fable-rough-dielectric §3.1): which materials can be
    // lit from BELOW their shading normal. Its only caller is the generated
    // light_query_surface constructor, and the decision folds it away entirely when no
    // such material is present — a program with only hemisphere-support materials
    // carries neither the predicate nor a runtime query bit.
    if (plan.program.materials.twoSidedShading) {
        blocks.push({ origin: 'generated:two-sided-guard', source: generateTwoSidedGuard(plan.boundaryMaterials) });
    }

    // Termination gate: pure-emitting/absorbing surfaces (e.g. 'emitter') end the path
    // right after scoring emission — skipping NEE shadow rays and BSDF continuation.
    if (plan.program.materials.terminatesOnHit) {
        blocks.push({ origin: 'generated:terminates-guard', source: generateTerminatesGuard(plan.boundaryMaterials) });
    }

    // Emission gate (§6.2 / impl-plan-media M1.2): the emission fetch+dispatch sits behind this
    // compile-time table — the reference-loop pattern, and the fix for the review's
    // unguarded-emission-block finding. Emitted for EVERY scene (transport reads it unconditionally).
    blocks.push({ origin: 'generated:emissive-table', source: generateEmissiveTable(plan, emissive) });

    // The volumetric component (fable-volumetric-component §2): media tables + the seam
    // dispatches, only when the scene has media. Media are "materials of the interior" (§3.5),
    // so their codegen lives here beside the material tables.
    const media = plan.program.media;
    const scatteringLive = media.scatteringArms;
    const wantsShadowMedia = media.shadowWalker;
    // Phase-parameter fields = the union of the PRESENT scattering models' schemas (§3.4)
    // — shared by the lookup codegen and the {param} scan below (one truth, two readers;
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
    const uniformAmbientOnly = media.present && plan.program.intersection.containment === 'none' && plan.ambientMedium >= 0;
    if (media.present) {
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
    }

    // {param} scan follows the schemas (R2): a material's model declares which fields
    // can become live uniforms — incl. region-table fields (ior) for declaring models.
    // A driven param on an UNDECLARED field is a Validator warning (the C5 silent-inert
    // class), not a silent uniform. Medium fields: RTE extinction + the medium's OWN
    // model's phase params (media are materials of the interior, §3.5).
    const uniforms: PlannedUniform[] = [];
    const parameters: Record<string, ParameterMetadata> = {};
    // Preserve authored order for shared controls, even when an ambient-only
    // medium is declared before a boundary sharing one of its parameters.
    const boundaries = new Set(plan.boundaryMaterials.map(m => m.id));
    const interiors = new Set(plan.mediumMaterials.map(m => m.id));
    for (const mat of plan.materials) {
        if (boundaries.has(mat.id) && mat.model !== 'none') {
            for (const f of MATERIAL_MODELS[mat.model]?.properties ?? []) {
                mintMaterialRow(mat, f, uniforms, parameters, bag, plan.program.measurement.color);
            }
        }
        if (interiors.has(mat.id) && mat.medium !== null) {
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
    }
    // DERIVED σ̄ uniforms for {param}-driven tracking media (batch 2) — no parameter
    // metadata of their own: they ride the σ params' sliders through their closures.
    for (const m of majorants.values()) if (m.uniform) uniforms.push(m.uniform);
    // DERIVED material-field uniforms (D4) — same discipline as the majorants.
    for (const list of derivedByMat.values()) for (const e of list) if (e.uniform) uniforms.push(e.uniform);

    // T4 seams: the §3.3/§3.4 interaction surface + capability gates (+ media seams when live).
    // Each entry mirrors its emission condition above — the interface header is truthful.
    const provides = [
        { name: 'scene_material_properties', signature: `MaterialProperties scene_material_properties(int id, vec3 localP, ${pointType} position, vec2 uv, int element, Wavelengths wl)` },
        { name: 'interaction_surface_sample', signature: 'InteractionSample interaction_surface_sample(int mat, Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u)' },
        { name: 'interaction_surface_emission', signature: 'Spectrum interaction_surface_emission(int mat, Direction wo, Hit hit)' },
        { name: 'material_is_emissive', signature: 'bool material_is_emissive(int mat, int region)' },
    ];
    if (surfaceEval) {
        provides.push(
            { name: 'interaction_surface_eval', signature: 'Spectrum interaction_surface_eval(int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp)' },
            { name: 'material_has_nondelta_lobes', signature: 'bool material_has_nondelta_lobes(int mat)' },
        );
    }
    if (surfacePdf) {
        provides.push({ name: 'interaction_surface_pdf', signature: 'float interaction_surface_pdf(int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp)' });
    }
    if (plan.program.materials.twoSidedShading) {
        provides.push({ name: 'material_two_sided', signature: 'bool material_two_sided(int mat)' });
    }
    if (plan.program.materials.terminatesOnHit) {
        provides.push({ name: 'material_terminates', signature: 'bool material_terminates(int mat)' });
    }
    if (plan.program.materials.albedo) {
        provides.push({ name: 'material_albedo', signature: 'Spectrum material_albedo(int mat, Hit hit, MaterialProperties mp)' });
    }
    // Self-requires: the generated medium_sample/medium_transmittance bodies call the
    // properties lookup themselves — honest linkage for the seam-unused check.
    // Transmissive surface models (dielectric, rough_dielectric) call ior_of() directly.
    const requires: string[] = [];
    if (plan.program.materials.models.some(modelTransmission)) {
        requires.push('ior_of');
    }
    if (media.present) {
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
    }

    // ATTRIBUTE batches (fable-instance-attributes, rail v2): the fill's element-indexed
    // fetches read the records CHANNEL — declared where consumed (merge dedups with the
    // intersection feature's declaration). The rail's addressing (data_texel1d) is
    // provided by the intersection feature (attributes imply instanced geometry).
    const textures: FeatureContribution['textures'] = [];
    if (plan.instanceBatches.some((b) => b.attributeRows !== undefined)) {
        textures.push({ name: 'u_data_records', source: 'extern:data_records' });
        requires.push('data_texel1d');
    }

    return { ...emptyContribution('materials'), blocks, uniforms, parameters, textures, provides, requires };
}

function mintMaterialRow(mat: PlannedMaterial, row: PropertySchema, uniforms: PlannedUniform[],
    parameters: Record<string, ParameterMetadata>, bag: DiagnosticBag, color: 'rgb' | 'spectral') {
    mintValueUniform(mat.values[row.source] as ParamValue, row.glslType === 'Spectrum' ? 'vec3' : 'float',
        isRadiometric(row.role) ? 'color' : 'float', uniforms, parameters, bag, row.source === EMISSION_KEY, color, row.role);
}

function illustrationMaterials(plan: RenderPlan, bag: DiagnosticBag): FeatureContribution {
    const out = emptyContribution('materials');
    const { surfaceIds, glass } = plan.program.illustration!;
    const colored = new Set(surfaceIds);
    const indexed = new Set(glass?.maxCrossings ? glass.materialIds : []);
    const surfaces = plan.boundaryMaterials.filter(m => colored.has(m.id));
    for (const mat of plan.boundaryMaterials) {
        const rows = colored.has(mat.id) ? albedoRows(mat) : [];
        if (indexed.has(mat.id)) {
            rows.push(...materialModel(mat.model).properties.filter(f => f.storage === 'region-table'));
        }
        for (const row of rows) {
            mintMaterialRow(mat, row, out.uniforms, out.parameters, bag, 'rgb');
            if (isAttributeValue(mat.values[row.source]) && !out.textures.length) {
                out.textures.push({ name: 'u_data_records', source: 'extern:data_records' });
                out.requires.push('data_texel1d');
            }
        }
    }
    if (!plan.program.materials.albedo) return out;
    out.provides.push({ name: 'surface_color', signature: 'vec3 surface_color(Hit hit)' });
    if (!surfaces.length) {
        out.blocks.push({ origin: 'generated:surface-color', source: 'vec3 surface_color(Hit hit) { return vec3(0.0); }' });
        return out;
    }
    for (const model of new Set(surfaces.map(m => m.model))) {
        const d = materialModel(model);
        if ('fn' in d.albedo) out.blocks.push({ origin: `components/materials/${model}/${model}.glsl`, source: d.glsl });
    }
    out.requires.push('material_of');
    out.blocks.push(
        { origin: 'generated:material-lookup', source: generateMaterialLookup(plan.program, surfaces,
            unionFields(surfaces.map(albedoRows)), new Map(), { color: 'rgb', wl: 'wl' }, albedoRows) },
        { origin: 'generated:albedo-dispatch', source: generateAlbedoDispatch(surfaces) },
        { origin: 'generated:surface-color', source: `vec3 surface_color(Hit hit) {
    int mat = material_of(hit.region_owner);
    MaterialProperties mp = scene_material_properties(mat, hit.localP, hit.p, hit.uv, hit.element, hit.wl);
    return material_albedo(mat, hit, mp);
}` },
    );
    return out;
}

// ============================================================================
// Generated material lookup (per-scene codegen)
// ============================================================================

/** A D4 derived field's emitted form for ONE material: the expression the lookup arm
 *  assigns, plus the uniform when any input is driven (the majorantSpec pattern). */
type DerivedExpr = { name: string; expr: string; uniform?: PlannedUniform };

/** Resolve a spec's row inputs (constants + {param} substituted live) — the ONE
 *  substitution the plan-time bake and the compute closure share (bake ≡ ship). */
function resolveDerivedInputs(mat: PlannedMaterial, inputs: string[], params: Record<string, unknown> = {}): Record<string, number | number[]> {
    const out: Record<string, number | number[]> = {};
    for (const src of inputs) {
        const v = mat.values[src];
        out[src] = isValueParam(v)
            ? (params[v.param] ?? v.default) as number | number[]
            : v as number | number[];
    }
    return out;
}

function materialDerivedExpr(mat: PlannedMaterial, s: MaterialDerivedSpec, site: SpectrumSite): DerivedExpr {
    // When any input row is spatially varying (GLSL expression) or a per-instance attribute,
    // emit the in-shader derivation over the already-populated `props.<input>` fields.
    if (s.glsl !== undefined && s.inputs.some((src) => isGlslExpression(mat.values[src]) || isAttributeValue(mat.values[src]))) {
        const refMap: Record<string, string> = {};
        for (const src of s.inputs) refMap[src] = `props.${src}`;
        return { name: s.name, expr: s.glsl(refMap) };
    }
    // A Spectrum field is emitted by its value's kind: the CPU constant itself, or the derived
    // uniform, a number computed outside the kind (the expression binding).
    const spectrum = (v: ParamValue) => s.glslType === 'Spectrum' ? emitSpectrum(v, s.role, site) : null;
    const deps = s.inputs.map((src) => mat.values[src]).filter((v) => isValueParam(v)).map((v) => (v as ValueParam<number>).param);
    if (deps.length === 0) {
        const value = s.fn(resolveDerivedInputs(mat, s.inputs));
        return { name: s.name, expr: spectrum(value as ParamValue) ?? formatFloat(value as number) };
    }
    const uName = `u_${s.name}_${mat.id}`;
    return {
        name: s.name,
        expr: spectrum(glslValue(uName)) ?? uName,
        uniform: {
            name: uName,
            type: s.glslType === 'Spectrum' ? 'vec3' : 'float',
            parameterPath: deps[0], parameterPaths: deps,
            default: s.fn(resolveDerivedInputs(mat, s.inputs)),
            compute: (p) => s.fn(resolveDerivedInputs(mat, s.inputs, p)),
        },
    };
}

// Material fields and hit emission share one coordinate convention. The
// lowerer drops unreferenced variables, arguments and hit fields together.
function surfaceCoordinates(separateLocal: boolean | undefined, position: string, local: string): string[] {
    return [`    vec3 p = ${separateLocal ? local : 'ambient_log(' + position + ')'};`,
        `    vec3 worldP = ambient_log(${position});`];
}

function generateMaterialLookup(program: RenderPlan['program'], materials: PlannedMaterial[], fields: PropertySchema[], derivedByMat: Map<number, DerivedExpr[]>, site: SpectrumSite,
    rows?: (mat: PlannedMaterial) => PropertySchema[]): string {
    const pointType = pointTypeFor(program.measurement.ambient);
    const lines: string[] = [];
    lines.push(`MaterialProperties scene_material_properties(int id, vec3 localP, ${pointType} position, vec2 uv, int element, Wavelengths wl) {`);
    lines.push(...surfaceCoordinates(program.materials.separateLocal, 'position', 'localP'));
    lines.push('    MaterialProperties props;');
    lines.push('    props.wl = wl;');
    // Defaults from the union schemas — the GLSL expression DERIVED from the row's
    // numeric default. Emission is served directly by interaction_surface_emission so
    // continuing surface hits never carry an emission field in MaterialProperties.
    for (const f of fields) {
        if (f.name === 'emission') continue;
        lines.push(`    props.${f.name} = ${defaultExpr(f, site)};`);
    }

    let arms = 0;
    for (const mat of materials) {
        const schemas = rows ? rows(mat) : (mat.model === 'none' ? [] : (MATERIAL_MODELS[mat.model]?.properties ?? []))
            .filter((f) => f.storage === 'field' && f.name !== 'emission');
        const body: string[] = [];
        for (const f of schemas) {
            const raw = mat.values[f.source];
            const target = `        props.${f.name}`;
            const fmt = (f.glslType === 'Spectrum' ? formatVec3 : formatFloat) as (x: never) => string;
            // `element` is Hit.element, the instance index a per-instance value is read at.
            const resolved = isRadiometric(f.role)
                ? emitSpectrum(raw as ParamValue, f.role, { ...site, instance: 'element' })
                : emitValue(raw as ParamValue, fmt, { instance: 'element' });
            body.push(`${target} = ${resolved};`);
        }
        // DERIVED fields (D4): assigned after the rows they derive from.
        for (const e of derivedByMat.get(mat.id) ?? []) {
            body.push(`        props.${e.name} = ${e.expr};`);
        }
        if (body.length === 0) continue;   // 'none' / defaults-only materials earn no arm
        lines.push(`    ${arms === 0 ? 'if' : 'else if'} (id == ${mat.id}) {`);
        lines.push(...body);
        lines.push('    }');
        arms++;
    }

    lines.push('    return props;');
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Generated NEE guard — material_has_nondelta_lobes (reference loop / §6.2)
// ============================================================================

function generateNondeltaGuard(materials: PlannedMaterial[]): string {
    // Only continuing surface materials reach light_sample_direct: 'none' passes through
    // at the null branch, and terminatesOnHit materials break before NEE. Filtering them
    // lets scenes with Lambert + emitter fold this guard cleanly to `return true;`.
    const continuing = materials.filter((m) => m.model !== 'none' && !modelTerminatesOnHit(m.model));
    // Fail SAFE on models missing from the capability map: only an EXPLICIT `false` skips NEE.
    const deltaIds = continuing.filter((m) => modelNonDeltaLobes(m.model) === false).map((m) => m.id);
    const lines: string[] = ['// Generated NEE guard: pure-delta materials skip the shadow ray (eval ≡ 0)'];
    lines.push('bool material_has_nondelta_lobes(int mat) {');
    if (continuing.length === 0 || deltaIds.length === continuing.length) {
        lines.push('    return false;');
    } else if (deltaIds.length === 0) {
        lines.push('    return true;');
    } else {
        lines.push(`    if (${deltaIds.map((id) => `mat == ${id}`).join(' || ')}) return false;`);
        lines.push('    return true;');
    }
    lines.push('}');
    return lines.join('\n');
}

function generateTerminatesGuard(materials: PlannedMaterial[]): string {
    const ids = materials.filter((m) => modelTerminatesOnHit(m.model)).map((m) => m.id);
    const lines: string[] = ['// Generated termination gate: pure emitter/absorber surfaces end the path after scoring emission'];
    lines.push('bool material_terminates(int mat) {');
    if (ids.length === 0) {
        lines.push('    return false;');
    } else if (ids.length === materials.length) {
        lines.push('    return true;');
    } else {
        lines.push(`    return ${ids.map((id) => `mat == ${id}`).join(' || ')};`);
    }
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Generated two-sided guard — material_two_sided (fable-rough-dielectric §3.1)
// ============================================================================

function generateTwoSidedGuard(materials: PlannedMaterial[]): string {
    // The predicate is `modelTwoSidedShading` (components/materials/index.ts) — the ONE
    // spelling of support-'sphere' ∧ nonDelta, fail-safe on unregistered models (an
    // unknown model is assumed two-sided: it costs the cull's variance win, never bias).
    const ids = materials.filter((m) => modelTwoSidedShading(m.model)).map((m) => m.id);
    const lines: string[] = [
        '// Generated support fact: which materials can be lit from BELOW the shading normal',
        '// (fable-rough-dielectric §3.1) — the light tree\'s horizon cull disarms at these.',
        'bool material_two_sided(int mat) {',
    ];
    if (ids.length === 0) {
        lines.push('    return false;');
    } else if (ids.length === materials.length) {
        lines.push('    return true;');
    } else {
        lines.push(`    return ${ids.map((id) => `mat == ${id}`).join(' || ')};`);
    }
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Generated emission gate — material_is_emissive (§6.2 / impl-plan-media M1.2)
// ============================================================================
// Transport fetches+dispatches emission only behind this compile-time table. Model 'none'
// materials are never emissive here: their boundary is not an optical surface (§3.6) —
// volumetric emission is the deferred MediumProperties.emission, a different term entirely.

function generateEmissiveTable(plan: RenderPlan, emissive: PlannedMaterial[]): string {
    const { boundaryMaterials, ambientMedium } = plan;
    const ids = emissive.map(m => m.id);
    const lines: string[] = ['// Generated emission gate: fetch/dispatch emission only where it can exist'];
    // Emission is queried on region_to, which also ranges over the exterior (-1).
    // Even if every material emits, the exterior has no surface. In a mixed scene
    // the material test alone excludes it unless its medium shares an emitter's id.
    lines.push('bool material_is_emissive(int mat, int region) {');
    if (ids.length === 0) {
        lines.push('    return false;');
    } else if (ids.length === boundaryMaterials.length) {
        lines.push('    return region >= 0;');
    } else {
        // With one emissive material, the emission expression already ignores mat.
        // If its preimage is a singleton, a destination-region test also removes
        // the gate's material lookup. The exterior never counts as a surface.
        if (ids.length === 1 && plan.program.materials.regionLookup === 'baked') {
            const owners = regionMaterials(plan).filter(row => row.materialId === ids[0]);
            if (owners.length === 1) {
                lines.push(`    return region == ${owners[0].index};`, '}');
                return lines.join('\n');
            }
        }
        const matches = ids.map((id) => `mat == ${id}`).join(' || ');
        const predicate = ids.includes(ambientMedium) ? `region >= 0 && (${matches})` : matches;
        lines.push(`    return ${predicate};`);
    }
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Generated media tables + the volumetric component dispatch
// (fable-volumetric-component §2; media are "materials of the interior", §3.5)
// ============================================================================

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

function usesDensityCeiling(med: PlannedMedium): boolean {
    return isHeterogeneousMedium(med) && !mediumIsDeflecting(med);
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

// Seam 1 of the volumetric component: medium_sample(med, ray, t_max, xi) — the segment decision.
// One dispatch over the media present, each arm specialized at compile time — the 2×2 of
// fable-heterogeneous-media.md (amended D2): constant/{param} media keep the exact closed
// forms; expression media route to the null-collision arms (either coefficient being an
// expression routes BOTH ways — the D1 clamp couples σ_a to σ_s(x) through the scale):
//   constant × absorbing    → deterministic Beer–Lambert, no RNG draw
//   constant × scattering   → the analytic channel-MIS body (volumetric-component §4)
//   expression × absorbing  → ratio-tracked pass-through (delta_tracking occupant)
//   expression × scattering → delta tracking (Kutz Alg. 4, delta_tracking occupant)
// Every arm assigns ms.radiance (mandatory — §3 partition rule; uninitialized GLSL is garbage).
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

// The interior-survival accessor (docs/fable-subsurface.md §6, as amended Aug 2026) — the
// PHYSICAL probability, per channel, that a scattering collision in `med` continues rather than
// absorbing. Routed by `mediumWeightsAbsorption` over exactly the media generateMediumSample
// dispatches, so the two can never disagree about which arm a medium is on.
//
// WHY THIS IS A SEPARATE ACCESSOR AND NOT ms.weight. The walk used to hand `ms.weight` to the
// interior rule, but that weight is a PRODUCT: the single-scattering albedo (which is what the
// rule is about) times the chromatic channel-selection MIS ratio (a variance-reduction artifact),
// times — in the GRIN arm — an η² radiance compression. Only the first factor is a probability.
// The others are individually unbounded, which is why the old rule needed a min(1) clamp, and why
// for any medium with a chromatic σ_t the clamp bound at exactly 1 and the rule did nothing at
// all: precisely the dense chromatic media (skin, marble) it was built for. There is no clamp
// here, and the absence is the proof the quantity is right — σ_s/σ_t ≤ 1 by construction.
//
// TRACKING ARMS ANSWER 1. Kutz Alg. 4 already killed the path on absorption before the walk saw
// it, so no survival is owed. That is why the rule's existence is `weightedAbsorptionArms` and
// not merely `scatteringArms`: an all-delta-tracked program carries neither this function nor
// roulette_interior.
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

// Seam 2 of the volumetric component: per-segment shadow transmittance over full σ_t.
// Called only by shadow_media's segment walker. Constant/{param} media: the analytic
// closed form (exact). Expression media: ratio tracking (delta_tracking occupant).
// One extinction per medium: a shadow ray must see the medium camera paths see. Under
// measurement.scattering 'ignored' a scattering medium is ABSORBING-ONLY (σ_t = σ_a, the
// dispatch above), so its shadow transmittance drops σ_s too, through the same arms: the
// closed form on σ_a, or the σ_a ratio tracker. (Until Sep 25 2026 shadows kept σ_a + σ_s,
// so NEE darkened light that pt carried — the estimator changed the image.)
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

// ============================================================================
// Generated albedo dispatch (the albedo guide, components/aov/albedo)
// ============================================================================
// Each model's declared albedo fact — one of its own Spectrum rows, or a function its own
// .glsl defines — clamped to [0, 1], switching on material id over ONLY the models present,
// like the interaction dispatch below.

function generateAlbedoDispatch(materials: PlannedMaterial[]): string {
    const surface = surfaceMaterials(materials);
    const order: MaterialModel[] = [];
    const idsByModel = new Map<MaterialModel, number[]>();
    for (const m of surface) {
        if (!idsByModel.has(m.model)) { idsByModel.set(m.model, []); order.push(m.model); }
        idsByModel.get(m.model)!.push(m.id);
    }
    const albedoOf = (model: MaterialModel): string => {
        const fact = materialModel(model).albedo;
        return `clamp(${'row' in fact ? `mp.${fact.row}` : `${fact.fn}(hit, mp)`}, 0.0, 1.0)`;
    };
    const lines = ['Spectrum material_albedo(int mat, Hit hit, MaterialProperties mp) {'];
    if (order.length === 0) {
        lines.push('    return SPECTRUM_ZERO;   // no surface materials: nothing for a path to reach');
    } else {
        const fallback = order[order.length - 1];
        for (const model of order) {
            if (model === fallback) continue;
            lines.push(`    if (${idsByModel.get(model)!.map((id) => `mat == ${id}`).join(' || ')}) return ${albedoOf(model)};`);
        }
        lines.push(`    return ${albedoOf(fallback)};`);
    }
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Generated surface-interaction dispatch (§3.3)
// ============================================================================
// One dispatcher per operation, switching on material id over ONLY the models
// present. Lambert-only collapses to a passthrough; a second model (dielectric)
// is additive — it just adds `if (mat == <ids>) return <model>_<op>(...)`.

function generateInteractionDispatch(surface: PlannedMaterial[], emissiveMats: PlannedMaterial[], policy: RenderPlan['program']['materials'], site: SpectrumSite): string {
    // Group SURFACE material ids by model, preserving first-appearance order. 'none' materials
    // never reach this dispatch: transport's null-interface branch continues before any surface
    // op (§3.6). Continuing ops (sample/eval/pdf) also exclude terminatesOnHit models (they
    // break right after scoring emission); emission dispatches directly over emissive materials
    // so MaterialProperties never carries an emission field on continuing surface hits.
    const { surfaceEval: wantsEval, surfacePdf: wantsPdf, emissionCones = [] } = policy;
    const groupByModel = (subset: PlannedMaterial[]) => {
        const order: MaterialModel[] = [];
        const idsByModel = new Map<MaterialModel, number[]>();
        for (const m of subset) {
            if (!idsByModel.has(m.model)) { idsByModel.set(m.model, []); order.push(m.model); }
            idsByModel.get(m.model)!.push(m.id);
        }
        return { order, idsByModel };
    };
    const continuingGroup = groupByModel(surface.filter((m) => !modelTerminatesOnHit(m.model)));

    // sample is the kernel technique's unconditional surface; eval links only from the light
    // technique, pdf only from the surface MIS weight (seam decisions).
    const ops = [
        { name: 'sample', group: continuingGroup, ret: 'InteractionSample', params: 'int mat, Direction wo, Hit hit, MaterialProperties mp, float uc, vec2 u', args: 'wo, hit, mp, uc, u', zero: 'InteractionSample s; s.wi = wo; s.weight = SPECTRUM_ZERO; s.pdf = 0.0; s.flags = 0u; return s;' },
        ...(wantsEval ? [{ name: 'eval', group: continuingGroup, ret: 'Spectrum', params: 'int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp', args: 'wi, wo, hit, mp', zero: 'return SPECTRUM_ZERO;' }] : []),
        ...(wantsPdf ? [{ name: 'pdf', group: continuingGroup, ret: 'float', params: 'int mat, Direction wi, Direction wo, Hit hit, MaterialProperties mp', args: 'wi, wo, hit, mp', zero: 'return 0.0;' }] : []),
    ];

    const lines: string[] = ['// Generated surface-interaction dispatch (§3.3)'];
    for (const op of ops) {
        const { order, idsByModel } = op.group;
        lines.push(`${op.ret} interaction_surface_${op.name}(${op.params}) {`);
        if (order.length === 0) {
            lines.push(`    ${op.zero}`);
        } else {
            const fallback = order[order.length - 1];
            for (const model of order) {
                if (model === fallback) continue;
                const cond = idsByModel.get(model)!.map((id) => `mat == ${id}`).join(' || ');
                lines.push(`    if (${cond}) return ${model}_${op.name}(${op.args});`);
            }
            lines.push(`    return ${fallback}_${op.name}(${op.args});`);
        }
        lines.push('}');
    }

    // Surface emission dispatch (called only when material_is_emissive(mat) holds): resolves
    // emission spectra directly so shading hits never allocate or populate an emission field.
    const coneByMat = new Map(emissionCones.map((c) => [c.materialId, c]));
    lines.push('Spectrum interaction_surface_emission(int mat, Direction wo, Hit hit) {');
    if (emissiveMats.length === 0) {
        lines.push('    return SPECTRUM_ZERO;');
    } else {
        const emitSite: SpectrumSite = { wl: 'hit.wl', color: site.color, instance: 'hit.element' };
        const needsCoords = emissiveMats.some((m) => {
            const raw = m.values[EMISSION_KEY];
            return typeof raw === 'object' && raw !== null && 'kind' in raw && (raw as GlslExpression).kind === 'glsl';
        });
        if (needsCoords) {
            lines.push(...surfaceCoordinates(policy.separateLocal, 'hit.p', 'hit.localP'));
            lines.push('    vec2 uv = hit.uv;');
        }
        const exprFor = (m: PlannedMaterial): string => {
            const base = emitSpectrum(m.values[EMISSION_KEY] as ParamValue, 'emission', emitSite);
            const cone = coneByMat.get(m.id);
            return cone
                ? `(${base}) * step(${formatFloat(cone.cosDivergence)}, ambient_dot(wo, hit.ng, hit.p))`
                : base;
        };
        if (emissiveMats.length === 1) {
            lines.push(`    return ${exprFor(emissiveMats[0])};`);
        } else {
            for (let i = 0; i < emissiveMats.length - 1; i++) {
                lines.push(`    if (mat == ${emissiveMats[i].id}) return ${exprFor(emissiveMats[i])};`);
            }
            lines.push(`    return ${exprFor(emissiveMats[emissiveMats.length - 1])};`);
        }
    }
    lines.push('}');
    return lines.join('\n');
}
