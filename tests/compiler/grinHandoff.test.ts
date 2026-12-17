import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import type { RenderStrategy, SceneDescription } from '../../src/compiler/types.js';
import { witnessSuite } from '../witnesses/index.js';

const compiler = new Compiler();

function compileMain(scene: SceneDescription, strategy: RenderStrategy): string {
    const res = compiler.compileScene(scene, [strategy]);
    const mainId = `${res.renderers[0].id}-main`;
    return res.renderers[0].shaders.get(mainId)!.fragment;
}

describe('GRIN wall handoff and eta_scale bookkeeping', () => {
    it('emits grin_handoff and removes the t_max straight guard in GRIN programs', () => {
        const { scene, strategies } = witnessSuite['grin-furnace-scatter'];
        const frag = compileMain(scene, strategies[0]);
        expect(frag).toContain('bool grin_handoff = false;');
        expect(frag).toContain('if (grin_handoff)');
        expect(frag).toContain('grin_handoff = true;');
        expect(frag).not.toContain('min(n0 * GRIN_STEP, GRIN_DS_MAX)');
    });

    it('omits grin_handoff in non-GRIN media programs', () => {
        const { scene, strategies } = witnessSuite['fog-area'];
        const frag = compileMain(scene, strategies[0]);
        expect(frag).not.toContain('grin_handoff');
    });

    it('tracks eta_scale on both GRIN exit and GRIN scatter when RR is enabled, without requiring ior_of on continuous walls', () => {
        const { scene, strategies } = witnessSuite['grin-furnace-scatter'];
        const withRR: RenderStrategy = {
            ...strategies[0],
            id: 'grin-rr',
            estimator: {
                ...strategies[0].estimator,
                russianRoulette: { startDepth: 3 },
            },
        };
        const frag = compileMain(scene, withRR);
        // Continuous-wall ('none') GRIN lens has no transmissive surface model,
        // so it must track eta_scale without emitting or calling ior_of.
        expect(frag).not.toContain('ior_of(');
        const matches = frag.match(/s\.eta_scale \*= ms\.eta_scale;/g) ?? [];
        expect(matches.length).toBe(2);
    });
});

describe('direction-aware spawn_eps_fp specialization across ambient spaces', () => {
    it('inlines spawn_eps_fp cleanly in E³ and S³, and retains metric scaling in H³', () => {
        const e3 = witnessSuite['analytic-minimal'];
        const e3Frag = compileMain(e3.scene, e3.strategies[0]);
        expect(e3Frag).toContain('fp_uncertainty(hit.p)');
        expect(e3Frag).not.toContain('spawn_eps_fp(');

        const h3 = witnessSuite['h3-point'];
        const h3Frag = compileMain(h3.scene, h3.strategies[0]);
        expect(h3Frag).toContain('spawn_eps_fp(');
        expect(h3Frag).toContain('cross(p, n)');

        const s3 = witnessSuite['s3-lamp-short'];
        const s3Frag = compileMain(s3.scene, s3.strategies[0]);
        expect(s3Frag).not.toContain('spawn_eps_fp(');
    });
});
