// compiler/lower/comments.ts
// Post-lowering concise GLSL comments derived from RenderPlan metadata + the final
// lowered AST. Emitting comments after lowering ensures every note matches the exact
// specialized code that ships (never referencing pruned fields, helpers, or branches).

import type { FnDefNode, GlslProgram, Stmt, TopLevel } from './ast.js';
import type { RenderPlan } from '../plan/types.js';

/** Lightweight scene/strategy summary passed into the printer for concise emitted comments. */
export interface ShaderDocContext {
    sceneId: string;
    strategyId: string;
    shading?: string;
    color: 'rgb' | 'spectral';
    directLighting: string;          // 'none' | 'nee' | 'mis'
    maxBounces: number;
    russianRouletteStart: number | null;
    geometrySummary: string;         // e.g. '5 planes, 2 boxes, 1 sphere, 1 quad'
    materialRoster: string;          // e.g. '0=white, 1=red, 2=green, 3=clay'
    mediumRoster: string | null;     // e.g. '4=fog'
}

/** Build a ShaderDocContext from the compiled RenderPlan (scene & strategy metadata). */
export function buildShaderDocContext(plan: RenderPlan, sceneId: string, strategyId: string): ShaderDocContext {
    const counts = new Map<string, number>();
    for (const o of plan.objects) {
        counts.set(o.type, (counts.get(o.type) ?? 0) + 1);
    }
    if (plan.meshes.length > 0) {
        counts.set('mesh', (counts.get('mesh') ?? 0) + plan.meshes.length);
    }
    if (plan.instanceBatches.length > 0) {
        counts.set('instance-batch', (counts.get('instance-batch') ?? 0) + plan.instanceBatches.length);
    }
    const geometrySummary = [...counts.entries()]
        .map(([k, n]) => {
            if (n === 1) return `1 ${k}`;
            if (k === 'torus') return `${n} tori`;
            return `${n} ${k}${k.endsWith('x') || k.endsWith('sh') ? 'es' : 's'}`;
        })
        .join(', ');

    const surfaceMats = plan.boundaryMaterials
        .filter((m) => m.model !== 'none' && m.model !== 'emitter')
        .map((m) => `${m.id}=${m.name}`);
    const emitterMats = plan.boundaryMaterials
        .filter((m) => m.model === 'emitter')
        .map((m) => `${m.id}=${m.name.startsWith('__light_') ? 'light' : m.name}`);
    const allMatLabels = [...surfaceMats, ...emitterMats];
    const materialRoster = allMatLabels.length <= 8
        ? allMatLabels.join(', ')
        : `${allMatLabels.slice(0, 6).join(', ')}, ... (${allMatLabels.length} total)`;

    const medMats = plan.mediumMaterials
        .map((m) => `${m.id}=${m.name}`);
    const mediumRoster = medMats.length === 0
        ? null
        : medMats.length <= 6
            ? medMats.join(', ')
            : `${medMats.slice(0, 4).join(', ')}, ... (${medMats.length} total)`;

    const dl = plan.program.estimator.lighting === null
        ? 'none'
        : plan.program.estimator.lighting.method;

    return {
        sceneId,
        strategyId,
        shading: plan.program.measurement.illustration?.shading,
        color: plan.program.measurement.color,
        directLighting: dl,
        maxBounces: plan.program.measurement.maxBounces,
        russianRouletteStart: plan.program.estimator.russianRoulette?.startDepth ?? null,
        geometrySummary,
        materialRoster,
        mediumRoster,
    };
}

/** Format a compact 2-line shader summary header emitted right after precision qualifiers. */
export function formatShaderHeader(doc: ShaderDocContext): string {
    const colorTag = doc.color === 'spectral' ? 'Spectral' : 'RGB';
    const dlTag = doc.directLighting === 'mis' ? 'MIS' : doc.directLighting === 'nee' ? 'NEE' : 'BSDF-only';
    const rrTag = doc.russianRouletteStart !== null ? `RR >= ${doc.russianRouletteStart}` : 'no RR';
    const mode = doc.shading ? `one shot, ${doc.shading} shading` : `${colorTag}, ${dlTag}, ${rrTag}, max ${doc.maxBounces} bounces`;
    const line1 = `// Scene: ${doc.sceneId} | Strategy: ${doc.strategyId} (${mode})`;
    const parts: string[] = [];
    if (doc.geometrySummary) parts.push(`Geometry: ${doc.geometrySummary}`);
    if (doc.materialRoster) parts.push(`Materials: ${doc.materialRoster}`);
    if (doc.mediumRoster) parts.push(`Media: ${doc.mediumRoster}`);
    return parts.length > 0 ? `${line1}\n// ${parts.join(' | ')}` : line1;
}

/** Return a concise 1-line comment for key top-level functions (once per family), or null. */
export function commentForTopLevel(
    item: TopLevel,
    seenFamilies: Set<string>,
    doc?: ShaderDocContext,
): string | null {
    if (item.kind !== 'fn_def') return null;
    const name = item.name;
    const once = (family: string, text: string): string | null => {
        if (seenFamilies.has(family)) return null;
        seenFamilies.add(family);
        return `// ${text}`;
    };

    // RNG & Math
    if (name === 'rng_init') return once('rng', 'Per-pixel RNG');
    if (name === 'ambient_frame' || name === 'build_basis') return once('onb', 'Duff branchless orthonormal basis');
    if (name === 'wavelengths_sample') return once('wl', 'Hero-wavelength sampling & per-pixel CIE/D65 cache');
    if (name === 'spectral_curves' || name === 'spectral_eval_cell') return once('spectral-basis', 'Spectral reflectance/emission basis evaluation');

    // Geometry & Intersection
    if (name === 'primitive_intersect') {
        return once('prim-hit', doc?.geometrySummary ? `Closest-hit primitives (${doc.geometrySummary})` : 'Closest-hit primitives');
    }
    if (name === 'primitive_intersect_any') return once('prim-any', 'Blocker-first shadow occlusion (primitives)');
    if (name === 'mesh_intersect' || name === 'mesh_intersect_bvh' || name === 'mesh_intersect_cwbvh') {
        return once('mesh-hit', 'Triangle mesh BVH intersection');
    }
    if (name === 'instanced_intersect') return once('inst-hit', 'Instanced geometry TLAS traversal');
    if (name === 'scene_region_at') return once('region-at', 'Spatial containment oracle (volume regions)');
    if (name === 'scene_intersect') return once('scene-hit', 'Scene closest-hit intersection');
    if (name === 'scene_intersect_any') return once('scene-any', 'Scene blocker-first shadow occlusion');

    // Materials
    if (name === 'scene_material_properties') {
        return once('mat-props', doc?.materialRoster ? `Material properties (${doc.materialRoster})` : 'Material properties');
    }
    if (name.startsWith('lambert_')) return once('lambert', 'Lambertian diffuse BRDF');
    if (name.startsWith('checker_')) return once('checker', 'Procedural checker diffuse BRDF');
    if (name.startsWith('mirror_')) return once('mirror', 'Ideal specular reflection');
    if (name.startsWith('dielectric_')) return once('dielectric', 'Smooth dielectric (Fresnel + Snell)');
    if (name.startsWith('ggx_')) return once('ggx', 'GGX microfacet conductor BRDF');
    if (name.startsWith('rough_dielectric_')) return once('rough_dielectric', 'Rough dielectric microfacet BSDF');

    // Media
    if (name === 'scene_medium_properties') {
        return once('med-props', doc?.mediumRoster ? `Medium properties (${doc.mediumRoster})` : 'Medium properties');
    }
    if (name === 'medium_sample_analytic_gray' || name === 'medium_sample_analytic') {
        return once('med-analytic', 'Homogeneous medium free-flight sampling');
    }
    if (name === 'medium_sample_delta' || name === 'medium_sample_ratio_absorb') {
        return once('med-tracking', 'Heterogeneous delta / ratio tracking');
    }
    if (name === 'medium_sample_grin' || name === 'medium_sample_grin_scatter') {
        return once('med-grin', 'Variable-IOR (GRIN) velocity-Verlet ray ODE');
    }
    if (name.startsWith('hg_')) return once('hg', 'Henyey-Greenstein phase function');
    if (name.startsWith('rayleigh_')) return once('rayleigh', 'Rayleigh phase function');

    // Direct Lighting
    if (name === 'shadow_transmittance') return once('shadow-tr', 'Shadow ray occlusion & transmittance');
    if (name.startsWith('quad_light_')) return once('quad-light', 'Quad area light (uniform sampling + solid-angle pdf)');
    if (name.startsWith('sphere_light_')) return once('sphere-light', 'Sphere light (subtended-cone solid-angle sampling)');
    if (name.startsWith('disk_light_')) return once('disk-light', 'Disk area light');
    if (name.startsWith('point_light_')) return once('point-light', 'Point light');
    if (name.startsWith('mesh_light_')) return once('mesh-light', 'Mesh area light (area-CDF triangle sampling)');
    if (name === 'light_tree_importance') return once('light-bvh', 'Light BVH importance & traversal (Conty-Kulla)');

    // Camera & Environment
    if (name === 'camera_generateRay') return once('camera', 'Primary camera ray');
    if (name === 'environment_sample') return once('env-sample', 'Environment importance sampling');

    // Transport
    if (name === 'power_heuristic') return once('mis', 'Power-heuristic MIS weights');
    if (name === 'roulette') return once('rr', 'Russian roulette path termination');
    if (name === 'light_sample_direct') {
        const tag = doc?.directLighting === 'mis' ? 'NEE + MIS' : 'NEE';
        return once('nee', `Direct lighting (${tag})`);
    }
    if (name === 'light_sample_direct_medium') return once('nee-med', 'Direct lighting from medium scatter event');
    if (name === 'transport_trace') {
        if (doc?.shading) return once('trace', 'Shade the first visible surface');
        if (doc) {
            const dl = doc.directLighting === 'mis' ? ', MIS' : doc.directLighting === 'nee' ? ', NEE' : '';
            return once('trace', `Path trace loop (max ${doc.maxBounces} bounces${dl})`);
        }
        return once('trace', 'Path trace loop');
    }

    // Main
    if (name === 'main') return once('main', doc?.shading ? 'One ray through the pixel centre' : 'Per-pixel sample & progressive accumulation');

    return null;
}

/** Compute short inline phase comments for the main bounce loop inside `transport_trace`.
 *  Returns a map from statement index inside the `for (int bounce = ...)` body to comment text. */
export function transportLoopComments(fn: FnDefNode): Map<number, string> {
    const out = new Map<number, string>();
    if (fn.name !== 'transport_trace') return out;
    const loop = fn.body.find((s): s is Stmt & { kind: 'for' } => s.kind === 'for' && s.body.kind === 'block');
    if (!loop || loop.body.kind !== 'block') return out;
    const stmts = loop.body.stmts;

    const hasMediaStep = stmts.some((s) => {
        if (s.kind === 'block') return true;
        if (s.kind === 'var_stmt' && s.declarators.some((d) => d.name === 'med_mat')) return true;
        return false;
    });

    let step = 1;
    let markedIntersect = false;
    let markedEmit = false;
    let markedDirect = false;
    let markedBounce = false;

    for (let i = 0; i < stmts.length; i++) {
        const s = stmts[i];
        if (!markedIntersect && s.kind === 'var_stmt' && s.declarators[0]?.name === 'hit') {
            out.set(i, hasMediaStep ? `// ${step++}. Intersect scene & step through active medium` : `// ${step++}. Intersect scene`);
            markedIntersect = true;
            continue;
        }
        // A single emitting region (== id) or all interior regions (>= 0).
        const directEmitter = s.kind === 'if' && s.cond.kind === 'binary'
            && (s.cond.op === '==' || s.cond.op === '>=')
            && s.cond.left.kind === 'member' && s.cond.left.property === 'region_to';
        if (!markedEmit && (directEmitter || (s.kind === 'var_stmt' && s.declarators[0]?.name === 'mat_emit'))) {
            out.set(i, `// ${step++}. Score emitter hit & check bounce budget`);
            markedEmit = true;
            continue;
        }
        if (!markedDirect && s.kind === 'expr_stmt' && s.expr?.kind === 'call' && s.expr.callee === 'light_sample_direct') {
            out.set(i, `// ${step++}. Direct lighting (NEE)`);
            markedDirect = true;
            continue;
        }
        if (!markedBounce && s.kind === 'var_stmt' && s.declarators[0]?.name === 'bs') {
            out.set(i, `// ${step++}. Sample BSDF & advance ray`);
            markedBounce = true;
        }
    }
    return out;
}

/** True when `program` has a `transport_trace` loop we can annotate with step comments. */
export function hasTransportLoop(program: GlslProgram): boolean {
    return program.items.some((it) => it.kind === 'fn_def' && it.name === 'transport_trace');
}
