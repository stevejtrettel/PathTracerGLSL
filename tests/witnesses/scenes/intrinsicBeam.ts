import { pathTrace } from '../../../src/authoring/strategy.js';
import type { SceneDescription } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

type Space = SceneDescription['ambientSpace']['type'];

// A white Lambertian receiver sees a coaxial aperture. In the right triangle
// with vertices at the receiver, the aperture centre and a point on the rim,
// sin(emission angle) = |C(d)| sin(view angle), where C = S'. The physical
// aperture extends past the cone cutoff. Its lit part fills a cap of angular
// radius alpha, so the reflected radiance for unit Le is sin²(alpha).
export function intrinsicBeam(type: Space, longArc = false): SceneSuiteEntry {
    const d = 0.75, radius = 0.55, divergence = 0.33;
    const C = { euclidean: 1, hyperbolic: Math.cosh(d), spherical: Math.cos(d) }[type];
    const expected = (Math.sin(divergence) / C) ** 2;
    // For the long path, the receiver looks in the same direction but
    // the source is behind it. Its short connection sees the back face.
    const suffix = longArc ? 'long' : { euclidean: 'e3', hyperbolic: 'h3', spherical: 's3' }[type];
    const scene: SceneDescription = {
        id: 'aperture-' + suffix, name: 'Soft beam cutoff · ' + suffix, ambientSpace: { type },
        materials: { white: { model: 'lambert', albedo: 1 } },
        objects: [{ type: 'disk', material: 'white', parameters: { normal: [0, 0, 1], radius: 0.12 } }],
        lights: [{ kind: 'softbeam', position: [0, 0, longArc ? -d : d],
            direction: [0, 0, -1], radius, divergence, emission: 1 }],
    };
    // At distance 0.3 the S³ hit at the pole also tests that the secondary
    // ray starts above the receiver despite sin/cos reconstruction error.
    const strategies = (['nee', 'mis', 'none'] as const).map(directLighting =>
        pathTrace({ id: directLighting, maxBounces: 1,
            camera: { type: 'pinhole', position: [0, 0, 0.3], target: [0, 0, 0], fov: 0.0001 },
            estimator: { directLighting, russianRoulette: null } }));
    return {
        scene, strategies,
        exercises: 'View a white disk lit by the central part of a wider aperture.',
        expected: 'All three estimates should give ' + expected.toFixed(5) + ' at the receiver.',
        witness: {
            size: [40, 40], spp: 64,
            checks: strategies.map(({ id }, strategy) => ({
                kind: 'mean', strategy, value: expected, tol: 0.005, label: id + ' cone cutoff',
            })),
        },
    };
}
