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

// The eye sees the disk at the pole. Both shadow rays point back past
// the eye. Only the longer one reaches the triangle at distance 0.65.
export function meshShadow(type: 'hyperbolic' | 'spherical'): SceneSuiteEntry {
    const id = type === 'hyperbolic' ? 'h3-mesh-shadow' : 's3-mesh-shadow';
    const strategies = ['near', 'far'].map((name, light) => oneShot({
        id: name,
        camera: { type: 'pinhole', position: [0, 0, 0.2], target: [0, 0, 0], fov: 0.0001 },
        shading: 'probe', background: [0, 0, 0],
        shaders: { probe: `
vec3 probe_shade(Hit hit, Direction view) {
    return vec3(hit.t, shadow_probe(hit) ? 1.0 : 0.0, 1.0);
}` },
        probes: { shadow: { type: 'hard', light } },
    }));
    return {
        scene: {
            id, name: 'Finite mesh shadows · ' + type, ambientSpace: { type },
            materials: { paint: { model: 'lambert', albedo: 1 } },
            objects: [
                { type: 'disk', material: 'paint', parameters: { normal: [0, 0, 1], radius: 0.2 } },
                {
                    kind: 'mesh', material: 'paint',
                    positions: new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]),
                    indices: new Uint32Array([0, 1, 2]),
                    transform: { position: [0, 0, 0.65], scale: { param: 'size', default: 0.1, min: 0.01 } },
                },
            ],
            lights: [
                { kind: 'point', position: [0, 0, 0.4], emission: 1 },
                { kind: 'point', position: [0, 0, 0.9], emission: 1 },
            ],
        },
        strategies,
        exercises: 'Move the shadow endpoint from before the mesh to beyond it.',
        expected: 'The receiver stays at distance 0.2 and only the far lamp is blocked.',
        witness: { size: [8, 8], spp: 1, checks: strategies.map(({ id }, strategy) => ({
            kind: 'mean', strategy, picture: 'illustration', label: id + ' lamp',
            value: [0.2, strategy, 1], tol: 0.0001,
        })) },
    };
}
