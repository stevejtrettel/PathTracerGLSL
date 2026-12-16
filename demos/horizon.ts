import type { GroupNode, SceneNode } from '../src/authoring/flatten.js';
import { expMap, parallelTransport, SceneGeometry, tangent } from '../src/authoring/geometry.js';
import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, PrimitiveObject, SceneDescription, Vec3 } from '../src/compiler/types.js';

type Space = SceneDescription['ambientSpace']['type'];

export const horizonModes = [
    ['floor', 'Floor only'], ['single', 'One ball'], ['row', 'Row of balls'],
    ['parallels', 'Parallel lines'], ['colonnade', 'Colonnade'],
] as const;
type Mode = typeof horizonModes[number][0];

export const eyeHeight = 0.32;
export const horizonFov = 76 * Math.PI / 180;

// The pole is the spot on the ground directly under the eye. Carry the
// forward direction up the normal so changing height never pitches the camera.
export function levelCamera(space: Space, height = eyeHeight) {
    const geometry = new SceneGeometry(space);
    const ground = geometry.point([0, 0, 0]);
    const position: Vec3 = [0, height, 0];
    const forward = parallelTransport(tangent(ground, [0, 0, -1]), tangent(ground, position));
    const target = geometry.position(expMap(forward));
    return { type: 'pinhole', position, target, fov: horizonFov } satisfies CameraDescription;
}

// The plane chart is radial about the pole. Inlay one ring every half
// unit, fading the last marks before they merge into the distance.
const limestone = {
    kind: 'glsl', source: `mix(
        vec3(0.445, 0.417, 0.37) * (0.96 + 0.025 * sin(41.0 * uv.x + 2.0 * sin(33.0 * uv.y))
                                      + 0.015 * sin(dot(uv, vec2(127.0, 173.0)))),
        vec3(0.265, 0.124, 0.02),
        (1.0 - smoothstep(0.004, 0.009, abs(mod(length(uv) + 0.25, 0.5) - 0.25)))
        * (1.0 - smoothstep(2.45, 3.0, length(uv))))`,
} as const;

// The local origin is the point of contact. The transported +Y axis is
// the floor normal there, so one radius puts the ball at rest.
function ball(position: Vec3, radius: number, material = 'vermilion'): PrimitiveObject {
    return {
        type: 'sphere', material, transform: { position },
        parameters: { center: [0, radius, 0], radius },
    };
}

const rowCount = 10;
const rowSpacing = 0.4;
const columnHeight = 0.54;
const endHeight = 0.026;
const shaftHalfHeight = columnHeight / 2 - endHeight;

const marble = `vec3(0.76, 0.70, 0.60) * (0.96 - 0.145 * pow(abs(sin(
    dot(p, vec3(33.0, 14.0, 7.0)) + 0.7 * sin(dot(p, vec3(81.0, 32.0, 18.0))))), 24.0))`;

// On the shaft wall uv.y is signed distance along the axis from its midpoint.
function bandedMarble(color: Vec3) {
    const paint = shaftHalfHeight - 0.035;
    const gold = paint - 0.009;
    return {
        kind: 'glsl', source: `mix(
            mix(${marble}, vec3(0.57, 0.28, 0.045), step(${gold}, abs(uv.y))),
            vec3(${color.join(', ')}), step(${paint}, abs(uv.y)))`,
    } as const;
}

function column(position: Vec3, material: string): GroupNode {
    function drum(name: string, y: number, radius: number, halfHeight: number, finish: string): PrimitiveObject {
        return {
            name, type: 'cylinder', material: finish, parameters: { radius, halfHeight },
            transform: { position: [0, y, 0] },
        };
    }
    return {
        kind: 'group', transform: { position },
        children: [
            drum('base', endHeight / 2, 0.043, endHeight / 2, 'marble'),
            drum('shaft', columnHeight / 2, 0.034, shaftHalfHeight, material),
            drum('capital', columnHeight - endHeight / 2, 0.043, endHeight / 2, 'marble'),
        ],
    };
}

function pairedRows(mode: 'parallels' | 'colonnade'): GroupNode[] {
    // Carry -Z to each end of a common X baseline. Both paths start
    // perpendicular to it. Local +Y remains the floor normal along each row.
    function row(x: number, material: string): GroupNode {
        const count = 6;
        return {
            kind: 'group', name: material, transform: { position: [x, 0, 0] },
            children: Array.from({ length: count }, (_, i) => {
                // Straddle the S³ crossing at π/2, leaving it clear in both views.
                const distance = Math.PI / 2 + (i - (count - 1) / 2) * rowSpacing;
                const foot: Vec3 = [0, 0, -distance];
                return mode === 'parallels' ? ball(foot, 0.046, material) : column(foot, material);
            }),
        };
    }
    return [row(-0.30, 'vermilion'), row(0.30, 'blue')];
}

export function horizon(space: Space, mode: Mode = 'row') {
    const label = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' }[space];
    const camera = levelCamera(space);
    const objects: SceneNode[] = [
        { type: 'plane', material: 'stone', parameters: { normal: [0, 1, 0] } },
    ];
    const materials: SceneDescription['materials'] = {
        stone: { model: 'lambert', albedo: limestone },
    };
    if (mode === 'colonnade') {
        materials.marble = { model: 'lambert', albedo: { kind: 'glsl', source: marble } };
        materials.vermilion = { model: 'lambert', albedo: bandedMarble([0.47, 0.029, 0.012]) };
        materials.blue = { model: 'lambert', albedo: bandedMarble([0.01, 0.135, 0.32]) };
    } else if (mode !== 'floor') {
        materials.vermilion = { model: 'lambert', albedo: [0.64, 0.034, 0.014] };
        if (mode === 'parallels') materials.blue = { model: 'lambert', albedo: [0.012, 0.215, 0.47] };
    }
    if (mode === 'single') objects.push(ball([-0.20, 0, -1.06], 0.226));
    if (mode === 'row') {
        // Local -Z is a unit-speed geodesic on the floor. Move the whole
        // row as one rigid group so the oblique view preserves the spacing.
        objects.push({
            kind: 'group', name: 'row',
            transform: { position: [-0.30, 0, -0.60], rotation: { axis: [0, 1, 0], angle: -0.37 } },
            children: Array.from({ length: rowCount }, (_, i) => ball([0, 0, -i * rowSpacing], 0.085)),
        });
    }
    const paired = mode === 'parallels' || mode === 'colonnade';
    if (paired) objects.push(...pairedRows(mode));
    const title = paired ? horizonModes.find(([key]) => key === mode)![1] : 'Horizon';
    const scene: SceneDescription = {
        id: (paired ? mode : 'horizon') + '-' + label, name: title + ' · ' + space,
        ...new SceneGeometry(space).layout(objects),
        materials,
        lights: [{ kind: 'sphere', position: [-1.07, 0.70, -0.43], radius: 0.128, emission: [63, 53, 42] }],
        // S³ has no sky. Every ray from above this plane meets it.
        ...(space === 'spherical' ? {} : { environment: { type: 'constant', color: [0.132, 0.25, 0.4] } }),
    };
    const guide = {
        floor: {
            exercises: 'Look straight ahead over a geodesic plane. The rings mark half-unit distances from the point beneath the eye.',
            expected: 'The horizon lies below eye level in H³ and at eye level in E³. The floor fills the view in S³.',
        },
        row: {
            exercises: `Follow ${rowCount} identical balls along one geodesic on the floor. Their contact points are ${rowSpacing} units apart.`,
            expected: 'The balls crowd together near the horizon in H³. In S³ they shrink, then grow again as the row leaves the frame.',
        },
        parallels: {
            exercises: 'The red and blue rows start perpendicular to the same baseline. Follow each colour into the distance.',
            expected: 'In H³ the rows head for separate points on the horizon. In E³ they share a vanishing point. In S³ they cross and swap sides.',
        },
        colonnade: {
            exercises: 'Each column stands perpendicular to the floor where a red or blue ball sat. The bands mark its row.',
            expected: 'Compare the gaps between the bases and the tops. Uprights spread apart in H³, stay parallel in E³ and lean towards one another in S³.',
        },
    };
    return {
        scene,
        strategies: [
            pathTrace({ id: 'mis', camera, maxBounces: 5, estimator: { directLighting: 'mis' },
                view: { tonemap: { type: 'aces' } } }),
            oneShot({ id: 'normal', camera, shading: 'normal', background: [0.05, 0.1, 0.18] }),
        ],
        ...guide[mode === 'single' ? 'floor' : mode],
    };
}
