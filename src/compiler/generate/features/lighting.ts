// compiler/generate/features/lighting.ts
// Direct lighting (NEE): per-kind sampler libraries + the generated selection dispatcher +
// the light_of region table (§6.2 registry). Only present when the plan enables NEE.
// Mirrors the material pattern: fixed per-kind GLSL (light_point/quad/sphere.glsl) + a
// generated `lighting_sample` that CDF-selects a light and calls its kind sampler (§6.1/§3.3).

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { emitSpectrum } from '../color.js';
import type { RenderPlan, PlannedLight, AttributeValue } from '../../plan/types.js';
import { isAttributeValue } from '../../plan/types.js';
import type { Vec3, BlackbodyValue } from '../../types.js';
import type { RadiometricRole, LightKindDescriptor } from '../../../components/descriptors.js';
import { namedKindOf } from '../../../components/color/spectra/index.js';
import { emptyContribution, type FeatureContribution } from './types.js';
import type { ShaderBlock } from '../ShaderIR.js';
import { formatFloat, formatVec3, formatVec4 } from '../../../components/glsl-format.js';
import { emitValue, mintValueUniform, type ParamValue } from '../values.js';
import { lightSamplerSource, LIGHT_KINDS } from '../../../components/lights/index.js';
import { EMISSION_KEY, MATERIAL_MODELS } from '../../../components/materials/index.js';
import { structFromRows } from '../schema.js';

import shadowOpaqueGLSL from '../../../components/transport/shadow/opaque/opaque.glsl?raw';
import shadowMediaGLSL from '../../../components/transport/shadow/media/media.glsl?raw';
import lightTreeGLSL from '../../../components/accel/light_tree/light_tree.glsl?raw';
import { lightTableLayout } from '../../../components/lights/table.js';
import {
    resolveLightValues,
    lightPower,
    drivenEmissionPaths,
    cumulative,
    envSelectionProbability,
    envSelectionDeps,
    computeSelectPdf,
} from '../../plan/lightPower.js';
import {
    type BatchLightArm,
    generateLightRowLoaders,
    generateLightTreeWalks,
    generateLightSamplingBvh,
    generateLightingPdfBvh,
} from './lighting/lightTree.js';

export { resolveLightValues, lightPower, envSelectionProbability, computeSelectPdf };

export function contributeLighting(plan: RenderPlan, bag: DiagnosticBag): FeatureContribution {
    if (plan.program.estimator.lighting === null) {
        return emptyContribution('lighting');
    }

    const blocks: ShaderBlock[] = [];
    const defines: Record<string, string> = {};
    const uniforms: FeatureContribution['uniforms'] = [];
    const parameters: FeatureContribution['parameters'] = {};

    // Environment as a light: the env joins selection through a TWO-STAGE draw — stage 0
    // picks env-vs-finite with probability u_envSelectProb, stage 1 is the baked CDF
    // (rescaled). u_envSelectProb is a DERIVED uniform whose value the selection method
    // defines (envSelectionProbability). An authored estimator.envSelectWeight overrides it
    // with a constant (+ the slider), Validator-checked (0,1).
    const envSamplable = plan.program.environmentSamplable;
    if (plan.program.environmentSelectionLive) {
        const override = plan.program.estimator.lighting.envSelectWeight;
        if (override !== undefined) {
            uniforms.push({ name: 'u_envSelectProb', type: 'float', parameterPath: 'env.selectProb', default: override });
            parameters['env.selectProb'] = {
                type: 'float', default: override, range: [0.05, 0.95],
                name: 'Env select P', group: 'Environment', triggersReset: true,
            };
        } else {
            const deps = envSelectionDeps(plan);
            uniforms.push({
                name: 'u_envSelectProb', type: 'float',
                parameterPath: deps[0], parameterPaths: deps,
                default: envSelectionProbability(plan, {}),
                compute: (p) => envSelectionProbability(plan, p),
            });
        }
    }
    const ambient = plan.program.measurement.ambient;
    // Shadow query behind the §6.3 contract:
    //   1. uniformAmbientShadow: single occlusion test (scene_intersect_any) + ambient transmittance;
    //   2. bounded media, no null interfaces: single occlusion test + starting-region transmittance;
    //   3. general media with null interfaces: multi-segment re-spawn walker (shadow/media/media.glsl);
    //   4. media-free: one bounded occlusion query.
    if (plan.program.media.uniformAmbientShadow) {
        blocks.push({
            origin: 'generated:shadow-ambient',
            source: [
                '// Shadow transmittance — uniform ambient medium (no bounded volumes or null interfaces):',
                '// single occlusion query + transmittance over the segment to the light.',
                'Spectrum shadow_transmittance(GeodesicSegment segment, int crossings_left) {',
                '    float dist = segment.distance - SHADOW_BACKOFF;',
                '    if (scene_intersect_any(segment.ray, dist)) return SPECTRUM_ZERO;',
                `    return medium_transmittance(${plan.ambientMedium}, segment.ray, segment.distance);`,
                '}',
            ].join('\n'),
        });
    } else if (plan.program.media.shadowWalker && !plan.program.media.nullInterfaces) {
        blocks.push({
            origin: 'generated:shadow-bounded',
            source: [
                '// Shadow transmittance — bounded media, no null interfaces:',
                '// any boundary blocks, so one blocker-first occlusion query suffices.',
                'Spectrum shadow_transmittance(GeodesicSegment segment, int crossings_left) {',
                '    float dist = segment.distance - SHADOW_BACKOFF;',
                '    if (scene_intersect_any(segment.ray, dist)) return SPECTRUM_ZERO;',
                '    int med_mat = material_of(scene_region_at(segment.ray.origin));',
                '    return material_has_medium(med_mat) ? medium_transmittance(med_mat, segment.ray, segment.distance) : SPECTRUM_ONE;',
                '}',
            ].join('\n'),
        });
    } else if (plan.program.media.shadowWalker) {
        blocks.push({ origin: 'components/transport/shadow/media/media.glsl', source: shadowMediaGLSL });
    } else {
        blocks.push({ origin: 'components/transport/shadow/opaque/opaque.glsl', source: shadowOpaqueGLSL });
    }

    // Selection occupant (fable-light-bvh §2/§7 — LIGHT_SELECTIONS registry id),
    // resolved BEFORE the kind census: batch instance lights exist only under 'bvh'
    // and pull the sphere kind in even when no registry light is one.
    const selection = plan.program.estimator.lighting.selection;
    const instanceLights = selection === 'bvh' ? (plan.lightTree?.instanceLights ?? []) : [];
    const bvh = selection === 'bvh' && (plan.lights.length > 0 || instanceLights.length > 0);
    if (bvh && plan.lightTree === undefined) {
        throw new Error("lighting: lightSelection 'bvh' but the plan carries no lightTree slot (roster ineligible — Validator should have rejected)");
    }
    const batchArms: BatchLightArm[] = instanceLights.map((il) => {
        const b = plan.instanceBatches.find((x) => x.ordinal === il.ordinal);
        if (b === undefined) throw new Error(`lighting: instanceLights ordinal ${il.ordinal} has no planned batch`);
        const mat = plan.materials[b.materialId];
        const le = mat?.values[EMISSION_KEY];
        if (!Array.isArray(le) && namedKindOf(le) === undefined && !isAttributeValue(le)) throw new Error(`lighting: batch ${il.ordinal} light arm needs a constant radiometric form or attribute emission (eligibility should have guaranteed it)`);
        const emissionRow = MATERIAL_MODELS[mat.model]!.properties.find((r) => r.source === EMISSION_KEY)!;
        return { base: il.base, count: il.count, region: b.index, placementsBase: b.slot.placementsBase, le: Array.isArray(le) ? le as Vec3 : le as BlackbodyValue | AttributeValue, leRole: emissionRow.role as RadiometricRole };
    });

    // Per-kind sampler libraries for the kinds present (registry-driven; structs generated first).
    const presentKinds = Object.keys(LIGHT_KINDS).filter((kind) =>
        plan.lights.some((l) => l.kind === kind) || (kind === 'sphere' && batchArms.length > 0));
    if (presentKinds.length > 0) {
        blocks.push({
            origin: 'generated:light-structs',
            source: ['// Generated light structs (rows are the single source — A1)',
                ...presentKinds.map((kind) => {
                    const d = LIGHT_KINDS[kind];
                    const sn = kind[0].toUpperCase() + kind.slice(1) + 'Light';
                    return structFromRows(sn, [...d.params, ...(d.derivedFields ?? [])]);
                })].join('\n'),
        });
    }
    const libraries = new Set<string>();
    for (const kind of presentKinds) {
        for (const block of LIGHT_KINDS[kind].samplerLibrary?.[ambient] ?? []) {
            if (libraries.has(block.origin)) continue;
            libraries.add(block.origin);
            blocks.push(block);
        }
        const source = lightSamplerSource(kind, ambient);
        if (!source) throw new Error(`Missing ${ambient} sampler for '${kind}'`);
        const file = source === LIGHT_KINDS[kind].glsl ? kind : ambient;
        blocks.push({ origin: `components/lights/${kind}/${file}.glsl`, source });
    }

    const layout = bvh ? lightTableLayout(plan.lights.map((l) => l.kind)) : null;

    if (plan.lights.length > 0 && !bvh) {
        blocks.push({ origin: 'generated:light-accessors', source: generateLightAccessors(plan.lights, plan.program.measurement.color) });
    }
    if (bvh && layout !== null && plan.lightTree !== undefined) {
        blocks.push({ origin: 'components/accel/light_tree/light_tree.glsl', source: lightTreeGLSL });
        if (plan.lights.length > 0) {
            blocks.push({ origin: 'generated:light-table-loaders', source: generateLightRowLoaders(layout, plan.lightTree, plan.program.spectrumKinds, plan.program.measurement.color, plan.program.emitters.lightingPdf) });
        }
        blocks.push({ origin: 'generated:light-tree-walks', source: generateLightTreeWalks(plan.lightTree) });
    }

    const selectPdf = bvh ? [] : computeSelectPdf(plan.lights, selection);

    const driven = plan.program.emitters.driven;
    if (driven) {
        for (const l of plan.lights) {
            if (l.regionId !== undefined) continue;   // hittable: material owns the uniform
            for (const [row, v] of Object.entries(l.values)) {
                const spec = LIGHT_KINDS[l.kind]?.params.find((p) => p.name === row);
                const isVec3 = (spec?.shape ?? 'vec3') === 'vec3';
                mintValueUniform(v as ParamValue, isVec3 ? 'vec3' : 'float', isVec3 ? 'color' : 'float', uniforms, parameters, bag, isVec3, plan.program.measurement.color, spec?.role);
            }
        }
        if (plan.lights.length > 1) {
            const paths = drivenEmissionPaths(plan.lights);
            const n = plan.lights.length;
            uniforms.push({
                name: 'u_light_selpdf', type: 'float[]', arrayLength: n,
                parameterPath: paths[0], parameterPaths: paths,
                default: selectPdf,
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

    if (plan.program.estimator.mediumLightSampling === 'equiangular') {
        blocks.push({ origin: 'generated:lighting-query-delta', source: generateLightingQueryDelta(plan.lights, selectPdf, driven, plan.program.measurement.color) });
    }

    const samplable = plan.lights.filter((l) => l.regionId !== undefined);
    if (plan.program.emitters.samplable) {
        blocks.push({ origin: 'generated:light-of', source: generateLightOf(samplable, batchArms) });
        if (plan.program.emitters.lightingPdf) {
            blocks.push({
                origin: 'generated:lighting-pdf',
                source: bvh && layout !== null && plan.lightTree !== undefined
                    ? generateLightingPdfBvh(layout, plan.lightTree, plan.program.environmentSelectionLive, batchArms)
                    : generateLightingPdf(plan.lights, selectPdf, plan.program.environmentSelectionLive, driven, plan.program.measurement.color),
            });
        }
    }

    const provides = [
        { name: 'lighting_sample', signature: 'LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl)' },
        { name: 'shadow_transmittance', signature: 'Spectrum shadow_transmittance(GeodesicSegment segment, int crossings_left)' },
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
    const textures: FeatureContribution['textures'] = [];
    if (plan.lights.some((l) => l.mesh !== undefined)) {
        textures.push(
            { name: 'u_data_indices', source: 'extern:data_indices' },
            { name: 'u_data_vertices', source: 'extern:data_vertices' },
            { name: 'u_data_records', source: 'extern:data_records' },
        );
        requires.push('data_texel1d');
    }
    if (bvh) {
        textures.push(
            { name: 'u_data_nodes', source: 'extern:data_nodes' },
            { name: 'u_data_records', source: 'extern:data_records' },
        );
        requires.push('data_texel1d');
    }
    if (envSamplable) requires.push('environment_sample');
    if (plan.program.environmentPdf) requires.push('environment_pdf');
    if (plan.program.media.uniformAmbientShadow) {
        requires.push('scene_intersect_any', 'medium_transmittance');
    } else if (plan.program.media.shadowWalker && !plan.program.media.nullInterfaces) {
        requires.push('scene_intersect_any', 'scene_region_at', 'material_of', 'material_has_medium', 'medium_transmittance');
    } else if (plan.program.media.shadowWalker) {
        requires.push('scene_intersect', 'scene_region_at', 'material_of', 'material_has_medium', 'is_null_interface', 'medium_transmittance');
    } else {
        requires.push('scene_intersect_any');
    }

    return { ...emptyContribution('lighting'), blocks, defines, uniforms, parameters, textures, provides, requires };
}

function generateLightOf(samplable: PlannedLight[], batchArms: BatchLightArm[]): string {
    const lines: string[] = ['// Generated (region, element) -> samplable-light table (§6.2 + fable-light-bvh §7;'];
    lines.push('// -1 = path-only or non-emitter; element indexes batch instances, ignored elsewhere)');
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

function generateLightingQueryDelta(lights: PlannedLight[], selectPdf: number[], driven: boolean, color: 'rgb' | 'spectral'): string {
    const lines = [
        '// Generated delta-light query (equiangular placement): position + intensity + select pdf.',
        'float lighting_query_delta(float uc, out Point pos, out Spectrum intensity, Wavelengths wl) {',
    ];
    const sel = selectionExprs(selectPdf, driven && lights.length > 1);
    const arm = (l: PlannedLight, i: number) => {
        const q = lightKind(l).deltaQuery!;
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
                lines.push(`    ${arm(lights[i], i).join(' ')}`);
            }
        }
    }
    lines.push('}');
    return lines.join('\n');
}

function lightKind(l: PlannedLight): LightKindDescriptor {
    const d = LIGHT_KINDS[l.kind];
    if (d === undefined) throw new Error(`lighting: unsupported light kind '${l.kind}' (Validator should have rejected it)`);
    return d;
}

function selectionExprs(selectPdf: number[], useArrays: boolean): { cdf: (i: number) => string; selpdf: (i: number) => string } {
    const cdf = cumulative(selectPdf);
    return {
        cdf: (i) => useArrays ? `u_light_cdf[${i}]` : formatFloat(cdf[i]),
        selpdf: (i) => useArrays ? `u_light_selpdf[${i}]` : formatFloat(selectPdf[i]),
    };
}

function lightRef(l: PlannedLight, wl: string): string {
    return `light_get_${l.id}(${wl})`;
}

function lightCtor(l: PlannedLight, color: 'rgb' | 'spectral', omitRadiance = false): string {
    const d = lightKind(l);
    const structName = d.kind[0].toUpperCase() + d.kind.slice(1) + 'Light';
    const args = d.params.map((row) => {
        const value = l.values[row.name];
        const fmt = (row.shape === 'number' ? formatFloat
            : Array.isArray(value) && value.length === 4 ? formatVec4 : formatVec3) as (x: never) => string;
        return row.role !== undefined
            ? (omitRadiance ? 'SPECTRUM_ZERO' : emitSpectrum(l.values[row.name] as ParamValue, row.role, { wl: 'wl', color }))
            : emitValue(l.values[row.name] as ParamValue, fmt);
    });
    const derived = (d.derivedCtorFields?.(resolveLightValues(l)) ?? [])
        .map((v) => (Array.isArray(v) ? formatVec3(v) : formatFloat(v)));
    return `${structName}(${[...args, ...derived].join(', ')})`;
}

function generateLightAccessors(lights: PlannedLight[], color: 'rgb' | 'spectral'): string {
    const lines = ['// Generated light accessors (§6.1) — constants baked inline, driven read u_'];
    for (const l of lights) {
        const d = lightKind(l);
        const structName = d.kind[0].toUpperCase() + d.kind.slice(1) + 'Light';
        lines.push(`${structName} light_get_${l.id}(Wavelengths wl) { return ${lightCtor(l, color)}; }`);
    }
    return lines.join('\n');
}

function sampleCall(l: PlannedLight, xiExpr: string): string {
    if (l.mesh !== undefined) {
        const m = l.mesh;
        return `mesh_light_sample(${lightRef(l, 'wl')}, u_data_indices, u_data_vertices, u_data_records, ${m.tbase}, ${m.wposBase}, ${m.cdfBase}, ${m.triCount}, q.p, ${xiExpr})`;
    }
    return `${lightKind(l).kind}_light_sample(${lightRef(l, 'wl')}, q.p, ${xiExpr})`;
}

function generateLightSampling(lights: PlannedLight[], selectPdf: number[], envSamplable: boolean, selectionLive: boolean, driven: boolean): string {
    const lines: string[] = ['// Generated light selection dispatcher (§6.1)'];

    if (lights.length === 0) {
        if (envSamplable) {
            lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
            lines.push('    return environment_sample(q.p, xi, wl);');
            lines.push('}');
            return lines.join('\n');
        }
        lines.push('LightSample lighting_sample(LightQuery q, vec2 xi, Wavelengths wl) {');
        lines.push('    LightSample ls; ls.pdf = 0.0; return ls;');
        lines.push('}');
        return lines.join('\n');
    }

    const finiteName = selectionLive ? 'lighting_sample_finite' : 'lighting_sample';

    lines.push(`LightSample ${finiteName}(LightQuery q, vec2 xi, Wavelengths wl) {`);
    lines.push('    LightSample ls;');

    if (lights.length === 1) {
        lines.push(`    ls = ${sampleCall(lights[0], 'xi')};`);
        lines.push('    ls.light_id = 0;');
    } else {
        const sel = selectionExprs(selectPdf, driven && lights.length > 1);

        lines.push('    int light_id; float select_pdf; float xr;');
        for (let i = 0; i < lights.length - 1; i++) {
            const kw = i === 0 ? 'if' : 'else if';
            const lo = i === 0 ? '0.0' : sel.cdf(i - 1);
            lines.push(`    ${kw} (xi.x < ${sel.cdf(i)}) { light_id = ${i}; select_pdf = ${sel.selpdf(i)}; xr = (xi.x - ${lo}) / ${sel.selpdf(i)}; }`);
        }
        const last = lights.length - 1;
        const lastLo = sel.cdf(last - 1);
        lines.push(`    else { light_id = ${last}; select_pdf = ${sel.selpdf(last)}; xr = (xi.x - ${lastLo}) / ${sel.selpdf(last)}; }`);
        lines.push('    vec2 light_xi = vec2(clamp(xr, 0.0, 0.9999999), xi.y);');

        for (let i = 0; i < lights.length; i++) {
            if (i === 0) lines.push(`    if (light_id == ${i}) ls = ${sampleCall(lights[i], 'light_xi')};`);
            else if (i < lights.length - 1) lines.push(`    else if (light_id == ${i}) ls = ${sampleCall(lights[i], 'light_xi')};`);
            else lines.push(`    else ls = ${sampleCall(lights[i], 'light_xi')};`);
        }

        lines.push('    ls.light_id = light_id;');
        lines.push('    ls.pdf *= select_pdf;');
    }

    lines.push('    return ls;');
    lines.push('}');

    if (selectionLive) {
        lines.push('');
        lines.push('// Two-stage selection (env-as-light D3): stage 0 picks env vs the finite set;');
        lines.push('// pdfs scale by the SAME uniform on both sides (and in lighting_pdf and the');
        lines.push("// miss-MIS weight) — the byte-match invariant extends across the stage.");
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

function generateLightingPdf(lights: PlannedLight[], selectPdf: number[], selectionLive: boolean, driven: boolean, color: 'rgb' | 'spectral'): string {
    const lines: string[] = ['// Generated MIS pdf query (§6.1) — must mirror lighting_sample exactly (geometry only; skips emission eval)'];
    const stage0 = selectionLive ? ' * (1.0 - u_envSelectProb)' : '';
    const sel = selectionExprs(selectPdf, driven && lights.length > 1);
    lines.push('float lighting_pdf(LightQuery q, Direction wi, int light_id, Hit light_hit) {');
    for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        if (l.regionId === undefined) continue;
        const d = lightKind(l);
        if (d.delta) continue;
        const selBase = lights.length === 1 ? '1.0' : sel.selpdf(i);
        const select = selBase + stage0;
        const geomLight = lightCtor(l, color, true);
        if (l.mesh !== undefined) {
            lines.push(`    if (light_id == ${l.id}) return ${select} * mesh_light_pdf(${geomLight}, q.p, light_hit.p, light_hit.ng, wi);`);
            continue;
        }
        lines.push(`    if (light_id == ${l.id}) return ${select} * ${d.kind}_light_pdf(${geomLight}, q.p, light_hit.p, wi);`);
    }
    lines.push('    return 0.0;');
    lines.push('}');
    return lines.join('\n');
}
