// compiler/analyze/validator/curvedSpace.ts
// Curved-space capability gates, split into once-per-scene and per-strategy checks.

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { AMBIENT_SPACES } from '../../../components/ambient/index.js';
import { PRIMITIVES } from '../../../components/geometry/index.js';
import { meshExtent } from '../../../components/intersection/mesh/mesh.js';
import { lightSamplerSource } from '../../../components/lights/index.js';
import { MATERIAL_MODELS } from '../../../components/materials/index.js';
import {
    isGlslExpression,
    isHeterogeneousMedium,
    isInstancedObject,
    isMeshObject,
    isValueParam,
    mediumIsDeflecting,
    type RenderStrategy,
    type SceneDescription,
} from '../../types.js';
import { meshScaleLimit, primitiveScaleLimit } from '../intrinsicScale.js';
import type { SceneFeatures } from '../types.js';

/** Scene-level curved-space gates (independent of strategy). */
export function validateCurvedSpaceScene(features: SceneFeatures, scene: SceneDescription, bag: DiagnosticBag): void {
    const ambient = features.ambientSpace;
    const space = AMBIENT_SPACES[ambient];
    const reject = (reason: string) => bag.addError('invalid-setting', `Ambient space '${ambient}': ${reason}`);
    const curvature = scene.ambientSpace.parameters?.curvature;
    if (curvature !== undefined && curvature !== space.curvature) reject(`curvature must be ${space.curvature}.`);
    if (!space.hasSky && scene.environment && scene.environment.type !== 'none') {
        reject('a closed great circle has no sky.');
    }
    if (scene.ambientMedium !== undefined) reject('only interior media are supported.');
    for (const name of features.materials.media) {
        const { model, medium } = scene.materials[name];
        if (!medium || name === scene.ambientMedium) continue;
        if (model !== 'none' && !MATERIAL_MODELS[model]?.capabilities.transmission) {
            reject(`material '${name}' needs a null or dielectric boundary for its medium.`);
        }
        if (isHeterogeneousMedium(medium) || isGlslExpression(medium.phase_g) || mediumIsDeflecting(medium)) {
            reject(`material '${name}' supports only homogeneous media without a gradient index.`);
        }
    }
    if (scene.environment && !['none', 'constant'].includes(scene.environment.type)) reject('use a constant sky or no environment.');
    if (scene.environment?.type === 'constant' && scene.environment.sampleAsLight) reject('omit sampleAsLight on the sky. Sky radiance is scored on misses.');
    for (const light of scene.lights) {
        if (!lightSamplerSource(light.kind, features.ambientSpace)) reject(`no intrinsic sampler for '${light.kind}' lights.`);
    }
    scene.objects.forEach((o, i) => {
        if (isInstancedObject(o)) return reject(`object ${i} uses unsupported ${o.kind} geometry.`);
        if (isMeshObject(o)) {
            if (o.closed) reject(`object ${i} needs a thin mesh. Closed mesh containment is Euclidean.`);
        } else {
            if (!PRIMITIVES[o.type]?.intrinsic?.[ambient]) reject(`object ${i} has no intrinsic implementation for '${o.type}'.`);
            if (PRIMITIVES[o.type]?.intrinsicSdfOnly && o.backend === 'analytic') {
                reject(`object ${i} only supports the sdf backend for '${o.type}'.`);
            }
        }
        const limit = isMeshObject(o) ? meshScaleLimit(ambient, meshExtent(o.positions)) : primitiveScaleLimit(ambient, o);
        const size = o.transform?.scale;
        const initial = isValueParam(size) ? size.default ?? 1 : size ?? 1;
        if (limit && initial >= limit.below) reject(`object ${i} needs ${limit.reason}.`);
        if (isValueParam(size)) {
            const floor = size.min !== undefined && size.min > 0 ? size.min : 1e-6;
            if (initial < floor || (size.max !== undefined && (!Number.isFinite(size.max) || initial > size.max))) {
                reject(`object ${i} needs a scale default within the positive slider range.`);
            }
        }
    });
}

/** Strategy-level curved-space gates. */
export function validateCurvedSpaceStrategy(
    features: SceneFeatures,
    _scene: SceneDescription,
    strategy: RenderStrategy,
    bag: DiagnosticBag,
): void {
    const { measurement, estimator } = strategy;
    const ambient = features.ambientSpace;
    const space = AMBIENT_SPACES[ambient];
    const reject = (reason: string) => bag.addError('invalid-setting', `Ambient space '${ambient}': ${reason}`);
    if (space.hasAntipode) {
        const { position, target } = measurement.camera;
        if (Array.isArray(position) && Array.isArray(target) &&
            Math.hypot(...space.relativePosition(position, target)) < 1e-12) {
            reject('camera and target must be distinct and non-antipodal.');
        }
    }
    if (measurement.camera.type !== 'pinhole') reject('use a pinhole camera.');
    if ((measurement.color ?? 'rgb') !== 'rgb') reject('only RGB is supported.');
    if (estimator.lightSelection === 'bvh') reject('light BVH selection uses Euclidean bounds.');
    if (estimator.objectDispatch === 'table') reject("table dispatch uses Euclidean boxes. Use 'unrolled'.");
    if (features.media.hasNullInterfaces && estimator.directLighting !== 'none' && !AMBIENT_SPACES[ambient].crossingSegment) {
        reject('direct lighting across null interfaces needs resumable geodesic segments.');
    }
    if (estimator.mediumLightSampling === 'equiangular' && !AMBIENT_SPACES[ambient].equiangular) {
        reject('equiangular sampling is unsupported. Use vertex sampling.');
    }
}
