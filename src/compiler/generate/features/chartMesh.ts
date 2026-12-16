import { frameExpressions } from './intrinsicFrame.js';
import { formatFloat, formatMat3 } from '../../../components/glsl-format.js';
import type { MeshTraversalDescriptor } from '../../../components/intersection/index.js';
import hyperbolic from '../../../components/intersection/mesh/hyperbolic.glsl?raw';
import spherical from '../../../components/intersection/mesh/spherical.glsl?raw';
import type { ChartPlacement, PlannedMesh } from '../../plan/types.js';

// Each chart declares how many forward visits its ray map can produce.
const charts: Record<string, { source: string; visits: number }> = {
    hyperbolic: { source: hyperbolic, visits: 1 },
    spherical: { source: spherical, visits: 2 },
};

export function chartMeshSource(ambient: string): string {
    return charts[ambient].source;
}

// Traverse the existing local BLAS in increasing arc order. Both nearest
// and shadow queries must clip in chart units before testing triangles.
export function emitChartMesh(m: PlannedMesh, placement: ChartPlacement, engine: MeshTraversalDescriptor,
    id: string, chartUv: boolean, any: boolean): string {
    const { frame, scale } = placement;
    const { axes } = frame;
    const { center, basis: rotation, scale: size } = frameExpressions(frame);
    const basis = axes.flat();
    const identity = !frame.live && basis.every((v, i) => v === (i % 4 === 0 ? 1 : 0));
    // B maps local axes into the chart. Its inverse is the transpose.
    // Only the ray uses 1/scale. The normal pullback takes the rotated covector.
    const inverse = basis.map((_, i) => axes[i % 3][Math.floor(i / 3)] / scale);
    const local = (v: string) => frame.live
        ? `transpose(${rotation}) * ${v}` + (size ? ` / ${size}` : scale === 1 ? '' : ` * ${formatFloat(1 / scale)}`)
        : identity
        ? (scale === 1 ? v : `${formatFloat(1 / scale)} * ${v}`)
        : `${formatMat3(inverse)} * ${v}`;
    const normal = (n: string) => `mesh_chart_normal(c, hit.p, z, ${identity ? n : rotation + ' * ' + n})`;
    const args = { triCount: m.triCount, smooth: m.smooth, ro: 'localO', rd: 'localD', bound: 's' };
    // Pad in chart units after scaling. A tangent ray can round outside
    // the vertex bound when the chart map and the inverse frame use floats.
    const chartPadding = 0.001;
    const radius = size
        ? `${formatFloat(placement.radius)} * ${size} + ${formatFloat(chartPadding)}`
        : formatFloat(placement.radius + chartPadding);
    const limit = any ? 'maxDist' : 'hit.t';
    const fill = any ? `if (${engine.anyCall(m.slot, args)}) return true;` : `uvec3 bestTri; vec3 bestBary, gLocal;
        if (!${engine.nearestCall(m.slot, args)}) continue;
        vec3 z = ro + s * rd;
        float t = mesh_arc_length(clockData, s, z);
        if (t <= 0.0 || t >= hit.t) continue;
        hit.t = t;
        hit.p = ambient_geodesic(ray.origin, ray.direction, t);
        hit.localP = ambient_log(intrinsic_local(hit.p, c, ${rotation}));
        hit.eps = spawn_eps_fp(hit.p);
        hit.ng = ${normal('gLocal')};
        ${m.smooth ? `vec3 n = mesh_smooth_normal(u_data_normals, ${m.slot.vbase}u, bestTri, bestBary, localD, gLocal);
        hit.frame = ambient_frame(hit.p, ${normal('n')});` : 'hit.frame = ambient_frame(hit.p, hit.ng);'}
        hit.region_owner = ${m.index};
        hit.element = 0;
        hit.uv = ${chartUv ? `mesh_interp_uv(u_data_uvs, ${m.slot.vbase}u, bestTri, bestBary)` : 'hit.p.xz * UV_PLANAR_SCALE'};
        return true;`;
    return `bool mesh_${any ? 'any_' : ''}${id}(Ray ray, ${any ? 'float maxDist' : 'inout Hit hit'}) {
    Point c = ${center};
    for (int arc = 0; arc < ${charts[frame.ambient].visits}; arc++) {
        vec3 ro, rd; float s; vec2 clockData;
        if (!mesh_chart_ray(ray, c, ${radius}, ${limit}, arc, ro, rd, s, clockData)) continue;
        vec3 localO = ${local('ro')};
        vec3 localD = ${local('rd')};
        ${fill}
    }
    return false;
}`;
}
