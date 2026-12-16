import type { CompiledRenderer } from './types.js';

/** The shared upload set comes from every pass of every selected renderer. */
export function externalTextureIds(renderers: readonly CompiledRenderer[]): Set<string> {
    const ids = new Set<string>();
    for (const renderer of renderers) {
        for (const pass of renderer.pipeline.passes) {
            for (const ref of Object.values(pass.inputs?.textures ?? {})) {
                if (ref.startsWith('extern:')) ids.add(ref.slice('extern:'.length));
            }
        }
    }
    return ids;
}
