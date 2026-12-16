import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, PrimitiveObject, SceneDescription, Vec3 } from '../src/compiler/types.js';

// Five inward-facing geodesic planes. The front is open in every space.
// At this offset even the H³ rear corners are finite (3 tanh²(h) < 1).
function wall(normal: Vec3, material = 'chalk'): PrimitiveObject {
    return { type: 'plane', parameters: { normal, offset: 0.51 }, material };
}

// Keep the same exponential coordinates. Clearance from a plane varies
// with curvature, so leave enough space for the balls in all three rooms.
const walls = [wall([1, 0, 0], 'red'), wall([-1, 0, 0], 'green'), wall([0, 1, 0]), wall([0, -1, 0]), wall([0, 0, 1])];
const room: Pick<SceneDescription, 'objects' | 'materials' | 'lights'> = {
    objects: [
        ...walls,
        { type: 'sphere', parameters: { center: [-0.246, -0.283, -0.09], radius: 0.208 }, material: 'silver' },
        { type: 'sphere', parameters: { center: [0.221, -0.308, 0.105], radius: 0.182 }, material: 'glass' },
    ],
    materials: {
        chalk: { model: 'lambert', albedo: [0.77, 0.75, 0.695] },
        red: { model: 'lambert', albedo: [0.78, 0.052, 0.031] },
        green: { model: 'lambert', albedo: [0.037, 0.54, 0.24] },
        silver: { model: 'mirror', f0: [0.95, 0.96, 0.98] },
        glass: { model: 'dielectric', ior: 1.51 },
    },
    lights: [{ kind: 'sphere', position: [0, 0.34, -0.04], radius: 0.135, emission: [9.6, 9.3, 8.7] }],
};

export const cornellCamera = {
    type: 'pinhole', position: [0, 0, 1.1], target: [0, 0, 0], fov: 76 * Math.PI / 180,
} satisfies CameraDescription;

const paths = [
    pathTrace({ id: 'mis', camera: cornellCamera, maxBounces: 10, estimator: { directLighting: 'mis' } }),
    pathTrace({ id: 'nee', camera: cornellCamera, maxBounces: 10, estimator: { directLighting: 'nee' } }),
    pathTrace({ id: 'bsdf', camera: cornellCamera, maxBounces: 10, estimator: { directLighting: 'none' } }),
];
const strategies = [
    ...paths,
    oneShot({ id: 'normal', camera: cornellCamera, shading: 'normal' }),
];

const rooms = {
    hyperbolic: ['cornell-h3', 'H³'], euclidean: ['cornell-e3', 'E³'], spherical: ['cornell-s3', 'S³'],
};

export function cornellBoxIn(type: SceneDescription['ambientSpace']['type']) {
    const [id, label] = rooms[type];
    return {
        scene: { id, name: 'Shared Cornell box in ' + label, ambientSpace: { type }, ...room },
        strategies,
        exercises: 'Compare MIS (1), direct lamp sampling (2), BSDF sampling (3) and normals (4).',
        expected: 'The back wall changes apparent size with curvature. All three rooms use the same camera and light.',
    };
}

// The disk and ceiling share the same normal axis at their centres.
export function diskCornell(type: SceneDescription['ambientSpace']['type']) {
    const box = cornellBoxIn(type);
    const lamp = {
        kind: 'disk', position: [0, 0.48, 0], normal: [0, -1, 0], radius: 0.22,
        emission: [11, 10.5, 9.75],
    } satisfies SceneDescription['lights'][number];
    return {
        ...box,
        scene: { ...box.scene, id: 'disk-' + box.scene.id, name: box.scene.name + ' with a disk light', lights: [lamp] },
        expected: 'The ceiling disk lights the room from its lower face. Compare the penumbrae and the lamp reflected in the silver ball.',
    };
}

// The clear and amber rooms differ only in the interior of the glass.
// A diameter of 0.364 transmits about 92%, 53% and 6% before Fresnel losses.
export function tintedCornell(type: SceneDescription['ambientSpace']['type']) {
    const box = diskCornell(type);
    const { materials } = box.scene;
    const sigma_a: Vec3 = [0.22, 1.75, 7.6];
    return {
        ...box,
        scene: {
            ...box.scene,
            id: 'tinted-' + box.scene.id,
            name: box.scene.name + ' and amber glass',
            materials: { ...materials, glass: { ...materials.glass, medium: { sigma_a } } },
        },
        strategies: paths,
        exercises: 'Compare MIS (1), direct lamp sampling (2) and BSDF sampling (3) with absorption inside the glass.',
        expected: 'A longer path through the ball absorbs more blue. The reflection at the front surface stays clear.',
    };
}

// The eye starts outside the fog. The lamp and both balls are inside.
// Crossing the fog boundary changes the medium without bending the ray.
export function fogCornell(type: SceneDescription['ambientSpace']['type']) {
    const box = tintedCornell(type);
    const fog = { model: 'none', medium: { sigma_s: 0.52, sigma_a: 0.055, phase_g: 0.2 } };
    const volume: PrimitiveObject = { type: 'sphere', parameters: { radius: 0.96 }, material: 'fog' };
    return {
        ...box,
        scene: {
            ...box.scene,
            id: 'fog-' + rooms[type][0],
            name: 'Fog and amber glass · ' + rooms[type][1],
            materials: { ...box.scene.materials, fog },
            objects: [...box.scene.objects, volume],
        },
        exercises: 'Compare MIS (1), direct lamp sampling (2) and path sampling (3) with fog around the spheres.',
        expected: 'The lamp lights the air. The amber sphere displaces the fog and absorbs light inside the glass.',
    };
}

// Same air, walls and glass. Only the lamp changes.
export function beamCornell(type: SceneDescription['ambientSpace']['type']) {
    const box = fogCornell(type);
    const lamp = {
        kind: 'softbeam', position: [0, 0.48, 0], direction: [0, -1, 0],
        radius: 0.095, divergence: 0.29, emission: [125, 119, 111],
    } satisfies SceneDescription['lights'][number];
    return {
        ...box,
        scene: {
            ...box.scene, id: 'beam-' + rooms[type][0],
            name: 'Soft beam in fog · ' + rooms[type][1], lights: [lamp],
        },
        expected: 'Compare the width of the light shaft and the footprint on the floor under the same aperture.',
    };
}

// An infinitesimal lamp needs explicit light sampling. A BSDF-only walk
// has zero probability of hitting it, so offer the two direct estimators.
export function pointSourceCornell(type: SceneDescription['ambientSpace']['type'], kind: 'point' | 'spot') {
    const spot = kind === 'spot';
    const box = spot ? fogCornell(type) : tintedCornell(type);
    const lamp: SceneDescription['lights'][number] = spot
        ? { kind: 'spot', position: [0, 0.43, 0], direction: [0, -1, 0], angle: 0.42, emission: [3.6, 3.4, 3.1] }
        : { kind: 'point', position: [0, 0.34, -0.04], emission: [0.56, 0.53, 0.49] };
    return {
        scene: {
            ...box.scene, id: kind + '-' + rooms[type][0],
            name: (spot ? 'Spotlight in fog' : 'Point light and amber glass') + ' · ' + rooms[type][1],
            lights: [lamp],
        },
        strategies: box.strategies.filter(s => s.id !== 'bsdf'),
        exercises: 'Compare MIS (1) and direct light sampling (2). Both sample one connection per draw.',
        expected: spot
            ? 'Look for the cone in the fog and compare its width at the floor.'
            : 'Compare the hard shadows under the spheres and the brightness of the back wall.',
    };
}

// Tile widths are lengths in the tangent plane at the foot of each wall.
// The front face of the box uses the same chart as the back wall.
const tiledRoom = {
    lights: room.lights,
    objects: [
        ...walls,
        { type: 'box', parameters: { halfSize: [0.148, 0.201, 0.148] }, material: 'tiles',
            transform: { position: [-0.206, -0.224, -0.084], rotation: { axis: [0, 1, 0] as Vec3, angle: 0.46 } } },
        { type: 'sphere', parameters: { radius: 0.18 }, material: 'agate', transform: { position: [0.202, -0.295, 0.10] as Vec3 } },
    ],
    materials: {
        red: room.materials.red, green: room.materials.green,
        chalk: { model: 'lambert', albedo: { kind: 'glsl', source: `
            mix(vec3(0.30, 0.26, 0.22), vec3(0.82, 0.78, 0.68),
                smoothstep(0.012, 0.031, 0.5 - max(abs(fract(6.0*uv.x)-0.5), abs(fract(6.0*uv.y)-0.5))))` } },
        tiles: { model: 'checker', uv_scale: 16, albedo_a: [0.035, 0.13, 0.22], albedo_b: [0.86, 0.74, 0.51] },
        agate: { model: 'lambert', albedo: { kind: 'glsl', source: `
            mix(vec3(0.34, 0.055, 0.018), vec3(0.97, 0.62, 0.22),
                0.5 + 0.5*cos(118.0*p.y + 4.0*sin(18.0*p.x + 7.0*p.z) + 2.0*sin(26.0*p.z)))` } },
    },
} satisfies Pick<SceneDescription, 'objects' | 'materials' | 'lights'>;

export function texturedCornell(type: SceneDescription['ambientSpace']['type']) {
    const label = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' }[type];
    return {
        scene: { ...tiledRoom, ambientSpace: { type }, id: 'tiles-' + label, name: 'Tiled Cornell box · ' + type },
        strategies,
        exercises: 'Plane and box UVs with an object-local agate pattern.',
        expected: 'The grid changes with distance from each wall centre. The checkered block carries its grid through a turn.',
    };
}
