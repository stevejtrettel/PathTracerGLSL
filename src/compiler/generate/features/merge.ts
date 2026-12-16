// compiler/generate/features/merge.ts
//
// Concatenate feature contributions into one flat bundle (contracts §2.10). The
// result is the single source of truth the Generator emits from — every uniform
// declaration, every define, every block, in one place — which is what makes
// declared-vs-wired validation structural rather than a pile of ad-hoc checks.

import type { DiagnosticBag } from '../../../errors/core/DiagnosticBag.js';
import { declareParameter, uniformInputs } from '../parameters.js';
import { sameComputation, sameDeclaration } from '../../../components/param.js';
import type { ShaderBlock } from '../ShaderIR.js';
import type { PlannedUniform } from '../../plan/types.js';
import type { ParameterMetadata } from '../../types.js';
import { samplerDeclaration, type FeatureContribution, type PlannedTexture } from './types.js';

export interface MergedContributions {
    blocks: ShaderBlock[];
    defines: Record<string, string>;
    uniforms: PlannedUniform[];
    parameters: Record<string, ParameterMetadata>;
    textures: PlannedTexture[];
}

type Declaration =
    | { kind: 'define'; value: string }
    | { kind: 'uniform'; value: PlannedUniform }
    | { kind: 'texture'; value: PlannedTexture }
    | { kind: 'framebuffer sampler' | 'seam' };

function uniformDifference(a: PlannedUniform, b: PlannedUniform): string | undefined {
    if (a.type !== b.type) return `type ${a.type} vs ${b.type}`;
    if (a.arrayLength !== b.arrayLength) return `array length ${a.arrayLength} vs ${b.arrayLength}`;
    if (a.parameterPath !== b.parameterPath) return `path '${a.parameterPath}' vs '${b.parameterPath}'`;
    const left = uniformInputs(a), right = uniformInputs(b);
    if (!sameDeclaration(left, right)) return `inputs [${left.join(', ')}] vs [${right.join(', ')}]`;
    if (!sameDeclaration(a.default, b.default)) return `default ${JSON.stringify(a.default)} vs ${JSON.stringify(b.default)}`;
    if (!sameComputation(a.compute, b.compute)) return 'different compute functions or arguments';
}

/** One namespace for names declared by features. Only repeatable declarations
 * with identical shader and CPU behavior may share a name. */
function difference(a: Declaration, b: Declaration): string | undefined {
    if (a.kind === 'define' && b.kind === 'define') {
        if (a.value !== b.value) return `values '${a.value}' vs '${b.value}'`;
    } else if (a.kind === 'uniform' && b.kind === 'uniform') {
        return uniformDifference(a.value, b.value);
    } else if (a.kind === 'texture' && b.kind === 'texture') {
        if (a.value.source !== b.value.source) return `source '${a.value.source}' vs '${b.value.source}'`;
        const left = samplerDeclaration(a.value), right = samplerDeclaration(b.value);
        if (left !== right) return `sampler ${left} vs ${right}`;
    } else {
        return a.kind === b.kind ? `duplicate ${a.kind}` : `${a.kind} vs ${b.kind}`;
    }
}

/** Keep block and first-declaration order. A disagreement fails in either order. */
export function mergeContributions(
    contributions: FeatureContribution[],
    bag: DiagnosticBag,
): MergedContributions {
    const blocks: ShaderBlock[] = [];
    const defines = new Map<string, string>();
    const parameters: Record<string, ParameterMetadata> = {};

    const uniforms: PlannedUniform[] = [];
    const textures: PlannedTexture[] = [];
    const declarations = new Map<string, { owner: string; declaration: Declaration }>();

    function declare(name: string, owner: string, declaration: Declaration): boolean {
        const prior = declarations.get(name);
        if (!prior) {
            declarations.set(name, { owner, declaration });
            return true;
        }
        const reason = difference(prior.declaration, declaration);
        if (reason !== undefined) {
            const kinds = [prior.declaration.kind, declaration.kind];
            const code = kinds.includes('define') ? 'define-conflict'
                : kinds.includes('uniform') ? 'uniform-conflict'
                : kinds.includes('seam') ? 'seam-conflict' : 'texture-conflict';
            bag.addError(code, `Conflicting declarations of '${name}' by '${prior.owner}' and '${owner}' (${reason}).`);
        }
        return false;
    }

    // Declare all seam providers before checking any calls. A later feature can
    // provide a function an earlier feature needs.
    for (const c of contributions) {
        for (const p of c.provides) declare(p.name, c.feature, { kind: 'seam' });
    }
    const required = new Set<string>();
    for (const c of contributions) {
        for (const r of c.requires) {
            required.add(r);
            if (!declarations.has(r)) {
                bag.addError(
                    'seam-missing',
                    `Feature '${c.feature}' requires seam '${r}' but no feature provides it`,
                );
            }
        }
    }

    // Unused generated seams indicate a drift between planning and generation.
    // A complete component file can also include optional functions.
    for (const c of contributions) {
        for (const p of c.provides) {
            if (!p.componentScoped && !required.has(p.name)) {
                bag.addWarning(
                    'seam-unused',
                    `Feature '${c.feature}' provides seam '${p.name}' but nothing requires it — dead generated code (gate its emission on the Planner decision that links it)`,
                );
            }
        }
        blocks.push(...c.blocks);
        for (const [path, meta] of Object.entries(c.parameters)) declareParameter(parameters, path, meta, bag);
        for (const [name, value] of Object.entries(c.defines)) {
            if (declare(name, c.feature, { kind: 'define', value })) defines.set(name, value);
        }
        for (const value of c.uniforms) {
            if (declare(value.name, c.feature, { kind: 'uniform', value })) uniforms.push(value);
        }
        for (const value of c.textures) {
            if (declare(value.name, c.feature, { kind: 'texture', value })) textures.push(value);
        }
        for (const name of c.framebufferInputs ?? []) {
            declare(name, c.feature, { kind: 'framebuffer sampler' });
        }
    }

    return { blocks, defines: Object.fromEntries(defines), uniforms, parameters, textures };
}
