// compiler/generate/features/intersection/instancing.ts
// Generated instanced-batch ray dispatch and containment helpers.

import type { PlannedInstanceBatch } from '../../../plan/types.js';
import { primitive, structName, emitCtor, emitSignedDistance } from '../../../../components/geometry/index.js';
import { INSTANCE_ACCELS } from '../../../../components/intersection/index.js';
import { bvhPointWalkLines } from '../../../../components/accel/bvh/bvh.js';
import { coordinateFill, primitiveHitFill } from './placement.js';

/** Params-tier ctor from one record texel: schema rows in order mapped onto texel components. */
function paramsCtorFromTexel(d: ReturnType<typeof primitive>, recVar: string): string {
    const comps = 'xyzw';
    let off = 0;
    const args = d.params.map((p) => {
        const w = p.shape === 'vec3' ? 3 : 1;
        const swizzle = comps.slice(off, off + w);
        off += w;
        return `${recVar}.${swizzle}`;
    });
    return `${structName(d)}(${args.join(', ')})`;
}

/** Per-placement leaf body for placement index `i` (relative indent 0 = leaf scope). */
function instanceLeafItem(
    b: PlannedInstanceBatch,
    forAny: boolean,
    chartUv: boolean,
    pbOverride?: number,
): string[] {
    const pb = pbOverride ?? b.slot.placementsBase;
    if (b.prototype.backend === 'primitive' && b.prototype.record === 'params') {
        const d = primitive(b.prototype.shapeType);
        const read = [
            `vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${pb} + i)), 0);`,
            `${structName(d)} shape = ${paramsCtorFromTexel(d, 'rec')};`,
            'float t;',
        ];
        if (forAny) return [...read,
            `if (${b.prototype.shapeType}_intersect(ray, shape, t) && t < maxDist) return true;`];
        return [...read,
            `if (${b.prototype.shapeType}_intersect(ray, shape, t) && t < hit.t) {`,
            ...primitiveHitFill('    ', {
                nWorld: `${b.prototype.shapeType}_normal(hit.p, shape)`,
                region: b.index,
                element: 'i',
                coordinates: coordinateFill(d, 'hit.p', 'shape', chartUv),
                eps: 'spawn_eps_fp(hit.p, hit.ng)',
            }),
            '}'];
    }
    const read = [
        `vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i)), 0);`,
        `vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i + 1)), 0);`,
        `float s = placement_scale(ts);`,
    ];
    if (b.prototype.backend === 'mesh') {
        const g = b.prototype.geometrySlot;
        const conj = [
            'vec3 ro = placement_rigid(q, ts, ray.origin) / s;',
            'vec3 rd = placement_dir(q, ray.direction) / s;',
        ];
        if (forAny) return [...read, ...conj,
            `if (mesh_any_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, ro, rd, maxDist)) return true;`];
        return [...read, ...conj,
            'uvec3 bestTri; vec3 bestBary, gLocal;',
            `if (mesh_nearest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, ro, rd, hit.t, bestTri, bestBary, gLocal)) {`,
            '    found = true;',
            '    hit.element = i;   // the leaf-order placement index (attribute rows read it)',
            '    hit.p = ambient_geodesic(ray.origin, ray.direction, hit.t);',
            '    hit.ng = normalize(placement_normal(q, gLocal));   // the triangle\'s plane normal',
            ...(b.prototype.smooth
                ? [
                    `    vec3 nLocal = mesh_smooth_normal(u_data_normals, ${g.vbase}u, bestTri, bestBary, rd, gLocal);`,
                    '    hit.frame = ambient_frame(hit.p, normalize(placement_normal(q, nLocal)));',
                ]
                : ['    hit.frame = ambient_frame(hit.p, hit.ng);']),
            '    hit.eps = spawn_eps_fp(hit.p, hit.ng);   // a triangle test is fp-accurate',
            `    hit.region_owner = ${b.index};`,
            '    hit.localP = (ro + hit.t * rd) * s;',
            chartUv
                ? `    hit.uv = mesh_interp_uv(u_data_uvs, ${g.vbase}u, bestTri, bestBary);`
                : '    hit.uv = vec2(hit.p.x * UV_PLANAR_SCALE, hit.p.z * UV_PLANAR_SCALE);',
            '}'];
    }
    const d = primitive(b.prototype.shapeType);
    const marched = b.prototype.intersect === 'march';
    const conj = [
        'vec3 ro = placement_rigid(q, ts, ray.origin);',
        'vec3 rd = placement_dir(q, ray.direction);   // unit — <type>_intersect assumes it',
        'Ray lray = make_ray(ro, rd, ray.wl);',
        `${structName(d)} shape = ${emitCtor(d, b.prototype.parameters, 's')};`,
        'float t;',
    ];
    const mb = d.marchBound;
    const boundOpen = marched && mb !== undefined && mb !== 'unbounded'
        ? [`float b0, b1;`, `if (!${mb === 'self' ? d.type : mb.type}_interval(lray, ${mb === 'self' ? 'shape' : emitCtor(primitive(mb.type), mb.values(b.prototype.parameters), 's')}, b0, b1)) continue;`]
        : marched ? ['float b0 = 0.0, b1 = 1.0e20;'] : [];
    const test = (far: string): string => marched
        ? `${d.type}_sdf_intersect(lray, shape, b0, min(b1, ${far}), t)`
        : `${d.type}_intersect(lray, shape, t)`;
    const normal = marched
        ? `${d.type}_sdf_normal(lray.origin + t * lray.direction, shape)`
        : `${d.type}_normal(lray.origin + t * lray.direction, shape)`;
    if (forAny) return [...read, ...conj, ...boundOpen,
        `if (${test('maxDist')} && t < maxDist) return true;`];
    return [...read, ...conj, ...boundOpen,
        `if (${test('hit.t')} && t < hit.t) {`,
        ...primitiveHitFill('    ', {
            nWorld: `placement_normal(q, ${normal})`,
            region: b.index,
            element: 'i',
            coordinates: coordinateFill(d, 'lray.origin + t * lray.direction', 'shape', chartUv),
            eps: marched ? 'MARCH_CLEARANCE' : 'spawn_eps_fp(hit.p, hit.ng)',
        }),
        '}'];
}

export function generateInstanceDispatch(
    batches: PlannedInstanceBatch[],
    anyQuery: boolean,
    instanceAccel: string,
    ids: Map<number, string>,
    emitAggregator: boolean,
    readsUv: (o: { materialId: number }) => boolean,
): string {
    const lines: string[] = [`// Generated instance dispatch (${instanceAccel} — impl-plan-tlas)`];
    const accel = INSTANCE_ACCELS[instanceAccel];

    const pbOf = (b: PlannedInstanceBatch): number | undefined =>
        instanceAccel === 'cwbvh' ? b.slot.cwbvhRecordsBase : undefined;
    for (const b of batches) {
        lines.push(`bool instance_${ids.get(b.index)!}(Ray ray, inout Hit hit) {`);
        lines.push('    bool found = false;');
        lines.push(...accel.walk(b.slot, b.instanceCount, 'hit.t', instanceLeafItem(b, false, readsUv(b), pbOf(b))));
        lines.push('    return found;');
        lines.push('}');
        lines.push('');
    }

    if (emitAggregator) {
        lines.push('bool instanced_intersect(Ray ray, inout Hit hit) {');
        lines.push('    bool found = false;');
        for (const b of batches) lines.push(`    if (instance_${ids.get(b.index)!}(ray, hit)) found = true;`);
        lines.push('    return found;');
        lines.push('}');
    }

    if (anyQuery) {
        lines.push('');
        for (const b of batches) {
            lines.push(`bool instance_any_${ids.get(b.index)!}(Ray ray, float maxDist) {`);
            lines.push(...accel.walk(b.slot, b.instanceCount, 'maxDist', instanceLeafItem(b, true, readsUv(b), pbOf(b))));
            lines.push('    return false;');
            lines.push('}');
        }
        if (emitAggregator) {
            lines.push('bool instanced_intersect_any(Ray ray, float maxDist) {');
            for (const b of batches) lines.push(`    if (instance_any_${ids.get(b.index)!}(ray, maxDist)) return true;`);
            lines.push('    return false;');
            lines.push('}');
        }
    }

    return lines.join('\n');
}

/** Containment block for one interior-claiming batch (mirrors instanceLeafItem layout & conjugation). */
export function instanceContainmentItem(b: PlannedInstanceBatch, accel: string): string[] {
    const pb = b.slot.placementsBase;
    const item: string[] = [];
    if (b.prototype.backend === 'primitive' && b.prototype.record === 'params') {
        const d = primitive(b.prototype.shapeType);
        item.push(
            `vec4 rec = texelFetch(u_data_records, data_texel1d(uint(${pb} + i)), 0);`,
            `${structName(d)} shape = ${paramsCtorFromTexel(d, 'rec')};`,
            `float ds = ${b.prototype.shapeType}_sdf(p, shape);`,
        );
    } else if (b.prototype.backend === 'mesh') {
        const g = b.prototype.geometrySlot;
        item.push(
            `vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i)), 0);`,
            `vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i + 1)), 0);`,
            'float s = placement_scale(ts);',
            'vec3 lp = placement_rigid(q, ts, p) / s;   // mesh data is UNSCALED (§5.2)',
            'float ds = 1.0e20;',
            `if (mesh_inside_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, lp)) {`,
            `    ds = -s * mesh_closest_bvh(u_data_vertices, u_data_indices, u_data_nodes, ${g.vbase}u, ${g.tbase}u, ${g.nbase}u, lp);`,
            '}',
        );
    } else {
        const d = primitive(b.prototype.shapeType);
        item.push(
            `vec4 q  = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i)), 0);`,
            `vec4 ts = texelFetch(u_data_records, data_texel1d(uint(${pb} + 2 * i + 1)), 0);`,
            'float s = placement_scale(ts);',
            'vec3 lp = placement_rigid(q, ts, p);',
            `float ds = ${emitSignedDistance(d, b.prototype.parameters, { point: 'lp', scale: 's' })};`,
        );
    }
    item.push(`if (ds < 0.0 && ds > best) { best = ds; region = ${b.index}; }`);

    if (accel === 'linear') {
        return [
            `for (int i = 0; i < ${b.instanceCount}; i++) {`,
            ...item.map((l) => `    ${l}`),
            '}',
        ];
    }
    return bvhPointWalkLines(b.slot.tlasBase, [
        'for (int j = 0; j < cnt; j++) {',
        '    int i = off + j;',
        ...item.map((l) => `    ${l}`),
        '}',
    ]).map((l) => l.replace(/^ {4}/, ''));
}
