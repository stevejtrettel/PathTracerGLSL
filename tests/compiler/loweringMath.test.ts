import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { collectFeatures } from '../../src/compiler/generate/features/index.js';
import { buildShaders } from '../../src/compiler/generate/ShaderBuilder.js';
import { foldConstants, inlineTransportSeams, parseGlsl, printGlsl } from '../../src/compiler/lower/index.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { witnessSuite } from '../witnesses/index.js';

// Mutate the component before the real pass loop. If the optimizer recognizes a
// function by its name or a partial match, it can silently undo the experiment.
function changeComponent(origin: string, before: string, after: string, scene = minimalScene, strategy = minimalStrategy): string {
    const bag = new DiagnosticBag('test');
    const { plans: [plan] } = planRenderers(analyze(scene), scene, [strategy], bag);
    const merged = collectFeatures(plan, bag);
    bag.throwIfErrors();
    const block = merged.blocks.find((b) => b.origin === origin)!;
    expect(block.source).toContain(before);
    block.source = block.source.replace(before, after);
    const { shaders } = buildShaders(merged, 'test', plan.program.view.tonemap, plan.pipeline.pictures);
    return shaders.get('test-main')!.fragment;
}

describe('medium event directions', () => {
    // Euclidean identity transport ordinarily hides a wrong base point.
    // Inject a recognisable dependence on both endpoints before lowering.
    function withPositionDependentTangent(name: string, id: string) {
        const { scene, strategies } = witnessSuite[name];
        return changeComponent('components/ambient/euclidean/euclidean.glsl',
            'return ambient_parallel_transport(d, p, q);', 'return normalize(d + q - p);',
            scene, strategies.find(s => s.id === id)!);
    }

    it.each([['fog-area', 'pt-nee'], ['het-const', 'pt-nee-het'], ['grin-scatter', 'pt'], ['haze', 'pt-nee-eq']])(
        'uses the incoming tangent at a scattering event in %s', (name, id) => {
            const shader = withPositionDependentTangent(name, id);
            expect(shader).toContain('ms.exit_dir = normalize(ray.direction + ms.exit_p - ray.origin);');
            if (name === 'haze') expect(shader).toContain('wo_med = -normalize(d + p_evt - o);');
        },
    );

    it('uses the arriving tangent at null boundaries on both path and shadow rays', () => {
        const shader = withPositionDependentTangent('shadow-medium', 'pt-nee');
        expect(shader).toContain('ray_spawn(hit, normalize(s.ray.direction + hit.p - s.ray.origin))');
        expect(shader).toContain('ambient_aim_segment(h, normalize(segment.ray.direction + h.p - segment.ray.origin), segment.target)');
    });
});

describe('component mathematics through lowering', () => {
    const opaque = 'components/transport/shadow/opaque/opaque.glsl';
    const constructor = 'components/ambient/euclidean/segment.glsl';

    it('takes the fused length from the ambient constructor', () => {
        const source = changeComponent(constructor, 'length(sd)', '2.0 * length(sd)');
        expect(source).toContain('float sdist = 2.0 * length(sd);');
        expect(source).toContain('sdist - SHADOW_BACKOFF');
        expect(source).not.toContain('GeodesicSegment');
    });

    it('keeps an ambient constructor with a second possible path', () => {
        const source = changeComponent(constructor, 'float sdist =',
            'if (travel < 0.5) return GeodesicSegment(shadow_ray, travel);\n    float sdist =');
        expect(source).toContain('if (travel < 0.5) return GeodesicSegment(shadow_ray, travel);');
        expect(source).toContain('shadow_transmittance(segment)');
    });

    it('preserves a modified shadow backoff', () => {
        const source = changeComponent(opaque, '- SHADOW_BACKOFF;', '- 2.0 * SHADOW_BACKOFF;');
        expect(source).toContain('sdist - 2.0 * SHADOW_BACKOFF');
    });

    it('preserves a modified occlusion query', () => {
        const source = changeComponent(opaque, 'segment.ray, maxDist)', 'segment.ray, maxDist * 0.5)');
        expect(source).toContain('maxDist * 0.5');
    });

    it('keeps the visibility test if the black predicate changes', () => {
        const source = changeComponent('components/color/spectrum.glsl', 'lessThanEqual(s,', 'lessThan(s,');
        expect(source).toContain('spectrum_is_black(vis)');
    });

    it('preserves a modified spectrum reduction', () => {
        const source = changeComponent('components/color/spectrum.glsl', 'return m;', 'return 0.5 * m;');
        expect(source).toContain('return 0.5 * m;');
    });

    it('preserves a modified average even when the loop is unchanged', () => {
        const ast = parseGlsl(`
            #define SPECTRUM_N 4
            float spectrum_average(Spectrum s) {
                float sum = s[0];
                for (int i = 1; i < SPECTRUM_N; ++i) sum += s[i];
                return sum * 0.125;
            }
        `, 'test');
        foldConstants(ast);
        expect(printGlsl(ast)).toContain('sum * 0.125');
    });
});

describe('uniform ambient shadow fusion', () => {
    function fuse(guard = '') {
        const ast = parseGlsl(`
            #define Spectrum vec3
            struct Ray { vec3 origin; vec3 direction; };
            struct GeodesicSegment { Ray ray; float distance; };
            bool spectrum_is_black(Spectrum s) { return all(lessThanEqual(s, SPECTRUM_ZERO)); }
            GeodesicSegment ambient_shadow_segment(Ray r, Point p) {
                Ray ray = r;
                vec3 sd = p - ray.origin;
                float sdist = length(sd);
                ray.direction = sd / sdist;
                return GeodesicSegment(ray, sdist);
            }
            Spectrum shadow_transmittance(GeodesicSegment segment) {
                float dist = segment.distance - SHADOW_BACKOFF;
                ${guard}
                if (scene_intersect_any(segment.ray, dist)) return SPECTRUM_ZERO;
                return medium_transmittance(2, segment.ray, segment.distance);
            }
            void light_sample_direct(Ray r, Point p) {
                GeodesicSegment segment = ambient_shadow_segment(r, p);
                Spectrum vis = shadow_transmittance(segment);
                if (spectrum_is_black(vis)) return;
                result += throughput * vis;
            }
        `, 'test');
        inlineTransportSeams(ast);
        return printGlsl(ast).split('void light_sample_direct')[1];
    }

    it('shares the length but applies the backoff only to the blocker test', () => {
        const source = fuse();
        expect(source).toContain('float sdist = length(sd);');
        expect(source).toContain('scene_intersect_any(ray, sdist - SHADOW_BACKOFF)');
        expect(source).toContain('medium_transmittance(2, ray, sdist)');
    });

    it('keeps a custom near cutoff in the original helper', () => {
        expect(fuse('if (dist <= 0.01) return SPECTRUM_ONE;')).toContain('shadow_transmittance(segment)');
    });
});
