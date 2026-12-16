import { describe, expect, it } from 'vitest';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { contributeTransport } from '../../src/components/transport/integrators/pt/pt.js';
import { witnessSuite } from '../witnesses/index.js';

// Check the contract before inlining. A missing declaration and an unused
// declaration can both disappear completely from the final fragment.
describe('light_query_medium linkage', () => {
    it.each([
        ['analytic-minimal', false, false],
        ['fog-area', true, false],
        ['grin-furnace-hard', false, true],
        ['grin-furnace-scatter', true, true],
    ] as const)('%s', (id, scattering, deflecting) => {
        const { scene, strategies } = witnessSuite[id];
        const { program } = planRenderers(analyze(scene), scene, [strategies[0]], new DiagnosticBag('test')).plans[0];
        expect(program.media.scatteringArms).toBe(scattering);
        expect(program.media.deflecting).toBe(deflecting);
        const pt = contributeTransport(program);
        const needed = scattering || deflecting;
        expect(pt.requires.includes('light_query_medium')).toBe(needed);
        expect(pt.provides.some(p => p.name === 'light_query_medium')).toBe(needed);
        expect(pt.blocks.some(b => b.source.includes('LightQuery light_query_medium('))).toBe(needed);
    });
});
