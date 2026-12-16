import type { MeshObject, Vec3 } from '../../src/compiler/types.js';

// Smooth, thin sheets with their own UVs. Keep all repeats of one material
// in one mesh so the tracer can use its triangle hierarchy.
type Surface = (u: number, v: number, petal: number) => Vec3;

export function petalMesh(material: string, count: number, nu: number, nv: number, surface: Surface): MeshObject {
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
    // Differentiate the continuous sheet in its own chart. This also gives
    // matching normals on either side of a periodic UV seam.
    function normal(u: number, v: number, petal: number): Vec3 {
        const h = 1e-5;
        const p = surface(u - h, v, petal), q = surface(u, v - h, petal);
        const [a, b, c] = surface(u + h, v, petal).map((x, k) => x - p[k]);
        const [d, e, f] = surface(u, v + h, petal).map((x, k) => x - q[k]);
        const x = b*f - c*e, y = c*d - a*f, z = a*e - b*d;
        const length = Math.hypot(x, y, z);
        return [x / length, y / length, z / length];
    }

    for (let k = 0; k < count; k++) {
        for (let j = 0; j <= nv; j++) {
            for (let i = 0; i <= nu; i++) {
                const u = i / nu, v = j / nv;
                const a = positions.length / 3, b = a + nu + 1;
                positions.push(...surface(u, v, k));
                normals.push(...normal(u, v, k));
                uvs.push(u, v);
                if (i < nu && j < nv) indices.push(a, a + 1, b, b, a + 1, b + 1);
            }
        }
    }

    return {
        kind: 'mesh', material, positions: new Float32Array(positions), normals: new Float32Array(normals),
        uvs: new Float32Array(uvs), indices: new Uint32Array(indices),
    };
}
