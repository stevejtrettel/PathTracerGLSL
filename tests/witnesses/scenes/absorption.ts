import { SceneGeometry, expMap, parallelTransport, tangent } from '../../../src/authoring/geometry.js';
import { pathTrace } from '../../../src/authoring/strategy.js';
import type { CameraDescription, SceneDescription, Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

type Space = SceneDescription['ambientSpace']['type'];
const suffix = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' };
const eye: CameraDescription = { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 0.0001 };

// Axial geodesic, radius 1/4. Red measures the interface loss alone.
// Green halves and blue quarters over the diameter, independent of curvature.
export function absorbingBall(type: Space, refracting = false): SceneSuiteEntry {
    const center: Vec3 = [0, 0, -0.8];
    const glass = refracting ? 'glass' : 'matched';
    const radius = 0.25;
    // At normal incidence F = ((1.5-1)/(1.5+1))². Two transmissions
    // cancel the eta² factors. Any internal reflection exceeds the
    // bounce budget. Stop the external reflection before it wraps around S³.
    const through = refracting ? 0.96 ** 2 : 1;
    const methods = ['none', 'nee', 'mis'] as const;
    const shots = methods.map(directLighting => ({
        strategy: pathTrace({
            id: directLighting, camera: eye, maxBounces: 2, estimator: { directLighting, russianRoulette: null },
        }),
        value: [through, through / 2, through / 4] as Vec3,
    }));
    if (!refracting) {
        function inside(id: string, camera: CameraDescription, value: Vec3) {
            const strategy = pathTrace({ id, camera, maxBounces: 1, estimator: { directLighting: 'none', russianRoulette: null } });
            shots.push({ strategy, value });
        }
        inside('inside', { ...eye, position: center }, [1, Math.SQRT1_2, 0.5]);

        // Move the camera sideways, keeping its view perpendicular to
        // that radius. The right triangle to the exit now depends on K.
        const g = new SceneGeometry(type);
        const c = g.point(center);
        const b = 0.15;
        const view = parallelTransport(tangent(c, [0, 0, -0.5]), tangent(c, [b, 0, 0]));
        const length = {
            hyperbolic: Math.acosh(Math.cosh(radius) / Math.cosh(b)),
            euclidean: Math.sqrt(radius ** 2 - b ** 2),
            spherical: Math.acos(Math.cos(radius) / Math.cos(b)),
        }[type];
        inside('chord', { ...eye, position: g.position(view.base), target: g.position(expMap(view)) },
            [1, 2 ** (-2 * length), 2 ** (-4 * length)]);
    }
    return {
        scene: {
            id: 'absorb-' + glass + '-' + suffix[type], name: 'Absorption through a ' + glass + ' ball',
            ambientSpace: { type },
            objects: [
                { type: 'sphere', parameters: { center, radius }, material: 'glass' },
                { type: 'disk', parameters: { center: [0, 0, 0.25], normal: [0, 0, -1], radius: 0.3 }, material: 'black' },
            ],
            materials: {
                glass: { model: 'dielectric', ior: refracting ? 1.5 : 1, medium: { sigma_a: [0, 2 * Math.LN2, 4 * Math.LN2] } },
                black: { model: 'lambert', albedo: 0 },
            },
            lights: [{ kind: 'sphere', position: [0, 0, -1.4], radius: 0.2, emission: 1 }],
        },
        strategies: shots.map(s => s.strategy),
        exercises: 'Measure a unit light through a known length of glass.',
        expected: 'Across the diameter, green and blue transmit half and a quarter as much as red.',
        witness: {
            size: refracting ? [32, 32] : [4, 4], spp: refracting ? 64 : 2,
            checks: shots.map((shot, strategy) => ({
                kind: 'mean', picture: 'radiance', strategy, label: glass + ' ' + shot.strategy.id, value: shot.value,
                tol: refracting ? 0.005 : 0.0001,
            })),
        },
    };
}

// The three glass cases enclose receiver and lamp. Two E³ controls
// exercise unbounded absorption and a null crossing into the last 0.04.
export function absorbingLight(test: Space | 'ambient' | 'null'): SceneSuiteEntry {
    const control = test === 'ambient' || test === 'null';
    const type = control ? 'euclidean' : test;
    const long = type === 'spherical';
    const view = 0.05;
    const travel = long ? 1.5 * Math.PI : 0.1;
    const thickness = 0.04;
    const sigma = Math.LN2 / (test === 'null' ? thickness : view + travel);
    const medium = { sigma_a: [0, sigma, 2 * sigma] as Vec3 };
    const objects: SceneDescription['objects'] = [
        { type: 'disk', parameters: { normal: [0, 0, 1], radius: 0.15 }, material: 'paint' },
    ];
    if (test !== 'ambient') {
        const z = test === 'null' ? travel : travel / 2;
        const radius = test === 'null' ? thickness : long ? 2.8 : 0.5;
        objects.push({ type: 'sphere', parameters: { center: [0, 0, z], radius }, material: 'absorber' });
    }
    // Normalize to unit white before absorption. In E³ and H³ use a point
    // with intensity π S(d)². In S³ every point of an equatorial disk lies
    // exactly 3π/2 along the emitting route. The disk subtends a cone of
    // half-angle r and its cosine integral at the receiver is π sin²(r).
    const radius = 0.5;
    const light: SceneDescription['lights'][number] = long
        ? { kind: 'disk', position: [0, 0, -Math.PI / 2], normal: [0, 0, -1], radius, emission: 1 / Math.sin(radius) ** 2 }
        : { kind: 'point', position: [0, 0, travel], emission: Math.PI * (type === 'hyperbolic' ? Math.sinh(travel) : travel) ** 2 };
    const methods = ['nee', 'mis'] as const;
    return {
        scene: {
            id: 'absorb-light-' + (control ? test : suffix[type]), name: 'Direct absorption · ' + test,
            ambientSpace: { type }, ambientMedium: test === 'ambient' ? 'absorber' : undefined,
            objects,
            materials: {
                absorber: control ? { model: 'none', medium } : { model: 'dielectric', ior: 1, medium },
                paint: { model: 'lambert', albedo: 1 },
            },
            lights: [light],
        },
        strategies: methods.map(directLighting => pathTrace({
            id: directLighting, camera: { ...eye, position: [0, 0, view] }, maxBounces: 1,
            estimator: { directLighting, russianRoulette: null },
        })),
        exercises: 'Measure how much of the camera and direct light path lies inside the absorber.',
        expected: 'Both estimators return the transmission over the full distance inside the medium.',
        witness: {
            size: long ? [32, 32] : [4, 4], spp: long ? 64 : 2,
            checks: methods.map((method, strategy) => ({
                kind: 'mean', picture: 'radiance', strategy, label: method + ' direct absorption',
                value: [1, 0.5, 0.25], tol: long ? 0.004 : 0.0002,
            })),
        },
    };
}
