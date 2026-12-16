import { insertMesh } from '../src/authoring/insertMesh.js';
import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, SceneDescription } from '../src/compiler/types.js';

export const shapesCamera = { type: 'pinhole', position: [0, 0.19, 1.28], target: [0, 0, 0], fov: 0.96 } satisfies CameraDescription;
const diamond = insertMesh({
    kind: 'mesh', material: 'gold',
    positions: new Float32Array([0, 1, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, -1]),
    indices: new Uint32Array([0, 3, 2, 0, 4, 3, 0, 5, 4, 0, 2, 5, 1, 2, 3, 1, 3, 4, 1, 4, 5, 1, 5, 2]),
}, [0, 0.16, 0], 0.112);

const studio: Pick<SceneDescription, 'objects' | 'materials' | 'lights'> = {
    objects: [
        { type: 'halfspace', parameters: { normal: [0, 0, 1], offset: 0.5 }, material: 'blue' },
        { type: 'slab', transform: { position: [0, -0.33, 0] }, parameters: { halfWidth: 0.035 }, material: 'ivory' },
        { type: 'tube', transform: { position: [-0.48, 0, -0.24] }, parameters: { radius: 0.061 }, material: 'gold' },
        { type: 'capsule', transform: { position: [-0.30, -0.04, 0.05] }, parameters: { radius: 0.09, halfHeight: 0.145 }, material: 'coral' },
        { type: 'box', transform: { position: [0.31, -0.15, 0.06], rotation: { axis: [0, 1, 0], angle: 0.46 } },
            parameters: { halfSize: [0.093, 0.115, 0.105] }, material: 'coral' },
        { type: 'cylinder', transform: { position: [0, -0.185, 0] }, parameters: { radius: 0.114, halfHeight: 0.108 }, material: 'ivory' },
        { type: 'torus', transform: { rotation: { axis: [1, 0, 0], angle: 0.22 } },
            parameters: { ringRadius: 0.139, tubeRadius: 0.038 }, material: 'jade' },
        diamond,
    ],
    materials: {
        ivory: { model: 'lambert', albedo: [0.82, 0.79, 0.71] },
        blue: { model: 'lambert', albedo: [0.085, 0.15, 0.25] },
        coral: { model: 'lambert', albedo: [0.85, 0.18, 0.09] },
        gold: { model: 'lambert', albedo: [0.98, 0.56, 0.095] },
        jade: { model: 'lambert', albedo: [0.045, 0.60, 0.48] },
    },
    lights: [{ kind: 'sphere', position: [0.29, 0.56, 0.4], radius: 0.16, emission: [16, 15, 14] }],
};

const solids: SceneDescription['objects'] = [
    { type: 'disk', transform: { position: [0, -0.28, 0] }, parameters: { radius: 0.55 }, material: 'ivory' },
    { type: 'prism', transform: { position: [-0.28, -0.12, 0] }, parameters: { halfHeight: 0.13, inradius: 0.085, sides: 6 }, material: 'jade' },
    { type: 'pyramid', transform: { position: [0, -0.075, 0.06] }, parameters: { halfHeight: 0.19, inradius: 0.135, sides: 4 }, material: 'gold' },
    { type: 'roundedBox', transform: { position: [0.29, -0.14, 0] }, parameters: { halfSize: [0.078, 0.073, 0.07], radius: 0.036 }, material: 'coral' },
    { type: 'shell', transform: { position: [0, 0.255, 0] }, parameters: { radius: 0.088, halfWidth: 0.01 }, material: 'ivory' },
    { type: 'cone', transform: { position: [-0.35, 0.12, -0.2] }, parameters: { halfAngle: 0.31 }, material: 'coral' },
    { type: 'wedge', transform: { position: [0.41, 0.18, 0] }, parameters: { halfAngle: 0.26 }, material: 'jade' },
];

export function intrinsicShapes(type: SceneDescription['ambientSpace']['type'], second = false) {
    const camera = shapesCamera;
    const label = { hyperbolic: 'h3', euclidean: 'e3', spherical: 's3' }[type];
    return {
        scene: {
            id: (second ? 'solids-' : 'shapes-') + label,
            name: (second ? 'Solids and disk · ' : 'Intrinsic shapes · ') + type,
            ambientSpace: { type }, ...studio, objects: second ? solids : studio.objects,
        },
        strategies: [
            pathTrace({ id: 'mis', camera, maxBounces: 4, estimator: { directLighting: 'mis' } }),
            oneShot({ id: 'normal', camera, shading: 'normal' }),
        ],
        exercises: second ? 'Compare a disk, shell, cone, wedge and three solids.' : 'Compare seven intrinsic fields and an inserted triangle mesh across all three spaces.',
        expected: second ? 'A hexagonal prism, pyramid and rounded box sit over a disk.' : 'A faceted gold diamond floats over a jade ring between a capsule and a box.',
    };
}
