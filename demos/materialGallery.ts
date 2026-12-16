import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, SceneDescription, Vec3 } from '../src/compiler/types.js';

export const materialCamera = { type: 'pinhole', position: [0, 0, 0.86], target: [0, 0, 0], fov: 1.24 } satisfies CameraDescription;

// Each column compares a pair under the same lights. Keep the backdrop
// close enough for its stripes to remain visible through the glass.
const finishes = {
    paint: { model: 'lambert', albedo: { kind: 'glsl', source: 'mix(vec3(0.04,0.28,0.29), vec3(0.63,0.87,0.65), smoothstep(-0.1,0.1,sin(65.0*p.y + 2.0*sin(19.0*p.x))))' } },
    silver: { model: 'mirror', f0: [0.94, 0.96, 0.99] },
    glass: { model: 'dielectric', ior: 1.48, transmittance: [0.82, 0.96, 1] },
    checks: { model: 'checker', albedo_a: [0.71, 0.12, 0.038], albedo_b: [0.98, 0.74, 0.38], uv_scale: 12 },
    copper: { model: 'ggx', roughness: 0.32, f0: [0.96, 0.52, 0.31] },
    satin: { model: 'rough_dielectric', ior: 1.48, roughness: 0.35, transmittance: [0.82, 0.96, 1] },
} satisfies SceneDescription['materials'];

const studio: Pick<SceneDescription, 'objects' | 'materials' | 'lights'> = {
    objects: [
        ...Object.keys(finishes).map((material, i) => ({
            type: 'sphere', parameters: { radius: 0.116 }, material,
            transform: { position: [0.28 * (i % 3 - 1), i < 3 ? 0.145 : -0.145, 0] as Vec3 },
        })),
        { type: 'plane', parameters: { normal: [0, 0, 1], offset: 0.21 }, material: 'wall' },
        { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0.302 }, material: 'floor' },
        { type: 'plane', parameters: { normal: [1, 0, 0], offset: 0.54 }, material: 'floor' },
        { type: 'plane', parameters: { normal: [-1, 0, 0], offset: 0.54 }, material: 'floor' },
        { type: 'plane', parameters: { normal: [0, -1, 0], offset: 0.57 }, material: 'floor' },
        { type: 'sphere', parameters: { radius: 0.118, center: [-0.28, 0.395, 0.595] }, material: 'softbox' },
    ],
    materials: {
        ...finishes,
        wall: { model: 'lambert', albedo: { kind: 'glsl', source: 'mix(vec3(0.08,0.13,0.20),vec3(0.54,0.65,0.74), smoothstep(-0.14,0.14,sin(48.0*uv.x)))' } },
        floor: { model: 'lambert', albedo: [0.54, 0.49, 0.43] },
        softbox: { model: 'emitter', emission: [14, 13, 12] },
    },
    lights: [{ kind: 'sphere', position: [0.365, 0.22, 0.64], radius: 0.096, emission: [9, 11, 14] }],
};

export function materialGallery(type: SceneDescription['ambientSpace']['type']) {
    const label = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' }[type];
    return {
        scene: { id: 'materials-' + label, name: 'Material gallery · ' + type, ambientSpace: { type }, ...studio },
        strategies: [
            pathTrace({ id: 'mis', camera: materialCamera, maxBounces: 8, estimator: { directLighting: 'mis' } }),
            oneShot({ id: 'normal', camera: materialCamera, shading: 'normal' }),
        ],
        exercises: 'Six scattering models and one emissive sphere in a shared studio.',
        expected: 'Paint, mirror and glass above checker, rough copper and frosted glass.',
    };
}
