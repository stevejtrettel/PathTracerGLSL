// Phase 4 GLSL AST lowering invariants:
//   - Zero-dependency GLSL ES 3.00 parser/printer round-trip idempotence
//   - Call-graph tree-shaking from main() + minimal forward declarations
//   - Readability-preserving wrapper inlining (elides ABI indirection, preserves domain math)
//   - Constant folding, dead-branch pruning, dead pure local var elimination
//   - Gap-free BlockMapping source maps after lowering

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { parseGlsl } from '../../src/compiler/lower/parser.js';
import { printBlocks } from '../../src/compiler/lower/printer.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { analyticMinimal } from '../witnesses/scenes/analyticMinimal.js';
import { cornellBox } from '../witnesses/scenes/cornellBox.js';
import { cornellGlass } from '../witnesses/scenes/dielectricWitness.js';

const misStrategy: RenderStrategy = {
    id: 'pt-mis',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'mis', russianRoulette: { startDepth: 3 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

const fogAreaScene: SceneDescription = {
    id: 'fog-area-p4',
    ambientSpace: { type: 'euclidean' },
    ambientMedium: 'fog',
    objects: [
        { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'wall' },
        { type: 'sphere', parameters: { center: [0, 1, 0], radius: 0.5 }, material: 'wall' },
    ],
    materials: {
        wall: { model: 'lambert', albedo: [0.6, 0.6, 0.6] },
        fog: { model: 'none', medium: { sigma_a: [0.05, 0.05, 0.05], sigma_s: [0.15, 0.15, 0.15], phase_g: 0.3 } },
    },
    lights: [{ kind: 'quad', corner: [-0.5, 3, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: 15 }],
};

function compileMain(scene: SceneDescription, strategy: RenderStrategy = misStrategy) {
    const res = new Compiler().compile(scene, strategy);
    const id = [...res.shaders.keys()].find((k) => k.endsWith('-main'))!;
    return {
        fragment: res.shaders.get(id)!.fragment,
        sourceMap: res.sourceMaps!.get(id)!,
    };
}

describe('Phase 4 GLSL AST lowering', () => {
    it('parser and printer round-trip idempotently across representative scenes', () => {
        for (const sc of [analyticMinimal, cornellBox, cornellGlass, fogAreaScene]) {
            const { fragment } = compileMain(sc);
            const first = printBlocks(parseGlsl(fragment, 'test')).map((b) => b.source).join('\n');
            const second = printBlocks(parseGlsl(first, 'test')).map((b) => b.source).join('\n');
            expect(second).toBe(first);
        }
    });

    it('inlines ABI wrappers while preserving clear mathematical domain helpers', () => {
        const { fragment: minFrag } = compileMain(analyticMinimal);
        // ABI indirection wrappers are eliminated:
        expect(minFrag).not.toContain('ambient_dot(');
        expect(minFrag).not.toContain('interaction_surface_eval(');
        expect(minFrag).not.toContain('interaction_surface_sample(');
        expect(minFrag).not.toContain('light_query_surface(');
        expect(minFrag).not.toContain('color_lift_');
        // Core mathematical domain helpers remain readable:
        expect(minFrag).toContain('lambert_eval(');
        expect(minFrag).toContain('lambert_sample(');
        expect(minFrag).toContain('ray_spawn(');
        expect(minFrag).toContain('sphere_intersect(');
        // Under NEE-only, combiner_w_light folds to 1.0 and disappears.
        const neeStrategy: RenderStrategy = {
            ...misStrategy,
            id: 'pt-nee',
            estimator: { ...misStrategy.estimator, directLighting: 'nee' },
        };
        const { fragment: neeFrag } = compileMain(analyticMinimal, neeStrategy);
        expect(neeFrag).not.toContain('combiner_w_light(');

        const { fragment: fogFrag } = compileMain(fogAreaScene);
        expect(fogFrag).toContain('hg_sample(');
        expect(fogFrag).toContain('hg_pdf(');
        expect(fogFrag).toContain('power_heuristic(');
        expect(fogFrag).toContain('quad_light_sample(');
        expect(fogFrag).not.toContain('interaction_medium_sample(');
        expect(fogFrag).not.toContain('combiner_w_medium_light(');
    });

    it('prunes empty non-emissive emitter-hit stubs and dead unused functions', () => {
        const { fragment } = compileMain(analyticMinimal);
        // analyticMinimal has only a point light and non-emissive Lambert surfaces:
        // kernel_score_emitter_hit reduces to an empty stub and is removed completely.
        expect(fragment).not.toContain('kernel_score_emitter_hit');
        // Axis-aligned floor uses fast path, so generic plane_intersect is tree-shaken.
        expect(fragment).not.toContain('plane_intersect');
        // Unused RNG/ONB/spectrum helpers are tree-shaken.
        expect(fragment).not.toContain('build_basis');
        expect(fragment).not.toContain('spectrum_exp');
        // Single-backend scene_intersect_any inlines directly to primitive_intersect_any.
        expect(fragment).not.toContain('bool scene_intersect_any(');
        expect(fragment).toContain('primitive_intersect_any(');
    });

    it('keeps BlockMapping source maps contiguous and aligned with fragment line counts', () => {
        for (const sc of [analyticMinimal, cornellBox, cornellGlass, fogAreaScene]) {
            const { fragment, sourceMap } = compileMain(sc);
            expect(sourceMap.blocks.length).toBeGreaterThan(0);
            expect(sourceMap.blocks[0].startLine).toBe(1);
            for (let i = 1; i < sourceMap.blocks.length; i++) {
                expect(sourceMap.blocks[i].startLine).toBe(sourceMap.blocks[i - 1].endLine + 1);
            }
            expect(sourceMap.blocks[sourceMap.blocks.length - 1].endLine).toBe(fragment.split('\n').length);
        }
    });
});
