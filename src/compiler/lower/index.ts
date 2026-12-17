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
import { AnalysisCache } from './analysis.js';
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
    const cache = new AnalysisCache();
    const run = (fn: () => boolean): boolean => {
        if (!fn()) return false;
        cache.invalidate();
        return true;
    };
    for (let iter = 0; iter < 6; iter++) {
        let changed = false;
        if (run(() => inlineTrivialWrappers(program, cache))) changed = true;
        if (run(() => foldConstants(program, cache))) changed = true;
        if (run(() => treeShake(program))) changed = true;
        if (!changed) break;
    }
}

const MAX_LOWERING_ROUNDS = 12;

export function collectSamplerUniforms(program: GlslProgram): string[] {
    const samplers: string[] = [];
    for (const item of program.items) {
        if (item.kind !== 'var' || !item.qualifiers.includes('uniform')) continue;
        if (!/^[ui]?sampler/.test(item.type)) continue;
        for (const d of item.declarators) samplers.push(d.name);
    }
    return samplers;
}

/** Lower assembled pathtracer ShaderBlock[] via AST optimization passes
 *  (tree-shaking, constant folding, wrapper/seam inlining, lazy Euclidean frames,
 *  struct & param narrowing, 1-field unboxing, and loop-invariant hoisting). */
export function lowerShaderBlocks(
    blocks: ReadonlyArray<ShaderBlock>,
    managedUniforms: ReadonlySet<string>,
    doc?: ShaderDocContext,
): { blocks: ShaderBlock[]; uniforms: ReadonlySet<string>; samplers: string[]; converged: boolean } {
    const program = parseBlocks(blocks);
    // Prune unreachable component code first so whole-program analyses never see dead helpers.
    treeShake(program, managedUniforms);
    const cache = new AnalysisCache();
    const run = (fn: () => boolean): boolean => {
        if (!fn()) return false;
        cache.invalidate();
        return true;
    };
    let converged = false;
    for (let iter = 0; iter < MAX_LOWERING_ROUNDS; iter++) {
        let changed = false;
        if (run(() => foldConstants(program, cache))) changed = true;
        if (run(() => foldSpectrumIdentities(program, cache))) changed = true;
        if (run(() => inlineTrivialWrappers(program, cache))) changed = true;
        if (run(() => lazyEuclideanFrame(program, cache))) changed = true;
        if (run(() => eliminateRedundantHitNg(program, cache))) changed = true;
        if (run(() => propagateConstantStructFields(program, cache))) changed = true;
        if (run(() => narrowStructs(program, cache))) changed = true;
        if (run(() => pruneDeadParams(program, cache))) changed = true;
        if (run(() => unboxSingleFieldStructs(program, cache))) changed = true;
        if (run(() => inlineTransportSeams(program, cache))) changed = true;
        if (run(() => hoistLoopInvariantPureCalls(program, cache))) changed = true;
        if (run(() => treeShake(program, managedUniforms))) changed = true;
        if (!changed) {
            converged = true;
            break;
        }
    }
    // Record the surviving declarations before printing. A sampler is a
    // uniform too, and the two must follow exactly the same reachability rule.
    const uniforms = new Set<string>();
    for (const item of program.items) {
        if (item.kind !== 'var' || !item.qualifiers.includes('uniform')) continue;
        for (const d of item.declarators) uniforms.add(d.name);
    }
    const samplers = collectSamplerUniforms(program);
    return { blocks: printBlocks(program, doc), uniforms, samplers, converged };
}
