import { describe, it, expect } from 'vitest';
import { mergeContributions } from '../../src/compiler/generate/features/merge.js';
import { emptyContribution } from '../../src/compiler/generate/features/types.js';
import type { FeatureContribution } from '../../src/compiler/generate/features/types.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import type { PlannedUniform } from '../../src/compiler/plan/types.js';
import { Compiler } from '../../src/compiler/index.js';
import { sharedCalculation } from '../../src/components/param.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';

function contribution(over: Partial<FeatureContribution>): FeatureContribution {
    return { ...emptyContribution('test'), ...over };
}

function expectConflict(a: Partial<FeatureContribution>, b: Partial<FeatureContribution>, code: string, detail: string) {
    const left = contribution({ feature: 'left', ...a });
    const right = contribution({ feature: 'right', ...b });
    for (const pair of [[left, right], [right, left]]) {
        const bag = new DiagnosticBag('test');
        mergeContributions(pair, bag);
        const errors = bag.getErrors();
        expect(errors.map(e => e.code)).toEqual([code]);
        for (const word of ['left', 'right', 'u_x', detail]) expect(errors[0].message).toContain(word);
    }
}

describe('mergeContributions — blocks', () => {
    it('concatenates blocks in contribution order', () => {
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([
            contribution({ blocks: [{ origin: 'a', source: '1' }] }),
            contribution({ blocks: [{ origin: 'b', source: '2' }] }),
        ], bag);
        expect(merged.blocks.map(b => b.origin)).toEqual(['a', 'b']);
        expect(bag.hasErrors()).toBe(false);
    });
});

describe('mergeContributions — uniforms', () => {
    it('dedupes an identical uniform declared by two features (no error)', () => {
        const bag = new DiagnosticBag('test');
        const u = { name: 'u_a', type: 'float' as const, parameterPath: 'a' };
        const merged = mergeContributions([
            contribution({ uniforms: [u] }),
            contribution({ uniforms: [{ ...u }] }),
        ], bag);
        expect(merged.uniforms).toHaveLength(1);
        expect(bag.hasErrors()).toBe(false);
    });

    it('preserves first-occurrence insertion order', () => {
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([
            contribution({ uniforms: [{ name: 'u_a', type: 'float', parameterPath: 'a' }] }),
            contribution({ uniforms: [{ name: 'u_b', type: 'vec3', parameterPath: 'b' }] }),
        ], bag);
        expect(merged.uniforms.map(u => u.name)).toEqual(['u_a', 'u_b']);
    });

    it('flags a uniform-conflict when the same name has a different type', () => {
        const bag = new DiagnosticBag('test');
        mergeContributions([
            contribution({ uniforms: [{ name: 'u_a', type: 'float', parameterPath: 'a' }] }),
            contribution({ uniforms: [{ name: 'u_a', type: 'vec3', parameterPath: 'a' }] }),
        ], bag);
        expect(bag.getErrors().some(e => e.code === 'uniform-conflict')).toBe(true);
    });

    it('flags a uniform-conflict when the same name maps to a different parameter path', () => {
        const bag = new DiagnosticBag('test');
        mergeContributions([
            contribution({ uniforms: [{ name: 'u_a', type: 'float', parameterPath: 'a' }] }),
            contribution({ uniforms: [{ name: 'u_a', type: 'float', parameterPath: 'other' }] }),
        ], bag);
        expect(bag.getErrors().some(e => e.code === 'uniform-conflict')).toBe(true);
    });
});

describe('mergeContributions — textures', () => {
    it('dedupes identical textures and flags a texture-conflict on differing source', () => {
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([
            contribution({ textures: [{ name: 'u_env', source: 'extern:env_map' }] }),
            contribution({ textures: [{ name: 'u_env', source: 'extern:env_map' }] }),
            contribution({ textures: [{ name: 'u_env', source: 'extern:other' }] }),
        ], bag);
        expect(merged.textures).toHaveLength(1);
        expect(bag.getErrors().some(e => e.code === 'texture-conflict')).toBe(true);
    });
});

describe('mergeContributions — defines and parameter ownership', () => {
    it('shares equal defines and rejects competing values in either order', () => {
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([
            contribution({ defines: { MAX_BOUNCES: '4' } }),
            contribution({ defines: { MAX_BOUNCES: '4' } }),
        ], bag);
        expect(merged.defines.MAX_BOUNCES).toBe('4');
        expect(bag.hasErrors()).toBe(false);
        expectConflict({ defines: { u_x: '' } }, { defines: { u_x: '8' } }, 'define-conflict', '8');
    });

    it('requires live features to agree on the default for a shared parameter', () => {
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([
            contribution({ parameters: { 'a.x': { type: 'float', default: 1 } } }),
            contribution({ parameters: { 'a.x': { type: 'float', default: 2 } } }),
        ], bag);
        expect(bag.getErrors()).toContainEqual(expect.objectContaining({
            code: 'uniform-conflict', message: expect.stringContaining('a.x'),
        }));
        expect(merged.parameters['a.x'].default).toBe(1);
    });
});

describe('the shared GLSL namespace', () => {
    const uniform: PlannedUniform = { name: 'u_x', type: 'float', parameterPath: 'x', default: 1 };
    const texture = { name: 'u_x', source: 'extern:x' };
    const define = { defines: { u_x: '1' } };

    it('distinguishes macros, ordinary uniforms and samplers', () => {
        expectConflict(define, { uniforms: [uniform] }, 'define-conflict', 'uniform');
        expectConflict(define, { textures: [texture] }, 'define-conflict', 'texture');
        expectConflict({ uniforms: [uniform] }, { textures: [texture] }, 'uniform-conflict', 'texture');
    });

    it('permits a later seam provider and rejects competing definitions', () => {
        const provides = [{ name: 'u_x', signature: 'float u_x()' }];
        const bag = new DiagnosticBag('test');
        mergeContributions([contribution({ requires: ['u_x'] }), contribution({ provides })], bag);
        expect(bag.hasErrors()).toBe(false);
        expectConflict({ provides }, { provides }, 'seam-conflict', 'seam');
        expectConflict({ provides }, define, 'define-conflict', 'seam');
        const missing = new DiagnosticBag('test');
        mergeContributions([contribution({ requires: ['u_x'], uniforms: [uniform] })], missing);
        expect(missing.getErrors().map(e => e.code)).toEqual(['seam-missing']);
    });

    it('requires agreement on the effective GLSL sampler declaration', () => {
        const integer = { ...texture, samplerType: 'usampler2D' as const };
        expectConflict({ textures: [texture] }, { textures: [integer] }, 'texture-conflict', 'usampler2D');
        expectConflict({ textures: [texture] }, { textures: [{ ...texture, precision: 'highp' }] }, 'texture-conflict', 'highp');
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([contribution({ textures: [integer, { ...integer, precision: 'highp' }] })], bag);
        expect(merged.textures).toHaveLength(1);
        expect(bag.hasErrors()).toBe(false);
    });

    it('checks the array extent, default, full input list and CPU computation', () => {
        const array = { ...uniform, type: 'float[]' as const, arrayLength: 2, default: [1, 2] };
        const conflict = (a: PlannedUniform, b: PlannedUniform, why: string) =>
            expectConflict({ uniforms: [a] }, { uniforms: [b] }, 'uniform-conflict', why);
        conflict(array, { ...array, arrayLength: 3 }, 'length');
        conflict(array, { ...array, default: [1, 3] }, 'default');
        conflict(uniform, { ...uniform, parameterPaths: ['x', 'y'] }, 'inputs');
        const power = (n: number) => (p: Record<string, unknown>) => (p.x as number) ** n;
        const squared = { ...uniform, compute: power(2) };
        conflict(uniform, squared, 'compute');
        conflict(squared, { ...uniform, compute: power(3) }, 'compute');
        const bag = new DiagnosticBag('test');
        const shared = [array, { ...array, default: [1, 2], parameterPaths: ['x'] }];
        expect(mergeContributions([contribution({ uniforms: shared })], bag).uniforms).toEqual([array]);
        expect(bag.hasErrors()).toBe(false);
    });

    it('catches a scene control colliding with a real sampler only when its feature participates', () => {
        const scene = structuredClone(minimalScene);
        const compiler = new Compiler();
        scene.materials.sphere.albedo = { param: 'spectralCoefficients', default: [1, 0, 0] };
        expect(() => compiler.compile(scene, minimalStrategy)).not.toThrow();
        expect(() => compiler.compile(scene, {
            ...minimalStrategy, measurement: { ...minimalStrategy.measurement, color: 'spectral' },
        })).toThrow(/u_spectralCoefficients.*core.*materials/);
        scene.materials.sphere.albedo = { param: 'previous', default: [1, 0, 0] };
        expect(() => compiler.compile(scene, minimalStrategy)).toThrow(/u_previous.*materials.*accumulation/);
    });

    it('shares a bound operation only for the same function and complete arguments', () => {
        const power = (p: Record<string, unknown>, n: number) => (p.x as number) ** n;
        const bind = (n: number) => ({ ...uniform, compute: sharedCalculation(power, n) });
        const square = bind(2);
        const bag = new DiagnosticBag('test');
        const merged = mergeContributions([contribution({ uniforms: [square, bind(2)] })], bag);
        expect(bag.hasErrors()).toBe(false);
        expect(merged.uniforms).toHaveLength(1);
        expect(merged.uniforms[0].compute!({ x: 3 })).toBe(9);
        expectConflict({ uniforms: [square] }, { uniforms: [bind(3)] }, 'uniform-conflict', 'compute');
        const other = { ...uniform, compute: sharedCalculation((_p, n: number) => n, 2) };
        expectConflict({ uniforms: [square] }, { uniforms: [other] }, 'uniform-conflict', 'compute');
    });
});
