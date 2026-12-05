// compiler/generate/features/lighting.ts
// Direct lighting (next-event estimation): the per-kind sampler files, the generated
// `lighting_sample` dispatcher (choose a light, call its kind's sampler), the MIS pdf query,
// the region → light table `light_of`, and the shadow query. Present only when the plan
// enables NEE. Like materials: fixed GLSL per kind, plus generated code that composes them.

import { emitSpectrum, glslValue } from '../color.js';
import type { RenderPlan, PlannedLight, AttributeValue } from '../../plan/types.js';
import { isAttributeValue } from '../../plan/types.js';
import type { Vec3, BlackbodyValue } from '../../types.js';
import type { RadiometricRole } from '../../../components/descriptors.js';
import { namedKindOf, kindById } from '../../../components/color/spectra/index.js';
import { projectRGB, radiometricValueDeps } from '../../../components/color/values.js';
import { emptyContribution, type FeatureContribution } from './types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { formatFloat, formatVec3 } from '../../../components/glsl-format.js';
import { emitValue, mintValueUniform, type ParamValue } from '../values.js';
import { LIGHT_KINDS } from '../../../components/lights/index.js';
import { EMISSION_KEY, MATERIAL_MODELS } from '../../../components/materials/index.js';
import { PRIMITIVES } from '../../../components/geometry/index.js';
import type { LightKindDescriptor } from '../../../components/descriptors.js';
import { structFromRows } from '../schema.js';

import shadowOpaqueGLSL from '../../../components/transport/shadow/opaque/opaque.glsl?raw';
import shadowMediaGLSL from '../../../components/transport/shadow/media/media.glsl?raw';
import lightTreeGLSL from '../../../components/accel/light_tree/light_tree.glsl?raw';
import { lightTableLayout, type LightTableLayout } from '../../../components/lights/table.js';

export function contributeLighting(plan: RenderPlan): FeatureContribution {
    if (plan.program.estimator.lighting === null) {
        return emptyContribution('lighting');
    }

    const blocks: ShaderBlock[] = [];
    const defines: Record<string, string> = {};
    const uniforms: FeatureContribution['uniforms'] = [];
    const parameters: FeatureContribution['parameters'] = {};

    // The environment as a light joins selection through a TWO-STAGE draw: stage 0 picks the
    // environment with probability u_envSelectProb, otherwise stage 1 picks a finite light
    // (with the random rescaled). u_envSelectProb is computed from the scene by the selection
    // method (envSelectionProbability); an authored estimator.envSelectWeight replaces it with
    // a constant and a slider (the Validator checks it lies in (0, 1)).
    const envSamplable = plan.program.environmentSamplable;
    // The uniform exists only when the draw is live, i.e. finite lights share the probability
    // with the environment (the plan's environmentSelectionLive). A program whose only light
    // is the environment uses the constant 1 on both sides (the sampler here, the pdf in the
    // combiner): nothing else could take the remaining probability, so any other value would
    // be bias, and no uniform is declared.
    if (plan.program.environmentSelectionLive) {
        const override = plan.program.estimator.lighting.envSelectWeight;
        if (override !== undefined) {
            uniforms.push({ name: 'u_envSelectProb', type: 'float', parameterPath: 'env.selectProb', default: override });
            parameters['env.selectProb'] = {
                type: 'float', default: override, range: [0.05, 0.95],
                name: 'Env select P', group: 'Environment', triggersReset: true,
            };
        } else {
            // Computed, with no slider of its own: it is recomputed from its inputs' sliders
            // (a separate env.selectProb slider would fight the recomputation).
            const deps = envSelectionDeps(plan);
            uniforms.push({
                name: 'u_envSelectProb', type: 'float',
                parameterPath: deps[0], parameterPaths: deps,
                default: envSelectionProbability(plan, {}),
                compute: (p) => envSelectionProbability(plan, p),
            });
        }
    }
    // The shadow query has one signature and two bodies: a boolean any-hit test for scenes
    // without media, and a walker over segments that multiplies in medium_transmittance when
    // media exist. The NEE call sites are the same either way.
    if (plan.program.media.shadowWalker) {
        blocks.push({ origin: 'components/transport/shadow/media/media.glsl', source: shadowMediaGLSL });
    } else {
        blocks.push({ origin: 'components/transport/shadow/opaque/opaque.glsl', source: shadowOpaqueGLSL });
    }

    // The selection method (an id from LIGHT_SELECTIONS), read before the census of kinds:
    // instanced lights exist only under 'bvh', and they bring in the sphere kind even when no
    // other light is a sphere.
    const selection = plan.program.estimator.lighting.selection;
    const instanceLights = selection === 'bvh' ? (plan.lightTree?.instanceLights ?? []) : [];
    const bvh = selection === 'bvh' && (plan.lights.length > 0 || instanceLights.length > 0);
    if (bvh && plan.lightTree === undefined) {
        // The Validator rejects 'bvh' for scenes that cannot have a light tree; this is a backstop.
        throw new Error("lighting: lightSelection 'bvh' but the plan carries no lightTree slot (roster ineligible — Validator should have rejected)");
    }
    // Instanced lights: each instance of an emissive sphere batch is a light. The instance's
    // placement record (center, radius) is the SphereLight's geometry. Le is the batch
    // material's constant, or its per-instance emission attribute, read from the same record
    // the hit-side material code reads, so the sampler, the pdf and a BSDF ray that hits the
    // instance all see the same emission.
    const batchArms: BatchLightArm[] = instanceLights.map((il) => {
        const b = plan.instanceBatches.find((x) => x.ordinal === il.ordinal);
        if (b === undefined) throw new Error(`lighting: instanceLights ordinal ${il.ordinal} has no planned batch`);
        const mat = plan.materials[b.materialId];
        const le = mat?.values[EMISSION_KEY];
        if (!Array.isArray(le) && namedKindOf(le) === undefined && !isAttributeValue(le)) throw new Error(`lighting: batch ${il.ordinal} light arm needs a constant radiometric form or attribute emission (eligibility should have guaranteed it)`);
        const emissionRow = MATERIAL_MODELS[mat.model]!.properties.find((r) => r.source === EMISSION_KEY)!;
        return { base: il.base, count: il.count, region: b.index, placementsBase: b.slot.placementsBase, le: Array.isArray(le) ? le as Vec3 : le as BlackbodyValue | AttributeValue, leRole: emissionRow.role as RadiometricRole };
    });

    // The sampler files of the kinds present, declared before the dispatcher, after the structs
    // generated from each kind's rows.
    const presentKinds = Object.keys(LIGHT_KINDS).filter((kind) =>
        plan.lights.some((l) => l.kind === kind) || (kind === 'sphere' && batchArms.length > 0));
    if (presentKinds.length > 0) {
        blocks.push({
            origin: 'generated:light-structs',
            source: ['// Generated light structs (from each kind\'s descriptor rows)',
                ...presentKinds.map((kind) => {
                    const d = LIGHT_KINDS[kind];
                    const sn = kind[0].toUpperCase() + kind.slice(1) + 'Light';
                    return structFromRows(sn, [...d.params, ...(d.derivedFields ?? [])]);
                })].join('\n'),
        });
    }
    for (const kind of presentKinds) {
        blocks.push({ origin: `components/lights/${kind}/${kind}.glsl`, source: LIGHT_KINDS[kind].glsl });
    }

    // Under 'bvh' the lights live in a table in the data textures and selection is the
    // generated pair of tree walks; the per-light accessors and the CDF below are not
    // emitted. Under 'power' and 'uniform' they are.
    const layout = bvh ? lightTableLayout(plan.lights.map((l) => l.kind)) : null;

    // One accessor per light (`light_get_<id>(wl)`): the single place the light's struct is
    // built, read by the sampler dispatcher, the MIS pdf query and the equiangular query.
    // Constant rows are baked inside; slider-driven rows read their uniforms. Under 'bvh' the
    // generated row loaders read the table instead, and no accessors are emitted.
    if (plan.lights.length > 0 && !bvh) {
        blocks.push({ origin: 'generated:light-accessors', source: generateLightAccessors(plan.lights, plan.program.measurement.color) });
    }
    if (bvh && layout !== null && plan.lightTree !== undefined) {
        blocks.push({ origin: 'components/accel/light_tree/light_tree.glsl', source: lightTreeGLSL });
        if (plan.lights.length > 0) {
            blocks.push({ origin: 'generated:light-table-loaders', source: generateLightRowLoaders(layout, plan.lightTree, plan.program.spectrumKinds, plan.program.measurement.color) });
        }
        blocks.push({ origin: 'generated:light-tree-walks', source: generateLightTreeWalks(plan.lightTree) });
    }

    // Selection probabilities are computed once and shared by the sampler and the MIS pdf
    // query: lighting_pdf must use exactly the probabilities lighting_sample drew with.
    // Unused under 'bvh', where the tree walk gives the selection probability.
    const selectPdf = bvh ? [] : computeSelectPdf(plan.lights, selection);

    // Lights with slider-driven emission: uniforms for those rows, and the selection arrays,
    // recomputed on the CPU when a slider moves. For constant scenes `driven` is false and
    // nothing below is emitted.
    const driven = plan.program.emitters.driven;
    if (driven) {
        const seen = new Set<string>();
        // Emission uniforms for driven delta lights (point, spot, …). A hittable light's
        // emission uses the uniform of its generated __light_n material instead (the same
        // parameter path and name; merging removes the duplicate). mintValueUniform does
        // nothing for constant rows.
        for (const l of plan.lights) {
            if (l.regionId !== undefined) continue;   // hittable: material owns the uniform
            for (const [row, v] of Object.entries(l.values)) {
                // The row's declared shape drives the uniform type — a driven float row
                // (e.g. a future driven cone angle) mints a float, not a mistyped vec3.
                const spec = LIGHT_KINDS[l.kind]?.params.find((p) => p.name === row);
                const isVec3 = (spec?.shape ?? 'vec3') === 'vec3';
                mintValueUniform(v as ParamValue, isVec3 ? 'vec3' : 'float', isVec3 ? 'color' : 'float', uniforms, parameters, seen, isVec3, plan.program.measurement.color, spec?.role);   // light emission is HDR (not clamped to [0, 1])
            }
        }
        // The selection CDF and per-light probabilities as float arrays computed on the CPU
        // (only with more than one light; a single light has probability 1). Each array is
        // one computeSelectPdf call: at plan time for the default, and again whenever a
        // driven emission changes.
        if (plan.lights.length > 1) {
            const paths = drivenEmissionPaths(plan.lights);
            const n = plan.lights.length;
            uniforms.push({
                name: 'u_light_selpdf', type: 'float[]', arrayLength: n,
                parameterPath: paths[0], parameterPaths: paths,
                default: selectPdf,   // the plan-time computation above
                compute: (p) => computeSelectPdf(plan.lights, selection, p),
            });
            uniforms.push({
                name: 'u_light_cdf', type: 'float[]', arrayLength: n,
                parameterPath: paths[0], parameterPaths: paths,
                default: cumulative(selectPdf),
                compute: (p) => cumulative(computeSelectPdf(plan.lights, selection, p)),
            });
        }
    }

    blocks.push({
        origin: 'generated:light-sampling',
        source: bvh && layout !== null && plan.lightTree !== undefined
            ? generateLightSamplingBvh(layout, plan.lightTree, plan.program.environmentSelectionLive, batchArms, plan.lights.filter((l) => l.mesh !== undefined), plan.program.measurement.color)
            : generateLightSampling(plan.lights, selectPdf, envSamplable, plan.program.environmentSelectionLive, driven),
    });

    // Equiangular sampling needs a light's POSITION before it chooses a distance t along the
    // ray, which the ordinary sampler (a direction from p) cannot give. Emitted only under
    // 'equiangular', where the Validator has already required every light to be delta.
    if (plan.program.estimator.mediumLightSampling === 'equiangular') {
        blocks.push({ origin: 'generated:lighting-query-delta', source: generateLightingQueryDelta(plan.lights, selectPdf, driven, plan.program.measurement.color) });
    }

    // The region → light table, needed only when a hittable light exists (with delta lights
    // only, a BSDF ray can never hit a light). The Planner decides this (program.emitters).
    const samplable = plan.lights.filter((l) => l.regionId !== undefined);
    if (plan.program.emitters.samplable) {
        blocks.push({ origin: 'generated:light-of', source: generateLightOf(samplable, batchArms) });
        // The MIS pdf query, only under 'mis': its one reader is the weight of an emitter hit.
        if (plan.program.emitters.lightingPdf) {
            blocks.push({
                origin: 'generated:lighting-pdf',
                source: bvh && layout !== null && plan.lightTree !== undefined
                    ? generateLightingPdfBvh(layout, plan.lightTree, plan.program.environmentSelectionLive, batchArms, plan.program.measurement.color)
                    : generateLightingPdf(plan.lights, selectPdf, plan.program.environmentSelectionLive, driven),
            });
        }
    }

    // The functions this feature provides to the transport loop.
    const provides = [
        { name: 'lighting_sample', signature: 'LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl)' },
        { name: 'shadow_transmittance', signature: 'Spectrum shadow_transmittance(Ray shadow_ray, Point light_p, int crossings_left)' },
    ];
    if (plan.program.emitters.samplable) {
        provides.push({ name: 'light_of', signature: 'int light_of(int region, int element)' });
    }
    if (plan.program.emitters.lightingPdf) {
        provides.push({ name: 'lighting_pdf', signature: 'float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit)' });
    }
    if (plan.program.estimator.mediumLightSampling === 'equiangular') {
        provides.push({ name: 'lighting_query_delta', signature: 'float lighting_query_delta(float uc, out Point pos, out Spectrum intensity, Wavelengths wl)' });
    }
    const requires: string[] = [];
    // Mesh lights read three data textures, declared here where they are read (merging
    // removes the duplicates of the intersection feature's declarations). The addressing
    // function data_texel1d comes from the intersection feature (a mesh light implies meshes).
    const textures: FeatureContribution['textures'] = [];
    if (plan.lights.some((l) => l.mesh !== undefined)) {
        textures.push(
            { name: 'u_data_indices', source: 'extern:data_indices' },
            { name: 'u_data_vertices', source: 'extern:data_vertices' },
            { name: 'u_data_records', source: 'extern:data_records' },
        );
        requires.push('data_texel1d');
    }
    // The light tree: its nodes, the light table and each light's stored path live in the
    // shared data textures, declared here where they are read (merging removes duplicates).
    // The addressing comes from the intersection feature, which provides it under 'bvh'.
    if (bvh) {
        textures.push(
            { name: 'u_data_nodes', source: 'extern:data_nodes' },
            { name: 'u_data_records', source: 'extern:data_records' },
        );
        requires.push('data_texel1d');
    }
    if (envSamplable) requires.push('environment_sample');
    // The environment pdf query is needed only for MIS (the plan's environmentPdf): under plain
    // NEE the sampler returns its own ls.pdf and nothing queries by direction.
    if (plan.program.environmentPdf) requires.push('environment_pdf');
    if (plan.program.media.shadowWalker) {
        // The media shadow walker intersects segment by segment and reads the medium functions.
        requires.push('scene_intersect', 'material_of', 'material_has_medium', 'is_null_interface', 'medium_transmittance');
    } else {
        requires.push('scene_intersect_any');   // the boolean any-hit test
    }

    return { ...emptyContribution('lighting'), blocks, defines, uniforms, parameters, textures, provides, requires };
}

// ============================================================================
// Generated region → light-id table. A light's identity belongs to its region, not its
// material: two panels sharing one emissive material are two lights.
// ============================================================================

function generateLightOf(samplable: PlannedLight[], batchArms: BatchLightArm[]): string {
    const lines: string[] = ['// Generated (region, element) -> light id. -1: not a sampled light. element is the'];
    lines.push('// instance index for instanced lights and is ignored elsewhere.');
    lines.push('int light_of(int region, int element) {');
    for (const l of samplable) {
        lines.push(`    if (region == ${l.regionId}) return ${l.id};`);
    }
    for (const a of batchArms) {
        lines.push(`    if (region == ${a.region}) return ${a.base} + element;   // batch instances (record order = element)`);
    }
    lines.push('    return -1;');
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Generated delta-light query, for equiangular sampling in media
// ============================================================================

/** Returns a chosen light's position, its radiant intensity (without 1/d²; the estimate
 *  applies that) and its selection probability, chosen with the same CDF as lighting_sample.
 *  The rows come from the kind's deltaQuery fact, never by name. Only kinds whose intensity is
 *  the same in every direction declare it: a single on-axis intensity would bias the
 *  equiangular estimate for a spot light, so the Validator rejects such kinds under
 *  'equiangular'. Every light reaching here is delta and isotropic. */
function generateLightingQueryDelta(lights: PlannedLight[], selectPdf: number[], driven: boolean, color: 'rgb' | 'spectral'): string {
    const lines = [
        '// Generated delta-light query (equiangular placement): position + intensity + select pdf.',
        'float lighting_query_delta(float uc, out Point pos, out Spectrum intensity, Wavelengths wl) {',
    ];
    // The same selection expressions as the sampler, so the thresholds and the returned
    // probability both follow driven emission (the live u_light_cdf, not a baked literal).
    const sel = selectionExprs(selectPdf, driven && lights.length > 1);
    const arm = (l: PlannedLight, i: number) => {
        const q = lightKind(l).deltaQuery!;   // the Validator guarantees it (isotropic kinds only)
        // The position is geometry, always constant; the intensity may be constant or driven.
        const intensityRow = lightKind(l).params.find((r) => r.name === q.intensityRow)!;
        const intensityE = emitSpectrum(l.values[q.intensityRow] as ParamValue, intensityRow.role!, { wl: 'wl', color });
        return [
            `pos = ${formatVec3(l.values[q.positionRow] as number[])};`,
            `intensity = ${intensityE};`,
            `return ${sel.selpdf(i)};`,
        ];
    };
    if (lights.length === 1) {
        lines.push(...arm(lights[0], 0).map((s) => `    ${s}`));
    } else {
        for (let i = 0; i < lights.length; i++) {
            if (i < lights.length - 1) {
                lines.push(`    if (uc < ${sel.cdf(i)}) { ${arm(lights[i], i).join(' ')} }`);
            } else {
                lines.push(`    ${arm(lights[i], i).join(' ')}`);   // last arm unconditional
            }
        }
    }
    lines.push('}');
    return lines.join('\n');
}

/** Evaluate a light's rows for RGB packing and power selection: an emission row becomes its
 * RGB stand-in at the given slider values; geometry rows are constant by contract and pass
 * through. */
export function resolveLightValues(l: Pick<PlannedLight, 'kind' | 'values'>, params: Record<string, unknown> = {}): Record<string, number | number[]> {
    const out: Record<string, number | number[]> = {};
    for (const row of LIGHT_KINDS[l.kind].params) {
        const v = l.values[row.name];
        out[row.name] = row.role !== undefined ? projectRGB(v, params) : v as number | number[];
    }
    return out;
}

/** Emitted power, the weight for power-proportional selection (each kind's descriptor has
 *  the pbrt formula). Reads resolved values, with driven rows at the given slider values.
 *  Exported for tests. */
export function lightPower(l: PlannedLight, params: Record<string, unknown> = {}): number {
    const d = LIGHT_KINDS[l.kind];
    return d !== undefined ? d.power(resolveLightValues(l, params), l.powerCtx) : 1e-8;   // backstop; the Validator rejects unregistered kinds
}

function lightKind(l: PlannedLight): LightKindDescriptor {
    const d = LIGHT_KINDS[l.kind];
    if (d === undefined) throw new Error(`lighting: unsupported light kind '${l.kind}' (Validator should have rejected it)`);
    return d;
}

// ============================================================================
// Lights with slider-driven emission: what the CPU recomputes
// ============================================================================

/** Distinct driven-emission parameter paths across all lights — the `parameterPaths` the
 *  selection arrays depend on (any one changing recomputes the whole CDF). */
function drivenEmissionPaths(lights: PlannedLight[]): string[] {
    return [...new Set(lights.flatMap(l => Object.values(l.values).flatMap(radiometricValueDeps)))];
}

/** Cumulative sum — the selection CDF from per-light selection pdfs (shipped, not derived on the GPU). */
function cumulative(sp: number[]): number[] {
    const out: number[] = [];
    let acc = 0;
    for (const s of sp) { acc += s; out.push(acc); }
    return out;
}

/** The one builder of the selection CDF's GLSL expressions. The prefix sum is computed once
 *  (via `cumulative`), and every reader (the sampler, the MIS pdf query, the equiangular
 *  query) uses the same `cdf(i)` / `selpdf(i)` expressions. When the arrays exist (`useArrays`:
 *  driven emission and more than one light, exactly when contributeLighting declares them)
 *  the expressions read `u_light_cdf` / `u_light_selpdf`; otherwise they are literals. */
function selectionExprs(selectPdf: number[], useArrays: boolean): { cdf: (i: number) => string; selpdf: (i: number) => string } {
    const cdf = cumulative(selectPdf);
    return {
        cdf: (i) => useArrays ? `u_light_cdf[${i}]` : formatFloat(cdf[i]),
        selpdf: (i) => useArrays ? `u_light_selpdf[${i}]` : formatFloat(selectPdf[i]),
    };
}

/** How every reader names light `l`'s struct: always through the accessor `light_get_<id>(wl)`.
 *  A driven light needs a function, since a const cannot read a uniform, so every light uses
 *  one; a constant light's accessor just returns literals. */
function lightRef(l: PlannedLight, wl: string): string {
    return `light_get_${l.id}(${wl})`;
}

/** `<Kind>Light(…rows, …derived)`: the struct constructor from the descriptor's rows (row
 *  order is constructor order; radiometric values go through the color model). */
function lightCtor(l: PlannedLight, color: 'rgb' | 'spectral'): string {
    const d = lightKind(l);
    const structName = d.kind[0].toUpperCase() + d.kind.slice(1) + 'Light';
    const args = d.params.map((row) => {
        // emitValue decides constant versus driven: a driven radiometric row reads its uniform
        // (for a hittable light, the same uniform its generated material's emission declares),
        // and a constant row becomes a literal.
        const fmt = (row.shape === 'number' ? formatFloat
            : formatVec3) as (x: never) => string;
        return row.role !== undefined
            ? emitSpectrum(l.values[row.name] as ParamValue, row.role, { wl: 'wl', color })
            : emitValue(l.values[row.name] as ParamValue, fmt);
    });
    // Derived fields (the quad's normal and area) read geometry rows, which are always
    // constant, so they are computed from the resolved values.
    const derived = (d.derivedCtorFields?.(resolveLightValues(l)) ?? [])
        .map((v) => (Array.isArray(v) ? formatVec3(v) : formatFloat(v)));
    return `${structName}(${[...args, ...derived].join(', ')})`;
}

/** One accessor per light, `light_get_<id>(wl)` (wavelength-dependent in spectral programs).
 *  A constant light returns literals; a driven light reads its uniforms. The shader compiler
 *  inlines a constant accessor away, so this costs nothing and gives every reader one form. */
function generateLightAccessors(lights: PlannedLight[], color: 'rgb' | 'spectral'): string {
    const lines = ['// Generated light accessors: constants inline, driven rows read their uniforms'];
    for (const l of lights) {
        const d = lightKind(l);
        const structName = d.kind[0].toUpperCase() + d.kind.slice(1) + 'Light';
        lines.push(`${structName} light_get_${l.id}(Wavelengths wl) { return ${lightCtor(l, color)}; }`);
    }
    return lines.join('\n');
}

/** The GLSL call that samples light `l` at q.p: the kind's sampler over the light's accessor.
 *  A mesh light also takes the data textures and its offsets in them: the shared triangle
 *  indices, its world-space vertex positions and its cumulative-area table. */
function sampleCall(l: PlannedLight, xiExpr: string): string {
    if (l.mesh !== undefined) {
        const m = l.mesh;
        return `mesh_light_sample(${lightRef(l, 'wl')}, u_data_indices, u_data_vertices, u_data_records, ${m.tbase}, ${m.wposBase}, ${m.cdfBase}, ${m.triCount}, q.p, ${xiExpr})`;
    }
    return `${lightKind(l).kind}_light_sample(${lightRef(l, 'wl')}, q.p, ${xiExpr})`;
}

// ============================================================================
// Env selection probability: the sky's share of NEE light samples, by selection method.
// ============================================================================

/** Plan-time scene-radius estimate from descriptor KINDS: over analytic + SDF objects and
 *  lights, max of |point rows| + Σ length-row extents, floored at 1. A declared heuristic —
 *  p_env is variance-only by construction, so a crude r shifts noise, never the mean. */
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

/** The probability of choosing the environment in the two-stage NEE draw, by selection method:
 *  - 'uniform' → 1/(N+1);
 *  - 'bvh' → 1/2, the env against the whole tree, as in pbrt-v4's light-tree sampler: the
 *    tree weighs the finite lights, and a fixed half bounds the cost of a mismatch, where a
 *    power estimate would need every instanced lamp and the scene's extent;
 *  - 'power' → Φ_env/(Φ_env + ΣΦ_light) with pbrt's infinite-light
 *  power Φ_env = 4π²r²·L̄·intensity. L̄: constant env = spectrum average of the (live)
 *  color; tabulated envs = the loaded table's luminance mass (env.totalWeight, the CDF
 *  builder's total with constants dropped) converted per chart — L̄ = 1 before the table
 *  loads (declared pre-load default; for MIS-compensated tables the mass is the
 *  COMPENSATED one, deliberately: selection tracks what the env technique samples).
 *  Clamped to [0.01, 0.99] (fp guard; degenerate power sets stay valid draws). */
export function envSelectionProbability(plan: RenderPlan, params: Record<string, unknown> = {}): number {
    const clampP = (p: number) => Math.min(0.99, Math.max(0.01, p));
    const lighting = plan.program.estimator.lighting;
    if (lighting === null) return 0.5;   // unreachable: selection is live only under NEE
    if (lighting.selection === 'uniform') return clampP(1 / (plan.lights.length + 1));
    if (lighting.selection === 'bvh') return 0.5;

    const env = plan.program.environment;
    const intensity = (params['env.intensity'] as number)
        ?? (env.type !== 'none' ? env.intensity : 1.0);   // the plan's resolved intensity
    let meanL = 1.0;
    if (env.type === 'constant') {
        const arr = projectRGB(env.color, params);
        meanL = (arr[0] + arr[1] + arr[2]) / 3;
    } else if (env.type === 'image' || env.type === 'procedural') {
        const chart = plan.program.estimator.envSampler.chart;
        const total = params['env.totalWeight'] as number | undefined;
        const size = params[chart === 'octahedral' ? 'env.sizeOct' : 'env.size'] as number[] | undefined;
        if (total !== undefined && size !== undefined && size[0] > 0 && size[1] > 0) {
            // totalWeight = Σ Y·w with the chart constants dropped (build-environment-sampler):
            // equirect w = sinθ ⇒ ∫L dΩ = total·2π²/(WH); octahedral w = 1 ⇒ ∫L dΩ = total·4π/(WH).
            // L̄ = ∫L dΩ / 4π.
            const [w, h] = size;
            meanL = chart === 'octahedral' ? total / (w * h) : (total * Math.PI) / (2 * w * h);
        }
    }
    const r = sceneRadiusEstimate(plan);
    const phiEnv = 4 * Math.PI * Math.PI * r * r * meanL * intensity;
    const phiFin = plan.lights.reduce((acc, l) => acc + lightPower(l, params), 0);
    return clampP(phiEnv / Math.max(phiEnv + phiFin, 1e-20));
}

/** The parameter paths the derived p_env depends on (the closure's inputs). */
function envSelectionDeps(plan: RenderPlan): string[] {
    const env = plan.program.environment;
    const deps = new Set<string>(['env.intensity']);
    if (env.type === 'constant') {
        for (const p of radiometricValueDeps(env.color)) deps.add(p);
    } else if (env.type === 'image' || env.type === 'procedural') {
        deps.add('env.totalWeight');
        deps.add(plan.program.estimator.envSampler.chart === 'octahedral' ? 'env.sizeOct' : 'env.size');
    }
    for (const p of drivenEmissionPaths(plan.lights)) deps.add(p);
    return [...deps];
}

/** Compile-time selection probabilities, shared by lighting_sample and lighting_pdf.
 *  Exported for tests. ('bvh' never calls this: its tree walk gives the probability. Any id
 *  other than 'uniform' weighs by power.) */
export function computeSelectPdf(lights: PlannedLight[], selection: string, params: Record<string, unknown> = {}): number[] {
    if (lights.length === 0) return [];
    const weights = lights.map((l) => (selection === 'uniform' ? 1 : lightPower(l, params)));
    const total = weights.reduce((a, b) => a + b, 0);
    return weights.map((w) => w / total);
}

// envSamplable: the sky has a sampler (a sky-only program samples it directly). selectionLive:
// the plan's environmentSelectionLive, whether the two-stage sky-vs-lights draw exists.
function generateLightSampling(lights: PlannedLight[], selectPdf: number[], envSamplable: boolean, selectionLive: boolean, driven: boolean): string {
    const lines: string[] = ['// Generated light selection dispatcher'];

    if (lights.length === 0) {
        if (envSamplable) {
            // The environment is the only light: probability 1, and lighting_sample is its sampler.
            lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
            lines.push('    return environment_sample(q.p, xi, wl);');
            lines.push('}');
            return lines.join('\n');
        }
        lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
        lines.push('    LightSample ls; ls.pdf = 0.0; return ls;'); // no samplable light → NEE skipped
        lines.push('}');
        return lines.join('\n');
    }

    // When the environment shares the draw, the finite-light dispatcher is emitted under a
    // private name and a two-stage wrapper makes the environment-or-finite choice, rescaling
    // stage 0's random before stage 1 reuses it.
    const finiteName = selectionLive ? 'lighting_sample_finite' : 'lighting_sample';

    lines.push(`LightSample ${finiteName}(LightQuery q, vec2 xi, Wavelengths wl) {`);
    lines.push('    LightSample ls;');

    if (lights.length === 1) {
        // A single light: selection probability 1, so the total pdf is the light's own pdf.
        lines.push(`    ls = ${sampleCall(lights[0], 'xi')};`);
        lines.push('    ls.light_id = 0;');
    } else {
        // The selection CDF (by power or uniform), from the one selection builder. With driven
        // emission it reads the u_light_cdf / u_light_selpdf arrays the CPU recomputes;
        // otherwise literals. The shader never sums or normalizes.
        const sel = selectionExprs(selectPdf, driven && lights.length > 1);

        // Choose a light, then rescale the random within the chosen interval: the raw selection
        // random must not be reused to sample the light's surface, since it is correlated with
        // the choice.
        lines.push('    int light_id; float select_pdf; float xr;');
        for (let i = 0; i < lights.length - 1; i++) {
            const kw = i === 0 ? 'if' : 'else if';
            const lo = i === 0 ? '0.0' : sel.cdf(i - 1);
            lines.push(`    ${kw} (xi.x < ${sel.cdf(i)}) { light_id = ${i}; select_pdf = ${sel.selpdf(i)}; xr = (xi.x - ${lo}) / ${sel.selpdf(i)}; }`);
        }
        const last = lights.length - 1;
        const lastLo = sel.cdf(last - 1);
        // The final else closes the CDF, so every draw chooses some light and ls is always set.
        lines.push(`    else { light_id = ${last}; select_pdf = ${sel.selpdf(last)}; xr = (xi.x - ${lastLo}) / ${sel.selpdf(last)}; }`);
        lines.push('    vec2 light_xi = vec2(clamp(xr, 0.0, 0.9999999), xi.y);');

        for (let i = 0; i < lights.length; i++) {
            if (i === 0) lines.push(`    if (light_id == ${i}) ls = ${sampleCall(lights[i], 'light_xi')};`);
            else if (i < lights.length - 1) lines.push(`    else if (light_id == ${i}) ls = ${sampleCall(lights[i], 'light_xi')};`);
            else lines.push(`    else ls = ${sampleCall(lights[i], 'light_xi')};`); // the else guarantees ls is assigned
        }

        lines.push('    ls.light_id = light_id;');
        lines.push('    ls.pdf *= select_pdf;'); // total pdf = the light's pdf × its selection probability
    }

    lines.push('    return ls;');
    lines.push('}');

    if (selectionLive) {
        lines.push('');
        lines.push('// Two-stage selection: stage 0 picks the environment or the finite lights. Both');
        lines.push('// pdfs are scaled by the same uniform, as are lighting_pdf and the MIS weight of');
        lines.push('// a ray that escapes to the environment.');
        lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
        lines.push('    if (xi.x < u_envSelectProb) {');
        lines.push('        vec2 env_xi = vec2(clamp(xi.x / u_envSelectProb, 0.0, 0.9999999), xi.y);');
        lines.push('        LightSample ls = environment_sample(q.p, env_xi, wl);');
        lines.push('        ls.pdf *= u_envSelectProb;');
        lines.push('        return ls;');
        lines.push('    }');
        lines.push('    float finite_x = clamp((xi.x - u_envSelectProb) / (1.0 - u_envSelectProb), 0.0, 0.9999999);');
        lines.push('    LightSample ls = lighting_sample_finite(q, vec2(finite_x, xi.y), wl);');
        lines.push('    ls.pdf *= (1.0 - u_envSelectProb);');
        lines.push('    return ls;');
        lines.push('}');
    }

    return lines.join('\n');
}

// ============================================================================
// Generated MIS pdf query: the density with which lighting_sample(q, ·) would have produced
// direction wi toward the light that was hit. The light is known (light_of at the hit), so
// there is no search: the kind's solid-angle pdf from the hit geometry, times the same
// selection probability the sampler used. Delta lights are never hit and have no arm; an
// unknown id returns 0, which gives the BSDF sample weight 1.
// ============================================================================

function generateLightingPdf(lights: PlannedLight[], selectPdf: number[], selectionLive: boolean, driven: boolean): string {
    const lines: string[] = ['// Generated MIS pdf query: must reproduce lighting_sample\'s density exactly'];
    // When the environment shares the draw (the plan's environmentSelectionLive), every finite
    // light's selection probability carries the stage-0 factor, as in the sampler. The
    // environment has no arm here: it is never hit, and a ray that escapes queries
    // u_envSelectProb * environment_pdf directly.
    const stage0 = selectionLive ? ' * (1.0 - u_envSelectProb)' : '';
    const sel = selectionExprs(selectPdf, driven && lights.length > 1);
    lines.push('float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit) {');
    for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        if (l.regionId === undefined) continue;   // delta: never hit, never queried
        const d = lightKind(l);
        if (d.delta) continue;                    // backstop; regionId already filtered
        // The selection probability the sampler used (the one selection builder): the array
        // under driven emission, else a literal. A single light has probability 1.
        const selBase = lights.length === 1 ? '1.0' : sel.selpdf(i);
        const select = selBase + stage0;
        // The kind's density is in its GLSL file beside its sampler; this arm only multiplies
        // the selection probability by it. A mesh's emitting normal varies per hit, so its arm
        // passes the hit's GEOMETRIC normal: the sampler converts area to solid angle with the
        // triangle's plane normal, and the two pdfs must agree (a smooth mesh's interpolated
        // shading normal would not).
        if (l.mesh !== undefined) {
            lines.push(`    if (light_id == ${l.id}) return ${select} * mesh_light_pdf(${lightRef(l, 'light_hit.wl')}, q.p, light_hit.p, light_hit.ng, wi);`);
            continue;
        }
        lines.push(`    if (light_id == ${l.id}) return ${select} * ${d.kind}_light_pdf(${lightRef(l, 'light_hit.wl')}, q.p, light_hit.p, wi);`);
    }
    lines.push('    return 0.0;');
    lines.push('}');
    return lines.join('\n');
}

// ============================================================================
// Light-tree selection ('bvh'): the lights in a table in the data textures, and a generated
// pair of walks over the tree. Offsets and strides are literals from the data layout. The
// shared math, the importance estimate, is the static light_tree.glsl, called by both walks
// with identical arithmetic so they compute the same probabilities.
// ============================================================================

type LightTreeSlotBaked = {
    treeBase: number; tableBase: number; trailsBase: number;
    strideTexels: number; count: number; registryCount: number;
    instanceLights: Array<{ ordinal: number; base: number; count: number }>;
};

/** One instanced-light batch: its light ids [base, base + count), its region, where its
 *  placement records start (a record is the sphere light's geometry: center.xyz, radius),
 *  and Le: a constant, or the per-instance emission attribute. */
interface BatchLightArm { base: number; count: number; region: number; placementsBase: number; le: Vec3 | BlackbodyValue | AttributeValue; leRole: RadiometricRole }

/** The instance's SphereLight, built from its placement record. A per-instance Le is read
 *  from the same record the hit-side material code reads. */
function batchSphereExpr(a: BatchLightArm, indexExpr: string, wl: string, color: 'rgb' | 'spectral'): { fetch: string; ctor: string } {
    // The batch material's emission, per instance or constant, at this instance's index; the
    // same row, role and binding the hit-side material fill emits.
    const leExpr = emitSpectrum(a.le, a.leRole, { wl, color, instance: `(${indexExpr})` });
    return {
        fetch: `vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${a.placementsBase} + (${indexExpr}))), 0);`,
        ctor: `SphereLight(rec.xyz, rec.w, ${leExpr})`,
    };
}

function lightStructName(kind: string): string {
    return kind[0].toUpperCase() + kind.slice(1) + 'Light';
}

/** t<idx>.<comp> for payload float f (floats are packed 4/texel after the header). */
function texelFloatExpr(f: number): string {
    return `t${f >> 2}.${'xyzw'[f & 3]}`;
}

/** A row field's expression: a swizzle when the vec3 sits inside one texel, a gather when it
 *  straddles two (the layout packs floats in sequence; table.ts). */
function fieldExpr(f: number, vec3: boolean): string {
    if (!vec3) return texelFloatExpr(f);
    const o = f & 3;
    if (o === 0) return `t${f >> 2}.xyz`;
    if (o === 1) return `t${f >> 2}.yzw`;
    return `vec3(${texelFloatExpr(f)}, ${texelFloatExpr(f + 1)}, ${texelFloatExpr(f + 2)})`;
}

/** One loader per kind present: `<Kind>Light <kind>_light_row(int li, Wavelengths wl)` reads
 *  floats in constructor order (rows, then derived fields), the order packLightTable writes. */
function generateLightRowLoaders(layout: LightTableLayout, slot: LightTreeSlotBaked, spectrumKinds: string[], color: 'rgb' | 'spectral'): string {
    const lines: string[] = ['// Generated light-table row loaders (the layout packLightTable writes)'];
    // Spectrum kinds this program evaluates that pack their own numbers into the row header.
    const packedKinds = spectrumKinds.map(kindById).filter((k) => k.packed !== undefined);
    for (const kind of layout.kinds) {
        const d = LIGHT_KINDS[kind];
        const rows = [...d.params.map((r) => ({ vec3: r.shape === 'vec3', role: r.role })), ...(d.derivedFields ?? []).map((r) => ({ vec3: r.shape === 'vec3', role: undefined }))];
        const floats = rows.reduce((acc, r) => acc + (r.vec3 ? 3 : 1), 0);
        const texels = Math.ceil(floats / 4);
        lines.push(`${lightStructName(kind)} ${kind}_light_row(int li, Wavelengths wl) {`);
        lines.push(`    int rb = ${slot.tableBase} + li * ${slot.strideTexels} + 1;`);
        for (let t = 0; t < texels; t++) {
            lines.push(`    vec4 t${t} = texelFetch(u_data_records, data_texel1d(uint(rb + ${t})), 0);`);
        }
        if (packedKinds.length > 0) lines.push('    vec4 emissionHeader = texelFetch(u_data_records, data_texel1d(uint(rb - 1)), 0);');
        let f = 0;
        const args = rows.map(r => {
            const e = fieldExpr(f, r.vec3);
            f += r.vec3 ? 3 : 1;
            if (r.role === undefined) return e;
            const rgb = emitSpectrum(glslValue(e), r.role, { wl: 'wl', color });
            if (r.role !== 'emission') return rgb;
            // A kind kept whole in the row header is read from it; otherwise the RGB payload.
            return packedKinds.reduceRight((inner, k) =>
                `(int(emissionHeader.y) == ${k.packed!.code} ? ${k.packed!.read('emissionHeader', 'wl')} : ${inner})`, rgb);
        });
        lines.push(`    return ${lightStructName(kind)}(${args.join(', ')});`);
        lines.push('}');
    }
    return lines.join('\n');
}

/** The pair of tree walks, generated from the same lines: the same node fetches, the same
 *  importance call, and the same `p_l` / `1.0 - p_l` expressions (iw_r / isum would not equal
 *  1 − iw_l / isum to the bit), so the probability the MIS weight reads is exactly the one the
 *  sampler drew with. Each level draws a fresh random number: the sampler is counter-based, so
 *  there is no stratification to preserve, and rescaling one number level after level (as the
 *  papers do) runs out of f32 precision by about 24 levels. 48 levels is the depth the tree
 *  builder enforces. */
function generateLightTreeWalks(slot: LightTreeSlotBaked): string {
    const TB = slot.treeBase;
    // The four child fetches and both importances, shared verbatim by the two walks.
    const step = [
        '        int L = ni + 1;',
        '        int R = int(n1.w);',
        `        vec4 l0 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * L)), 0);`,
        `        vec4 l1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * L + 1)), 0);`,
        `        vec4 r0 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * R)), 0);`,
        `        vec4 r1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 2 * R + 1)), 0);`,
        '        float iw_l = light_tree_importance(l0.xyz, l1.xyz, l0.w, q);',
        '        float iw_r = light_tree_importance(r0.xyz, r1.xyz, r0.w, q);',
        '        float isum = iw_l + iw_r;',
    ];
    return [
        '// Generated light-tree walks: pick a light, and replay a light\'s path for its probability.',
        'float random();   // ambient RNG (sampler family) — forward-declared, order-independent',
        '',
        '// Random descent: choose each child with probability proportional to its importance.',
        'int light_tree_pick(LightQuery q, float xi, out float pmf) {',
        '    pmf = 1.0;',
        '    int ni = 0;',
        `    vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 1)), 0);`,
        '    for (int lvl = 0; lvl < 48; lvl++) {',
        '        if (n1.w < 0.0) break;',
        ...step,
        '        if (isum <= 0.0) { pmf = 0.0; return -1; }',
        '        float p_l = iw_l / isum;',
        '        if (xi < p_l) { pmf *= p_l; ni = L; n1 = l1; }',
        '        else { pmf *= (1.0 - p_l); ni = R; n1 = r1; }',
        '        xi = random();',
        '    }',
        '    return int(-n1.w - 1.0);',
        '}',
        '',
        '// MIS probability: replay the light\'s stored path bits (two 24-bit halves, lowest',
        '// bit first) with the stored query, the context the sampler drew with.',
        'float light_tree_pmf(LightQuery q, int light_index) {',
        `    vec4 trail = texelFetch(u_data_records, data_texel1d(uint(${slot.trailsBase} + light_index)), 0);`,
        '    uint tw = uint(trail.x);',
        '    float pmf = 1.0;',
        '    int ni = 0;',
        `    vec4 n1 = texelFetch(u_data_nodes, data_texel1d(uint(${TB} + 1)), 0);`,
        '    for (int lvl = 0; lvl < 48; lvl++) {',
        '        if (n1.w < 0.0) break;',
        '        if (lvl == 24) tw = uint(trail.y);',
        ...step,
        '        if (isum <= 0.0) return 0.0;',
        '        float p_l = iw_l / isum;',
        '        if ((tw & 1u) == 0u) { pmf *= p_l; ni = L; n1 = l1; }',
        '        else { pmf *= (1.0 - p_l); ni = R; n1 = r1; }',
        '        tw >>= 1u;',
        '    }',
        '    return pmf;',
        '}',
    ].join('\n');
}

/** The kind-dispatch header read, shared by the sampler and the pdf query. */
function lightKindHeaderExpr(slot: LightTreeSlotBaked): string {
    return `int(texelFetch(u_data_records, data_texel1d(uint(${slot.tableBase} + light_id * ${slot.strideTexels})), 0).x)`;
}

function generateLightSamplingBvh(layout: LightTableLayout, slot: LightTreeSlotBaked, selectionLive: boolean, batchArms: BatchLightArm[], meshLights: PlannedLight[], color: 'rgb' | 'spectral'): string {
    const finiteName = selectionLive ? 'lighting_sample_finite' : 'lighting_sample';
    const R = slot.registryCount;
    const lines: string[] = ['// Generated light selection dispatcher: a tree descent over all light ids:'];
    lines.push('// [0, R) the lights in the table, then each instanced batch\'s window of ids,');
    lines.push('// whose placement records give the sphere lights.');
    lines.push(`LightSample ${finiteName}(LightQuery q, vec2 xi, Wavelengths wl) {`);
    lines.push('    LightSample ls;');
    lines.push('    float select_pdf;');
    lines.push('    int light_id = light_tree_pick(q, xi.x, select_pdf);');
    lines.push('    if (light_id < 0) { ls.pdf = 0.0; return ls; }   // the descent ended with no light: a zero sample, still unbiased');
    lines.push('    vec2 light_xi = vec2(random(), xi.y);');
    let opened = false;
    if (R > 0) {
        lines.push(`    if (light_id < ${R}) {`);
        lines.push(`        int kind = ${lightKindHeaderExpr(slot)};`);
        layout.kinds.forEach((kind, code) => {
            const kw = code === 0 ? 'if' : 'else if';
            if (kind === 'mesh') {
                // Mesh: the row holds (radiance, area); the data offsets are literals per light,
                // so the kind arm holds a chain over light ids (mesh lights are few).
                lines.push(`        ${kw} (kind == ${code}) {`);
                lines.push('            MeshLight mrow = mesh_light_row(light_id, wl);');
                meshLights.forEach((l, i) => {
                    const m = l.mesh!;
                    const mkw = i === 0 ? 'if' : 'else if';
                    lines.push(`            ${mkw} (light_id == ${l.id}) ls = mesh_light_sample(mrow, u_data_indices, u_data_vertices, u_data_records, ${m.tbase}, ${m.wposBase}, ${m.cdfBase}, ${m.triCount}, q.p, light_xi);`);
                });
                lines.push('            else { ls.pdf = 0.0; return ls; }   // defensive, never packed');
                lines.push('        }');
                return;
            }
            lines.push(`        ${kw} (kind == ${code}) ls = ${kind}_light_sample(${kind}_light_row(light_id, wl), q.p, light_xi);`);
        });
        lines.push('        else { ls.pdf = 0.0; return ls; }   // unknown header — defensive, never packed');
        lines.push('    }');
        opened = true;
    }
    for (const a of batchArms) {
        const kw = opened ? 'else if' : 'if';
        lines.push(`    ${kw} (light_id < ${a.base + a.count}) {   // batch (region ${a.region}) instances`);
        const e = batchSphereExpr(a, `light_id - ${a.base}`, 'wl', color);
        lines.push(`        ${e.fetch}`);
        lines.push(`        ls = sphere_light_sample(${e.ctor}, q.p, light_xi);`);
        lines.push('    }');
        opened = true;
    }
    lines.push('    else { ls.pdf = 0.0; return ls; }   // out of range — defensive, never picked');
    lines.push('    ls.light_id = light_id;');
    lines.push('    ls.pdf *= select_pdf;   // total pdf = the light\'s pdf × its selection probability');
    lines.push('    return ls;');
    lines.push('}');
    if (selectionLive) {
        lines.push('');
        lines.push('// Two-stage selection, as with the CDF: the tree replaces only the finite stage;');
        lines.push('// u_envSelectProb is the probability of choosing the environment.');
        lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
        lines.push('    if (xi.x < u_envSelectProb) {');
        lines.push('        vec2 env_xi = vec2(clamp(xi.x / u_envSelectProb, 0.0, 0.9999999), xi.y);');
        lines.push('        LightSample ls = environment_sample(q.p, env_xi, wl);');
        lines.push('        ls.pdf *= u_envSelectProb;');
        lines.push('        return ls;');
        lines.push('    }');
        lines.push('    float finite_x = clamp((xi.x - u_envSelectProb) / (1.0 - u_envSelectProb), 0.0, 0.9999999);');
        lines.push('    LightSample ls = lighting_sample_finite(q, vec2(finite_x, xi.y), wl);');
        lines.push('    ls.pdf *= (1.0 - u_envSelectProb);');
        lines.push('    return ls;');
        lines.push('}');
    }
    return lines.join('\n');
}

function generateLightingPdfBvh(layout: LightTableLayout, slot: LightTreeSlotBaked, selectionLive: boolean, batchArms: BatchLightArm[], color: 'rgb' | 'spectral'): string {
    // Arms exist only for hittable kinds; delta lights are never queried, so the kind check
    // runs before the walk (no wasted descent). Instanced lights replay the instance's path
    // and compute the sphere pdf from its placement record, the record the sampler read.
    const stage0 = selectionLive ? ' * (1.0 - u_envSelectProb)' : '';
    const R = slot.registryCount;
    const lines: string[] = ['// Generated MIS pdf query: the selection probability from the replayed tree path'];
    lines.push('float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit) {');
    if (R > 0) {
        lines.push(`    if (light_id < ${R}) {`);
        lines.push(`        int kind = ${lightKindHeaderExpr(slot)};`);
        layout.kinds.forEach((kind, code) => {
            const d = LIGHT_KINDS[kind];
            if (d.delta) return;   // delta: not hittable, never queried
            if (kind === 'mesh') {
                // The mesh pdf does not depend on the triangle (uniform over the total area), so
                // it needs no data offsets; it takes the hit's geometric normal, as with the CDF.
                lines.push(`        if (kind == ${code}) return light_tree_pmf(q, light_id)${stage0} * mesh_light_pdf(mesh_light_row(light_id, light_hit.wl), q.p, light_hit.p, light_hit.ng, wi);`);
                return;
            }
            lines.push(`        if (kind == ${code}) return light_tree_pmf(q, light_id)${stage0} * ${kind}_light_pdf(${kind}_light_row(light_id, light_hit.wl), q.p, light_hit.p, wi);`);
        });
        lines.push('        return 0.0;');
        lines.push('    }');
    }
    for (const a of batchArms) {
        lines.push(`    if (light_id < ${a.base + a.count}) {   // batch (region ${a.region}) instances`);
        const e = batchSphereExpr(a, `light_id - ${a.base}`, 'light_hit.wl', color);
        lines.push(`        ${e.fetch}`);
        lines.push(`        return light_tree_pmf(q, light_id)${stage0} * sphere_light_pdf(${e.ctor}, q.p, light_hit.p, wi);`);
        lines.push('    }');
    }
    lines.push('    return 0.0;');
    lines.push('}');
    return lines.join('\n');
}
