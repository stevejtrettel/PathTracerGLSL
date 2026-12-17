// compiler/generate/features/intersection/sceneTable.ts
// Scene table (fable-object-tables): record readers, leaf dispatch, and TLAS walk.

import type { RenderPlan, PlannedSceneTable } from '../../../plan/types.js';
import { primitive, structName } from '../../../../components/geometry/index.js';
import { ANALYTIC_RECORD_TEXELS, LEAF_ANALYTIC, LEAF_MESH, LEAF_BATCH, LEAF_SDF } from '../../../../components/intersection/index.js';
import { generateRecordReader, sdfTailTexel } from '../../records.js';
import { bvhWalkLines } from '../../../../components/accel/bvh/bvh.js';
import { coordinateFill, primitiveHitFill } from './placement.js';

function sdfLeafArm(k: { type: string; code: number }, chartUv: boolean, bound: string | null): string[] {
    const d = primitive(k.type);
    const sn = structName(d);
    const tail = sdfTailTexel(d);
    const far = bound ?? 'hit.t';
    const lp = 'lray.origin + t * lray.direction';
    const lines = [`        if (int(hdr.x) == ${k.code}) {`];
    lines.push(`            ${sn} shape = ${k.type}_from_record(u_data_records, rbase);`);
    lines.push(`            vec4 rq = texelFetch(u_data_records, data_texel1d(rbase + ${tail}u), 0);`);
    lines.push(`            vec4 rts = texelFetch(u_data_records, data_texel1d(rbase + ${tail + 1}u), 0);`);
    lines.push('            Ray lray = make_ray(placement_rigid(rq, rts, ray.origin), placement_dir(rq, ray.direction), ray.wl);');
    const call = `${k.type}_sdf_intersect(lray, shape, lt0, min(lt1, ${far}), t)`;
    if (bound !== null) {
        lines.push(`            if (${call} && t < ${far}) return true;`);
    } else {
        lines.push(`            if (${call} && t < hit.t) {`);
        lines.push(...primitiveHitFill('                ', {
            nWorld: `placement_normal(rq, ${k.type}_sdf_normal(${lp}, shape))`,
            region: 'int(hdr.y)',
            coordinates: coordinateFill(d, lp, 'shape', chartUv),
            eps: 'MARCH_CLEARANCE',
        }));
        lines.push('            }');
    }
    lines.push('        }');
    return lines;
}

export function generateSceneTable(
    table: PlannedSceneTable,
    plan: RenderPlan,
    ids: Map<number, string>,
    anyQuery: boolean,
    tabledSdfVolumeTypes: Set<string>,
): string {
    const lines: string[] = ['// Generated scene table (fable-object-tables)'];
    const S = table.slot;
    const STRIDE = ANALYTIC_RECORD_TEXELS;
    const chartTypes = new Set(plan.objects.filter(o => o.tabled && plan.program.materials.uvMaterialIds?.includes(o.materialId))
        .map(o => o.type));

    const readerTypes = [...new Set([...table.kinds.map((k) => k.type), ...table.sdfKinds.map((k) => k.type)])];
    for (const t of readerTypes) {
        lines.push(generateRecordReader(primitive(t)));
    }
    lines.push('');

    const sdfFieldKinds = table.sdfKinds.filter((k) => tabledSdfVolumeTypes.has(k.type));
    for (const k of sdfFieldKinds) {
        const d = primitive(k.type);
        const sn = structName(d);
        const tail = sdfTailTexel(d);
        lines.push(`float sdf_leaf_field_${k.type}(vec3 p, uint rbase) {`);
        lines.push(`    ${sn} shape = ${k.type}_from_record(u_data_records, rbase);`);
        lines.push(`    vec4 rq = texelFetch(u_data_records, data_texel1d(rbase + ${tail}u), 0);`);
        lines.push(`    vec4 rts = texelFetch(u_data_records, data_texel1d(rbase + ${tail + 1}u), 0);`);
        lines.push(`    return ${k.type}_sdf(placement_rigid(rq, rts, p), shape);`);
        lines.push('}');
    }
    if (sdfFieldKinds.length > 0) lines.push('');

    const tabledMeshes = plan.meshes.filter((m) => table.tabledMeshOrdinals.includes(m.ordinal));

    const emitLeafArms = (arms: Array<{ cond: string; body: string[] }>): string[] => {
        if (arms.length === 0) return [];
        if (arms.length === 1) return arms[0].body.map((l) => l.startsWith('    ') ? l.slice(4) : l);
        const out: string[] = [];
        arms.forEach((a, i) => {
            if (i === 0) out.push(`    if (${a.cond}) {`);
            else if (i === arms.length - 1) out.push('    } else {');
            else out.push(`    } else if (${a.cond}) {`);
            out.push(...a.body);
        });
        out.push('    }');
        return out;
    };

    const nearestArms: Array<{ cond: string; body: string[] }> = [];
    if (table.kinds.length > 0) {
        const body: string[] = [
            `        uint rbase = ${S.analyticBase}u + uint(ref) * ${STRIDE}u;`,
            '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
            '        float t;',
        ];
        for (const k of table.kinds) {
            const d = primitive(k.type);
            body.push(`        if (int(hdr.x) == ${k.code}) {`);
            body.push(`            ${structName(d)} shape = ${k.type}_from_record(u_data_records, rbase);`);
            body.push(`            if (${k.type}_intersect(ray, shape, t) && t < hit.t) {`);
            body.push(...primitiveHitFill('                ', {
                nWorld: `${k.type}_normal(hit.p, shape)`,
                region: 'int(hdr.y)',
                coordinates: coordinateFill(d, 'hit.p', 'shape', chartTypes.has(k.type)),
                eps: 'spawn_eps_fp(hit.p, hit.ng)',
            }));
            body.push('            }');
            body.push('        }');
        }
        nearestArms.push({ cond: `lk == ${LEAF_ANALYTIC}`, body });
    }
    if (tabledMeshes.length > 0) {
        nearestArms.push({
            cond: `lk == ${LEAF_MESH}`,
            body: tabledMeshes.map((m) => `        if (ref == ${m.ordinal}) { if (mesh_${ids.get(m.index)!}(ray, hit)) found = true; }`),
        });
    }
    if (table.sdfKinds.length > 0) {
        const body: string[] = [
            `        uint rbase = ${S.analyticBase}u + (${table.analyticCount}u + uint(ref)) * ${STRIDE}u;`,
            '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
            '        float t;',
        ];
        for (const k of table.sdfKinds) body.push(...sdfLeafArm(k, chartTypes.has(k.type), null));
        nearestArms.push({ cond: `lk == ${LEAF_SDF}`, body });
    }
    if (plan.instanceBatches.length > 0) {
        nearestArms.push({
            cond: `lk == ${LEAF_BATCH}`,
            body: plan.instanceBatches.map((b) => `        if (ref == ${b.ordinal}) { if (instance_${ids.get(b.index)!}(ray, hit)) found = true; }`),
        });
    }

    lines.push('bool scene_table_leaf(uint li, Ray ray, float lt0, float lt1, inout Hit hit) {');
    lines.push(`    vec4 L = texelFetch(u_data_records, data_texel1d(${S.leafListBase}u + li), 0);`);
    if (nearestArms.length > 1) lines.push('    int lk = int(L.x); int ref = int(L.y);');
    else lines.push('    int ref = int(L.y);');
    lines.push('    bool found = false;');
    lines.push(...emitLeafArms(nearestArms));
    lines.push('    return found;');
    lines.push('}');
    lines.push('');

    lines.push('bool scene_table_intersect(Ray ray, inout Hit hit) {');
    lines.push('    bool found = false;');
    lines.push(...bvhWalkLines(S.tlasBase, 'hit.t', [
        'for (int j = 0; j < cnt; j++) { if (scene_table_leaf(uint(off + j), ray, lt0, lt1, hit)) found = true; }',
    ], /*range*/ true));
    lines.push('    return found;');
    lines.push('}');

    if (anyQuery) {
        const anyArms: Array<{ cond: string; body: string[] }> = [];
        if (table.kinds.length > 0) {
            const body: string[] = [
                `        uint rbase = ${S.analyticBase}u + uint(ref) * ${STRIDE}u;`,
                '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
                '        float t;',
            ];
            for (const k of table.kinds) {
                const d = primitive(k.type);
                body.push(`        if (int(hdr.x) == ${k.code}) { ${structName(d)} shape = ${k.type}_from_record(u_data_records, rbase); if (${k.type}_intersect(ray, shape, t) && t < maxDist) return true; }`);
            }
            anyArms.push({ cond: `lk == ${LEAF_ANALYTIC}`, body });
        }
        if (tabledMeshes.length > 0) {
            anyArms.push({
                cond: `lk == ${LEAF_MESH}`,
                body: tabledMeshes.map((m) => `        if (ref == ${m.ordinal}) { if (mesh_any_${ids.get(m.index)!}(ray, maxDist)) return true; }`),
            });
        }
        if (table.sdfKinds.length > 0) {
            const body: string[] = [
                `        uint rbase = ${S.analyticBase}u + (${table.analyticCount}u + uint(ref)) * ${STRIDE}u;`,
                '        vec4 hdr = texelFetch(u_data_records, data_texel1d(rbase), 0);',
                '        float t;',
            ];
            for (const k of table.sdfKinds) body.push(...sdfLeafArm(k, chartTypes.has(k.type), 'maxDist'));
            anyArms.push({ cond: `lk == ${LEAF_SDF}`, body });
        }
        if (plan.instanceBatches.length > 0) {
            anyArms.push({
                cond: `lk == ${LEAF_BATCH}`,
                body: plan.instanceBatches.map((b) => `        if (ref == ${b.ordinal}) { if (instance_any_${ids.get(b.index)!}(ray, maxDist)) return true; }`),
            });
        }
        lines.push('');
        lines.push('bool scene_table_leaf_any(uint li, Ray ray, float lt0, float lt1, float maxDist) {');
        lines.push(`    vec4 L = texelFetch(u_data_records, data_texel1d(${S.leafListBase}u + li), 0);`);
        if (anyArms.length > 1) lines.push('    int lk = int(L.x); int ref = int(L.y);');
        else lines.push('    int ref = int(L.y);');
        lines.push(...emitLeafArms(anyArms));
        lines.push('    return false;');
        lines.push('}');
        lines.push('');
        lines.push('bool scene_table_intersect_any(Ray ray, float maxDist) {');
        lines.push(...bvhWalkLines(S.tlasBase, 'maxDist', [
            'for (int j = 0; j < cnt; j++) { if (scene_table_leaf_any(uint(off + j), ray, lt0, lt1, maxDist)) return true; }',
        ], /*range*/ true));
        lines.push('    return false;');
        lines.push('}');
    }

    return lines.join('\n');
}
