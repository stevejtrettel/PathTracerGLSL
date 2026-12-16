import { SceneGeometry, logMap, shortestSegment, tangent } from '../src/authoring/geometry.js';
import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, PrimitiveObject, RenderStrategy, SceneDescription, Vec3 } from '../src/compiler/types.js';

// Two rings of the {3,7} tessellation in the plane z = 0 inside H³.
// Bisect one equilateral triangle. Its angles are 2π/7, so the right
// triangle has sin(π/7) = sinh(edge/2) / sinh(edge).
const turn = 2 * Math.PI / 7;
const edge = 2 * Math.acosh(0.5 / Math.sin(turn / 2));
const geometry = new SceneGeometry('hyperbolic');
const pole = geometry.point([0, 0, 0]);
const normal = tangent(pole, [0, 0, 1]);

function bead(center: Vec3, material: string): PrimitiveObject {
    return { type: 'sphere', parameters: { center, radius: 0.30 * edge }, material };
}

const objects = [bead([0, 0, 0], 'sun')];
for (let i = 0; i < 7; i++) {
    const a = Math.PI / 2 + i * turn;
    const center: Vec3 = [edge * Math.cos(a), edge * Math.sin(a), 0];
    objects.push(bead(center, 'sea'));

    // At each first-ring vertex, +Y points back to the pole and +Z
    // stays perpendicular to the tessellation plane.
    const vertex = geometry.point(center);
    const radial = shortestSegment(pole, vertex);
    const frame = geometry.frame(logMap(vertex, pole), radial.transport(normal));

    // Of the seven directions, 0 returns to the pole, 1 and 6 stay on
    // the first ring, and 5 duplicates direction 2 of the adjacent star.
    for (const k of [2, 3, 4]) {
        const local: Vec3 = [edge * Math.sin(k * turn), edge * Math.cos(k * turn), 0];
        objects.push(bead(frame.position(local), k === 2 ? 'coral' : 'iris'));
    }
}

export const hyperbolicScene: SceneDescription = {
    id: 'h3-seven', name: 'Seven triangles at a vertex',
    ...geometry.layout([
        ...objects,
        // A luminous sphere outside the pinhole view. Paths find it by
        // intersecting the same geometry as the beads on the tessellation.
        { type: 'sphere', parameters: { center: [-0.4953809745106415, 0.6257443888555472, 1.9450221420259926], radius: 0.95 }, material: 'lamp' },
    ]),
    materials: {
        sun: { model: 'lambert', albedo: [1, 0.60, 0.06] },
        sea: { model: 'lambert', albedo: [0.03, 0.66, 0.61] },
        coral: { model: 'lambert', albedo: [0.98, 0.19, 0.10] },
        iris: { model: 'lambert', albedo: [0.28, 0.26, 0.77] },
        lamp: { model: 'emitter', emission: [17, 15, 12] },
    },
    // Ink probes visibility to this point. The path tracer sees the lamp and sky.
    lights: [{ kind: 'point', position: [-0.9958530634011494, 1.493779595101724, 1.2448163292514367], emission: 1 }],
    environment: { type: 'constant', color: [0.042, 0.063, 0.12] },
};

const camera: CameraDescription = {
    type: 'pinhole', position: [0, 0, 1.47], target: [0, 0, 0], fov: 1.04,
};
export const hyperbolicStrategies: RenderStrategy[] = [
    oneShot({
        id: 'ink', camera, shading: 'ink', background: [1, 0.97, 0.90],
        probes: {
            shadow: { type: 'hard', light: 0 },
            reflection: { type: 'firstHit', shading: 'flat' },
        },
    }),
    pathTrace({ camera, estimator: { directLighting: 'none' }, maxBounces: 6 }),
    oneShot({ id: 'normal', camera, shading: 'normal' }),
];
