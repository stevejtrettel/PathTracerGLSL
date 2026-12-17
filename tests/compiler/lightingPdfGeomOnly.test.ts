import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { witnessSuite } from '../witnesses/index.js';

function mainFrag(witnessId: string, strategyId: string): string {
    const entry = witnessSuite[witnessId];
    const scene = typeof entry.scene === 'function' ? entry.scene() : entry.scene;
    const strategy = entry.strategies.find((s) => s.id === strategyId)!;
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([k]) => k.endsWith('-main'))![1].fragment;
}

function fnBody(frag: string, name: string): string {
    const m = frag.match(new RegExp(`[A-Za-z_][A-Za-z0-9_]*\\s+${name}\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}`));
    expect(m, `expected function ${name}`).toBeDefined();
    return m![0];
}

describe('lighting_pdf geometry-only specialization', () => {
    it('skips spectral/blackbody emission evaluation in CDF lighting_pdf', () => {
        const frag = mainFrag('spectral-blackbody', 'mis');
        const pdf = fnBody(frag, 'lighting_pdf');
        expect(pdf).toContain('quad_light_pdf(');
        expect(pdf).toContain('SPECTRUM_ZERO');
        expect(pdf).not.toContain('light_get_');
        expect(pdf).not.toContain('blackbody_emission');
        expect(pdf).not.toContain('light_hit.wl');
    });

    it('uses geometry-only row loaders in BVH lighting_pdf and skips radiance texels', () => {
        const frag = mainFrag('hundred-spheres', 'mis-bvh');
        const pdf = fnBody(frag, 'lighting_pdf');
        expect(pdf).toContain('sphere_light_geom_row(light_id)');
        expect(pdf).not.toContain('sphere_light_row(');

        const geomRow = fnBody(frag, 'sphere_light_geom_row');
        expect(geomRow).toContain('t0');
        expect(geomRow).not.toContain('t1');
        expect(geomRow).not.toContain('emissionHeader');
        expect(geomRow).toContain('SPECTRUM_ZERO');
    });

    it('skips per-instance emission fetches in BVH batch sphere lighting_pdf arms', () => {
        const frag = mainFrag('instance-lights', 'mis-bvh');
        const pdf = fnBody(frag, 'lighting_pdf');
        expect(pdf).toContain('SphereLight(rec.xyz, rec.w, SPECTRUM_ZERO)');
        expect(pdf.match(/texelFetch\(/g)).toHaveLength(1);
    });
});
