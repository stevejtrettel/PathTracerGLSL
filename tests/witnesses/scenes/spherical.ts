import { oneShot, pathTrace } from '../../../src/authoring/strategy.js';
import type { CameraDescription, SceneDescription, Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

const eye: CameraDescription = { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 0.0001 };
const light: Vec3 = [0.6, 0.35, 0.15];
const metric = `
vec3 metric_shade(Hit hit, Direction view) {
    Point o = vec4(0.0, 0.0, 0.0, 1.0);
    return vec3(hit.t, ambient_distance(o, hit.p), ambient_dot(view, hit.frame.n, hit.p));
}`;
const measure = (id: string, camera: CameraDescription) =>
    oneShot({ id, camera, shading: 'metric', shaders: { metric }, background: [0, 0, 0] });

// The same sphere lies at distance d in +z and 2pi-d in -z. The first
// surface on each route is r closer. Its shortest distance from the eye
// need not equal the distance travelled to it.
export function sphericalArcs(backend: 'analytic' | 'sdf'): SceneSuiteEntry {
    const d = 1.1, r = 0.24;
    // Look from the equator i toward the lamp in the (z,w) plane.
    // The centre is exactly pi/2 away because their R4 dot product vanishes.
    const side: CameraDescription = { ...eye, position: [Math.PI / 2, 0, 0], target: [0, 0, d] };
    return {
        scene: {
            id: backend === 'analytic' ? 's3-arcs' : 's3-marched', name: 'Both arcs of a great circle',
            ambientSpace: { type: 'spherical' },
            objects: [{ type: 'sphere', backend, parameters: { center: [0, 0, d], radius: r }, material: 'lamp' }],
            materials: { lamp: { model: 'emitter', emission: light } }, lights: [],
        },
        strategies: [
            measure('long', eye), measure('short', { ...eye, target: [0, 0, 1] }),
            pathTrace({ camera: eye, maxBounces: 1, estimator: { directLighting: 'none', russianRoulette: null } }),
            oneShot({ id: 'side', camera: side, shading: 'transport', shaders: { transport: `
vec3 transport_shade(Hit hit, Direction view) {
    // A spherical octant has angular excess pi/2. Carry i to j.
    Point o = vec4(0.0, 0.0, 0.0, 1.0);
    Point i = vec4(1.0, 0.0, 0.0, 0.0);
    Point j = vec4(0.0, 1.0, 0.0, 0.0);
    Direction v = ambient_parallel_transport(i.xyz, o, i);
    v = ambient_parallel_transport(v, i, j);
    v = ambient_parallel_transport(v, j, o);
    return vec3(hit.t, ambient_dot(view, hit.frame.n, hit.p), v.y);
}` } }),
        ],
        exercises: 'Face away from an emitter (1), turn towards it (2), then measure its radiance along the long arc (3).',
        expected: 'Red measures travel length, green shortest distance, blue incidence.',
        witness: { size: [4, 4], spp: 2, checks: [
            { kind: 'mean', strategy: 0, picture: 'illustration', value: [2*Math.PI-d-r, d+r, 1], tol: 0.0003, label: 'Long arc, short distance and incidence' },
            { kind: 'mean', strategy: 1, picture: 'illustration', value: [d-r, d-r, 1], tol: 0.0003, label: 'Short arc and incidence' },
            { kind: 'mean', strategy: 2, picture: 'radiance', value: light, tol: 0.00001, label: 'Emission beyond the antipode' },
            { kind: 'mean', strategy: 3, picture: 'illustration', value: [Math.PI / 2 - r, 1, 1], tol: 0.0003, label: 'Equatorial eye and octant holonomy' },
        ] },
    };
}

// The plane x=0 contains both poles. A ray from the north pole along
// -x has its next isolated crossing exactly at the south pole.
export const sphericalPole: SceneSuiteEntry = {
    scene: {
        id: 's3-pole', name: 'A hit at the antipode', ambientSpace: { type: 'spherical' },
        objects: [{ type: 'plane', parameters: { normal: [1, 0, 0] }, material: 'wall' }],
        materials: { wall: { model: 'lambert', albedo: light } }, lights: [],
    },
    strategies: [measure('pole', { ...eye, target: [-1, 0, 0] })],
    exercises: 'Measure the next crossing of a great sphere through the eye.',
    expected: 'The ray arrives normally at the antipode, a distance pi from the eye.',
    witness: { size: [4, 4], spp: 1, checks: [
        { kind: 'mean', strategy: 0, picture: 'illustration', value: [Math.PI, Math.PI, 1], tol: 0.0002, label: 'Antipodal great sphere crossing' },
    ] },
};

export const sphericalGlass: SceneSuiteEntry = {
    scene: {
        id: 's3-glass', name: 'Glass on a great circle', ambientSpace: { type: 'spherical' },
        objects: [
            { type: 'sphere', parameters: { center: [0, 0, -0.9], radius: 0.24 }, material: 'glass' },
            { type: 'sphere', parameters: { center: [0, 0, 1.1], radius: 0.19 }, material: 'paint' },
        ],
        materials: { glass: { model: 'dielectric', ior: 1.5 }, paint: { model: 'lambert', albedo: light } }, lights: [],
    },
    strategies: [oneShot({ camera: eye, shading: 'flat', interfaces: {
        dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings: 2 },
    } })],
    exercises: 'Transmit normally through the ball and continue past the antipode.',
    expected: 'Both crossings lead to the painted target behind the observer.',
    witness: { size: [4, 4], spp: 1, checks: [
        { kind: 'mean', strategy: 0, picture: 'illustration', value: light, tol: 0.00001, label: 'Two glass crossings, then a long arc' },
    ] },
};

// The eye looks at the north pole of a matte ball. Its normal points
// along +z, so only the +z cap contributes, whichever arc it represents.
// A unit Lambertian integrates that cap to sin²(alpha), or 1 for a full sky.
export function sphericalLamp(route: 'short' | 'long' | 'blocked' | 'antipode' | 'rim' | 'self'): SceneSuiteEntry {
    // At the rim, the entire forward hemisphere hits the same antipodal point.
    const self = route === 'self';
    const full = route === 'antipode' || route === 'rim';
    const r = 0.62;
    const d = route === 'rim' ? Math.PI - r : full ? Math.PI : 1.35;
    const center: Vec3 = [0, 0, route === 'short' ? d : -d];
    const albedo: Vec3 = [0.4, 0.6, 0.8];
    const emission = full ? 1 : (Math.sin(d) / Math.sin(r)) ** 2;
    const camera: CameraDescription = { ...eye, position: [0, 0, 0.2], target: [0, 0, 0] };
    const methods = ['nee', 'mis', 'none'] as const;
    const blocked = route === 'blocked';
    // A lone emitting Lambertian sees its own unit emission in every
    // outward direction, so one bounce gives Le + albedo * Le.
    const expected: Vec3 = self ? [1.4, 1.6, 1.8] : blocked ? [0, 0, 0] : albedo;
    return {
        scene: {
            id: 's3-lamp-' + route, name: 'Spherical lamp (' + route + ')',
            ambientSpace: { type: 'spherical' },
            objects: [
                { type: 'sphere', parameters: { center: [0, 0, -0.25], radius: 0.25 }, material: 'paint' },
                // Beyond pi along +z. A shortest-distance cutoff misses this blocker entirely.
                ...(blocked ? [{ type: 'sphere', parameters: { center: [0, 0, -2.75], radius: 0.32 }, material: 'paint' }] : []),
            ],
            materials: { paint: { model: 'lambert', albedo, emission: self ? 1 : 0 } },
            lights: self ? [] : [{ kind: 'sphere', position: center, radius: r, emission }],
        },
        strategies: methods.map(directLighting => pathTrace({
            id: directLighting, camera, maxBounces: 1, estimator: { directLighting, russianRoulette: null },
        })),
        exercises: 'Compare direct samples, MIS and BSDF hits on the same matte patch.',
        expected: self ? 'Unit emission plus the reflected light from the same sphere.'
            : blocked ? 'A blocker beyond the antipode hides the lamp.' : 'All three estimates converge to the paint albedo.',
        witness: {
            size: [48, 48], spp: 32,
            checks: methods.map((method, strategy) => ({
                kind: 'mean' as const, picture: 'radiance', strategy,
                value: expected, tol: blocked ? 1e-6 : 0.02,
                label: method + ' spherical lamp (' + route + ')',
            })),
        },
    };
}

// Project the tilted rim onto the hemisphere of directions seen at the pole.
// Its fourth coordinate is w = A - B cos φ. Green's area integral for the
// projected rim, divided by π, is sin²(r) cos(tilt) times the mean of
// 1/(1-w²). Split into 1/(1±w) and integrate each term over a full circle.
function tiltedDiskFactor(d: number, r: number, tilt: number): number {
    const a = Math.cos(d) * Math.cos(r);
    const b = Math.sin(d) * Math.sin(r) * Math.sin(tilt);
    const mean = (x: number) => 1 / Math.sqrt(x * x - b * b);
    return Math.sin(r) ** 2 * Math.cos(tilt) * (mean(1 - a) + mean(1 + a)) / 2;
}

type DiskRoute = 'short' | 'long' | 'blocked' | 'back' | 'wide' | 'tilted' | 'antipode' | 'self' | 'self-blocked';

// The receiver at the pole faces +z. For an axial disk the spherical
// right triangle to its rim gives tan α = tan(r)/sin(d). Integrate the
// Lambert cosine on this cap independently of the light's proposal.
export function sphericalDisk(route: DiskRoute): SceneSuiteEntry {
    const d = 1.35, r = 0.62, tilt = 0.85;
    const long = route === 'long' || route === 'blocked' || route === 'wide';
    const self = route === 'self' || route === 'self-blocked';
    const dark = route === 'blocked' || route === 'back' || route === 'self-blocked';
    const albedo: Vec3 = [0.4, 0.6, 0.8];
    const alpha = Math.atan(Math.tan(r) / Math.sin(d));
    // Exercise the full-lap return away from the coordinate pole, where
    // the plane level of a computed hit need not round to exactly zero.
    const z = self ? 0.65 : 0;
    const camera: CameraDescription = { ...eye, position: [0, 0, z + 0.2], target: [0, 0, z], fov: self ? 0.7 : eye.fov };
    const methods = ['nee', 'mis', 'none'] as const;
    const scene: SceneDescription = {
        id: 's3-disk-' + route, name: 'Spherical disk (' + route + ')',
        ambientSpace: { type: 'spherical' },
        objects: [{ type: 'sphere', parameters: { center: [0, 0, -0.25], radius: 0.25 }, material: 'paint' }],
        materials: { paint: { model: 'lambert', albedo } },
        lights: [],
    };
    if (self) {
        // View the back of an emitting disk. Every outward ray misses the
        // antipodal crossing and returns to the emitting front at 2π.
        scene.materials.paint.emission = 1;
        scene.objects = [{ type: 'disk', parameters: { center: [0, 0, z], normal: [0, 0, -1], radius: r }, material: 'paint' }];
        if (dark) {
            // Every return passes through the antipode of its launch point.
            // This distinguishes a genuine full lap from a spurious t≈0 hit.
            scene.materials.stop = { model: 'lambert', albedo: 0 };
            scene.objects.push({ type: 'sphere', parameters: { center: [0, 0, z - Math.PI], radius: 0.25 }, material: 'stop' });
        }
    } else if (route === 'tilted') {
        scene.materials.lamp = { model: 'emitter', emission: 1 / tiltedDiskFactor(d, r, tilt) };
        scene.objects.push({
            type: 'disk', material: 'lamp',
            parameters: { center: [0, 0, (d - 0.35) / 2], radius: r / 2, normal: [Math.sin(tilt), 0, -Math.cos(tilt)] },
            transform: { position: [0, 0, 0.35], rotation: { axis: [0, 0, 1], angle: 0.7 }, scale: 2 },
        });
    } else {
        // A long path to y first crosses -y. For a disk of radius π-r
        // the earlier back face hides everything outside radius r.
        const focus = route === 'antipode';
        scene.lights.push({
            kind: 'disk', position: [0, 0, focus ? -Math.PI : long ? -d : d],
            normal: [0, 0, route === 'back' ? 1 : -1], radius: route === 'wide' ? Math.PI - r : r,
            emission: focus ? 1 : 1 / Math.sin(alpha) ** 2,
        });
        if (route === 'blocked') {
            // Its near edge lies past π and its silhouette covers the entire lamp.
            scene.objects.push({ type: 'sphere', parameters: { center: [0, 0, -2.75], radius: 0.32 }, material: 'paint' });
        }
    }
    return {
        scene,
        strategies: methods.map(directLighting => pathTrace({
            id: directLighting, camera, maxBounces: 1, estimator: { directLighting, russianRoulette: null },
        })),
        exercises: 'Measure the first visible emitting face of a disk on a great circle.',
        expected: dark ? 'No direct illumination.' : 'Every method returns the receiver albedo.',
        witness: {
            size: [48, 48], spp: dark ? 4 : 48,
            checks: methods.map((method, strategy) => ({
                kind: 'mean' as const, picture: 'radiance', strategy,
                value: dark ? [0, 0, 0] as Vec3 : albedo, tol: dark ? 1e-6 : 0.015,
                label: method + ' spherical disk (' + route + ')',
            })),
        },
    };
}
