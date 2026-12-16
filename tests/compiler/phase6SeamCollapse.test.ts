// Phase 6 GLSL AST seam collapse, 1-field unboxing, fused shadows & section banners:
//   - 1-field struct unboxing (LightQuery -> Point, MaterialProperties -> Spectrum, MediumProperties -> float)
//   - Fused shadow-ray distance (single length() shared by ray aim & shadow bound)
//   - Single-sided NEE cos_i = dot(ls.wi, hit.n) when no smooth meshes or two-sided materials exist
//   - Thin transport-walk seam inlining & SPECTRUM_ZERO no-op elimination
//   - Inline flat wall normals in deferred primitive_intersect + short human-readable section headers

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { parseGlsl, printGlsl, unboxSingleFieldStructs } from '../../src/compiler/lower/index.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { analyticMinimal, analyticStrategy } from '../witnesses/scenes/analyticMinimal.js';
import { cornellBox } from '../witnesses/scenes/cornellBox.js';
import { witnessSuite } from '../witnesses/index.js';

const misStrategy: RenderStrategy = {
    id: 'pt-mis',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'mis', russianRoulette: { startDepth: 3 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

const cornellArea: SceneDescription = {
    ...cornellBox,
    id: 'cornell-area-p6',
    lights: [{ kind: 'quad', corner: [-0.5, 1.98, -0.5], edge1: [1, 0, 0], edge2: [0, 0, 1], emission: 15 }],
};

function fragOf(scene: SceneDescription, strategy: RenderStrategy = misStrategy): string {
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([k]) => k.endsWith('-main'))![1].fragment;
}

describe('Phase 6 North Star seam collapse & hot-path tightening', () => {
    it('unboxes 1-field wrapper structs, fuses shadow rays, and uses single-sided cos_i on analytic-minimal', () => {
        const frag = fragOf(analyticMinimal, analyticStrategy);
        // 1-field structs unboxed:
        expect(frag).not.toContain('struct LightQuery');
        expect(frag).not.toContain('struct MaterialProperties');
        expect(frag).toContain('Spectrum scene_material_properties(int id)');
        // Constructor builders & thin transport seams collapsed:
        expect(frag).not.toContain('make_ray(');
        expect(frag).not.toContain('path_state_init(');
        expect(frag).not.toContain('kernel_sample_continuation(');
        expect(frag).not.toContain('kernel_score_miss(');
        expect(frag).not.toContain('pixel_sample(');
        // Single-sided NEE cos_i & fused shadow-ray length:
        expect(frag).toContain('float cos_i = dot(ls.wi, hit.n);');
        expect(frag).toContain('float sdist = length(sd);');
        expect(frag).toContain('shadow_ray.direction = sd / sdist;');
        expect(frag).not.toContain('shadow_transmittance(');
        // Bounce budget break sunk ahead of material lookup on non-emissive scene:
        const trace = frag.slice(frag.indexOf('Radiance transport_trace'));
        expect(trace.indexOf('if (bounce == 8) break;')).toBeLessThan(trace.indexOf('scene_material_properties('));
        // Short human-readable section headers emitted cleanly:
        expect(frag).toContain('// ── Types ──');
        expect(frag).toContain('// ── Geometry & Intersection ──');
        expect(frag).toContain('// ── Materials ──');
        expect(frag).toContain('// ── Transport ──');
        expect(frag).toContain('// ── Main ──');
    });

    it('inlines flat wall normals in deferred primitive_intersect and prunes black-sky miss on cornell-area', () => {
        const frag = fragOf(cornellArea, misStrategy);
        const pi = frag.slice(frag.indexOf('bool primitive_intersect('), frag.indexOf('bool primitive_intersect_any('));
        expect(pi).toContain('vec3 best_n = vec3(0.0);');
        // Only box & sphere need post-loop normal branches (walls use best_n directly).
        expect(pi).toContain('hit.n = best_n;');
        expect(pi).not.toContain('normalize(best_n)');
        // Closed black room drops kernel_score_miss & += SPECTRUM_ZERO completely.
        expect(frag).not.toContain('kernel_score_miss');
        expect(frag).not.toContain('+= s.throughput * SPECTRUM_ZERO');
        // No duplicate scene_material_properties call; MaterialProperties unboxes to Spectrum
        // (emission decoupled) and emitter/bounce checks run BEFORE material lookup.
        expect(frag).not.toContain('struct MaterialProperties');
        expect(frag).toContain('Spectrum scene_material_properties(int id)');
        expect(frag).not.toMatch(/SPECTRUM_ONE\s*\*/);
        const trace = frag.slice(frag.indexOf('Radiance transport_trace'));
        expect(trace.match(/scene_material_properties\(/g)).toHaveLength(1);
        expect(trace.indexOf('if (bounce == 4) break;')).toBeLessThan(trace.indexOf('scene_material_properties('));
    });

    it('folds constant uniform ambient medium directly and omits dead eta_scale when RR is off', () => {
        const fogEntry = witnessSuite['fog-area'];
        const fogMis = fogEntry.strategies.find((s) => s.id === 'pt-mis')!;
        const fogFrag = fragOf(fogEntry.scene, fogMis);
        expect(fogFrag).not.toContain('struct MaterialProperties');
        expect(fogFrag).not.toContain('struct MediumProperties');
        expect(fogFrag).not.toContain('material_has_medium');
        expect(fogFrag).not.toContain('scene_medium_properties');
        expect(fogFrag).toContain('medium_sample_analytic_gray(');
        expect(fogFrag).toContain('random())');
        expect(fogFrag).toContain('hg_sample(wo_med, 0.6, random2())');

        const prismEntry = witnessSuite['spectral-dispersion-prism'];
        const prismSpec = prismEntry.strategies.find((s) => s.id === 'spectral')!;
        const prismFrag = fragOf(prismEntry.scene, prismSpec);
        expect(prismFrag).not.toContain('eta_scale');
    });

    it('optimizes complex scenes (spectral GRIN hoist, tracking SPECTRUM_ZERO/, bounded shadow, constant LightQuery.two_sided)', () => {
        // 1. Spectral GRIN: precomputed spectral_eval_cell + loop-invariant scene_medium_properties hoisted above ODE loop.
        const grinEntry = witnessSuite['spectral-grin'];
        const grinMis = grinEntry.strategies.find((s) => s.id === 'mis')!;
        const grinFrag = fragOf(grinEntry.scene, grinMis);
        expect(grinFrag).not.toContain('color_lift_coefficient');
        const grinLoop = grinFrag.slice(grinFrag.indexOf('MediumSample medium_sample_grin('));
        const hoistIdx = grinLoop.indexOf('Spectrum mp = scene_medium_properties(');
        const forIdx = grinLoop.indexOf('for (int i = 0; i < GRIN_MAX_ROUNDS');
        expect(hoistIdx).toBeGreaterThan(0);
        expect(hoistIdx).toBeLessThan(forIdx);

        // 2. Heterogeneous media without emission: SPECTRUM_ZERO / sigma_bar folds away & MediumSample drops radiance.
        const guidesEntry = witnessSuite['guides'];
        const guidesNee = guidesEntry.strategies.find((s) => s.id === 'pt-nee')!;
        const guidesFrag = fragOf(guidesEntry.scene, guidesNee);
        expect(guidesFrag).not.toMatch(/SPECTRUM_ZERO\s*\//);
        const msStruct = guidesFrag.match(/struct MediumSample \{[\s\S]*?\};/)?.[0] ?? '';
        expect(msStruct).not.toContain('radiance');

        // 3. Bounded media without null interfaces: single-segment blocker-first scene_intersect_any shadow.
        const igmEntry = witnessSuite['instance-glass-mesh'];
        const igmFrag = fragOf(igmEntry.scene, igmEntry.strategies[0]);
        const stFn = igmFrag.slice(igmFrag.indexOf('Spectrum shadow_transmittance('), igmFrag.indexOf('struct QuadLight'));
        expect(stFn).toContain('scene_intersect_any(segment.ray, dist)');
        expect(stFn).not.toContain('for (int crossed');

        // 4. Opaque light-BVH: constant-false LightQuery.two_sided propagated and dropped.
        const accEntry = witnessSuite['accel-triple'];
        const accMis = accEntry.strategies.find((s) => s.id === 'mis-bvh')!;
        const accFrag = fragOf(accEntry.scene, accMis);
        expect(accFrag).not.toContain('two_sided');
        expect(accFrag).toContain('LightQuery(hit.p, hit.n)');

        // 5. Monotonic non-repeating section banners + concise header & trace comments.
        for (const f of [grinFrag, guidesFrag, igmFrag, accFrag]) {
            const banners = f.split('\n').filter((l) => l.startsWith('// ── '));
            expect(new Set(banners).size).toBe(banners.length);
            expect(f).toContain('// Scene: ');
            expect(f).toContain('// Path trace loop (');
            expect(f).toContain('// 1. Intersect scene');
        }
    });

    it('unboxes 1-field struct constructors inside top-level const variable initializers', () => {
        const src = `#version 300 es
precision highp float;
struct SingleParam { float radius; };
const SingleParam shape_basin = SingleParam(0.46);
out vec4 fragColor;
float eval_shape(vec3 p, SingleParam s) { return length(p) - s.radius; }
void main() { fragColor = vec4(eval_shape(vec3(1.0), shape_basin)); }
`;
        const program = parseGlsl(src);
        expect(unboxSingleFieldStructs(program)).toBe(true);
        const out = printGlsl(program);
        expect(out).not.toContain('struct SingleParam');
        expect(out).not.toContain('SingleParam(');
        expect(out).toContain('const float shape_basin = 0.46;');
    });

    it('emits in-shader derived alpha when ggx roughness is a spatial GLSL expression', () => {
        const scene: SceneDescription = {
            id: 'spatial-rough-ggx',
            ambientSpace: { type: 'euclidean' },
            objects: [
                { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'rippled' },
            ],
            materials: {
                rippled: {
                    model: 'ggx',
                    f0: [0.06, 0.07, 0.08],
                    roughness: { kind: 'glsl', source: 'clamp(0.02 + 0.04 * abs(sin(p.z * 8.0)), 0.01, 0.2)' },
                },
            },
            lights: [{ kind: 'point', position: [0, 2, 0], emission: 10 }],
        };
        const frag = fragOf(scene, misStrategy);
        expect(frag).not.toContain('NaN');
        expect(frag).toContain('max(1e-3,');
    });
});
