// compiler/plan/Planner.ts
// Orchestrates the Plan stage: planScene -> planProgram -> placeScene -> planPipeline.

import type { SceneDescription, RenderStrategy, DataReads } from '../types.js';
import { isPrimitiveObject } from '../types.js';
import type { SceneFeatures } from '../analyze/types.js';
import { resolveBackend } from '../../components/geometry/index.js';
import { isDrivenTransform } from '../../components/geometry/similarity.js';
import type { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import type { RenderPlan, PlacedScene } from './types.js';
import { keepsLocalFrame, dataReadsOf, unionDataReads } from './dataTenants.js';
import { classifyContainment, volumeRegionIdsOf } from './containment.js';
import { placementOf, planPrimitive, buildDrivenPlacement, resolveSDFPlacement } from './placement.js';
import { planScene, placeScene, resolveMaterialValues } from './scenePlan.js';
import { directCoordinates, planProgram, planPipeline } from './programPlan.js';

export {
    planScene,
    placeScene,
    placementOf,
    buildDrivenPlacement,
    resolveSDFPlacement,
    resolveMaterialValues,
};

/**
 * The Plan stage for a scene's renderers. The scene is planned once (planScene), and each
 * strategy's decisions against it (planProgram). The data layout holds the union of the optional
 * structures those decisions read, and the scene is placed in it once (placeScene). Each
 * renderer's RenderPlan is that placed scene with its own decisions and pipeline, so every
 * renderer on the scene sees the same scene facts at the same addresses.
 */
export function planRenderers(
    features: SceneFeatures,
    scene: SceneDescription,
    strategies: RenderStrategy[],
    bag: DiagnosticBag,
): { reads: DataReads; placed: PlacedScene; plans: RenderPlan[] } {
    const scenePlan = planScene(scene, bag, features.materials);
    const { objects, meshes, instanceBatches, materials, ambientMedium } = scenePlan;
    const containment = features.ambientSpace === 'euclidean'
        ? classifyContainment(objects, meshes, instanceBatches, materials, ambientMedium >= 0, scene.objects)
        : volumeRegionIdsOf(objects, meshes, instanceBatches, materials).size ? 'nested' : 'none';
    const programs = strategies.map((strategy) => planProgram(features, scene, strategy, scenePlan, containment, bag));
    const reads = unionDataReads(programs.map(program => dataReadsOf(program, scenePlan)));
    const tableReaders = programs.filter(p => p.intersection.objectDispatch === 'table').map(p => directCoordinates(p.illustration));
    const placed = placeScene(scene, scenePlan, reads, {
        uv: tableReaders.some(d => d.uv), local: tableReaders.some(d => d.local),
    });
    const plans = programs.map(program => {
        const shader = directCoordinates(program.illustration);
        const plannedObjects = shader.uv || shader.local ? placed.objects.map(o => {
            const obj = scene.objects[o.index];
            if (!obj || !isPrimitiveObject(obj) || !obj.transform || isDrivenTransform(obj.transform)) return o;
            if (scene.ambientSpace.type === 'euclidean' && !keepsLocalFrame(obj, scene, shader)) return o;
            return planPrimitive(scene, obj, o.index, o.materialId, resolveBackend(obj.type, obj.backend)!, shader);
        }) : placed.objects;
        return { ...placed, objects: plannedObjects, program, pipeline: planPipeline(program) };
    });
    return { reads, placed, plans };
}
