import { oneShot, pathTrace } from '../../../src/authoring/strategy.js';
import type { SceneSuiteEntry } from '../types.js';

// The disk is inside the capsule's bounding ball but outside the capsule.
// Outward travel leaves the ball at 0.085, then hits the capsule at 2π−0.24.
// Only the long connection to each point lamp is above the disk's horizon.
export const capsuleReturn: SceneSuiteEntry = {
    scene: {
        id: 's3-capsule-return', name: 'Returning ray through a bounding ball',
        ambientSpace: { type: 'spherical' },
        objects: [
            { type: 'capsule', material: 'black', parameters: { radius: 0.09, halfHeight: 0.145 } },
            { type: 'disk', material: 'white', parameters: { center: [0, 0, 0.15], normal: [0, 0, 1], radius: 0.05 } },
        ],
        materials: { white: { model: 'lambert', albedo: 1 }, black: { model: 'lambert', albedo: 0 } },
        lights: [6, 6.1].map((travel, i) => {
            const power = Math.PI * Math.sin(travel) ** 2;
            return {
                kind: 'point', position: [0, 0, 0.15 + travel - 2 * Math.PI],
                emission: i === 0 ? [power, 0, 0] : [0, power, 0],
            };
        }),
    },
    strategies: [
        oneShot({
            id: 'outward', camera: { type: 'pinhole', position: [0, 0, 0.16], target: [0, 0, 1], fov: 0.0001 },
            shading: 'range', background: [0, 0, 0],
            shaders: { range: 'vec3 range_shade(Hit hit, Direction view) { return vec3(hit.t); }' },
        }),
        pathTrace({
            id: 'shadow', camera: { type: 'pinhole', position: [0, 0, 0.2], target: [0, 0, 0], fov: 0.0001 },
            maxBounces: 1, estimator: { directLighting: 'nee', lightSelection: 'uniform', russianRoulette: null },
        }),
    ],
    exercises: 'Trace outward from just ahead of the receiver, then illuminate it across the return arc.',
    expected: 'The camera finds the capsule on return. Only the red lamp reaches the receiver.',
    witness: {
        size: [32, 32], spp: 128,
        checks: [
            { kind: 'mean', strategy: 0, picture: 'illustration', value: 2 * Math.PI - 0.25,
                tol: 0.0005, label: 'Nearest surface on re-entry' },
            { kind: 'mean', strategy: 1, value: [1, 0, 0], tol: 0.025, label: 'Visible at 6, blocked at 6.1' },
        ],
    },
};
