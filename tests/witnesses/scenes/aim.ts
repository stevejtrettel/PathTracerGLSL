import { oneShot } from '../../../src/authoring/strategy.js';
import type { CameraDescription, SceneDescription, Vec3 } from '../../../src/compiler/types.js';
import type { SceneSuiteEntry } from '../types.js';

// From the origin, look along +x at a sphere of radius x. Aim from that
// hit to a target y units along +y from the origin. The right triangle
// fixes the expected length independently of the shader's relative vector.
export function aimWitness(type: SceneDescription['ambientSpace']['type']): SceneSuiteEntry {
    const x = 2, y = 0.7;
    const { id, target, distance, scale } = {
        euclidean: {
            id: 'aim-e3', target: `vec3(0.0, ${y}, 0.0)`,
            distance: Math.hypot(x, y), scale: (d: number) => d,
        },
        hyperbolic: {
            id: 'aim-h3', target: `vec3(0.0, ${Math.sinh(y)}, 0.0)`,
            distance: Math.acosh(Math.cosh(x) * Math.cosh(y)), scale: Math.sinh,
        },
        spherical: {
            id: 'aim-s3', target: `vec4(0.0, ${Math.sin(y)}, 0.0, ${Math.cos(y)})`,
            distance: Math.acos(Math.cos(x) * Math.cos(y)), scale: Math.sin,
        },
    }[type];
    const camera: CameraDescription = { type: 'pinhole', position: [0, 0, 0], target: [1, 0, 0], fov: 0.00001 };
    const routes = [{ id: 'short', d: distance, solve: 'ambient_aim(p, q)' }];
    if (type === 'spherical') {
        routes.push({ id: 'long', d: 2 * Math.PI - distance, solve: 'ambient_other_aim(ambient_aim(p, q))' });
    }
    return {
        scene: {
            id, name: 'Two-point aiming · ' + type, ambientSpace: { type },
            materials: { wall: { model: 'lambert', albedo: 1 } },
            objects: [{ type: 'sphere', parameters: { radius: x }, material: 'wall' }], lights: [],
        },
        strategies: [...routes.map(route => oneShot({
            id: route.id, camera, shading: 'measure', shaders: { measure: `
Aim measure_route(Point p, Point q) {
    return ${route.solve};
}
vec3 measure_shade(Hit hit, Direction view) {
    Point p = hit.p;
    Point q = ${target};
    Aim forward = measure_route(p, q);
    Aim backward = measure_route(q, p);
    Point end = ambient_geodesic(p, forward.direction, forward.distance);
    Direction arrival = ambient_ray_tangent(forward.direction, p, q);
    float error = ambient_distance(end, q) + abs(length(forward.direction) - 1.0)
                + length(arrival + backward.direction);
    return vec3(forward.distance, forward.spread2, error);
}` },
        })), oneShot({
            id: 'singular', camera, shading: 'focus', shaders: { focus: `
vec3 focus_shade(Hit hit, Direction view) {
    Aim a = ambient_aim(hit.p, ${type === 'spherical' ? '-hit.p' : 'hit.p'});
    return vec3(a.distance, a.spread2, length(a.direction));
}` },
        })],
        exercises: 'Measure a geodesic between the ends of two perpendicular legs.',
        expected: 'Red measures travel, green area per steradian and blue the combined endpoint and direction errors.',
        witness: {
            size: [4, 4], spp: 1,
            checks: [...routes.map(({ id, d }, strategy) => ({
                kind: 'mean' as const, picture: 'illustration' as const, strategy, label: id + ' length, spreading and reversal',
                value: [d, scale(d) ** 2, 0] as Vec3, tol: 0.0005,
            })), {
                kind: 'mean', picture: 'illustration', strategy: routes.length, label: 'singular connection',
                value: [type === 'spherical' ? Math.PI : 0, 0, 0], tol: 0.000001,
            }],
        },
    };
}
