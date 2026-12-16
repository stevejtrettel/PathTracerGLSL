// authoring/strategy.ts — strategy-level authoring sugar.
//
// The camera POSE is measurement data (compiler/types.ts CameraPose): without it,
// (scene, strategy) does not determine the converged image. Strategy literals are
// shared across scenes, so the suite pattern is one shared strategy + a per-scene
// pose wrap at registry time.

import type { CameraDescription, IllustrationDescription, MeasurementDescription, RenderStrategy, Vec3 } from '../compiler/types.js';

export type PathTraceOptions = Omit<MeasurementDescription, 'response' | 'illustration' | 'maxBounces'> & {
    id?: string;
    maxBounces?: number;
    estimator?: Partial<RenderStrategy['estimator']>;
    view?: RenderStrategy['view'];
};

/** The same ordinary strategy as a hand-written radiance measurement. */
export function pathTrace({
    id = 'pathtracer', maxBounces = 8, estimator, view = { tonemap: { type: 'reinhard' } }, ...measurement
}: PathTraceOptions): RenderStrategy {
    return {
        id,
        measurement: { ...measurement, maxBounces },
        estimator: {
            directLighting: 'nee', russianRoulette: { startDepth: 3 }, accumulation: { type: 'average' },
            ...estimator,
        },
        view,
    };
}

export type OneShotOptions = Omit<IllustrationDescription, 'background'> & {
    id?: string;
    camera: CameraDescription;
    background?: Vec3;
};

/** A regular strategy, serializable and usable alongside any path tracer on the same scene. */
export function oneShot({ id = 'illustration', camera, background = [1, 1, 1], ...style }: OneShotOptions): RenderStrategy {
    return {
        id,
        measurement: {
            camera, response: 'illustration', maxBounces: 0,
            illustration: { surfaceColor: 'albedo', ...style, background },
        },
        estimator: { directLighting: 'none', russianRoulette: null, accumulation: { type: 'oneshot' } },
        view: { tonemap: { type: 'none' } },
    };
}

/** Copy of `strategy` whose camera carries the given look-at pose — the authored
 *  DEFAULTS of the always-live camera.position/camera.target parameters (orbiting
 *  overrides them through the ParameterStore; it never recompiles). */
export function withPose(strategy: RenderStrategy, position: Vec3, target: Vec3): RenderStrategy {
    return {
        ...strategy,
        measurement: {
            ...strategy.measurement,
            camera: { ...strategy.measurement.camera, position, target },
        },
    };
}
