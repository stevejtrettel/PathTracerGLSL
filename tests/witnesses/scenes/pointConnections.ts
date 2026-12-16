import { pathTrace } from '../../../src/authoring/strategy.js';
import type { Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

const methods = ['nee', 'mis'] as const;

// The receiver only accepts +z. Red reaches it on the short arc, green
// on the long arc. Blue is at the green source but aimed the other way.
// For either accepted arc cos(theta) = 1 and J = sin²(d).
export function sphericalSources(): SceneSuiteEntry {
    const d = 0.8, intensity = Math.PI * Math.sin(d) ** 2;
    const strategies = methods.map(directLighting => pathTrace({
        id: directLighting, maxBounces: 1,
        camera: { type: 'pinhole', position: [0, 0, 0.3], target: [0, 0, 0], fov: 0.0001 },
        estimator: { directLighting, lightSelection: 'uniform', russianRoulette: null },
    }));
    return {
        scene: {
            id: 'point-arcs-s3', name: 'Point and spot connections · spherical', ambientSpace: { type: 'spherical' },
            objects: [{ type: 'disk', material: 'white', parameters: { normal: [0, 0, 1], radius: 0.12 } }],
            materials: { white: { model: 'lambert', albedo: 1 } },
            lights: [
                { kind: 'point', position: [0, 0, d], emission: [intensity, 0, 0] },
                { kind: 'spot', position: [0, 0, -d], direction: [0, 0, -1], angle: 0.4, emission: [0, intensity, 0] },
                { kind: 'spot', position: [0, 0, -d], direction: [0, 0, 1], angle: 0.4, emission: [0, 0, intensity] },
            ],
        },
        strategies,
        exercises: 'Pick one of three lamps and one of its two paths to a white disk.',
        expected: 'Equal red and green. The blue spotlight faces away from the accepted path.',
        witness: {
            size: [40, 40], spp: 128,
            checks: strategies.map(({ id }, strategy) => ({
                kind: 'mean', strategy, value: [1, 1, 0], tol: 0.025, label: id + ' lamp and arc probabilities',
            })),
        },
    };
}

// Every scattering site on the camera ray lies π/2 from the lamp.
// The phase cancels I = 4π and both arcs have unit spread. Both travel
// the same distance in fog, given by the spherical right triangle at t.
// Only the long arc crosses a filter centred opposite the lamp.
export function sphericalPointFog(): SceneSuiteEntry {
    const r = 0.7, stop = 0.45, sigma = 0.8, k = 2 * Math.LN2;
    const n = 512;
    let integral = 0;
    for (let i = 0; i < n; i++) {
        const t = stop * (i + 0.5) / n;
        const exit = Math.acos(Math.cos(r) / Math.cos(t));
        integral += sigma * Math.exp(-sigma * (t + exit)) * stop / n;
    }
    const strategies = [3, 1].flatMap(maxNullCrossings => methods.map(directLighting => pathTrace({
        id: directLighting + '-' + maxNullCrossings, maxBounces: 1, maxNullCrossings,
        camera: { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -stop], fov: 0.0001 },
        estimator: { directLighting, russianRoulette: null },
    })));
    return {
        scene: {
            id: 'point-fog-s3', name: 'Two paths through fog · spherical', ambientSpace: { type: 'spherical' },
            objects: [
                { type: 'sphere', material: 'fog', parameters: { radius: r } },
                { type: 'disk', material: 'black', parameters: { center: [0, 0, -stop], normal: [0, 0, 1], radius: 0.15 } },
                { type: 'sphere', material: 'filter', parameters: { center: [-Math.PI / 2, 0, 0], radius: 0.25 } },
            ],
            materials: {
                fog: { model: 'none', medium: { sigma_s: sigma, sigma_a: 0 } },
                filter: { model: 'none', medium: { sigma_a: [0, k, 2 * k] } },
                black: { model: 'lambert', albedo: 0 },
            },
            lights: [{ kind: 'point', position: [Math.PI / 2, 0, 0], emission: 4 * Math.PI }],
        },
        strategies,
        exercises: 'Observe one volume scatter. Permit both paths or only enough crossings for the short one.',
        expected: 'The long path adds a second copy tinted by (1, ½, ¼).',
        witness: {
            size: [40, 40], spp: 128,
            checks: strategies.map(({ id, measurement }, strategy) => ({
                kind: 'mean', strategy, label: id + ' filtered point light', tol: 0.009,
                value: measurement.maxNullCrossings === 1 ? integral : [2 * integral, 1.5 * integral, 1.25 * integral],
            })),
        },
    };
}

// Hyperbolic right triangle, with the receiver on +x and lamp on +y.
// In the lamp frame the tangent back is proportional to (sinh x, -cosh x sinh y).
// Reversing the receiver's initial tangent instead would miss the narrow cone.
export function hyperbolicSpot(): SceneSuiteEntry {
    const x = 1.2, y = 0.7;
    const axis: Vec3 = [Math.sinh(x), -Math.cosh(x) * Math.sinh(y), 0];
    const spread = Math.sinh(Math.acosh(Math.cosh(x) * Math.cosh(y)));
    const cosine = Math.sinh(x) * Math.cosh(y) / spread;
    const strategies = methods.map(directLighting => pathTrace({
        id: directLighting, maxBounces: 1,
        camera: { type: 'pinhole', position: [0, 0, 0], target: [x, 0, 0], fov: 0.0001 },
        estimator: { directLighting, russianRoulette: null },
    }));
    return {
        scene: {
            id: 'spot-aim-h3', name: 'Off-axis spotlight · hyperbolic', ambientSpace: { type: 'hyperbolic' },
            objects: [{ type: 'disk', material: 'white', parameters: { center: [x, 0, 0], normal: [-1, 0, 0], radius: 0.12 } }],
            materials: { white: { model: 'lambert', albedo: 1 } },
            lights: [{ kind: 'spot', position: [0, y, 0], direction: axis, angle: 0.08, emission: Math.PI }],
        },
        strategies,
        exercises: 'Aim a narrow cone using the tangent at the lamp.',
        expected: 'The white disk sees the centre of the cone.',
        witness: {
            size: [16, 16], spp: 1,
            checks: strategies.map(({ id }, strategy) => ({
                kind: 'mean', strategy, value: cosine / spread ** 2, tol: 0.0002, label: id + ' spot aim',
            })),
        },
    };
}
