// compiler/generate/features/materials.ts
// Material models: fixed BRDF snippets + the per-scene material-property lookup.
// A material property that is a { param } (§2.8) becomes a uniform named from its
// parameter path (e.g. clay.albedo → u_clay_albedo) — live-editable, no recompile.

import { pointTypeFor } from '../../../components/ambient/index.js';
import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { emissionMayBeNonzero } from '../../../components/color/values.js';
import { emitSpectrum, glslValue, type SpectrumSite } from '../color.js';
import { isValueParam, isGlslExpression, type ValueParam, type MaterialModel, type GlslExpression } from '../../types.js';
import { isAttributeValue, type RenderPlan, type PlannedMaterial, type PlannedUniform } from '../../plan/types.js';
import { regionMaterials } from '../../plan/regionMaterials.js';
import type { ParameterMetadata } from '../../types.js';
import { emptyContribution, type FeatureContribution } from './types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { formatFloat, formatVec3 } from '../../../components/glsl-format.js';
import { emitValue, mintValueUniform, type ParamValue } from '../values.js';

import { MATERIAL_MODELS, albedoRows, materialModel, modelStructFields, modelTwoSidedShading, modelTerminatesOnHit, modelTransmission, EMISSION_KEY } from '../../../components/materials/index.js';
import type { MaterialDerivedSpec } from '../../../components/descriptors.js';
import { isRadiometric } from '../../../components/descriptors.js';
import { unionFields, defaultExpr } from '../schema.js';
import type { PropertySchema } from '../../../components/descriptors.js';
import { emitMediaCodegen, mintMediumUniforms, derivedMajorant } from './media.js';

export { derivedMajorant };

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

    // Volumetric media codegen lives in media.ts; emit its blocks in place here so
    // block ordering and seam declarations stay unchanged.
    const mediaCodegen = emitMediaCodegen(plan, site, pointType);
    blocks.push(...mediaCodegen.blocks);

    // {param} scan follows the schemas (R2): a material's model declares which fields
    // can become live uniforms — incl. region-table fields (ior) for declaring models.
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
            mintMediumUniforms(mat, plan.program.media, uniforms, parameters, bag);
        }
    }
    // DERIVED σ̄ uniforms for {param}-driven tracking media (no parameter metadata of their own).
    uniforms.push(...mediaCodegen.majorantUniforms);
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
    // Transmissive surface models (dielectric, rough_dielectric) call ior_of() directly.
    const requires: string[] = [];
    if (plan.program.materials.models.some(modelTransmission)) {
        requires.push('ior_of');
    }
    provides.push(...mediaCodegen.provides);
    requires.push(...mediaCodegen.requires);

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
