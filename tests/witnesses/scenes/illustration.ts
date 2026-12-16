import { oneShot } from '../../../src/authoring/strategy.js';
import type { Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

const blue: Vec3 = [0.2, 0.4, 0.8];
const red: Vec3 = [1, 0, 0];
const green: Vec3 = [0, 1, 0];
const from = (id: string, position: Vec3, target: Vec3, shading = 'flat', maxCrossings = 2) => oneShot({
    id, camera: { type: 'orthographic', position, target, scale: 0.002 }, shading,
    probes: { shadow: { type: 'hard', light: 0 }, reflection: { type: 'firstHit', shading: 'flat' } },
    interfaces: { dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings } },
});

export const illustrationWitness: SceneSuiteEntry = {
    scene: {
        id: 'illustration-rays', name: 'Illustration rays through a glass sphere',
        ambientSpace: { type: 'euclidean' },
        objects: [
            { type: 'sphere', material: 'glass', parameters: { center: [0, 0, 0], radius: 1 } },
            { type: 'halfspace', material: 'wall', parameters: { normal: [0, 0, 1], offset: 2 } },
            // At x = 0.5, i = asin(1/2), t = asin(1/3). The ray exits the sphere at
            // (sin(2t-i), 0, -cos(2t-i)), tilted 2(i-t) towards -x.
            { type: 'sphere', material: 'green', parameters: { center: [-0.11875, 0, -1.7], radius: 0.04 } },
            // Starting inside at z = 0.8, the +x ray hits (0.6, 0, 0.8) and reflects
            // along (0.28, 0, -0.96). The red target is half a unit along that ray.
            { type: 'sphere', material: 'red', parameters: { center: [0.74, 0, 0.32], radius: 0.06 } },
            { type: 'sphere', material: 'red', parameters: { center: [2, 0, -1.55], radius: 0.1 } },
        ],
        materials: {
            glass: { model: 'dielectric', ior: 1.5 },
            wall: { model: 'lambert', albedo: blue },
            red: { model: 'lambert', albedo: red },
            green: { model: 'lambert', albedo: green },
        },
        lights: [{ kind: 'point', position: [0, 0, 6], emission: 1 }],
    },
    strategies: [
        from('shadow', [0, 0, 4], [0, 0, -2], 'ink'),
        from('lit', [3, 0, 4], [3, 0, -2], 'ink'),
        from('refract', [0.5, 0, 4], [0.5, 0, -2]),
        from('tir', [0, 0, 0.8], [1, 0, 0.8]),
        from('budget', [0, 0, 4], [0, 0, -2], 'flat', 1),
        from('reflect', [-4, 0, -1.1], [0, 0, -2], 'ink'),
    ],
    exercises: 'Narrow orthographic views isolate visibility, refraction, total internal reflection and a reflected colour sample.',
    expected: 'A shadowed blue wall, a lit blue wall, green through the sphere, red from inside, white at the crossing limit and red reflected in blue.',
    witness: {
        size: [8, 8], spp: 1,
        checks: [
            { kind: 'mean', picture: 'illustration', strategy: 0, value: [0.07, 0.14, 0.28], tol: 1e-5, label: 'Opaque shadow after two crossings' },
            { kind: 'mean', picture: 'illustration', strategy: 1, value: blue, tol: 1e-5, label: 'Unobstructed light' },
            { kind: 'mean', picture: 'illustration', strategy: 2, value: green, tol: 1e-5, label: 'Snell entry and exit' },
            { kind: 'mean', picture: 'illustration', strategy: 3, value: red, tol: 1e-5, label: 'Total internal reflection' },
            { kind: 'mean', picture: 'illustration', strategy: 4, value: 1, tol: 1e-5, label: 'Crossing limit returns paper colour' },
            // 80% of (shadow * grazing band * wall) + 20% of the red target.
            { kind: 'mean', picture: 'illustration', strategy: 5, value: [0.2224, 0.0448, 0.0896], tol: 1e-5, label: 'Grazing first-hit reflection' },
        ],
    },
};
