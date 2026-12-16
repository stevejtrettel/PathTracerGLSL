import { externalTextureIds } from '../compiler/resources.js';
import type { CompiledRenderer } from '../compiler/types.js';
import { BUILTIN_ASSETS } from '../components/assets.js';
import { DATA_CHANNELS, channelExtern, NODESQ_EXTERN } from '../components/data/channels.js';
import { ENV_CHARTS, ENV_EXTERN_NAMES, envTableNames } from '../components/env/index.js';
import type { TextureRegistry } from '../engine/TextureRegistry.js';

const proposals = Object.keys(ENV_CHARTS).flatMap(chart =>
    [false, true].map(compensation => ({ chart, compensation, names: envTableNames(chart, compensation) })));

export type EnvironmentTable = typeof proposals[number];

/** Only retire textures this app provisions. Engine and caller registrations
 * can have lifetimes independent of the currently installed scene. */
const owned = new Set([
    ...BUILTIN_ASSETS.keys(), ...DATA_CHANNELS.map(channelExtern), NODESQ_EXTERN,
    ENV_EXTERN_NAMES.map, ...proposals.flatMap(t => [t.names.cond, t.names.marg]),
]);

export function sceneResources(renderers: readonly CompiledRenderer[], explicitHDR?: string) {
    const textures = externalTextureIds(renderers);
    if (explicitHDR) textures.add(ENV_EXTERN_NAMES.map);
    return {
        textures,
        image: textures.has(ENV_EXTERN_NAMES.map),
        tables: proposals.filter(({ names }) => textures.has(names.cond) || textures.has(names.marg)),
        measureWeight: renderers.some(r => r.uniforms.some(u => u.parameters.includes('env.totalWeight'))),
    };
}

export function releaseUnusedTextures(registry: Pick<TextureRegistry, 'names' | 'unregister'>, keep: ReadonlySet<string>): void {
    for (const id of registry.names()) {
        if (owned.has(id) && !keep.has(id)) registry.unregister(id);
    }
}
