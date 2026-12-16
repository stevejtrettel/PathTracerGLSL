import type { DiagnosticBag } from '../../errors/core/DiagnosticBag.js';
import type { ParameterMetadata } from '../types.js';
import type { PlannedUniform } from '../plan/types.js';
import { sameDeclaration } from '../../components/param.js';

export function uniformInputs(u: PlannedUniform): string[] {
    return u.parameterPaths ?? [u.parameterPath];
}

/** A path denotes one live value. Its readers must agree on type and default,
 * even if they compute different uniforms from it. Compatible readers keep
 * the first live declaration's UI hints (including an authored slider range). */
export function declareParameter(
    parameters: Record<string, ParameterMetadata>, path: string, meta: ParameterMetadata, bag: DiagnosticBag,
): void {
    if (!Object.hasOwn(parameters, path)) {
        parameters[path] = meta;
        return;
    }
    const prior = parameters[path];
    const a: unknown = prior.default, b: unknown = meta.default;
    if (prior.type !== meta.type || !sameDeclaration(a, b)) {
        bag.addError('uniform-conflict', `Conflicting declarations of parameter '${path}' (` +
            `${prior.type} default ${JSON.stringify(a)} vs ${meta.type} default ${JSON.stringify(b)}). ` +
            'Use the same type and default or give the controls distinct paths.');
    }
}
