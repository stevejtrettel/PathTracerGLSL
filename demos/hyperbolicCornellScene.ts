import { fromHyperboloid } from '../src/components/ambient/hyperbolic/hyperbolic.js';
import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, PrimitiveObject, RenderStrategy, SceneDescription, Vec3 } from '../src/compiler/types.js';

// In the Klein ball the five planes form an open box with faces at ±tanh(h).
// The rear vertices lie inside the ball since 3 tanh²(h) < 1.
const h = 0.59;
function wall(normal: Vec3, material = 'chalk'): PrimitiveObject {
    return { type: 'plane', parameters: { normal, offset: h }, material };
}

// Start at signed distance r from the equatorial plane, then boost both
// plane and centre down by h. This keeps each ball tangent to the floor.
function ball(x: number, z: number, radius: number, material: string): PrimitiveObject {
    const s = Math.sinh(radius);
    const y = s * Math.cosh(h) - Math.hypot(1, x, z, s) * Math.sinh(h);
    return { type: 'sphere', parameters: { center: fromHyperboloid([x, y, z]), radius }, material };
}

export const cornellH3: SceneDescription = {
    id: 'h3-cornell', name: 'Cornell box in H³',
    ambientSpace: { type: 'hyperbolic' },
    objects: [
        wall([1, 0, 0], 'red'), wall([-1, 0, 0], 'green'),
        wall([0, 1, 0]), wall([0, -1, 0]), wall([0, 0, 1]),
        ball(-0.29, -0.13, 0.275, 'silver'), ball(0.265, 0.16, 0.235, 'glass'),
    ],
    materials: {
        chalk: { model: 'lambert', albedo: [0.77, 0.75, 0.695] },
        red: { model: 'lambert', albedo: [0.78, 0.052, 0.031] },
        green: { model: 'lambert', albedo: [0.037, 0.54, 0.24] },
        silver: { model: 'mirror', f0: [0.95, 0.96, 0.98] },
        glass: { model: 'dielectric', ior: 1.51 },
    },
    lights: [{ kind: 'sphere', position: fromHyperboloid([0, Math.sinh(0.407), -0.04]), radius: 0.166, emission: [9.6, 9.3, 8.7] }],
};

const camera: CameraDescription = {
    type: 'pinhole', position: [0, 0, 1.09], target: [0, 0, 0], fov: 1.18,
};
export const cornellH3Strategies: RenderStrategy[] = [
    pathTrace({ id: 'mis', camera, maxBounces: 10, estimator: { directLighting: 'mis' } }),
    pathTrace({ id: 'nee', camera, maxBounces: 10 }),
    pathTrace({ id: 'bsdf', camera, maxBounces: 10, estimator: { directLighting: 'none' } }),
    oneShot({ id: 'normal', camera, shading: 'normal' }),
];
