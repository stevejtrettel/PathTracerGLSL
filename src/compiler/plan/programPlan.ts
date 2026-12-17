// compiler/plan/programPlan.ts
// Strategy-level program decisions (`planProgram`) and render-pass pipeline derivation (`planPipeline`).

import { isDrivenRadiometric } from '../../components/color/values.js';
import { planIllustration } from './illustration.js';
import { namedKindOf, SPECTRUM_KINDS } from '../../components/color/spectra/index.js';
import { COLOR_MODELS, resolveWavelengthSampler } from '../../components/color/index.js';
import type { SceneDescription, RenderStrategy, MaterialModel, SpectrumValue } from '../types.js';
import { mediumRoutesToTracking, mediumWeightsAbsorption, mediumScatters, isMeshObject, isInstancedObject } from '../types.js';
import type { SceneFeatures } from '../analyze/types.js';
import { resolveColorProperty } from './values.js';
import { MATERIAL_MODELS, modelTwoSidedShading, modelTerminatesOnHit, modelDeltaLobes, modelIndexRow } from '../../components/materials/index.js';
import { LIGHT_KINDS, DEFAULT_LIGHT_SELECTION } from '../../components/lights/index.js';
import { isRadiometric } from '../../components/descriptors.js';
import { tonemapModel } from '../../components/tonemap/index.js';
import { VOLUME_SCATTERING_MODELS } from '../../components/volume_scattering/index.js';
import { primitive } from '../../components/geometry/index.js';
import { isDrivenTransform } from '../../components/geometry/similarity.js';
import type { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import type {
    ScenePlan,
    PlannedMaterial,
    ProgramDescription,
    PlannedPipeline,
    ResolvedEnvironment,
} from './types.js';
import { type FrameDemand, materialReadsLocal, materialReadsUv, samplesBatchLights } from './dataTenants.js';
import { resolveMeasurement } from './measurement.js';
import type { ContainmentRegime } from './containment.js';
import { AOVS } from '../../components/aov/index.js';
import { planPictures, pictureBuffer, bufferRef, ACCUMULATION_BUFFER } from './pictures.js';
import {
    DEFAULT_MESH_TRAVERSAL,
    DEFAULT_INSTANCE_ACCEL,
    DEFAULT_OBJECT_DISPATCH,
    MARCHED_TABLE_THRESHOLD,
} from '../../components/intersection/index.js';

export function directCoordinates(style: ProgramDescription['illustration']): FrameDemand {
    return { uv: style?.shaders.some(s => s.readsUv), local: style?.shaders.some(s => s.readsLocal) };
}

function resolveEnvironment(env: SceneDescription['environment']): ResolvedEnvironment {
    if (env === undefined || env.type === 'none') return { type: 'none' };
    if (env.type === 'constant') {
        const color = resolveColorProperty(env.color, [0, 0, 0]) as SpectrumValue;
        return { type: 'constant', color, intensity: env.intensity ?? 1.0 };
    }
    if (env.type === 'image') return { type: 'image', url: env.url, intensity: env.intensity ?? 1.0, rotation: env.rotation ?? 0.0 };
    return { type: 'procedural', glsl: env.glsl, intensity: env.intensity ?? 1.0, rotation: env.rotation ?? 0.0 };
}

export function planProgram(
    features: SceneFeatures,
    scene: SceneDescription,
    strategy: RenderStrategy,
    scenePlan: ScenePlan,
    containment: ContainmentRegime,
    bag: DiagnosticBag,
): ProgramDescription {
    const { lights, materials, boundaryMaterials, mediumMaterials, objects, meshes, instanceBatches } = scenePlan;
    const present = new Set(boundaryMaterials.map(m => m.model));
    const brdfModels = (Object.keys(MATERIAL_MODELS) as MaterialModel[]).filter((m) => present.has(m));

    const emissionCones = lights.flatMap((l) => {
        const fact = LIGHT_KINDS[l.kind]?.emissionCone;
        if (fact === undefined || l.regionId === undefined) return [];
        const backing = objects.find((o) => o.index === l.regionId);
        return backing === undefined ? [] : [{ materialId: backing.materialId, ...fact(l.values) }];
    });

    const envKindSamplable = features.environment.samplable;
    const selection = strategy.estimator.lightSelection ?? DEFAULT_LIGHT_SELECTION;
    const batchLights = samplesBatchLights(strategy, scenePlan.lightBatches);
    const hasLights = features.lighting.totalLightCount > 0 || envKindSamplable || batchLights;
    const wantsNEE = strategy.estimator.directLighting !== 'none' && hasLights;
    const samplableEmitters = lights.some(l => l.regionId !== undefined) || batchLights;
    const mis = strategy.estimator.directLighting === 'mis' && (samplableEmitters || envKindSamplable);
    const lighting: ProgramDescription['estimator']['lighting'] = wantsNEE
        ? {
              method: mis ? 'mis' : 'nee',
              selection,
              ...(strategy.estimator.envSelectWeight !== undefined
                  ? { envSelectWeight: strategy.estimator.envSelectWeight }
                  : {}),
          }
        : null;
    const envSamplable = envKindSamplable && lighting !== null;

    const measurement = resolveMeasurement(scene, strategy);
    let illustration: ProgramDescription['illustration'];
    if (measurement.illustration) {
        try {
            illustration = planIllustration(measurement.illustration, scene, scenePlan);
        } catch (error) {
            bag.error('invalid-setting', `${strategy.id}: ${error instanceof Error ? error.message : error}`).add();
        }
    }
    const scattering = measurement.scattering;
    const hasMedia = !illustration && features.media.hasMedia;
    const colored = illustration && new Set(illustration.surfaceIds);
    const shader = directCoordinates(illustration);
    const separateLocal = scene.objects.some(o => {
        const batch = isInstancedObject(o);
        if (!batch && !o.transform) return false;
        const name = batch ? o.prototype.material : o.material;
        return materialReadsLocal(name, scene);
    });
    const uvMaterials = boundaryMaterials.filter(m => shader.uv
        || ((!colored || colored.has(m.id)) && materialReadsUv(m.name, scene, !!illustration)));
    const uvIds = uvMaterials.map(m => m.id);
    for (const m of [...meshes, ...instanceBatches]) {
        if (!uvIds.includes(m.materialId)) continue;
        const owner = scene.objects[m.index];
        const proto = isInstancedObject(owner) ? owner.prototype : owner;
        if (isMeshObject(proto) && !proto.uvs) {
            bag.warning('invalid-setting', `Object ${m.index} reads UVs but has no vertex UVs. The mesh will use (0,0).`).add();
        }
    }
    if ((shader.uv || shader.local) && instanceBatches.some(b => b.prototype.backend === 'primitive' && b.prototype.record === 'params')) {
        bag.error('invalid-setting', 'A shader reading hit.uv or hit.localP needs placementRecord "frame" on primitive batches to preserve instance orientation.').add();
    }
    const vs = strategy.estimator.volumeSampling ?? 'analytic';
    const scatteringMedia = mediumMaterials
        .filter(m => hasMedia && m.medium !== null && mediumScatters(m.medium, scattering))
        .map(m => m.id);
    const scatteringArms = scatteringMedia.length > 0;
    const scatters = (m: PlannedMaterial) => scatteringMedia.includes(m.id);
    const heterogeneousArms = hasMedia && mediumMaterials.some((m) =>
        m.medium !== null && mediumRoutesToTracking(m.medium, scatters(m)));
    const weightedAbsorptionArms = strategy.estimator.russianRoulette != null
        && mediumMaterials.some((m) =>
            m.medium !== null && mediumWeightsAbsorption(m.medium, scatters(m)));

    const objectDispatch = strategy.estimator.objectDispatch
        ?? (measurement.ambient === 'euclidean' && objects.filter((o) => o.intersect === 'march').length >= MARCHED_TABLE_THRESHOLD
            ? 'table' : DEFAULT_OBJECT_DISPATCH);

    const dispersion = measurement.color === 'spectral' ? planDispersion(scenePlan) : { record: null, kinds: new Set<string>() };
    const hasShadowWalker = hasMedia && lighting !== null;
    const hasDeflecting = hasMedia && mediumMaterials.some(m => m.medium?.ior !== undefined);
    const uniformAmbientShadow = hasShadowWalker
        && containment === 'none'
        && !features.media.hasNullInterfaces
        && !hasDeflecting
        && scenePlan.ambientMedium >= 0
        && materials[scenePlan.ambientMedium].medium !== null;
    const fullShadowWalker = hasShadowWalker && !uniformAmbientShadow;
    if (illustration && !illustration.glass?.maxCrossings) containment = 'none';
    const sceneRegionAt = containment === 'nested'
        || (hasMedia && containment !== 'none')
        || fullShadowWalker
        || hasDeflecting;

    return {
        ...(illustration ? { illustration } : {}),
        dispersion: dispersion.record,
        spectrumKinds: measurement.color === 'spectral' ? spectrallyEvaluatedKinds(scenePlan, scene, dispersion.kinds) : [],
        measurement,
        estimator: {
            wavelengths: resolveWavelengthSampler(COLOR_MODELS[measurement.color], strategy.estimator.wavelengths),
            lighting,
            russianRoulette: strategy.estimator.russianRoulette,
            volumeSampling: scatteringArms ? (vs as 'analytic' | 'delta-tracking') : 'none',
            mediumLightSampling: lighting !== null && scatteringArms
                ? (strategy.estimator.mediumLightSampling ?? 'vertex')
                : 'vertex',
            envSampler: {
                chart: strategy.estimator.envSampler ?? 'equirect',
                compensation: strategy.estimator.envCompensation ?? false,
            },
            accumulation: {
                type: strategy.estimator.accumulation.type,
                ...(strategy.estimator.accumulation.variance === true ? { variance: true } : {}),
            },
        },
        view: {
            tonemap: strategy.view.tonemap.type === 'none'
                ? { type: 'none' }
                : { type: strategy.view.tonemap.type, exposure: strategy.view.tonemap.exposure },
        },
        intersection: {
            classes: {
                primitive: objects.length > 0,
                mesh: meshes.length > 0,
                instanced: instanceBatches.length > 0,
            },
            meshTraversal: strategy.estimator.meshTraversal ?? DEFAULT_MESH_TRAVERSAL,
            instanceAccel: strategy.estimator.instanceAccel ?? DEFAULT_INSTANCE_ACCEL,
            objectDispatch,
            anyQuery: illustration ? illustration.shadowTarget !== null
                : lighting !== null && (!features.media.hasMedia || !features.media.hasNullInterfaces),
            drivenPlacement: scene.objects.some((o) => !isInstancedObject(o) && isDrivenTransform(o.transform)),
            containment,
            sceneRegionAt,
            ...((meshes.some((m) => m.smooth) || instanceBatches.some((b) => b.prototype.backend === 'mesh' && b.prototype.smooth))
                ? { smoothNormals: true as const }
                : {}),
        },
        materials: {
            models: brdfModels,
            regionLookup: objectDispatch === 'table' ? 'data' : 'baked',
            surfaceEval: lighting !== null,
            surfacePdf: mis,
            twoSidedShading: lighting !== null && brdfModels.some(modelTwoSidedShading),
            terminatesOnHit: brdfModels.some(modelTerminatesOnHit),
            ...(brdfModels.some(modelDeltaLobes) ? { deltaLobes: true as const } : {}),
            ...(emissionCones.length > 0 ? { emissionCones } : {}),
            ...((illustration?.shaders.some(s => s.calls.includes('surface_color'))
                || measurement.aovs?.some(name => AOVS[name].requires.includes('material_albedo'))) ? { albedo: true as const } : {}),
            ...(separateLocal ? { separateLocal: true as const } : {}),
            materialsReadUv: uvIds.length > 0,
            ...(uvIds.length ? { uvMaterialIds: uvIds } : {}),
        },
        media: {
            present: hasMedia,
            scatteringArms,
            scatteringMedia,
            heterogeneousArms,
            weightedAbsorptionArms,
            emission: hasMedia && features.media.hasEmissiveMedia,
            nullInterfaces: features.media.hasNullInterfaces,
            deflecting: hasDeflecting,
            shadowWalker: hasShadowWalker,
            uniformAmbientShadow,
            mediumEval: scatteringArms && lighting !== null,
            mediumPdf: scatteringArms && mis,
            models: scatteringArms
                ? Object.keys(VOLUME_SCATTERING_MODELS).filter((k) =>
                    mediumMaterials.some(m => scatters(m) && m.medium?.model === k))
                : [],
        },
        emitters: {
            samplable: samplableEmitters,
            lightingPdf: samplableEmitters && mis,
            driven: lighting !== null && lights.some((l) => Object.values(l.values).some(isDrivenRadiometric)),
            ...(lighting !== null && lights.some((l) => LIGHT_KINDS[l.kind].delta) ? { deltaLights: true as const } : {}),
        },
        environment: illustration && illustration.reflection?.type !== 'environment' ? { type: 'none' } : resolveEnvironment(scene.environment),
        environmentSamplable: envSamplable,
        environmentPdf: envSamplable && mis,
        environmentSelectionLive: envSamplable && (lights.length > 0 || batchLights),
    };
}

export function planPipeline(program: ProgramDescription): PlannedPipeline {
    const pictures = planPictures(program);
    const main = pictures[0];
    const many = pictures.length > 1;

    return {
        pictures,
        framebuffers: [
            { id: ACCUMULATION_BUFFER, type: 'double_buffer', format: many ? pictures.map(() => 'rgba32f' as const) : 'rgba32f' },
            { id: 'screen', type: 'screen' },
            { id: 'ldr', type: 'texture', format: 'rgba8' },
        ],
        passes: [
            {
                role: 'pathtracer',
                inputs: Object.fromEntries(pictures
                    .filter((p) => p.previous !== null)
                    .map((p) => [p.previous!, bufferRef(pictureBuffer(p, 'previous'))])),
                output: many
                    ? pictures.map((p) => {
                        const { bufferId, attachment } = pictureBuffer(p, 'current');
                        return `${bufferId}:${attachment}`;
                    })
                    : bufferRef(pictureBuffer(main, 'current')),
            },
            {
                role: 'display',
                inputs: {
                    ...Object.fromEntries(pictures.map((p) => [p.display, bufferRef(pictureBuffer(p, 'current'))])),
                    ...(tonemapModel(program.view.tonemap.type).encodesToDisplay ? { 'u_blueNoise': 'extern:blue_noise' } : {}),
                },
                output: 'screen',
            },
        ],
        swaps: [{ buffers: [ACCUMULATION_BUFFER] }],
    };
}

function spectrallyEvaluatedKinds(scenePlan: ScenePlan, scene: SceneDescription, dispersive: Set<string>): string[] {
    const used = new Set(dispersive);
    const values = [
        ...scenePlan.boundaryMaterials.flatMap(m => (MATERIAL_MODELS[m.model]?.properties ?? [])
            .filter(row => isRadiometric(row.role)).map(row => m.values[row.source])),
        ...scenePlan.lights.flatMap(l => LIGHT_KINDS[l.kind].params
            .filter(row => isRadiometric(row.role)).map(row => l.values[row.name])),
        ...(scene.environment?.type === 'constant' ? [scene.environment.color] : []),
    ];
    for (const v of values) {
        const kind = namedKindOf(v);
        if (kind !== undefined) used.add(kind.id);
    }
    return SPECTRUM_KINDS.filter(k => used.has(k.id)).map(k => k.id);
}

function planDispersion(scene: ScenePlan): { record: ProgramDescription['dispersion']; kinds: Set<string> } {
    const indexMaterials = scene.boundaryMaterials.filter(m => modelIndexRow(m.model) !== undefined).map(m => m.id);
    const kinds = new Set<string>();
    const dispersiveMaterials = new Set(scene.boundaryMaterials.filter(m => {
        const row = modelIndexRow(m.model);
        const value = row !== undefined ? m.values[row.source] : undefined;
        const kind = namedKindOf(value);
        if (m.medium?.ior !== undefined || kind === undefined || !kind.dispersive(value)) return false;
        kinds.add(kind.id);
        return true;
    }).map(m => m.id));
    const regions = [
        ...scene.objects.filter(o => !primitive(o.type).thin),
        ...scene.meshes.filter(m => m.closed),
        ...scene.instanceBatches.filter(b => b.hasInterior === true),
    ].filter(o => dispersiveMaterials.has(o.materialId)).map(o => o.index);
    return { record: dispersiveMaterials.size > 0 ? { indexMaterials, regions } : null, kinds };
}
