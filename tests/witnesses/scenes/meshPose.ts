import { oneShot } from '../../../src/authoring/strategy.js';
import type { SceneSuiteEntry } from '../types.js';

// An isolated triangle makes the initial far clip the chart traversal bound.
// Tilt its normal about Y, then transport it down -Z. In the S³ left frame
// the transverse component rotates by +distance. The centre ray hits the pivot.
export function meshPose(type: 'hyperbolic' | 'spherical'): SceneSuiteEntry {
    const distance = 0.7, angle = 0.5;
    const spherical = type === 'spherical';
    const pose = `
vec3 pose_shade(Hit hit, Direction view) {
    return vec3(hit.t, ambient_dot(view, hit.ng, hit.p), hit.ng.x);
}`;
    return {
        scene: {
            id: spherical ? 's3-mesh-pose' : 'h3-mesh-pose',
            name: 'Transported triangle in ' + (spherical ? 'S³' : 'H³'),
            ambientSpace: { type },
            objects: [{
                kind: 'mesh', material: 'paint',
                positions: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
                indices: new Uint32Array([0, 1, 2]),
                transform: { position: [0, 0, -distance], rotation: { axis: [0, 1, 0], angle }, scale: 0.2 },
            }],
            materials: { paint: { model: 'lambert', albedo: [1, 1, 1] } },
            lights: [],
        },
        strategies: [oneShot({
            camera: { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -distance], fov: 0.001 },
            shading: 'pose', shaders: { pose }, background: [0, 0, 0],
        })],
        exercises: 'Trace an isolated tilted mesh with no nearer object bounding the ray.',
        expected: 'Distance, incidence cosine and the transported normal’s X component.',
        witness: {
            size: [8, 8], spp: 1,
            checks: [{
                kind: 'mean', picture: 'illustration', strategy: 0,
                value: [distance, Math.cos(angle), Math.sin(angle) * (spherical ? Math.cos(distance) : 1)],
                tol: 0.0001, label: 'Intrinsic placement and normal pullback',
            }],
        },
    };
}
