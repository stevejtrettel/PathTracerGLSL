// compiler/generate/features/intersection/meshes.ts
// Generated per-mesh wrappers and mesh_intersect / mesh_intersect_any aggregators.

import { emitChartMesh } from '../chartMesh.js';
import type { PlannedMesh } from '../../../plan/types.js';
import { isChartPlacement, isDrivenPlacement } from '../../../plan/types.js';
import { formatFloat } from '../../../../components/glsl-format.js';
import { MESH_TRAVERSALS } from '../../../../components/intersection/index.js';
import { emitMeshPlacement } from './placement.js';

export function generateMeshDispatch(
    meshes: PlannedMesh[],
    anyQuery: boolean,
    meshTraversal: string,
    ids: Map<number, string>,
    aggregateOver: PlannedMesh[],
    readsUv: (o: { materialId: number }) => boolean,
): string {
    const lines: string[] = [`// Generated mesh dispatch (ray-into-local; ${meshTraversal} engine)`];
    const engine = MESH_TRAVERSALS[meshTraversal];

    for (const m of meshes) {
        if (isChartPlacement(m.placement)) {
            lines.push(emitChartMesh(m, m.placement, engine, ids.get(m.index)!, readsUv(m), false));
            continue;
        }
        const pl = emitMeshPlacement(m.placement);
        const rdExpr = m.smooth && pl.rd !== 'ray.direction' ? 'mrd' : pl.rd;
        const nearest = engine.nearestCall(m.slot, { smooth: m.smooth, triCount: m.triCount, ro: pl.ro, rd: rdExpr });
        lines.push(`bool mesh_${ids.get(m.index)!}(Ray ray, inout Hit hit) {`);
        lines.push(...pl.setup.map((s) => `    ${s}`));
        if (m.smooth && pl.rd !== 'ray.direction') lines.push(`    vec3 mrd = ${pl.rd};`);
        lines.push(`    uvec3 bestTri; vec3 bestBary, gLocal;`);
        lines.push(`    if (${nearest}) {`);
        lines.push(`        hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);`);
        lines.push(`        hit.ng = normalize(${pl.nWorld('gLocal')});   // the triangle's plane normal`);
        if (m.smooth) {
            lines.push(`        vec3 nLocal = mesh_smooth_normal(u_data_normals, ${m.slot.vbase}u, bestTri, bestBary, ${rdExpr}, gLocal);`);
            lines.push(`        hit.frame = ambient_frame(hit.p, normalize(${pl.nWorld('nLocal')}));`);
        } else {
            lines.push(`        hit.frame = ambient_frame(hit.p, hit.ng);`);
        }
        lines.push(`        hit.eps = spawn_eps_fp(hit.p, hit.ng);   // a triangle test is fp-accurate`);
        lines.push(`        hit.region_owner = ${m.index};`);
        lines.push(`        hit.element = 0;   // per-triangle refs are a future tenant`);
        const size = isDrivenPlacement(m.placement) ? 's' : formatFloat(m.placement.scale);
        lines.push(`        hit.localP = ((${pl.ro}) + hit.t * (${rdExpr})) * ${size};`);
        lines.push(readsUv(m)
            ? `        hit.uv = mesh_interp_uv(u_data_uvs, ${m.slot.vbase}u, bestTri, bestBary);`
            : `        hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);`);
        lines.push(`        return true;`);
        lines.push(`    }`);
        lines.push(`    return false;`);
        lines.push(`}`);
        lines.push('');
    }

    if (aggregateOver.length > 0) {
        lines.push('bool mesh_intersect(Ray ray, inout Hit hit) {');
        lines.push('    bool found = false;');
        for (const m of aggregateOver) lines.push(`    if (mesh_${ids.get(m.index)!}(ray, hit)) found = true;`);
        lines.push('    return found;');
        lines.push('}');
    }

    if (anyQuery) {
        lines.push('');
        for (const m of meshes) {
            if (isChartPlacement(m.placement)) {
                lines.push(emitChartMesh(m, m.placement, engine, ids.get(m.index)!, readsUv(m), true));
                continue;
            }
            const pl = emitMeshPlacement(m.placement);
            const any = engine.anyCall(m.slot, { triCount: m.triCount, ro: pl.ro, rd: pl.rd });
            lines.push(`bool mesh_any_${ids.get(m.index)!}(Ray ray, float maxDist) {`);
            lines.push(...pl.setup.map((s) => `    ${s}`));
            lines.push(`    return ${any};`);
            lines.push(`}`);
        }
        if (aggregateOver.length > 0) {
            lines.push('bool mesh_intersect_any(Ray ray, float maxDist) {');
            for (const m of aggregateOver) lines.push(`    if (mesh_any_${ids.get(m.index)!}(ray, maxDist)) return true;`);
            lines.push('    return false;');
            lines.push('}');
        }
    }

    return lines.join('\n');
}
