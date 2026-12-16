import { SceneGeometry, tangent } from '../../../src/authoring/geometry.js';
import { pathTrace } from '../../../src/authoring/strategy.js';
import type { CameraDescription, SceneDescription, Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

type Space = SceneDescription['ambientSpace']['type'];
const suffix = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' };
const eye: CameraDescription = { type: 'pinhole', position: [0, 0, 0.55], target: [0, 0, 0], fov: 0.0001 };
const methods = ['nee', 'mis', 'none'] as const;

// Both camera and light cross the boundary of the ball centred on
// the white receiver. In S³ the lamp is on the long arc. Every ray
// also traverses a diameter of a second ball centred at the antipode.
export function nullCrossings(type: Space): SceneSuiteEntry {
    const long = type === 'spherical';
    const r = 0.4, other = 0.25;
    const budget = long ? 4 : 2;
    const sigma = Math.LN2 / (2 * r + (long ? 2 * other : 0));
    const d = 0.9, radius = 0.5;
    const alpha = long ? radius : Math.atan(type === 'hyperbolic'
        ? Math.tanh(radius) / Math.sinh(d) : radius / d);
    const scene: SceneDescription = {
        id: 'null-crossings-' + suffix[type], name: 'Null crossings · ' + type, ambientSpace: { type },
        materials: {
            filter: { model: 'none', medium: { sigma_a: [0, sigma, 2 * sigma] } },
            paint: { model: 'lambert', albedo: 1 },
        },
        objects: [
            { type: 'sphere', material: 'filter', parameters: { radius: r } },
            { type: 'disk', material: 'paint', parameters: { normal: [0, 0, 1], radius: 0.18 } },
        ],
        lights: [{ kind: 'disk', position: [0, 0, long ? -Math.PI / 2 : d], normal: [0, 0, -1],
            radius, emission: 1 / Math.sin(alpha) ** 2 }],
    };
    if (long) scene.objects.push({
        type: 'sphere', material: 'filter', parameters: { center: [0, 0, Math.PI], radius: other },
    });
    const strategies = [budget, budget - 1].flatMap(maxNullCrossings => methods.map(directLighting =>
        pathTrace({ id: directLighting + '-' + maxNullCrossings, camera: eye, maxNullCrossings, maxBounces: 1,
            estimator: { directLighting, russianRoulette: null } })));
    return {
        scene, strategies,
        exercises: 'Share a crossing budget between the eye and a disk light. The receiver uses the only bounce.',
        expected: 'RGB (1, ½, ¼) with the exact budget. One fewer crossing gives black.',
        witness: {
            size: [32, 32], spp: 64,
            checks: strategies.map(({ id, measurement }, strategy) => ({
                kind: 'mean', picture: 'radiance', strategy, label: id + ' null crossings',
                value: measurement.maxNullCrossings === budget ? [1, 0.5, 0.25] : 0,
                tol: measurement.maxNullCrossings !== budget ? 1e-6 : id.startsWith('none') ? 0.035 : 0.01,
            })),
        },
    };
}

// Zero bounces isolates the integral of the volume source up to the
// first collision. Ignoring scattering gives the zero-extinction limit
// in red. With scattering, each channel gains optical depth ln 2.
export function glowingBall(type: Space): SceneSuiteEntry {
    const k = 2 * Math.LN2;
    return {
        scene: {
            id: 'glow-ball-' + suffix[type], name: 'Volume emission · ' + type, ambientSpace: { type },
            objects: [
                { type: 'sphere', material: 'glow', parameters: { radius: 0.25 } },
                { type: 'disk', material: 'black', parameters: { center: [0, 0, -0.5], normal: [0, 0, 1], radius: 0.2 } },
            ],
            materials: {
                glow: { model: 'none', medium: { sigma_a: [0, k, 2 * k], sigma_s: k, emission: [2, k, 2 * k] } },
                black: { model: 'lambert', albedo: 0 },
            },
            lights: [],
        },
        strategies: [
            pathTrace({ id: 'absorbing', camera: eye, maxBounces: 0, maxNullCrossings: 2, scattering: 'ignored',
                estimator: { directLighting: 'none', russianRoulette: null } }),
            pathTrace({ id: 'scattering', camera: eye, maxBounces: 0, maxNullCrossings: 2,
                estimator: { directLighting: 'none', volumeSampling: 'delta-tracking', russianRoulette: null } }),
        ],
        exercises: 'Collect the zero-bounce source along a diameter with and without out-scattering.',
        expected: 'Absorption gives (1, ½, ¾). Including out-scattering gives (1/(2 ln 2), ⅜, 7/12).',
        witness: { size: [32, 32], spp: 64, checks: [
            { kind: 'mean', strategy: 0, value: [1, 0.5, 0.75], tol: 0.00012, label: 'emitting absorber' },
            { kind: 'mean', strategy: 1, value: [1 / k, 0.375, 7 / 12], tol: 0.012, label: 'emitting scatterer' },
        ] },
    };
}

const lamp = 0.3, radius = 0.46, stop = 0.65, g = -0.35;
const sigmaA: Vec3 = [0.2, 0.7, 1.4], sigmaS: Vec3 = [1.4, 1, 0.7];

// Independent midpoint quadrature in distance t and direction cosine μ
// toward the disk behind the eye. A right triangle gives the disk's half
// angle tan α = T(radius)/S(d), and T(light distance) = T(d)/μ.
// Azimuth contributes 2π. The HG scattering cosine is -μ.
function backscatterIntegral(type: Space): Vec3 {
    const identity = (x: number) => x;
    const [S, T, inverse] = {
        euclidean: [identity, identity, identity],
        hyperbolic: [Math.sinh, Math.tanh, Math.atanh],
        spherical: [Math.sin, Math.tan, Math.atan],
    }[type];
    const n = 128;
    const sum: Vec3 = [0, 0, 0];
    for (let i = 0; i < n; i++) {
        const t = stop * (i + 0.5) / n;
        const d = t + lamp;
        const width = 1 - Math.cos(Math.atan(T(radius) / S(d)));
        for (let j = 0; j < n; j++) {
            const mu = 1 - width * (j + 0.5) / n;
            const length = t + inverse(T(d) / mu);
            const phase = (1 - g * g) / (2 * (1 + g * g + 2 * g * mu) ** 1.5);
            for (let c = 0; c < 3; c++) {
                const tr = Math.exp(-(sigmaA[c] + sigmaS[c]) * length);
                sum[c] += sigmaS[c] * tr * phase * width * stop / (n * n);
            }
        }
    }
    return sum;
}

export function backscatter(type: Space): SceneSuiteEntry {
    // Translate the entire experiment so that in a moving frame a stale
    // camera direction and the true incident tangent can disagree.
    const space = new SceneGeometry(type);
    const p = space.point([1.1, 0, 0]);
    const frame = space.frame(tangent(p, [0, 1, 0]), tangent(p, [0, 0, 1]));
    const camera = { ...eye, position: space.position(p), target: frame.position([0, 0, -stop]) };
    const value = backscatterIntegral(type);
    return {
        scene: {
            id: 'backscatter-' + suffix[type], name: 'One volume scatter · ' + type,
            ...space.layout([{ kind: 'group', transform: frame.transform(), children: [
                { type: 'sphere', material: 'fog', parameters: { radius: 0.85 } },
                { type: 'disk', material: 'black', parameters: { center: [0, 0, -stop], normal: [0, 0, 1], radius: 0.15 } },
                { type: 'disk', material: 'lamp', parameters: { center: [0, 0, lamp], normal: [0, 0, -1], radius } },
            ] }]),
            materials: {
                fog: { model: 'none', medium: { sigma_a: sigmaA, sigma_s: sigmaS, phase_g: g } },
                black: { model: 'lambert', albedo: 0 }, lamp: { model: 'emitter', emission: 1 },
            },
            lights: [],
        },
        strategies: methods.map(directLighting => pathTrace({
            id: directLighting, camera, maxBounces: 1, maxNullCrossings: 0,
            estimator: { directLighting, russianRoulette: null },
        })),
        exercises: 'Observe a black stop in fog illuminated from behind the camera.',
        expected: 'All methods integrate the same single-scatter radiance.',
        witness: {
            size: [40, 40], spp: 64,
            checks: methods.map((method, strategy) => ({
                kind: 'mean', picture: 'radiance', strategy, label: method + ' single scatter', value, tol: 0.004,
            })),
        },
    };
}
