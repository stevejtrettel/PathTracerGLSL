import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { witnessSuite } from '../witnesses/index.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';

function mainFrag(witnessId: string, strategyId: string): string {
    const entry = witnessSuite[witnessId];
    const scene = typeof entry.scene === 'function' ? entry.scene() : entry.scene;
    const strategy = entry.strategies.find((s) => s.id === strategyId)!;
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([k]) => k.endsWith('-main'))![1].fragment;
}

describe('MARCH_CLEARANCE, LIGHT_DELTA, and LOBE_DELTA specialization', () => {
    it('omits MARCH_CLEARANCE, LIGHT_DELTA, LOBE_DELTA, and prev_was_delta on analytic non-delta area-light scenes', () => {
        const mis = mainFrag('cornell-area', 'pt-mis');
        expect(mis).not.toContain('MARCH_CLEARANCE');
        expect(mis).not.toContain('LIGHT_DELTA');
        expect(mis).not.toContain('LOBE_DELTA');
        expect(mis).not.toContain('prev_was_delta');
        expect(mis).not.toContain('bs.flags');
        expect(mis).not.toContain('ls.flags');
        expect(mis).toContain('if (lid < 0 || bounce == 0) return 1.0;');

        const fog = mainFrag('fog-area', 'pt-mis');
        expect(fog).not.toContain('MARCH_CLEARANCE');
        expect(fog).not.toContain('LIGHT_DELTA');
        expect(fog).not.toContain('LOBE_DELTA');
        expect(fog).not.toContain('prev_was_delta');
    });

    it('keeps LIGHT_DELTA when a delta light is present while still omitting LOBE_DELTA on non-delta surfaces', () => {
        const frag = mainFrag('spectral-blackbody', 'mis');
        expect(frag).not.toContain('MARCH_CLEARANCE');
        expect(frag).toContain('LIGHT_DELTA');
        expect(frag).toContain('ls.flags');
        expect(frag).not.toContain('LOBE_DELTA');
        expect(frag).not.toContain('prev_was_delta');
    });

    it('keeps prev_was_delta when delta surfaces or GRIN deflection are present', () => {
        const grin = mainFrag('spectral-grin', 'mis');
        expect(grin).toContain('prev_was_delta');
        expect(grin).not.toContain('LIGHT_DELTA');
        expect(grin).not.toContain('MARCH_CLEARANCE');

        const glassScene: SceneDescription = {
            id: 'glass-delta-check',
            ambientSpace: { type: 'euclidean' },
            objects: [
                { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'floor' },
                { type: 'sphere', parameters: { center: [0, 1, 0], radius: 0.5 }, material: 'glass' },
            ],
            materials: {
                floor: { model: 'lambert', albedo: [0.6, 0.6, 0.6] },
                glass: { model: 'dielectric', ior: 1.5 },
            },
            lights: [{ kind: 'quad', corner: [-0.5, 3, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: 10 }],
        };
        const strategy: RenderStrategy = {
            id: 'mis',
            measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
            estimator: { directLighting: 'mis', russianRoulette: null, accumulation: { type: 'average' } },
            view: { tonemap: { type: 'reinhard' } },
        };
        const glassFrag = [...new Compiler().compile(glassScene, strategy).shaders.entries()]
            .find(([k]) => k.endsWith('-main'))![1].fragment;
        expect(glassFrag).toContain('prev_was_delta');
        expect(glassFrag).toContain('LOBE_DELTA');
        expect(glassFrag).not.toContain('LIGHT_DELTA');
        expect(glassFrag).not.toContain('MARCH_CLEARANCE');
    });

    it('keeps MARCH_CLEARANCE when a marched SDF primitive is present', () => {
        const sdfScene: SceneDescription = {
            id: 'sdf-clearance-check',
            ambientSpace: { type: 'euclidean' },
            objects: [
                { type: 'torus', parameters: { ringRadius: 1, tubeRadius: 0.3 }, material: 'm' },
            ],
            materials: { m: { model: 'lambert', albedo: [0.6, 0.6, 0.6] } },
            lights: [{ kind: 'point', position: [0, 4, 0], emission: 10 }],
        };
        const strategy: RenderStrategy = {
            id: 'nee',
            measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 2 },
            estimator: { directLighting: 'nee', russianRoulette: null, accumulation: { type: 'average' } },
            view: { tonemap: { type: 'reinhard' } },
        };
        const frag = [...new Compiler().compile(sdfScene, strategy).shaders.entries()]
            .find(([k]) => k.endsWith('-main'))![1].fragment;
        expect(frag).toContain('MARCH_CLEARANCE');
    });
});
