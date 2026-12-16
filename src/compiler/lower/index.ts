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
export function lowerShaderBlocks(
    blocks: ReadonlyArray<ShaderBlock>,
    managedUniforms: ReadonlySet<string>,
    doc?: ShaderDocContext,
): { blocks: ShaderBlock[]; uniforms: ReadonlySet<string> } {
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
        if (treeShake(program, managedUniforms)) changed = true;
        if (!changed) break;
    }
    // Record the surviving declarations before printing. A sampler is a
    // uniform too, and the two must follow exactly the same reachability rule.
    const uniforms = new Set<string>();
    for (const item of program.items) {
        if (item.kind !== 'var' || !item.qualifiers.includes('uniform')) continue;
        for (const d of item.declarators) uniforms.add(d.name);
    }
    return { blocks: printBlocks(program, doc), uniforms };
}
