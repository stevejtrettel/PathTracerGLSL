import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, PrimitiveObject, RenderStrategy, SceneDescription, Vec3 } from '../src/compiler/types.js';

const camera: CameraDescription = { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 1.34 };

function ball(center: Vec3, radius: number, material: string): PrimitiveObject {
    return { type: 'sphere', parameters: { center, radius }, material };
}

// Each lamp is BEHIND the eye. Its long-arc image appears in front, with
// the directions reversed. An ordinary ray can reach it after passing -1.
const lamps: PrimitiveObject[] = [];
for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    lamps.push(ball([0.58 * Math.cos(a), 0.58 * Math.sin(a), 1.02], i === 2 ? 0.125 : 0.092,
        ['amber', 'ice', 'coral'][i % 3]));
}
export const sphericalReturn: SceneDescription = {
    id: 's3-return', name: 'Repeated reflections in one mirror',
    ambientSpace: { type: 'spherical' },
    objects: [ball([0, 0, -0.98], 0.26, 'silver'), ...lamps],
    materials: {
        silver: { model: 'mirror', f0: [0.93, 0.95, 0.99] },
        amber: { model: 'emitter', emission: [6, 2.1, 0.24] },
        ice: { model: 'emitter', emission: [0.15, 3.6, 6] },
        coral: { model: 'emitter', emission: [5, 0.28, 0.65] },
    },
    lights: [],
};
export const sphericalViews: RenderStrategy[] = [
    pathTrace({ camera, maxBounces: 8, estimator: { directLighting: 'none' } }),
    oneShot({ id: 'normal', camera, shading: 'normal', background: [0.01, 0.015, 0.035] }),
    pathTrace({ id: 'reverse', camera: { ...camera, target: [0, 0, 1] }, maxBounces: 8, estimator: { directLighting: 'none' } }),
];

// Each wall is a complete great 2-sphere. Their positive hemispheres
// enclose the room. The eye sits at the pole looking down the -z axis.
function wall(normal: Vec3, offset: number, material = 'chalk'): PrimitiveObject {
    return { type: 'plane', parameters: { normal, offset }, material };
}
const h = 0.68;
function resting(x: number, z: number, r: number, material: string): PrimitiveObject {
    // Start on the parallel at height r, rotate it and the equator down by h.
    const y = Math.sin(r), w = Math.sqrt(1 - x*x - y*y - z*z);
    const b = y * Math.cos(h) - w * Math.sin(h);
    const t = Math.acos(y * Math.sin(h) + w * Math.cos(h));
    const k = t / Math.sin(t);
    return ball([k*x, k*b, k*z], r, material);
}
export const sphericalRoom: SceneDescription = {
    id: 's3-room', name: 'Room of great spheres',
    ambientSpace: { type: 'spherical' },
    objects: [
        wall([0, 1, 0], h), wall([0, -1, 0], h),
        wall([1, 0, 0], 0.78, 'red'), wall([-1, 0, 0], 0.78, 'blue'),
        wall([0, 0, 1], 1.25), wall([0, 0, -1], 0.45),
        resting(-0.27, -0.58, 0.215, 'silver'), resting(0.24, -0.52, 0.205, 'glass'),
        ball([0, 0.39, -0.53], 0.155, 'lamp'),
    ],
    materials: {
        chalk: { model: 'lambert', albedo: [0.77, 0.74, 0.68] },
        red: { model: 'lambert', albedo: [0.78, 0.08, 0.035] },
        blue: { model: 'lambert', albedo: [0.035, 0.39, 0.74] },
        silver: { model: 'mirror', f0: [0.95, 0.96, 0.98] },
        glass: { model: 'dielectric', ior: 1.5 },
        lamp: { model: 'emitter', emission: [6.5, 6.2, 5.8] },
    },
    lights: [],
};
const roomCamera = { ...camera, fov: 1.98 };
export const sphericalRoomViews: RenderStrategy[] = [
    pathTrace({ camera: roomCamera, maxBounces: 10, estimator: { directLighting: 'none' } }),
    oneShot({ id: 'normal', camera: roomCamera, shading: 'normal' }),
    oneShot({ id: 'through', camera: roomCamera, shading: 'flat', interfaces: {
        dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings: 4 },
    } }),
    pathTrace({ id: 'mis', camera: roomCamera, maxBounces: 10, estimator: { directLighting: 'mis' } }),
    pathTrace({ id: 'nee', camera: roomCamera, maxBounces: 10, estimator: { directLighting: 'nee' } }),
];
