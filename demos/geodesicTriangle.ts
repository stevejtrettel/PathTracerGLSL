import type { GroupNode } from '../src/authoring/flatten.js';
import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import { SceneGeometry, shortestSegment, tangent, type Segment, type Tangent } from '../src/authoring/geometry.js';
import type { CameraDescription, PrimitiveObject, SceneDescription, Vec3 } from '../src/compiler/types.js';

export const triangleCamera = {
    type: 'pinhole', position: [0, 0, 0.92], target: [0, 0, 0], fov: 56 * Math.PI / 180,
} satisfies CameraDescription;

export const triangleLeg = 0.55;

function bead(name: string, position: Vec3, material: string, radius = 0.064): PrimitiveObject {
    return { name, type: 'sphere', material, parameters: { radius }, transform: { position } };
}

export function geodesicTriangle(type: SceneDescription['ambientSpace']['type'], leg = triangleLeg) {
    if (!(leg > 0 && Number.isFinite(leg)) || (type === 'spherical' && leg >= Math.PI)) {
        throw new RangeError('Triangle legs must be positive finite distances and below π in S³');
    }
    const geometry = new SceneGeometry(type);
    const origin: Vec3 = [0, 0, 0], a: Vec3 = [leg, 0, 0], b: Vec3 = [0, leg, 0];
    const O = geometry.point(origin), A = geometry.point(a), B = geometry.point(b);
    const normal = tangent(O, [0, 0, 1]);
    // Each edge has its own local frame. +Y follows the directed edge
    // and +Z stays normal to the plane. The marker on +X shows the roll.
    function rod(name: string, edge: Segment, material: string, startNormal: Tangent): GroupNode {
        const halfHeight = edge.length / 2;
        const frame = geometry.frame(edge.at(halfHeight), edge.transport(startNormal, halfHeight));
        return {
            kind: 'group', name, transform: frame.transform(),
            children: [{ name: 'rod', type: 'cylinder', material, parameters: { radius: 0.025, halfHeight } }],
        };
    }

    const OA = shortestSegment(O, A);
    const AB = shortestSegment(A, B);
    const BO = shortestSegment(B, O);
    // Carry each normal to the exact point used by the next edge.
    const gold = rod('AB', AB, 'gold', OA.transport(normal));
    gold.children.push(bead('marker', [0.034, 0, 0], 'coral', 0.032));

    // Recentre the whole assembly by one isometry after constructing it.
    const triangle: GroupNode = {
        kind: 'group', name: 'triangle', transform: { position: [-leg / 2, -leg / 2, 0] },
        children: [
            bead('O', origin, 'coral'), bead('A', a, 'jade'), bead('B', b, 'jade'),
            rod('OA', OA, 'ivory', normal),
            gold,
            rod('BO', BO, 'ivory', shortestSegment(O, B).transport(normal)),
        ],
    };
    const label = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' }[type];
    const scene: SceneDescription = {
        id: 'triangle-' + label, name: 'Geodesic triangle · ' + type,
        ...geometry.layout([triangle, bead('studio', origin, 'studio', 1.85)]),
        materials: {
            ivory: { model: 'lambert', albedo: [0.85, 0.82, 0.72] },
            gold: { model: 'lambert', albedo: [0.98, 0.49, 0.055] },
            coral: { model: 'lambert', albedo: [0.91, 0.12, 0.06] },
            jade: { model: 'lambert', albedo: [0.035, 0.59, 0.51] },
            studio: { model: 'lambert', albedo: [0.045, 0.075, 0.13] },
        },
        lights: [
            { kind: 'sphere', position: [-0.68, 0.81, 0.78], radius: 0.34, emission: [21, 19, 17] },
            { kind: 'sphere', position: [0.86, -0.24, 0.65], radius: 0.22, emission: [7, 10, 16] },
        ],
    };
    return {
        scene, closingLength: AB.length,
        strategies: [
            pathTrace({ id: 'mis', camera: triangleCamera, maxBounces: 4, estimator: { directLighting: 'mis' } }),
            oneShot({ id: 'normal', camera: triangleCamera, shading: 'normal' }),
        ],
        exercises: `Construct a right triangle from two perpendicular geodesic legs of length ${leg}.`,
        expected: `The gold edge measures ${AB.length.toFixed(4)} units between the jade beads. The coral marker lies outside the triangle.`,
    };
}
