import type { SceneDescription, Transform, Vec3 } from './types.js';

// Compatibility at the scene boundary only. Descriptors, bounds and shader
// records have exactly one shape schema, with no position on marched-only fields.
const migrated = new Set(['tube', 'slab', 'capsule', 'shell', 'roundedBox', 'cone', 'wedge', 'prism', 'pyramid']);

export function migrateFieldCenters(scene: SceneDescription, warnings: Set<string>): SceneDescription {
    if (!scene || !Array.isArray(scene.objects)) return scene;
    let objects: SceneDescription['objects'] | undefined;
    scene.objects.forEach((obj, i) => {
        if (!obj || typeof obj !== 'object' || 'kind' in obj || !migrated.has(obj.type) || obj.parameters?.center === undefined || obj.transform) return;
        const { center, ...parameters } = obj.parameters;
        const position = center as Vec3;
        const transform: Transform = { position };
        // Old spherical centres used the left-invariant basis. Cancel the
        // new radial transport so legacy files keep their original orientation.
        if (scene.ambientSpace?.type === 'spherical'
            && Array.isArray(position) && position.length === 3
            && position.every((c) => typeof c === 'number' && Number.isFinite(c))) {
            const angle = Math.hypot(...position);
            if (angle > 0) transform.rotation = { axis: position.map(x => x / angle) as Vec3, angle };
        }
        objects ??= scene.objects.slice();
        objects[i] = { ...obj, parameters, transform };
        warnings.add(`Object ${i} (${obj.type}): parameters.center is deprecated. Use transform.position.`);
    });
    return objects ? { ...scene, objects } : scene;
}
