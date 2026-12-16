// Register just the source. The compiler discovers each operation from reachable GLSL calls.
import flat from './flat/flat.glsl?raw';
import ink from './ink/ink.glsl?raw';
import normal from './normal/normal.glsl?raw';

type Sources = Readonly<Record<string, string>>;
export const SHADING_MODELS: Sources = Object.freeze({ flat, ink, normal });

/** Resolve exactly the requested file. Unused library entries never enter the program. */
export function shadingBlock(id: string, local: Sources = {}, library: Sources = SHADING_MODELS) {
    if (typeof local !== 'object' || local === null || Array.isArray(local)) {
        throw new Error('Illustration shaders must be a record of shader names and GLSL sources.');
    }
    const builtIn = Object.hasOwn(library, id);
    const supplied = Object.hasOwn(local, id);
    if (typeof id !== 'string' || (!builtIn && !supplied)) {
        const names = new Set([...Object.keys(library), ...Object.keys(local)]);
        throw new Error(`Unknown shading model '${id}' (registered: ${[...names].join(', ')}).`);
    }
    if (supplied && builtIn && local[id] !== library[id]) {
        throw new Error(`Shader '${id}' conflicts with a registered shading model. Give the local shader a distinct name.`);
    }
    const source = builtIn ? library[id] : local[id];
    if (typeof source !== 'string') throw new Error(`Shader '${id}' needs a GLSL source string.`);
    const origin = builtIn ? `components/shading/${id}/${id}.glsl` : `strategy:shading/${id}.glsl`;
    return { origin, source };
}
