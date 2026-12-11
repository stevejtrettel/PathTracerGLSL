// compiler/lower/index.ts
// Post-assembly GLSL ES 3.00 AST lowering pipeline.
// Takes ShaderBlock[] (preserving per-declaration origin provenance), parses into an
// exact GLSL ES 3.00 AST, iterates optimization passes to fixed point, and pretty-prints
// back to ShaderBlock[] so sourceMaps stay accurate and contiguous.

import type { ShaderBlock } from '../generate/ShaderIR.js';
import type { GlslProgram } from './ast.js';
import type { ShaderDocContext } from './comments.js';
import { parseBlocks } from './parser.js';
import { printBlocks } from './printer.js';
import {
    foldConstants,
    foldSpectrumIdentities,
    hoistLoopInvariantPureCalls,
} from './fold.js';
import {
    inlineTransportSeams,
    inlineTrivialWrappers,
    treeShake,
} from './inline.js';
import {
    eliminateRedundantHitNg,
    lazyEuclideanFrame,
} from './frames.js';
import {
    narrowStructs,
    propagateConstantStructFields,
    pruneDeadParams,
    unboxSingleFieldStructs,
} from './structs.js';

export { parseBlocks, parseGlsl } from './parser.js';
export { printBlocks, printGlsl } from './printer.js';
export { type ShaderDocContext, buildShaderDocContext } from './comments.js';
export {
    foldConstants,
    foldSpectrumIdentities,
    hoistLoopInvariantPureCalls,
} from './fold.js';
export {
    inlineTransportSeams,
    inlineTrivialWrappers,
    treeShake,
} from './inline.js';
export {
    eliminateRedundantHitNg,
    lazyEuclideanFrame,
} from './frames.js';
export {
    narrowStructs,
    propagateConstantStructFields,
    pruneDeadParams,
    unboxSingleFieldStructs,
} from './structs.js';

export function runPhase4Passes(program: GlslProgram): void {
    for (let iter = 0; iter < 6; iter++) {
        let changed = false;
        if (inlineTrivialWrappers(program)) changed = true;
        if (foldConstants(program)) changed = true;
        if (treeShake(program)) changed = true;
        if (!changed) break;
    }
}

/** Lower assembled pathtracer ShaderBlock[] via AST optimization passes
 *  (constant folding, wrapper/seam inlining, lazy Euclidean frames, struct & param
 *  narrowing, 1-field unboxing, loop-invariant hoisting, and tree-shaking). */
export function lowerShaderBlocks(blocks: ReadonlyArray<ShaderBlock>, doc?: ShaderDocContext): ShaderBlock[] {
    const program = parseBlocks(blocks);
    for (let iter = 0; iter < 12; iter++) {
        let changed = false;
        if (foldConstants(program)) changed = true;
        if (foldSpectrumIdentities(program)) changed = true;
        if (inlineTrivialWrappers(program)) changed = true;
        if (lazyEuclideanFrame(program)) changed = true;
        if (eliminateRedundantHitNg(program)) changed = true;
        if (propagateConstantStructFields(program)) changed = true;
        if (narrowStructs(program)) changed = true;
        if (pruneDeadParams(program)) changed = true;
        if (unboxSingleFieldStructs(program)) changed = true;
        if (inlineTransportSeams(program)) changed = true;
        if (hoistLoopInvariantPureCalls(program)) changed = true;
        if (treeShake(program)) changed = true;
        if (!changed) break;
    }
    return printBlocks(program, doc);
}
