import { insertMesh } from '../src/authoring/insertMesh.js';
import { parseOBJ } from '../src/authoring/loadOBJ.js';
import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import type { CameraDescription, MeshObject, SceneDescription, Vec3, Quaternion } from '../src/compiler/types.js';
import bunny from './models/bunny.obj?raw';
import teapot from './models/teapot.obj?raw';
import cactus from './models/cactus.obj?raw';

export const models = {
    bunny: { title: 'Stanford Bunny', obj: bunny },
    teapot: { title: 'Utah teapot', obj: teapot },
    cactus: { title: 'Cactus', obj: cactus },
};

export const meshCamera = {
    type: 'pinhole', position: [0, 0.13, 1.06], target: [0, 0, 0], fov: 64 * Math.PI / 180,
} satisfies CameraDescription;

const strategies = [
    pathTrace({ id: 'mis', camera: meshCamera, maxBounces: 4, estimator: { directLighting: 'mis' } }),
    oneShot({ id: 'normal', camera: meshCamera, shading: 'normal', background: [0.035, 0.045, 0.065] }),
];

// Fit once per selection. Keep the vertices in the object's chart, including
// on radius changes. All three compiler inputs share the same typed arrays.
export function galleryMesh(obj: string): MeshObject {
    const mesh = parseOBJ(obj, { material: 'porcelain', smoothNormals: true });
    const fitted = insertMesh(mesh, [0, 0, 0], 1);
    if (mesh.normals?.some(n => !Number.isFinite(n)) || mesh.uvs?.some(n => !Number.isFinite(n))) {
        throw new Error('Invalid OBJ normals or UVs.');
    }
    return fitted;
}

interface GalleryPose {
    position?: Vec3;
    rotation?: Quaternion | { axis: Vec3; angle: number };
}

export function meshGallery(mesh: MeshObject, radius: number, pose: GalleryPose = {}) {
    if (!(radius > 0 && radius < Math.PI / 2)) throw new Error('Choose an intrinsic radius between zero and π/2 for all three views.');
    const scale = mesh.transform?.scale;
    if (typeof scale !== 'number') throw new Error('Fit the OBJ with galleryMesh first.');
    return meshStudio({ ...mesh, transform: { ...pose, scale: scale * radius } });
}

export function meshStudio(model: MeshObject) {
    const studio: Pick<SceneDescription, 'objects' | 'materials' | 'lights'> = {
        objects: [
            model,
            { type: 'sphere', parameters: { radius: 1.85 }, material: 'studio' },
        ],
        materials: {
            porcelain: { model: 'lambert', albedo: [0.86, 0.67, 0.43] },
            studio: { model: 'lambert', albedo: [0.06, 0.095, 0.155] },
        },
        lights: [
            { kind: 'sphere', position: [-0.76, 0.88, 0.84], radius: 0.34, emission: [21, 19, 17] },
            { kind: 'sphere', position: [0.99, 0.54, 0.87], radius: 0.26, emission: [7, 10, 16] },
        ],
    };
    return (type: SceneDescription['ambientSpace']['type']) => ({
        scene: { ...studio, id: 'mesh-gallery-' + type, name: 'Mesh gallery · ' + type, ambientSpace: { type } },
        strategies,
    });
}
