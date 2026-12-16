import { pathTrace } from '../../src/authoring/strategy.js';
import type { MeshObject, SceneDescription } from '../../src/compiler/types.js';
import { petalMesh } from './petalMesh.js';

// One fluted porcelain shell with a rolled lip. The angular coordinate
// winds as the sheet opens, so the grooves flow into the next shell.
const porcelain = petalMesh('porcelain', 1, 22, 150, (u, v) => {
    const a = 2 * Math.PI * v;
    const lobe = Math.sin(3 * a);
    const r = 0.33 + 0.129 * lobe + 0.56 * u;
    const angle = a + 0.75 * u;
    const z = 0.054 * Math.sin(3 * a - 1.2) + 0.019 * Math.sin(15 * a)
        + 0.046 * (1 - Math.exp(-14 * u)) - 0.085 * u;
    return [r * Math.cos(angle), r * Math.sin(angle), z];
});

// Every section has the same dimensions. Move the centre an equal
// distance along a great circle and roll its transported frame each time.
const shells: MeshObject[] = Array.from({ length: 11 }, (_, i) => ({
    ...porcelain, name: 'shell' + i,
    transform: { position: [0, 0, -0.32 - 0.207 * i], rotation: { axis: [0, 0, 1], angle: i * 0.252 } },
}));

const scene: SceneDescription = {
    id: 's3-nautilus', name: 'Nautilus',
    ambientSpace: { type: 'spherical' },
    objects: [
        ...shells,
        { type: 'sphere', material: 'moon', parameters: { radius: 0.113, center: [0, 0, -2.27] } },
        { type: 'disk', material: 'horizon', parameters: { center: [0, 0, -2.76], normal: [0, 0, 1], radius: 0.31 } },
    ],
    materials: {
        moon: { model: 'ggx', f0: [0.59, 0.61, 0.68], roughness: 0.18 },
        horizon: { model: 'emitter', sampleAsLight: false, emission: { kind: 'glsl', source: `
            vec3(0.015, 0.001, 0.018)
            + vec3(4.4, 1.02, 0.24) * exp(-16.0 * abs(uv.x - 0.19)) * (0.81 + 0.19 * cos(132.0 * PI * uv.y + 8.0 * uv.x))
            + vec3(1.0, 0.47, 0.14) * (exp(-640.0 * abs(uv.x - 0.283))
                + exp(-810.0 * abs(uv.x - 0.302)))` } },
        porcelain: { model: 'lambert', albedo: { kind: 'glsl', source: `
            mix(mix(vec3(0.012, 0.061, 0.14), vec3(0.73, 0.89, 0.86),
                    0.88 * exp(-10.0 * uv.x) + 0.042 * (1.0 + cos(210.0 * PI * uv.y))),
                vec3(0.96, 0.48, 0.17), exp(-285.0 * abs(uv.x - 0.054)))` } },
    },
    lights: [
        { kind: 'point', position: [-0.045, 0.075, -1.51], emission: [0.43, 0.066, 0.014] },
        { kind: 'point', position: [0.115, 0.07, -0.80], emission: [0.031, 0.211, 0.34] },
        { kind: 'point', position: [-0.25, 0.21, 0.035], emission: [0.39, 0.51, 0.76] },
    ],
};

export default {
    scene,
    strategies: [pathTrace({
        camera: { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 1.55 },
        maxBounces: 4, estimator: { directLighting: 'nee', lightSelection: 'uniform' },
        view: { tonemap: { type: 'aces' } },
    })],
    exercises: 'Look down the axis of eleven fluted shells in S³.',
    expected: 'The rims shrink until the equator. Farther along the great circle they widen again.',
};
