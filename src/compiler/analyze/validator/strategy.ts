// compiler/analyze/validator/strategy.ts
// Strategy-level validation (estimator, camera, color/spectral, measurement, AOVs, view).

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { ACCUMULATORS } from '../../../components/accumulator/index.js';
import { AOVS } from '../../../components/aov/index.js';
import { CAMERA_MODELS } from '../../../components/camera/index.js';
import { COLOR_MODELS } from '../../../components/color/index.js';
import { isDrivenRadiometric } from '../../../components/color/values.js';
import { ENV_CHARTS } from '../../../components/env/index.js';
import { resolveBackend } from '../../../components/geometry/index.js';
import {
    DEFAULT_INSTANCE_ACCEL,
    DEFAULT_MESH_TRAVERSAL,
    DEFAULT_OBJECT_DISPATCH,
    INSTANCE_ACCELS,
    MARCHED_TABLE_THRESHOLD,
    MESH_TRAVERSALS,
    OBJECT_DISPATCHES,
} from '../../../components/intersection/index.js';
import { DEFAULT_LIGHT_SELECTION, LIGHT_KINDS, LIGHT_SELECTIONS } from '../../../components/lights/index.js';
import { SENSORS } from '../../../components/sensor/index.js';
import { isTonemapSupported } from '../../../components/tonemap/index.js';
import {
    batchLightEligible,
    batchNeedsInterior,
    batchPlacementRecordOf,
    lightBatchesOf,
    samplableEmitterObjects,
    samplesBatchLights,
} from '../../plan/dataTenants.js';
import {
    hasConstantNonzeroEmission,
    isInstancedObject,
    isMeshObject,
    isPrimitiveObject,
    isValueParam,
    mediumIsDeflecting,
    mediumRoutesToTracking,
    mediumScatters,
    type RenderStrategy,
    type SceneDescription,
} from '../../types.js';
import { constraintViolation } from '../propertyValidation.js';
import { rgbPreviewWarnings } from '../rgbPreview.js';
import { spectralLimitations } from '../spectral.js';
import type { SceneFeatures } from '../types.js';
import { collectParamPaths, isVec3, validateParamNamespace } from './helpers.js';

export function validateStrategyChecks(
    features: SceneFeatures,
    scene: SceneDescription,
    strategy: RenderStrategy,
    bag: DiagnosticBag,
): void {
    // Batch instance lights count as lights ONLY under the tree (fable-light-bvh §7).
    const hasBatchLightsUnderTree = samplesBatchLights(strategy, lightBatchesOf(scene));
    if (strategy.estimator.directLighting !== 'none'
        && features.lighting.totalLightCount === 0
        && !features.environment.samplable
        && !hasBatchLightsUnderTree) {
        bag.error('incompatible-options',
            `Direct lighting '${strategy.estimator.directLighting}' requested but scene has no lights (a samplable environment counts — image env, or constant with sampleAsLight: true; instanced sphere emitters count under lightSelection 'bvh')`)
            .add();
    }

    // Strategy parameter names & collisions with scene parameter names
    {
        const scenePaths = new Set<string>();
        const strategyPaths = new Set<string>();
        collectParamPaths(scene, scenePaths);
        collectParamPaths(strategy.measurement, strategyPaths);
        validateParamNamespace(strategyPaths, bag, scenePaths);
    }

    // Env selection override
    const envW = strategy.estimator.envSelectWeight;
    if (envW !== undefined) {
        if (typeof envW !== 'number' || !Number.isFinite(envW) || envW <= 0 || envW >= 1) {
            bag.error('invalid-setting',
                `estimator.envSelectWeight must be strictly inside (0, 1) — it is P(sample env) in the two-stage NEE selection (got ${String(envW)})`)
                .add();
        } else if (strategy.estimator.directLighting === 'none'
            || !features.environment.samplable
            || (features.lighting.totalLightCount === 0 && !hasBatchLightsUnderTree)) {
            bag.warning('invalid-setting',
                'estimator.envSelectWeight controls nothing here (needs NEE, a samplable environment, AND finite lights to split selection mass with) — the knob is inert')
                .add();
        }
    }

    // Bounce and null-crossing budgets
    const maxLoopBudget = 2 ** 31 - 2;
    const isLoopBudget = (v: unknown): boolean =>
        typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= maxLoopBudget;
    const maxBounces = strategy.measurement.maxBounces;
    if (!isLoopBudget(maxBounces)) {
        bag.error('invalid-setting',
            `measurement.maxBounces must be an integer from 0 to ${maxLoopBudget} — the number of scattering events a path may have (got ${String(maxBounces)})`)
            .add();
    }
    const maxNullCrossings = strategy.measurement.maxNullCrossings;
    if (maxNullCrossings !== undefined && !isLoopBudget(maxNullCrossings)) {
        bag.error('invalid-setting',
            `measurement.maxNullCrossings must be an integer from 0 to ${maxLoopBudget} — the number of null interfaces a path may cross, its shadow rays included (got ${String(maxNullCrossings)})`)
            .add();
    }

    // Russian roulette survival ceiling
    const rr = strategy.estimator.russianRoulette;
    if (rr !== null && rr !== undefined && rr.maxSurvival !== undefined) {
        const ms = rr.maxSurvival;
        if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0 || ms > 1) {
            bag.error('invalid-setting',
                `estimator.russianRoulette.maxSurvival must be in (0, 1] — it is the ceiling on the per-bounce survival probability (got ${String(ms)})`)
                .add();
        } else if (ms === 1) {
            bag.warning('invalid-setting',
                'estimator.russianRoulette.maxSurvival = 1 disables the cap: a lossless path (clear glass transmits at weight exactly 1) never dims, so RR can never end it and maxBounces truncation does — the bias this knob exists to replace')
                .add();
        }
    }

    const chart = strategy.estimator.envSampler;
    if (chart !== undefined && ENV_CHARTS[chart] === undefined) {
        bag.error('invalid-setting',
            `envSampler '${chart}' is not a registered environment chart (registered: ${Object.keys(ENV_CHARTS).join(', ')})`)
            .add();
    }
    if (strategy.estimator.envCompensation === true && strategy.estimator.directLighting !== 'mis') {
        bag.error('incompatible-options',
            `envCompensation requires directLighting 'mis' — a compensated importance table has deliberate pdf-0 regions that only MIS covers unbiasedly (got '${strategy.estimator.directLighting}')`)
            .add();
    }

    // Tracking-routing condition
    const trackScattering = strategy.measurement.scattering ?? 'full';
    const media = [...features.materials.media].map(name => ({ name, medium: scene.materials[name].medium! }));
    const sceneNeedsTracking = media.some(({ medium }) =>
        mediumRoutesToTracking(medium, mediumScatters(medium, trackScattering)));

    // Equiangular medium NEE
    if (strategy.estimator.mediumLightSampling === 'equiangular') {
        if (strategy.estimator.directLighting === 'mis') {
            bag.error('incompatible-options',
                `mediumLightSampling 'equiangular' with directLighting 'mis' is reserved — placement-MIS is undesigned (impl-plan-equiangular §3.2); use 'nee'`)
                .add();
        }
        const hasAreaLight = scene.lights.some((l) => {
            const kind = LIGHT_KINDS[l.kind];
            return kind !== undefined && !kind.delta;
        }) || samplableEmitterObjects(scene).length > 0;
        if (hasAreaLight) {
            bag.error('incompatible-options',
                `mediumLightSampling 'equiangular' supports DELTA lights only in v1 — this scene has samplable area emitters (an area light, or an emissive object sampled as a light; set sampleAsLight: false on its material to keep it path-traced only)`)
                .add();
        }
        if (features.environment.samplable) {
            bag.error('incompatible-options',
                `mediumLightSampling 'equiangular' samples delta lights only, so a samplable environment's light scattered in the medium would be lost — set the environment's sampleAsLight: false (it is then path-traced), or use 'vertex'`)
                .add();
        }
        const anisotropicDelta = scene.lights.find((l) => {
            const d = LIGHT_KINDS[l.kind];
            return d !== undefined && d.delta && d.deltaQuery === undefined;
        });
        if (anisotropicDelta !== undefined) {
            bag.error('incompatible-options',
                `mediumLightSampling 'equiangular' requires ISOTROPIC delta lights — kind '${anisotropicDelta.kind}' declares no delta query (its intensity is direction-dependent; the queried on-axis value would bias the estimate). Use 'vertex', or remove the '${anisotropicDelta.kind}' light`)
                .add();
        }
        const deflectingScatterer = media.find(({ medium }) =>
            mediumIsDeflecting(medium) && mediumScatters(medium, trackScattering));
        if (deflectingScatterer !== undefined) {
            bag.error('incompatible-options',
                `mediumLightSampling 'equiangular' cannot place samples inside a DEFLECTING medium (material '${deflectingScatterer.name}' scatters along bent arcs — the straight-segment placement is off the path). Use 'vertex'`)
                .add();
        }
        if (strategy.estimator.directLighting === 'none' || trackScattering === 'ignored' || !features.media.hasScatteringMedia) {
            bag.warning('invalid-setting',
                `mediumLightSampling 'equiangular' controls nothing here (needs directLighting 'nee' AND scattering media) — the knob is inert`)
                .add();
        }
        if (sceneNeedsTracking) {
            bag.error('incompatible-options',
                `mediumLightSampling 'equiangular' does not support media on the null-collision arms — its transmittance factor is the analytic closed form (deferred: ratio-tracked T along the sampled segment); use 'vertex'`)
                .add();
        }
    }

    // volumeSampling axis
    const vs = strategy.estimator.volumeSampling;
    if (vs === 'raymarch' || vs === 'ratio-tracking') {
        bag.error('invalid-setting',
            `volumeSampling '${vs}' not supported — use 'analytic' (constant/{param} media, exact) or 'delta-tracking' (heterogeneous media, null-collision)`)
            .add();
    }
    if (vs === 'delta-tracking') {
        if (strategy.estimator.directLighting === 'mis') {
            bag.error('incompatible-options',
                `volumeSampling 'delta-tracking' with directLighting 'mis' is reserved — delta tracking's distance pdf is unknowable, so MIS needs the probability-tally machinery (deferred batch); use 'nee' or 'none'`)
                .add();
        }
        if (!sceneNeedsTracking) {
            bag.warning('invalid-setting',
                `volumeSampling 'delta-tracking' controls nothing here — no medium has expression coefficients (or emission with scattering); constant media stay on the analytic arms`)
                .add();
        }
    } else if (sceneNeedsTracking) {
        bag.error('incompatible-options',
            `This scene has media that need the null-collision arms (expression coefficients, or an emissive scattering medium) but volumeSampling is '${vs ?? 'analytic'}' — set estimator.volumeSampling: 'delta-tracking'`)
            .add();
    }

    // lightSelection axis
    const lightSelection = strategy.estimator.lightSelection;
    if (lightSelection !== undefined && LIGHT_SELECTIONS[lightSelection] === undefined) {
        bag.error('invalid-setting',
            `estimator.lightSelection '${lightSelection}' is not a light-selection occupant — registered: ${Object.keys(LIGHT_SELECTIONS).join(', ')} (default '${DEFAULT_LIGHT_SELECTION}')`)
            .add();
    } else if (lightSelection === 'bvh') {
        const roster = [
            ...scene.lights.filter((l) => LIGHT_KINDS[l.kind] !== undefined).map((l) => ({ kind: l.kind })),
            ...samplableEmitterObjects(scene),
        ];
        if (roster.length === 0 && !scene.objects.some((o) => isInstancedObject(o) && batchLightEligible(o, scene))) {
            bag.warning('invalid-setting',
                "estimator.lightSelection 'bvh' controls nothing here (no finite lights in the registry — an env-only or unlit scene never selects) — the knob is inert")
                .add();
        }
        for (const entry of roster) {
            if (LIGHT_KINDS[entry.kind]?.treeBounds === undefined) {
                bag.error('incompatible-options',
                    `estimator.lightSelection 'bvh' (v1) cannot serve light kind '${entry.kind}' — it declares no treeBounds fact (unbounded position or rail-resident geometry); registered tree-eligible kinds: ${Object.keys(LIGHT_KINDS).filter((k) => LIGHT_KINDS[k].treeBounds !== undefined).join(', ')}. Use 'power' for this scene.`)
                    .add();
            }
        }
        const drivenLight = scene.lights.find((l) => isDrivenRadiometric((l as { emission?: unknown }).emission));
        if (drivenLight !== undefined) {
            bag.error('incompatible-options',
                `estimator.lightSelection 'bvh' (v1) requires CONSTANT light emission — a driven emission would need the tree's Φ payload and table rows refit on change (deferred). Use 'power', or make the '${drivenLight.kind}' light's emission constant.`)
                .add();
        }
        if (strategy.estimator.mediumLightSampling === 'equiangular') {
            bag.error('incompatible-options',
                "estimator.lightSelection 'bvh' with mediumLightSampling 'equiangular' is reserved — the delta-light query keeps the CDF path until the medium-vertex tree entry lands (fable-light-bvh §6). Use 'vertex'.")
                .add();
        }
    }

    // Strategy-dependent hint for eligible instanced emitter batches under non-BVH selection
    for (let i = 0; i < scene.objects.length; i++) {
        const obj = scene.objects[i];
        if (!isInstancedObject(obj)) continue;
        const pm = scene.materials[obj.prototype.material];
        if (pm !== undefined && pm.sampleAsLight !== false && hasConstantNonzeroEmission(pm.emission) && batchLightEligible(obj, scene)) {
            const selection = strategy.estimator.lightSelection ?? DEFAULT_LIGHT_SELECTION;
            if (selection !== 'bvh' && strategy.estimator.directLighting !== 'none') {
                bag.warning('invalid-setting', `Object ${i} (instanced): the batch's emitters are path-found under lightSelection '${selection}' — set estimator.lightSelection: 'bvh' to sample them per-instance (fable-light-bvh §7), or sampleAsLight: false to silence this`)
                    .withOriginal('scene', [`objects[${i}]`, 'prototype']).add();
            }
        }
    }

    // meshTraversal / objectDispatch / instanceAccel axes
    const meshTraversal = strategy.estimator.meshTraversal;
    if (meshTraversal !== undefined && MESH_TRAVERSALS[meshTraversal] === undefined) {
        bag.error('invalid-setting',
            `estimator.meshTraversal '${meshTraversal}' is not a mesh traversal engine — registered: ${Object.keys(MESH_TRAVERSALS).join(', ')} (default '${DEFAULT_MESH_TRAVERSAL}')`)
            .add();
    } else if (meshTraversal !== undefined && !scene.objects.some(isMeshObject)) {
        bag.warning('invalid-setting',
            `estimator.meshTraversal controls nothing here (no mesh objects; instanced mesh prototypes always traverse their BLAS) — the knob is inert`)
            .add();
    }
    const objectDispatch = strategy.estimator.objectDispatch;
    if (objectDispatch !== undefined && OBJECT_DISPATCHES[objectDispatch] === undefined) {
        bag.error('invalid-setting',
            `estimator.objectDispatch '${objectDispatch}' is not a dispatch regime — registered: ${Object.keys(OBJECT_DISPATCHES).join(', ')} (default '${DEFAULT_OBJECT_DISPATCH}')`)
            .add();
    }
    if (objectDispatch === 'unrolled') {
        const marched = scene.objects.filter((o) => isPrimitiveObject(o)
            && resolveBackend(o.type, o.backend) === 'sdf').length;
        if (marched >= MARCHED_TABLE_THRESHOLD) {
            bag.warning('invalid-setting',
                `estimator.objectDispatch 'unrolled' with ${marched} marched objects: the shader emits one march loop PER OBJECT and compile time grows superlinearly (128 objects did not finish compiling on an M1 Pro). 'table' compiles in constant time — drop the pin unless this arm is a deliberate reference.`)
                .add();
        }
    }
    const instanceAccel = strategy.estimator.instanceAccel;
    if (instanceAccel !== undefined && INSTANCE_ACCELS[instanceAccel] === undefined) {
        bag.error('invalid-setting',
            `estimator.instanceAccel '${instanceAccel}' is not an instance traversal — registered: ${Object.keys(INSTANCE_ACCELS).join(', ')} (default '${DEFAULT_INSTANCE_ACCEL}')`)
            .add();
    } else if (instanceAccel !== undefined && !scene.objects.some(isInstancedObject)) {
        bag.warning('invalid-setting',
            `estimator.instanceAccel controls nothing here (no instanced objects) — the knob is inert`)
            .add();
    } else if (instanceAccel === 'cwbvh') {
        for (const o of scene.objects) {
            if (!isInstancedObject(o)) continue;
            const why = batchPlacementRecordOf(o, scene) !== 'params' ? 'a frame-tier placement record (mesh prototype / pin / uv-reading material / non-params shape)'
                : o.attributes !== undefined && Object.keys(o.attributes).length > 0 ? 'per-instance attributes'
                : null;
            if (why !== null) {
                bag.error('invalid-setting',
                    `estimator.instanceAccel 'cwbvh' (v1) cannot serve batch '${o.name ?? '<unnamed>'}' — it has ${why}; the cwbvh leaf order excludes these (fable-accel-cwbvh §6). Use 'tlas' for this scene.`)
                    .add();
            }
            if (lightSelection === 'bvh' && batchLightEligible(o, scene)) {
                bag.error('incompatible-options',
                    `estimator.instanceAccel 'cwbvh' with lightSelection 'bvh' cannot serve batch '${o.name ?? '<unnamed>'}' — its instances are tree lights, and light identity (Hit.element -> light_of) is baked in binary-TLAS record order, which the cwbvh leaf permutation does not preserve. Use 'tlas', or set sampleAsLight: false on the batch material.`)
                    .add();
            }
            if (batchNeedsInterior(o, scene)) {
                bag.error('incompatible-options',
                    `estimator.instanceAccel 'cwbvh' cannot serve batch '${o.name ?? '<unnamed>'}' — its prototype material needs an INTERIOR (transmissive or medium-carrying), and containment descends the binary TLAS in its record order, which the cwbvh leaf permutation does not preserve. Use 'tlas' for this scene.`)
                    .add();
            }
        }
    }

    // Camera validation
    const cameraType = strategy.measurement.camera.type;
    const cameraModelDesc = CAMERA_MODELS[cameraType];
    if (cameraModelDesc === undefined) {
        bag.error('invalid-setting',
            `Camera type '${cameraType}' not yet supported — no occupant in the camera registry (reserved-not-removed)`)
            .suggest(`Registered cameras: ${Object.keys(CAMERA_MODELS).join(', ')}`)
            .add();
    } else {
        const authored = strategy.measurement.camera as unknown as Record<string, unknown>;
        const rows = cameraModelDesc.authoredParams ?? [];
        const known = new Set(['type', 'position', 'target', ...rows.map((r) => r.name)]);
        for (const key of Object.keys(authored)) {
            if (!known.has(key)) {
                bag.warning('invalid-setting',
                    `measurement.camera (${cameraType}): unknown field '${key}' is ignored (valid: ${[...known].join(', ')})`)
                    .add();
            }
        }
        let wellShaped = true;
        for (const p of rows) {
            const v = authored[p.name];
            if (v === undefined) {
                if (p.required) {
                    bag.error('invalid-setting', `measurement.camera (${cameraType}): required field '${p.name}' is missing`).add();
                    wellShaped = false;
                }
                continue;
            }
            const numeric = p.shape === 'value-number' && isValueParam(v) ? (v as { default?: unknown }).default : v;
            const shapeOk =
                p.shape === 'enum' ? typeof v === 'string' && (p.values ?? []).includes(v)
                : p.shape === 'vec3' ? isVec3(v)
                : typeof numeric === 'number' && Number.isFinite(numeric);
            if (!shapeOk) {
                const want = p.shape === 'enum' ? `one of ${(p.values ?? []).join(' | ')}`
                    : p.shape === 'vec3' ? 'a vec3 of finite numbers'
                    : p.shape === 'value-number' ? 'a finite number (or a {param} with a finite default)'
                    : 'a finite number';
                bag.error('invalid-setting', `measurement.camera (${cameraType}): field '${p.name}' must be ${want}`).add();
                wellShaped = false;
                continue;
            }
            if (p.constraint !== undefined && p.shape !== 'enum') {
                const violation = constraintViolation(numeric as number | number[], p.constraint);
                if (violation !== null) bag.error('invalid-setting', `measurement.camera (${cameraType}): '${p.name}' ${violation}`).add();
            }
            if (p.constraint !== undefined && p.shape === 'value-number' && isValueParam(v)) {
                const bounds = v as { min?: unknown; max?: unknown };
                for (const [which, bound] of [['min', bounds.min], ['max', bounds.max]] as const) {
                    if (bound === undefined) continue;
                    const violation = typeof bound === 'number' && Number.isFinite(bound)
                        ? constraintViolation(bound, p.constraint)
                        : 'must be a finite number';
                    if (violation !== null) {
                        bag.error('invalid-setting', `measurement.camera (${cameraType}): '${p.name}' slider ${which} ${violation}`).add();
                    }
                }
                if (bounds.min === undefined || bounds.max === undefined) {
                    bag.warning('invalid-setting',
                        `measurement.camera (${cameraType}): '${p.name}' is {param}-driven without slider bounds — the panel shows a free number box and a value outside the row's domain is not checked; declare min and max`)
                        .add();
                }
            }
        }
        if (wellShaped && cameraModelDesc.validateAuthored !== undefined) {
            for (const message of cameraModelDesc.validateAuthored(authored)) {
                bag.error('invalid-setting', `measurement.camera (${cameraType}): ${message}`).add();
            }
        }
    }
    {
        const cam = strategy.measurement.camera;
        for (const field of ['position', 'target'] as const) {
            if (cam[field] !== undefined && !isVec3(cam[field])) {
                bag.error('invalid-setting', `measurement.camera.${field} must be a vec3 of finite numbers`).add();
            }
        }
        if (isVec3(cam.position) && isVec3(cam.target)
            && Math.hypot(cam.position[0] - cam.target[0], cam.position[1] - cam.target[1], cam.position[2] - cam.target[2]) < 1e-8) {
            bag.error('invalid-setting',
                `measurement.camera position and target coincide — the look-at frame is degenerate (no view direction)`)
                .add();
        }
    }

    // Color, sensor, wavelengths, and spectral/RGB checks
    const colorId = strategy.measurement.color ?? 'rgb';
    const color = COLOR_MODELS[colorId];
    if (color) {
        const sensorId = strategy.measurement.sensor ?? color.defaultSensor;
        const sensor = SENSORS[sensorId];
        if (!sensor || !sensor.colorModels.includes(colorId)) {
            bag.error('invalid-setting', `measurement.sensor '${sensorId}' does not support color '${colorId}'`).add();
        }
        const wavelengths = strategy.estimator.wavelengths;
        if (wavelengths !== undefined && !color.wavelengthSamplers?.[wavelengths]) {
            bag.error('invalid-setting', `estimator.wavelengths '${wavelengths}' is not supported by color '${colorId}'`).add();
        }
        for (const reason of colorId === 'spectral' ? spectralLimitations(scene, features.materials, trackScattering) : []) {
            bag.error('invalid-setting', reason).add();
        }
        for (const warning of colorId === 'rgb' ? rgbPreviewWarnings(scene, features.materials) : []) {
            bag.warning('invalid-setting', warning).add();
        }
    }

    // Enumerated measurement fields
    const measurementEnums: Array<[string, unknown, readonly string[]]> = [
        ['scattering', strategy.measurement.scattering, ['full', 'ignored']],
        ['shadows', strategy.measurement.shadows, ['opaque-dielectrics']],
        ['color', strategy.measurement.color, ['rgb', 'spectral']],
        ['response', strategy.measurement.response, ['radiance', 'illustration']],
    ];
    for (const [field, value, legal] of measurementEnums) {
        if (value !== undefined && !legal.includes(value as string)) {
            bag.error('invalid-setting', `measurement.${field} must be one of ${legal.map((v) => `'${v}'`).join(' | ')} (got ${JSON.stringify(value)})`).add();
        }
    }

    const { measurement, estimator } = strategy;
    if (measurement.response === 'illustration') {
        const style = measurement.illustration;
        if (!style) bag.error('invalid-setting', 'The illustration response requires measurement.illustration.').add();
        else if (!Array.isArray(style.background) || style.background.length !== 3 || !style.background.every(Number.isFinite)) {
            bag.error('invalid-setting', 'Illustration background must be a finite RGB triple.').add();
        }
        const policy = style?.interfaces?.dielectric;
        if (policy && (policy.type !== 'refract' || policy.totalInternalReflection !== 'reflect' || !isLoopBudget(policy.maxCrossings))) {
            bag.error('invalid-setting', `Use refract with totalInternalReflection "reflect" and an integer maxCrossings from 0 to ${maxLoopBudget}.`).add();
        }
        if ((measurement.color ?? 'rgb') !== 'rgb' || measurement.aovs?.length || measurement.maxBounces !== 0
            || estimator.directLighting !== 'none' || estimator.russianRoulette !== null || estimator.accumulation.type !== 'oneshot') {
            bag.error('invalid-setting', 'Use oneShot() for illustration. It requires RGB, zero path bounces, no AOVs, directLighting none, no roulette and oneshot accumulation.').add();
        }
    } else if (measurement.illustration !== undefined) {
        bag.error('invalid-setting', 'measurement.illustration requires the illustration response.').add();
    }

    // First-hit AOVs
    const aovs: unknown = strategy.measurement.aovs;
    if (aovs !== undefined) {
        const legal = Object.keys(AOVS);
        if (!Array.isArray(aovs)) {
            bag.error('invalid-setting', `measurement.aovs must be a list of AOV names (${legal.map((v) => `'${v}'`).join(', ')}) (got ${JSON.stringify(aovs)})`).add();
        } else {
            aovs.forEach((name: unknown, i) => {
                if (typeof name !== 'string' || !Object.hasOwn(AOVS, name)) {
                    bag.error('invalid-setting', `measurement.aovs: unknown AOV ${JSON.stringify(name)} — known: ${legal.map((v) => `'${v}'`).join(', ')}`).add();
                } else if (aovs.indexOf(name) !== i) {
                    bag.error('invalid-setting', `measurement.aovs lists '${name}' twice`).add();
                }
            });
            if (aovs.length > 0 && (strategy.measurement.color ?? 'rgb') !== 'rgb') {
                bag.error('invalid-setting', `measurement.aovs needs color 'rgb': spectral AOVs are not built yet`).add();
            }
        }
    }

    if (rr !== null && rr !== undefined && rr.startDepth !== undefined
        && (typeof rr.startDepth !== 'number' || !Number.isInteger(rr.startDepth) || rr.startDepth < 0)) {
        bag.error('invalid-setting',
            `estimator.russianRoulette.startDepth must be a non-negative integer (got ${String(rr.startDepth)})`)
            .add();
    }

    const exposure = strategy.view?.tonemap?.exposure;
    if (exposure !== undefined && (typeof exposure !== 'number' || !Number.isFinite(exposure) || exposure <= 0)) {
        bag.error('invalid-setting', `view.tonemap.exposure must be a finite number > 0 (got ${String(exposure)})`).add();
    }

    // Accumulation and tonemap support
    const accumulation = strategy.estimator.accumulation;
    const mode = ACCUMULATORS[accumulation.type];
    if (mode === undefined) {
        bag.error('invalid-setting', accumulation.type === 'variance'
            ? `Accumulation type 'variance' is not a mode: write { type: 'average', variance: true }`
            : `Accumulation type '${accumulation.type}' not yet supported`)
            .add();
    }
    if (accumulation.variance !== undefined && typeof accumulation.variance !== 'boolean') {
        bag.error('invalid-setting', `estimator.accumulation.variance must be true or false (got ${JSON.stringify(accumulation.variance)})`).add();
    } else if (accumulation.variance === true && mode !== undefined && mode.statistics.variance === undefined) {
        bag.error('invalid-setting', `Accumulation '${accumulation.type}' does not support variance`).add();
    }
    if (!isTonemapSupported(strategy.view.tonemap.type)) {
        bag.error('invalid-setting',
            `Display/tonemap type '${strategy.view.tonemap.type}' not yet supported`)
            .add();
    }
}
