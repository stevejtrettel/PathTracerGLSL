// Phase 1 compiler invariants: plane vs halfspace split, first-class emitter model,
// and Planner containment regimes (none / disjoint / nested).

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { cornellGlass, etaScene } from '../witnesses/scenes/dielectricWitness.js';
import { submergedScene } from '../../demos/dielectricScenes.js';
import { analyticMinimal } from '../witnesses/scenes/analyticMinimal.js';

const misStrategy: RenderStrategy = {
    id: 'pt-mis',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'mis', russianRoulette: null, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

const ptStrategy: RenderStrategy = {
    id: 'pt',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'none', russianRoulette: null, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

function planOf(scene: SceneDescription, strategy: RenderStrategy = misStrategy) {
    return planRenderers(analyze(scene), scene, [strategy], new DiagnosticBag('test')).plans[0];
}

function fragOf(scene: SceneDescription, strategy: RenderStrategy = misStrategy): string {
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([id]) => id.endsWith('-main'))![1].fragment;
}

describe('plane vs halfspace split', () => {
    it('plane is thin/analytic-only; halfspace is solid and supports both backends', () => {
        const scene: SceneDescription = {
            id: 'hs',
            ambientSpace: { type: 'euclidean' },
            objects: [
                { type: 'halfspace', parameters: { normal: [0.2, 0.98, 0], offset: 0 }, material: 'water' },
                { type: 'plane', parameters: { normal: [-0.2, 0.98, 0], offset: 1 }, material: 'floor' },
            ],
            materials: {
                water: { model: 'dielectric', ior: 1.33 },
                floor: { model: 'lambert', albedo: [0.5, 0.5, 0.5] },
            },
            lights: [{ kind: 'point', position: [0, 5, 0], emission: 10 }],
        };
        const res = new Compiler().compile(scene, misStrategy);
        const frag = [...res.shaders.entries()].find(([id]) => id.endsWith('-main'))![1].fragment;
        expect(frag).toContain('halfspace_intersect');
        expect(frag).toContain('plane_intersect');
        expect(frag).not.toContain('plane_sdf');
    });

    it('rejects backend: sdf on thin plane', () => {
        const bad: SceneDescription = {
            id: 'bad-plane',
            ambientSpace: { type: 'euclidean' },
            objects: [{ type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'm', backend: 'sdf' }],
            materials: { m: { model: 'lambert', albedo: [0.5, 0.5, 0.5] } },
            lights: [{ kind: 'point', position: [0, 5, 0], emission: 10 }],
        };
        expect(() => new Compiler().compile(bad, misStrategy)).toThrow();
    });
});

describe('first-class emitter material model', () => {
    const cornellQuad: SceneDescription = {
        id: 'cornell-q',
        ambientSpace: { type: 'euclidean' },
        objects: [
            { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'wall' },
        ],
        materials: { wall: { model: 'lambert', albedo: [0.7, 0.7, 0.7] } },
        lights: [{ kind: 'quad', corner: [-0.5, 2, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: 10 }],
    };

    it('desugars area lights to emitter, emits material_terminates, and keeps Lambert eval/sample/pdf branchless', () => {
        const plan = planOf(cornellQuad, misStrategy);
        expect(plan.program.materials.terminatesOnHit).toBe(true);
        const frag = fragOf(cornellQuad, misStrategy);
        // Emitter termination inlines cleanly to `if (mat == 1) break;` in transport_trace.
        expect(frag).toMatch(/if \(mat == \d+\) break;/);
        // Continuing ops exclude emitter, so single-model Lambert wrappers inline directly to lambert_*.
        expect(frag).toContain('lambert_eval(');
        expect(frag).toContain('lambert_pdf(');
        expect(frag).toContain('lambert_sample(');
        expect(frag).not.toContain('interaction_surface_eval(');
        expect(frag).not.toContain('interaction_surface_pdf(');
        expect(frag).not.toContain('material_has_nondelta_lobes(');
    });
});

describe('containment regimes (none / disjoint / nested)', () => {
    it('none: all-opaque scene omits scene_region_at completely', () => {
        const plan = planOf(analyticMinimal, misStrategy);
        expect(plan.program.intersection.containment).toBe('none');
        expect(plan.program.intersection.sceneRegionAt).toBe(false);
        const frag = fragOf(analyticMinimal, misStrategy);
        expect(frag).not.toContain('scene_region_at');
    });

    it('none + ambientMedium: path_state_init folds current_medium = -1 and scene_intersect does not probe', () => {
        const fog: SceneDescription = {
            id: 'ambient-fog',
            ambientSpace: { type: 'euclidean' },
            ambientMedium: 'fog',
            objects: [
                { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'wall' },
                { type: 'sphere', parameters: { center: [0, 1, 0], radius: 0.5 }, material: 'wall' },
            ],
            materials: {
                wall: { model: 'lambert', albedo: [0.6, 0.6, 0.6] },
                fog: { model: 'none', medium: { sigma_a: [0.1, 0.1, 0.1], sigma_s: [0.2, 0.2, 0.2] } },
            },
            lights: [{ kind: 'quad', corner: [-0.5, 3, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: 10 }],
        };
        const planPt = planOf(fog, ptStrategy);
        expect(planPt.program.intersection.containment).toBe('none');
        expect(planPt.program.intersection.sceneRegionAt).toBe(false);
        expect(planPt.program.media.nullInterfaces).toBe(false);

        const fragPt = fragOf(fog, ptStrategy);
        // Uniform ambient medium with containment === 'none' folds current_medium and medium_sample dispatch out completely.
        expect(fragPt).not.toContain('current_medium');
        expect(fragPt).not.toContain('material_of(-1)');
        expect(fragPt).toContain('medium_sample_analytic_gray(');
        expect(fragPt).not.toContain('int scene_region_at(');

        // With NEE/MIS, uniformAmbientShadow collapses shadow_transmittance to scene_intersect_any +
        // medium_transmittance, eliminating scene_region_at and is_null_interface completely.
        const planMis = planOf(fog, misStrategy);
        expect(planMis.program.media.uniformAmbientShadow).toBe(true);
        expect(planMis.program.intersection.anyQuery).toBe(true);
        expect(planMis.program.intersection.sceneRegionAt).toBe(false);
        const fragMis = fragOf(fog, misStrategy);
        expect(fragMis).not.toContain('int scene_region_at(');
        expect(fragMis).not.toContain('bool is_null_interface(');
        expect(fragMis).toContain('primitive_intersect_any(shadow_ray,');
    });

    it('disjoint: floating glass sphere (cornell-glass) and single dielectric halfspace (eta) omit scene_region_at', () => {
        for (const sc of [cornellGlass, etaScene]) {
            const plan = planOf(sc, ptStrategy);
            expect(plan.program.intersection.containment).toBe('disjoint');
            expect(plan.program.intersection.sceneRegionAt).toBe(false);
            const frag = fragOf(sc, ptStrategy);
            expect(frag).not.toContain('scene_region_at');
        }
    });

    it('disjoint + bounded medium floating above floor: scene_region_at probes ONLY the fog box, not the floor', () => {
        const floatingFog: SceneDescription = {
            id: 'floating-fog',
            ambientSpace: { type: 'euclidean' },
            objects: [
                { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'floor' },
                { type: 'box', parameters: { center: [0, 1.5, 0], halfSize: [0.5, 0.5, 0.5] }, material: 'fog' },
            ],
            materials: {
                floor: { model: 'lambert', albedo: [0.5, 0.5, 0.5] },
                fog: { model: 'none', medium: { sigma_a: [0.5, 0.5, 0.5] } },
            },
            lights: [{ kind: 'point', position: [0, 4, 0], emission: 20 }],
        };
        const plan = planOf(floatingFog, misStrategy);
        expect(plan.program.intersection.containment).toBe('disjoint');
        expect(plan.program.intersection.sceneRegionAt).toBe(true);
        const frag = fragOf(floatingFog, misStrategy);
        const siStart = frag.indexOf('bool scene_intersect(Ray ray, out Hit hit) {');
        const siEnd = frag.indexOf('\n}', siStart);
        expect(frag.slice(siStart, siEnd)).not.toContain('scene_region_at');
    });

    it('nested: submerged glass sphere inside water box probes ONLY volume regions (excludes opaque backwall)', () => {
        const plan = planOf(submergedScene, ptStrategy);
        expect(plan.program.intersection.containment).toBe('nested');
        expect(plan.program.intersection.sceneRegionAt).toBe(true);
        const frag = fragOf(submergedScene, ptStrategy);
        const raStart = frag.indexOf('int scene_region_at(vec3 p) {');
        const raEnd = frag.indexOf('\n}', raStart);
        const raBody = frag.slice(raStart, raEnd);
        expect(raBody).toContain('box_sdf');
        expect(raBody).toContain('sdf_object_1');
        expect(raBody).not.toContain('halfspace');
        expect(raBody).not.toContain('object_2');
    });
});
