// app/environmentUpload.ts
// Scene-data geometry upload, image environment loading + CDF tables, and procedural
// environment GPU baking helpers used by App.

import { compileEnvironmentBake, envTableSize, DEFAULT_ENV_TABLE_SIZE } from '../compiler/EnvironmentBake.js';
import type { SceneDataPlan } from '../compiler/sceneData.js';
import type { SceneDescription } from '../compiler/types.js';
import { ENV_EXTERN_NAMES } from '../components/env/index.js';
import { measureEnvWeight } from '../components/env/importance.js';
import { resampleEquirectToOctahedral } from '../components/env/octahedral/octahedral.js';
import { channelExtern, NODESQ_EXTERN, type DataChannel } from '../components/data/channels.js';
import type { PackedChannel } from '../components/data/pack.js';
import type { Engine } from '../engine/Engine.js';
import { packSceneData } from './sceneData.js';
import { type sceneResources, type EnvironmentTable } from './sceneResources.js';
import type { AppConfig } from './types.js';

/** Parameters the App measures from the loaded environment and gives to the engine directly
 *  (loadImageEnvironment, bakeProceduralEnvironment). Never session state. */
export const MEASURED_ENV_PARAMS = ['env.size', 'env.sizeOct', 'env.totalWeight'] as const;

/** Build and register the shared scene-data textures the loaded renderers were compiled
 *  against, by executing the compiler's scene-data plan. Must run before the first frame. */
export async function uploadSceneGeometry(engine: Engine, plan: SceneDataPlan): Promise<void> {
    const packed = await packSceneData(plan);
    if (packed === null) return;
    for (const [c, channel] of Object.entries(packed.channels) as Array<[DataChannel, PackedChannel]>) {
        engine.registerDataTexture(channelExtern(c), channel.data, channel.width, channel.height);
    }
    if (packed.nodesq !== null) {
        engine.registerDataTextureU32(NODESQ_EXTERN, packed.nodesq.data, packed.nodesq.width, packed.nodesq.height);
    }
}

/** A reflection may read the map without sampling it. Conversely, a
 *  sampler can depend on map luminance through a CPU-derived probability. */
export async function loadImageEnvironment(
    engine: Engine,
    config: AppConfig,
    resources: ReturnType<typeof sceneResources>,
): Promise<void> {
    const sceneEnv = config.scene.environment;
    const hdrPath = config.environmentHDR ?? (sceneEnv?.type === 'image' ? sceneEnv.url : undefined);
    if (!hdrPath || !resources.image) return;

    const env = await engine.loadEnvironmentImage(hdrPath, ENV_EXTERN_NAMES.map);
    engine.setParameter('env.size', [env.width, env.height]);
    let totalWeight: number | undefined;
    let octaRgb: Float32Array | undefined;
    const octaN = DEFAULT_ENV_TABLE_SIZE[1];
    for (const table of resources.tables) {
        let { data, width, height } = env;
        if (table.chart === 'octahedral') {
            octaRgb ??= resampleEquirectToOctahedral(data, width, height, octaN);
            data = octaRgb;
            width = height = octaN;
            engine.setParameter('env.sizeOct', [width, height]);
        }
        const result = engine.registerEnvironmentTable(data, width, height, table);
        if (table.names.cond === ENV_EXTERN_NAMES.cond) totalWeight = result.totalWeight;
    }
    // Light selection measures the original map even if the only proposal
    // is compensated or uses a different chart. Never substitute its mass.
    if (resources.measureWeight) {
        totalWeight ??= measureEnvWeight(env.data, env.width, env.height);
        engine.setParameter('env.totalWeight', totalWeight);
    }
}

/** Bake once per chart. Plain and compensated CDFs share the same radiance samples. */
export function bakeProceduralEnvironment(engine: Engine, scene: SceneDescription, variants: EnvironmentTable[]): void {
    const env = scene.environment as Extract<SceneDescription['environment'], { type: 'procedural' }>;
    const charts = [...new Set(variants.map((v) => v.chart))];

    for (const chart of charts) {
        const bake = compileEnvironmentBake(scene, chart);
        if (!bake) return;
        const [w, h] = envTableSize(env, chart);

        // Bulk loading also selects the bake renderer and enables renderFrame.
        engine.loadRenderers([bake]);
        try {
            engine.renderFrame();
            const rgba = engine.readExport('table') as Float32Array;
            // RGBA readback → tightly-packed RGB for the CDF builder
            const rgb = new Float32Array(w * h * 3);
            for (let i = 0; i < w * h; i++) {
                rgb[3 * i] = rgba[4 * i];
                rgb[3 * i + 1] = rgba[4 * i + 1];
                rgb[3 * i + 2] = rgba[4 * i + 2];
            }
            for (const v of variants.filter((v) => v.chart === chart)) {
                const { totalWeight } = engine.registerEnvironmentTable(rgb, w, h, v);
                console.log(`Baked procedural environment [${v.chart}${v.compensation ? '+comp' : ''}]: ${w}×${h}, totalWeight ${totalWeight.toFixed(3)}`);
            }
            engine.setParameter(chart === 'octahedral' ? 'env.sizeOct' : 'env.size', [w, h]);
        } finally {
            engine.unloadRenderer(bake.id);
        }
    }
}
