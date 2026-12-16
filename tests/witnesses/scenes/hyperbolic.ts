import { fromHyperboloid } from '../../../src/components/ambient/hyperbolic/hyperbolic.js';
import { oneShot, pathTrace } from '../../../src/authoring/strategy.js';
import type { CameraDescription, Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

// Off-axis so Euclidean aiming, measuring t as a chord, and leaving the
// incoming tangent at the camera all give different answers.
const x: Vec3 = [-0.6, 0.4, 1.1];
const y: Vec3 = [0.8, 0.35, -0.4];
const radius = 0.45;
const distance = Math.acosh(Math.hypot(1, ...x) * Math.hypot(1, ...y) - x.reduce((s, a, i) => s + a * y[i], 0));
const camera: CameraDescription = { type: 'pinhole', position: fromHyperboloid(x), target: fromHyperboloid(y), fov: 0.001 };
const paint: Vec3 = [0.4, 0.5, 0.8];

// Scene coordinates along the complete geodesic through x at 0 and y at d.
function onAxis(t: number): Vec3 {
    return fromHyperboloid(x.map((a, i) => (Math.sinh(distance - t) * a + Math.sinh(t) * y[i]) / Math.sinh(distance)) as Vec3);
}

// The right isosceles triangle in Thurston's H³ transport test. By Gauss–Bonnet
// the rotation around O → A → B → O is minus the angular defect.
const leg = 1.1;
const hypotenuse = Math.acosh(Math.cosh(leg) ** 2);
const defect = Math.PI / 2 - 2 * Math.acos(Math.tanh(leg) / Math.tanh(hypotenuse));
const metric = `
vec3 metric_shade(Hit hit, Direction view) {
    Point o = vec3(0.0);
    Point a = vec3(${Math.sinh(leg)}, 0.0, 0.0);
    Point b = vec3(0.0, ${Math.sinh(leg)}, 0.0);
    Direction v = ambient_parallel_transport(vec3(1.0, 0.0, 0.0), o, a);
    v = ambient_parallel_transport(v, a, b);
    v = ambient_parallel_transport(v, b, o);
    return vec3(hit.t, ambient_dot(view, hit.frame.n, hit.p), -v.y);
}`;

export function hyperbolicWitness(backend: 'analytic' | 'sdf'): SceneSuiteEntry {
    return {
        scene: {
            id: backend === 'analytic' ? 'h3-exact' : 'h3-marched',
            name: 'Hyperbolic sphere (' + backend + ')',
            ambientSpace: { type: 'hyperbolic' },
            objects: [{ type: 'sphere', backend, parameters: { center: fromHyperboloid(y), radius }, material: 'paint' }],
            materials: { paint: { model: 'lambert', albedo: paint } },
            lights: [],
            environment: { type: 'constant', color: [1, 1, 1] },
        },
        strategies: [
            oneShot({ camera, shading: 'metric', shaders: { metric } }),
            pathTrace({ camera, maxBounces: 1, estimator: { directLighting: 'none', russianRoulette: null } }),
        ],
        exercises: 'Look directly at an off-axis geodesic sphere in H³. Compare intrinsic distance, facing, triangle holonomy and a diffuse bounce.',
        expected: 'The first image measures the geometry. The second returns the albedo under a unit sky.',
        witness: {
            size: [8, 8], spp: 4,
            checks: [
                { kind: 'mean', picture: 'illustration', strategy: 0, value: [distance - radius, 1, Math.sin(defect)], tol: 0.0001, label: 'Entry distance, normal incidence, signed holonomy' },
                { kind: 'mean', strategy: 1, value: paint, tol: 1e-5, label: 'Diffuse bounce escapes to the unit sky' },
            ],
        },
    };
}

// At normal incidence, Snell transmission continues along the geodesic.
// A reflected ray retraces it past the camera. The point target at the
// camera is visible even though there is an opaque ball just beyond it.
const red: Vec3 = [0.9, 0.1, 0.05];
export const hyperbolicGlass: SceneSuiteEntry = {
    scene: {
        id: 'h3-glass', name: 'Through and off a hyperbolic glass sphere',
        ambientSpace: { type: 'hyperbolic' },
        objects: [
            { type: 'sphere', parameters: { center: fromHyperboloid(y), radius }, material: 'glass' },
            { type: 'sphere', parameters: { center: onAxis(distance + 0.8), radius: 0.1 }, material: 'blue' },
            { type: 'sphere', parameters: { center: onAxis(-0.3), radius: 0.1 }, material: 'red' },
        ],
        materials: {
            glass: { model: 'dielectric', ior: 1.5 },
            blue: { model: 'lambert', albedo: paint },
            red: { model: 'lambert', albedo: red },
        },
        lights: [{ kind: 'point', position: fromHyperboloid(x), emission: 1 }],
    },
    strategies: [
        oneShot({ id: 'through', camera, shading: 'flat', interfaces: {
            dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings: 2 },
        } }),
        oneShot({
            id: 'reflect', camera, shading: 'silver',
            shaders: {
                silver: `vec3 silver_shade(Hit hit, Direction view) {
                    if (shadow_probe(hit)) return vec3(0.0);
                    return reflection_probe(hit, view);
                }`,
                facing: `vec3 facing_shade(Hit hit, Direction view) {
                    return surface_color(hit) * ambient_dot(view, hit.frame.n, hit.p);
                }`,
            },
            probes: { shadow: { type: 'hard', light: 0 }, reflection: { type: 'firstHit', shading: 'facing' } },
        }),
    ],
    exercises: 'Two targets on the same geodesic, beyond the glass and behind the eye.',
    expected: 'Blue through two interfaces. Red in reflection, with no shadow from beyond the light.',
    witness: {
        // Exactly one centre ray. Even a narrow cone spreads after reflection
        // from a convex mirror, and off-axis incidence reduces the red signal.
        size: [1, 1], spp: 1,
        checks: [
            { kind: 'mean', picture: 'illustration', strategy: 0, value: paint, tol: 1e-5, label: 'Transmission to the far target' },
            { kind: 'mean', picture: 'illustration', strategy: 1, value: red, tol: 1e-5, label: 'Finite shadow and reflected incidence' },
        ],
    },
};

// A small patch at the pole-facing foot of the plane. The lamp lies behind
// the camera, centred on the normal. Integrating cos(theta) over the cap
// gives pi sin²(theta_max). Choose both sources to return exactly the albedo.
export function hyperbolicLight(kind: 'sphere' | 'point'): SceneSuiteEntry {
    const d = 1.2, r = 0.22;
    const position: Vec3 = [0, 0, d / 2];
    const eye: CameraDescription = { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 0.001 };
    return {
        scene: {
            id: 'h3-' + kind, name: 'Hyperbolic ' + kind + ' illumination',
            ambientSpace: { type: 'hyperbolic' },
            objects: [{ type: 'plane', parameters: { normal: [0, 0, 1], offset: d / 2 }, material: 'paint' }],
            materials: { paint: { model: 'lambert', albedo: paint } },
            lights: [kind === 'sphere'
                ? { kind, position, radius: r, emission: (Math.sinh(d) / Math.sinh(r)) ** 2 }
                : { kind, position, emission: Math.PI * Math.sinh(d) ** 2 }],
        },
        strategies: [
            pathTrace({ camera: eye, maxBounces: 1, estimator: { directLighting: 'nee', russianRoulette: null } }),
            pathTrace({ id: 'mis', camera: eye, maxBounces: 1, estimator: { directLighting: 'mis', russianRoulette: null } }),
        ],
        exercises: 'Measure a Lambertian plane under a calibrated ' + kind + ' light in H³.',
        expected: 'Both estimators return the surface albedo.',
        witness: {
            size: [16, 16], spp: 16,
            checks: [0, 1].map(strategy => ({
                kind: 'mean' as const, picture: 'radiance', strategy, value: paint, tol: 0.001,
                label: (strategy ? 'MIS' : 'NEE') + ' intrinsic ' + kind + ' illumination',
            })),
        },
    };
}

// For a lamp tilted away from the observer, project its rim onto the
// receiver's unit hemisphere. A rim point has hyperboloid time A + B cos φ
// and spatial norm D = sqrt(time² - 1). Its projected coordinates are
// sinh(r) (cos(tilt) cos φ, sin φ) / D. Green's area integral divided by π
// reduces to sinh²(r) cos(tilt) times the mean of 1/D². Partial fractions
// and mean(1/(a + b cos φ)) = 1/sqrt(a² - b²) give the closed form.
function tiltedDiskFactor(d: number, r: number, tilt: number): number {
    const a = Math.cosh(d) * Math.cosh(r);
    const b = Math.sinh(d) * Math.sinh(r) * Math.sin(tilt);
    const mean = (x: number) => 1 / Math.sqrt(x * x - b * b);
    return Math.sinh(r) ** 2 * Math.cos(tilt) * (mean(a - 1) - mean(a + 1)) / 2;
}

// At a perpendicular distance d from the centre of a geodesic disk, the
// right triangle to the rim gives tan α = tanh(r)/sinh(d). A cap tilted by
// β and wholly above the horizon integrates to π sin²(α) cos(β) against
// the Lambert cosine. This reference never uses the sampler's area or PDF.
export function hyperbolicDisk(route: 'front' | 'back' | 'blocked' | 'pair' | 'tilted' | 'small'): SceneSuiteEntry {
    const scale = route === 'small' ? 0.05 : 1;
    const d = 0.8 * scale, r = 0.85 * scale;
    const pair = route === 'pair';
    const alpha = Math.atan(Math.tanh(r) / Math.sinh(d));
    const beta = pair ? Math.PI / 4 : 0;
    const tilt = route === 'tilted' ? 0.85 : 0;
    const le = 1 / (tilt ? tiltedDiskFactor(d, r, tilt) : Math.sin(alpha) ** 2 * Math.cos(beta));
    const dark = route === 'back' || route === 'blocked';
    const methods = ['nee', 'mis', 'none'] as const;
    // Boost the pair and the observer sideways. The receiver plane z=0
    // is invariant. Each disk has a nonzero local centre, so the normal
    // must be transformed at the centre, away from the pose's origin.
    const x = pair ? 1.2 : 0;
    const origin: Vec3 = [x, 0, 0];
    const z = 0.1 * scale;
    const eye: CameraDescription = {
        type: 'pinhole', target: origin, fov: 0.0001,
        position: fromHyperboloid([Math.sinh(x) * Math.cosh(z), 0, Math.sinh(z)]),
    };
    return {
        scene: {
            id: 'h3-disk-' + route, name: 'Hyperbolic disk (' + route + ')',
            ambientSpace: { type: 'hyperbolic' },
            materials: {
                paint: { model: 'lambert', albedo: paint },
                ...(pair ? {
                    red: { model: 'emitter', emission: [le, 0, 0] as Vec3 },
                    cyan: { model: 'emitter', emission: [0, le, le] as Vec3 },
                } : {}),
            },
            objects: [
                { type: 'plane', parameters: { normal: [0, 0, 1], offset: 0 }, material: 'paint' },
                ...(pair ? ['red', 'cyan'].map((material, i) => ({
                    type: 'disk', material,
                    parameters: { center: [0, 0, d / 2], normal: [0, 0, -1], radius: r / 2 },
                    transform: { position: origin, scale: 2, rotation: { axis: [1, 0, 0] as Vec3, angle: i ? beta : -beta } },
                })) : []),
                // sin(apparent radius) = sinh(0.33)/sinh(0.5) > sin α.
                ...(route === 'blocked' ? [{ type: 'sphere', parameters: { center: [0, 0, 0.5], radius: 0.33 }, material: 'paint' }] : []),
            ],
            lights: pair ? [] : [{
                kind: 'disk', position: [0, 0, d], radius: r, emission: le,
                normal: [Math.sin(tilt), 0, route === 'back' ? 1 : -Math.cos(tilt)],
            }],
        },
        strategies: methods.map(directLighting => pathTrace({
            id: directLighting, camera: eye, maxBounces: 1, estimator: { directLighting, russianRoulette: null },
        })),
        exercises: 'Compare direct disk samples, MIS and BSDF hits on a matte receiver in H³.',
        expected: dark ? 'No direct light reaches the patch.' : 'All three estimates reproduce the paint albedo.',
        witness: {
            size: [48, 48], spp: dark ? 4 : 48,
            checks: methods.map((method, strategy) => ({
                kind: 'mean' as const, picture: 'radiance', strategy,
                value: dark ? [0, 0, 0] as Vec3 : paint, tol: dark ? 1e-6 : 0.015,
                label: method + ' hyperbolic disk (' + route + ')',
            })),
        },
    };
}

// In the Klein ball the faces are at ±tanh(0.75), beyond the endpoint
// (1,1,1)/√3 of the diagonal. The signed field must stay negative along
// that entire ray, even when the hyperboloid coordinates grow very large.
export const hyperbolicOpenBox: SceneSuiteEntry = {
    scene: {
        id: 'h3-open-box', name: 'Hyperbolic cube with open corners',
        ambientSpace: { type: 'hyperbolic' },
        objects: [{ type: 'box', parameters: { halfSize: [0.75, 0.75, 0.75] }, material: 'paint' }],
        materials: { paint: { model: 'lambert', albedo: paint } },
        lights: [],
    },
    strategies: [
        { id: 'face', target: [1, 0, 0] },
        { id: 'corner', target: [0.5, 0.5, 0.5] },
    ].map(({ id, target }) => oneShot({
        id, camera: { type: 'pinhole', position: [0, 0, 0], target: target as Vec3, fov: 0.00001 },
        shading: 'range', background: [0, 0, 0],
        shaders: { range: 'vec3 range_shade(Hit hit, Direction view) { return vec3(hit.t); }' },
    })),
    exercises: 'Look from the centre of a hyperbolic cube towards a face and through an open corner.',
    expected: 'The face is 0.75 units away. The diagonal escapes to the black background.',
    witness: {
        size: [5, 5], spp: 1,
        checks: [
            { kind: 'mean', picture: 'illustration', strategy: 0, value: 0.75, tol: 0.0005, label: 'Face distance' },
            { kind: 'mean', picture: 'illustration', strategy: 1, value: 0, tol: 0.0001, label: 'No phantom wall at infinity' },
        ],
    },
};

// tanh(10) rounds to 1 in float32. One view measures an axial hit at t=10.
// The other looks down -z at the same calibrated patch as h3-sphere, lit
// from distance 10 by an emissive object instead of an explicit light.
const far = 10;
const lampRadius = 0.22;
export const hyperbolicFar: SceneSuiteEntry = {
    scene: {
        id: 'h3-far', name: 'Distant hyperbolic plane and lamp',
        ambientSpace: { type: 'hyperbolic' },
        objects: [
            { type: 'plane', parameters: { normal: [1, 0, 0], offset: far }, material: 'paint' },
            { type: 'plane', parameters: { normal: [0, 0, 1], offset: 0.6 }, material: 'paint' },
            { type: 'sphere', parameters: { center: [0, 0, far - 0.6], radius: lampRadius }, material: 'lamp' },
        ],
        materials: {
            paint: { model: 'lambert', albedo: paint },
            lamp: { model: 'emitter', emission: (Math.sinh(far) / Math.sinh(lampRadius)) ** 2 },
        },
        lights: [],
    },
    strategies: [
        oneShot({
            camera: { type: 'pinhole', position: [0, 0, 0], target: [-1, 0, 0], fov: 0.000001 },
            shading: 'metric', shaders: { metric },
        }),
        pathTrace({
            camera: { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 0.001 },
            maxBounces: 1, estimator: { directLighting: 'mis', russianRoulette: null },
        }),
    ],
    exercises: 'Check a distant plane and a tiny angular light source in H³.',
    expected: 'The plane is ten units away. The lamp reproduces the paint albedo.',
    witness: {
        size: [8, 8], spp: 4,
        checks: [
            { kind: 'mean', picture: 'illustration', strategy: 0, value: [far, 1, Math.sin(defect)], tol: 0.0002, label: 'Distant plane hit and normal' },
            { kind: 'mean', picture: 'radiance', strategy: 1, value: paint, tol: 0.001, label: 'Distant emissive sphere MIS' },
        ],
    },
};
