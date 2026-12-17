// compiler/analyze/Analyzer.ts

import { emissionMayBeNonzero } from '../../components/color/values.js';
import type { SceneDescription } from '../types.js';
import { isEmissiveMedium, isInstancedObject, isMeshObject, mediumMayScatter } from '../types.js';
import type { MaterialUse, SceneFeatures } from './types.js';
import { samplableEmitterObjects } from '../plan/dataTenants.js';


/** Conservative structural reachability. No visibility, camera or slider-default
 * assumptions. Validation still checks every definition, including unused ones. */
export function materialUseOf(scene: SceneDescription): MaterialUse {
    const boundaries = new Set<string>();
    for (const obj of scene.objects) {
        boundaries.add(isInstancedObject(obj) ? obj.prototype.material : obj.material);
    }
    const media = new Set<string>();
    for (const [name, mat] of Object.entries(scene.materials)) {
        if (mat.medium !== undefined && (boundaries.has(name) || name === scene.ambientMedium)) media.add(name);
    }
    return { boundaries, media };
}

export function analyze(scene: SceneDescription): SceneFeatures {
    const materials = materialUseOf(scene);
    const media = [...materials.media].map(name => scene.materials[name].medium!);

    // --- Lighting: every AUTHORED light counts (registered or not — authoring INTENT,
    // so the no-lights check never stacks on a per-light kind rejection) + every scene
    // object that becomes a samplable light (the one census, shared with the Validator
    // and the light roster).
    const totalLightCount = scene.lights.length + samplableEmitterObjects(scene).length;

    // --- Environment as a light (T3/T4, D6): tabulated kinds default TRUE, constant opt-in, none never.
    const env = scene.environment;
    let envSamplable = false;
    if (env?.type === 'image' || env?.type === 'procedural') {
        envSamplable = env.sampleAsLight !== false;
    } else if (env?.type === 'constant') {
        // color is now a SCENE_VALUE (SpectrumValue): a driven {param} color counts as
        // maybe-nonzero (the maybe-emitting rule); a constant is checked directly.
        const c = env.color;
        const colorMaybeNonzero = emissionMayBeNonzero(c);
        envSamplable = env.sampleAsLight === true && (env.intensity ?? 1) > 0 && colorMaybeNonzero;
    }

    return {
        ambientSpace: scene.ambientSpace.type,
        materials,
        geometry: {
            hasMeshes: scene.objects.some((o) => isMeshObject(o) || (isInstancedObject(o) && isMeshObject(o.prototype))),
        },
        lighting: {
            totalLightCount,
        },
        media: {
            // A named exterior is a reference even before validation resolves it.
            hasMedia: scene.ambientMedium !== undefined || media.length > 0,
            hasScatteringMedia: media.some(mediumMayScatter),
            hasEmissiveMedia: media.some(isEmissiveMedium),
            hasNullInterfaces: [...materials.boundaries].some(name => scene.materials[name]?.model === 'none'),
        },
        environment: {
            samplable: envSamplable,
        },
    };
}
