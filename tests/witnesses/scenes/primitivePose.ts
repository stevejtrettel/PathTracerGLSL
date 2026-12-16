import { oneShot } from '../../../src/authoring/strategy.js';
import type { SceneSuiteEntry } from '../types.js';

// The ray through the pivot makes angle a with the slab normal. At distance
// u before the pivot, signed distance to the midplane is asin_K(cos(a) sin_K(u)).
// Differentiate along the ray to get the incidence cosine at the front face.
export function primitivePose(type: 'hyperbolic' | 'spherical'): SceneSuiteEntry {
    const spherical = type === 'spherical';
    const [sin, cos, asin] = spherical ? [Math.sin, Math.cos, Math.asin] : [Math.sinh, Math.cosh, Math.asinh];
    const distance = 0.7, angle = 0.52, width = 0.12;
    const u = asin(sin(width) / Math.cos(angle));
    const incidence = Math.cos(angle) * cos(u) / cos(width);
    const pose = `
vec3 pose_shade(Hit hit, Direction view) {
    return vec3(hit.t, ambient_dot(view, hit.ng, hit.p), length(hit.ng));
}`;
    return {
        scene: {
            id: spherical ? 's3-slab-pose' : 'h3-slab-pose',
            name: 'Tilted slab in ' + (spherical ? 'S³' : 'H³'),
            ambientSpace: { type },
            objects: [{
                type: 'slab', parameters: { halfWidth: width / 2 }, material: 'paint',
                transform: {
                    position: [0, 0, -distance], scale: 2,
                    rotation: { axis: [1, 0, 0], angle: Math.PI / 2 - angle },
                },
            }],
            materials: { paint: { model: 'lambert', albedo: [1, 1, 1] } },
            lights: [],
        },
        strategies: [oneShot({
            camera: { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -distance], fov: 0.001 },
            shading: 'pose', shaders: { pose }, background: [0, 0, 0],
        })],
        exercises: 'Resize a slab locally, then rotate and translate its frame.',
        expected: 'Travel distance, incidence cosine and unit normal length.',
        witness: {
            size: [8, 8], spp: 1,
            checks: [{
                kind: 'mean', picture: 'illustration', strategy: 0,
                value: [distance - u, incidence, 1], tol: 0.002, label: 'Tilted slab distance and normal',
            }],
        },
    };
}
