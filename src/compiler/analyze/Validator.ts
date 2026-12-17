// compiler/analyze/Validator.ts
// Orchestrates scene-level (once per compileScene) and strategy-level validation.

import type { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import { AMBIENT_SPACES } from '../../components/ambient/index.js';
import type { SceneDescription, RenderStrategy } from '../types.js';
import type { SceneFeatures } from './types.js';
import {
    collectParamPaths,
    validateExpressionParams,
    validateFinite,
    validateParamNamespace,
} from './validator/helpers.js';
import {
    validateSceneEnvironment,
    validateSceneLights,
    validateSceneMaterialsAndMedia,
} from './validator/materialsAndLights.js';
import { validateSceneObjects } from './validator/geometry.js';
import { validateCurvedSpaceScene, validateCurvedSpaceStrategy } from './validator/curvedSpace.js';
import { validateStrategyChecks } from './validator/strategy.js';

/**
 * Validate scene-level invariants (strategy-independent).
 * Runs once per `compileScene` before the strategy loop.
 */
export function validateScene(
    features: SceneFeatures,
    scene: SceneDescription,
    bag: DiagnosticBag,
): void {
    const ambientSupported = Object.hasOwn(AMBIENT_SPACES, features.ambientSpace);
    if (!ambientSupported) {
        bag.error('invalid-setting', `Ambient space '${features.ambientSpace}' not yet supported`)
            .add();
    }

    validateSceneLights(features, scene, bag);

    validateFinite(scene.objects, 'objects', bag);
    validateFinite(scene.materials, 'materials', bag);
    validateFinite(scene.lights, 'lights', bag);
    validateFinite(scene.environment, 'environment', bag);

    validateExpressionParams(scene.materials, 'materials', bag);

    const scenePaths = new Set<string>();
    collectParamPaths(scene, scenePaths);
    validateParamNamespace(scenePaths, bag);

    validateSceneMaterialsAndMedia(scene, bag);
    validateSceneEnvironment(scene, bag);
    // Validate scene objects (including mesh buffers) before curved-space intrinsic
    // scale checks read meshExtent(o.positions).
    validateSceneObjects(scene, bag);

    if (ambientSupported && features.ambientSpace !== 'euclidean') {
        validateCurvedSpaceScene(features, scene, bag);
    }
}

/**
 * Validate strategy-level invariants against an analyzed scene.
 * Runs once per strategy in `compileScene`.
 */
export function validateStrategy(
    features: SceneFeatures,
    scene: SceneDescription,
    strategy: RenderStrategy,
    bag: DiagnosticBag,
): void {
    if (Object.hasOwn(AMBIENT_SPACES, features.ambientSpace) && features.ambientSpace !== 'euclidean') {
        validateCurvedSpaceStrategy(features, scene, strategy, bag);
    }
    validateStrategyChecks(features, scene, strategy, bag);
}

/**
 * Validate scene + strategy against current compiler capabilities.
 *
 * Populates the provided DiagnosticBag with errors/warnings using
 * proper error codes from the error system.
 */
export function validate(
    features: SceneFeatures,
    scene: SceneDescription,
    strategy: RenderStrategy,
    bag: DiagnosticBag,
): void {
    validateScene(features, scene, bag);
    validateStrategy(features, scene, strategy, bag);
}
