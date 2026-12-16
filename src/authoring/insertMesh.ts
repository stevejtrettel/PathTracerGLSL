import { meshExtent } from '../components/intersection/mesh/mesh.js';
import type { MeshObject, Vec3 } from '../compiler/types.js';

/** Fit the farthest vertex to the requested intrinsic radius about the
 * bounding-box centre. Replaces the source placement. The planner converts
 * this same recipe into the local chart of the selected space. */
export function insertMesh(mesh: MeshObject, position: Vec3, radius: number): MeshObject {
    if (!(radius > 0 && Number.isFinite(radius))) throw new Error('insertMesh requires a positive finite radius');
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    mesh.positions.forEach((x, i) => {
        min[i % 3] = Math.min(min[i % 3], x);
        max[i % 3] = Math.max(max[i % 3], x);
    });
    const center = min.map((x, i) => (x + max[i]) / 2);
    const positions = mesh.positions.map((x, i) => x - center[i % 3]);
    const extent = meshExtent(positions);
    if (!(extent > 0 && Number.isFinite(extent))) throw new Error('insertMesh requires finite vertices with nonzero extent');
    return { ...mesh, positions, transform: { position, scale: radius / extent } };
}
