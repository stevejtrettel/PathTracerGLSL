import { pathTrace } from '../../src/authoring/strategy.js';
import type { PrimitiveObject, SceneDescription } from '../../src/compiler/types.js';
import { petalMesh } from './petalMesh.js';

// Seven mirrors stand perpendicular to the flower's plane. Bisecting
// a {7,3} tile gives a right triangle with angles π/7 and π/3.
const step = 2 * Math.PI / 7;
const inradius = Math.acosh(Math.cos(Math.PI / 3) / Math.sin(step / 2));
const mirrors: PrimitiveObject[] = Array.from({ length: 7 }, (_, i) => {
    const a = step * i + Math.PI / 2;
    return { type: 'plane', parameters: { normal: [-Math.cos(a), -Math.sin(a), 0], offset: inradius }, material: 'silver' };
});

function corolla(material: string, length: number, height: number, turn: number) {
    return petalMesh(material, 7, 30, 18, (u, v, i) => {
        const t = 2 * v - 1;
        const lift = Math.sin(Math.PI * u);
        const a = (i + turn) * step + Math.PI / 2 + 0.407 * t * (0.04 + lift * (1.4 - u));
        const r = 0.055 + length * u;
        const z = height + 0.071 * lift * (1 - t*t) + 0.08 * u**4
            + 0.009 * lift * Math.cos(3 * Math.PI * t);
        return [r * Math.cos(a), r * Math.sin(a), z];
    });
}

const scene: SceneDescription = {
    id: 'h3-sevenfold', name: 'Sevenfold',
    ambientSpace: { type: 'hyperbolic' },
    objects: [
        ...mirrors,
        { type: 'sphere', parameters: { center: [0, 0, 0.249], radius: 0.076 }, material: 'opal' },
        ...Array.from({ length: 21 }, (_, i) => {
            const a = i * step / 3;
            return { type: 'sphere', parameters: { center: [0.089 * Math.cos(a), 0.089 * Math.sin(a), 0.254], radius: 0.012 }, material: 'gold' };
        }),
        { type: 'plane', parameters: { normal: [0, 0, 1], offset: 0.045 }, material: 'ink' },
        corolla('leaf', 0.49, 0.0, 0.5),
        corolla('petal', 0.39, 0.088, 0),
        corolla('heart', 0.235, 0.17, 0.5),
    ],
    materials: {
        opal: { model: 'ggx', f0: [0.13, 0.64, 0.73], roughness: 0.245 },
        gold: { model: 'ggx', f0: [0.94, 0.58, 0.23], roughness: 0.44 },
        silver: { model: 'mirror', f0: [0.96, 0.97, 0.98] },
        ink: { model: 'lambert', albedo: { kind: 'glsl', source: `
            mix(vec3(0.016, 0.029, 0.083), vec3(0.86, 0.42, 0.065),
              smoothstep(0.95, 0.99, cos(116.0 * length(uv) + 4.0 * sin(7.0 * atan(uv.y, uv.x)))))` } },
        leaf: { model: 'ggx', f0: { kind: 'glsl', source: `
            mix(vec3(0.041, 0.56, 0.51), vec3(1.0, 0.69, 0.19), smoothstep(0.43, 0.456, abs(uv.y - 0.5)))` }, roughness: 0.64 },
        petal: { model: 'lambert', albedo: { kind: 'glsl', source: `
            mix(vec3(0.38, 0.007, 0.058), vec3(1.0, 0.165, 0.135),
                0.12 + 0.72 * uv.x + 0.12 * cos(42.0 * PI * uv.y))` } },
        heart: { model: 'ggx', f0: [0.98, 0.49, 0.17], roughness: 0.38 },
    },
    lights: [
        { kind: 'point', position: [0, 0, 0.358], emission: [0.019, 0.008, 0.003] },
        { kind: 'point', position: [-0.36, 0.43, 1.14], emission: [3.45, 2.95, 2.75] },
        { kind: 'point', position: [0.33, -0.32, 0.94], emission: [0.8, 1.28, 1.68] },
    ],
    environment: { type: 'constant', color: [0.004, 0.007, 0.018] },
};

export default {
    scene,
    strategies: [pathTrace({
        camera: { type: 'pinhole', position: [0, 0, 1.3], target: [0, 0, 0], fov: 1.17 },
        maxBounces: 16, estimator: { directLighting: 'nee', lightSelection: 'uniform', russianRoulette: null },
        view: { tonemap: { type: 'aces' } },
    })],
    exercises: 'A single flower inside seven geodesic mirrors in H³.',
    expected: 'Reflected flowers crowd together towards the horizon.',
};
