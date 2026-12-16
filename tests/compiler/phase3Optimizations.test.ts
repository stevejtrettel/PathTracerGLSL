// Phase 3 compiler optimization invariants:
//   - Deferred hit-shading threshold (>= 4 constant primitives)
//   - Uniform-ambient media shadow collapse (scene_intersect_any + medium_transmittance)
//   - Grayscale homogeneous scalar free-flight & scalar Beer-Lambert transmittance
//   - Spectral exact-grey folding, precomputed atlas cell coordinates, and hoisted curves/D65

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { analyticMinimal, analyticStrategy } from '../witnesses/scenes/analyticMinimal.js';
import { witnessSuite } from '../witnesses/index.js';

const fogAreaEntry = witnessSuite['fog-area'];
const fogArea = fogAreaEntry.scene;
const fogMisStrategy = fogAreaEntry.strategies.find((s) => s.id === 'pt-mis')!;
const spectralEntry = witnessSuite['spectral-colored-furnace'];
const spectralColoredFurnace = spectralEntry.scene;
const spectralStrategy = spectralEntry.strategies[0];

function fragOf(scene: SceneDescription, strategy: RenderStrategy): string {
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([id]) => id.endsWith('-main'))![1].fragment;
}

function fnBody(frag: string, sig: string): string {
    const start = frag.lastIndexOf(sig);
    expect(start, `expected '${sig}'`).toBeGreaterThanOrEqual(0);
    return frag.slice(start, frag.indexOf('\n}', start) + 2);
}

describe('Phase 3 deferred threshold', () => {
    it('uses direct hit-fill (no best_idx) on tiny 2-object analyticMinimal', () => {
        const frag = fragOf(analyticMinimal, analyticStrategy);
        const pi = fnBody(frag, 'bool primitive_intersect(Ray ray, inout Hit hit) {');
        expect(pi).not.toContain('best_idx');
        expect(pi).toContain('abs(ray.direction.y) >= 1e-8');
    });
});

describe('Phase 3 volume specializations (fog-area + pt-mis)', () => {
    it('collapses uniform-ambient shadow traversal to scene_intersect_any + medium_transmittance', () => {
        const plan = planRenderers(analyze(fogArea), fogArea, [fogMisStrategy], new DiagnosticBag('test')).plans[0];
        expect(plan.program.media.uniformAmbientShadow).toBe(true);
        expect(plan.program.intersection.anyQuery).toBe(true);
        expect(plan.program.intersection.sceneRegionAt).toBe(false);

        const frag = fragOf(fogArea, fogMisStrategy);
        expect(frag).toContain('primitive_intersect_any(segment.ray, dist)');
        expect(frag).toContain('Spectrum(exp(-');
        expect(frag).not.toContain('int scene_region_at(');
        expect(frag).not.toContain('bool is_null_interface(');
    });

    it('uses grayscale scalar free-flight and scalar Beer-Lambert for constant grey fog', () => {
        const frag = fragOf(fogArea, fogMisStrategy);
        const trace = fnBody(frag, 'Radiance transport_trace(Ray ray) {');
        expect(trace).toContain('medium_sample_analytic_gray(');
        expect(frag).not.toContain('medium_sample_analytic(');
        const st = fnBody(frag, 'Spectrum shadow_transmittance(GeodesicSegment segment) {');
        expect(st).toContain('Spectrum(exp(-');
        expect(frag).not.toContain('medium_transmittance_analytic(');
    });
});

describe('Phase 3 spectral specializations', () => {
    it('folds exact-grey constants, precomputes non-grey atlas cells, and hoists curves/D65', () => {
        const frag = fragOf(spectralColoredFurnace, spectralStrategy);
        const props = fnBody(frag, 'Spectrum scene_material_properties(');
        // Non-grey constant reflectance precomputes atlas cell coordinates (skips binary search).
        expect(props).toContain('spectral_eval_cell(');
        expect(props).not.toContain('color_lift_reflectance(');
        // Per-pixel curves + D65 are cached once in wavelengths_sample().
        const ws = fnBody(frag, 'WavelengthSample wavelengths_sample() {');
        expect(ws).toContain('g_spectral_curves[i] = spectral_curves(lambda);');
        expect(ws).toContain('g_spectral_d65[i] = g_spectral_curves[i].w;');
    });

    it('folds exact-grey spectral albedo and emission with zero texture lookups', () => {
        const greySpectral: SceneDescription = {
            id: 'grey-spec',
            ambientSpace: { type: 'euclidean' },
            objects: [{ type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'wall' }],
            materials: {
                wall: { model: 'lambert', albedo: [0.6, 0.6, 0.6] },
            },
            lights: [{ kind: 'quad', corner: [-0.5, 2, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: [4, 4, 4] }],
        };
        const frag = fragOf(greySpectral, spectralStrategy);
        const props = fnBody(frag, 'Spectrum scene_material_properties(');
        expect(props).toContain('Spectrum(0.6)');
        expect(frag).toContain('(4.0 * g_spectral_d65)');
        expect(props).not.toContain('color_lift_');
    });
});
