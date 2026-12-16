import { describe, expect, it } from 'vitest';
import { cornellBoxIn, diskCornell, pointSourceCornell, tintedCornell } from '../../demos/cornellComparison.js';
import { Compiler } from '../../src/compiler/Compiler.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { collectFeatures } from '../../src/compiler/generate/features/index.js';
import { buildShaders } from '../../src/compiler/generate/ShaderBuilder.js';
import { lightPower } from '../../src/compiler/generate/features/lighting.js';
import type { MaterialDescription, RenderStrategy, SceneDescription } from '../../src/compiler/types.js';
import { diskSurfaceIntegral, sphereSurfaceIntegral } from '../../src/components/geometry/index.js';
import { lightSamplerSource } from '../../src/components/lights/index.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { backscatter, nullCrossings } from '../witnesses/scenes/intrinsicMedia.js';
import { intrinsicBeam } from '../witnesses/scenes/intrinsicBeam.js';
import { aimWitness } from '../witnesses/scenes/aim.js';
import { sphericalSources } from '../witnesses/scenes/pointConnections.js';
import { hyperbolicLight } from '../witnesses/scenes/hyperbolic.js';

const spaces = ['euclidean', 'hyperbolic', 'spherical'] as const;

// Inspect the component blocks before per-program lowering.
function generate(scene: SceneDescription, strategy: RenderStrategy) {
    const bag = new DiagnosticBag('test');
    const { plans: [plan] } = planRenderers(analyze(scene), scene, [strategy], bag);
    const merged = collectFeatures(plan, bag);
    bag.throwIfErrors();
    const { shaders } = buildShaders(merged, 'test', plan.program.view.tonemap, plan.pipeline.pictures);
    return { blocks: merged.blocks, fragment: shaders.get('test-main')!.fragment, lights: plan.lights, program: plan.program };
}

describe('direct lighting specialization', () => {
    it.each(spaces)('compiles delta-only MIS to the NEE program at surfaces and in fog in %s', space => {
        for (const kind of ['point', 'spot'] as const) {
            const { scene, strategies: [mis, nee] } = pointSourceCornell(space, kind);
            const { program, fragment } = generate(scene, mis);
            expect(mis.estimator.directLighting).toBe('mis');
            expect(program.estimator.lighting?.method).toBe('nee');
            expect(program.materials.surfaceEval).toBe(true);
            expect(program.media.mediumEval).toBe(kind === 'spot');
            expect(program.materials.surfacePdf || program.media.mediumPdf).toBe(false);
            expect(fragment).not.toMatch(/power_heuristic|interaction_(surface|medium)_pdf|combiner_w_light|prev_bsdf_pdf/);
            expect(fragment.includes('ambient_other_aim(')).toBe(space === 'spherical');
            expect(fragment).toBe(generate(scene, { ...nee, id: mis.id }).fragment);
        }
    });

    it('preserves MIS if a sampled sky or finite emitter competes with a continuation ray', () => {
        const { scene, strategies: [mis] } = pointSourceCornell('euclidean', 'spot');
        const disk = diskCornell('euclidean').scene.lights[0];
        const mixed = generate({ ...scene, lights: [...scene.lights, disk] }, mis);
        const sky = generate({ ...scene, environment: { type: 'constant', color: 1, sampleAsLight: true } }, mis);
        expect(mixed.program.emitters.lightingPdf).toBe(true);
        expect(sky.program.environmentPdf).toBe(true);
        for (const { program, fragment } of [mixed, sky]) {
            expect(program.estimator.lighting?.method).toBe('mis');
            expect(program.materials.surfacePdf && program.media.mediumPdf).toBe(true);
            expect(fragment).toContain('power_heuristic(');
            expect(fragment).toMatch(/ls\.flags & LIGHT_DELTA/);
        }
    });
});

describe('geometric light queries', () => {
    it.each(spaces)('shares a single aperture sampler and uses intrinsic beam power in %s', space => {
        const { scene, strategies } = intrinsicBeam(space);
        const disk = diskCornell(space).scene.lights[0];
        const both = { ...scene, lights: [...scene.lights, disk] };
        const { blocks, lights, fragment } = generate(both, strategies[1]);
        expect(blocks.filter(b => b.origin.endsWith('/aperture/' + space + '.glsl'))).toHaveLength(1);
        expect(fragment.match(/ApertureDraw aperture_sample\(/g)).toHaveLength(1);
        expect(fragment).toContain('draw.cosine');
        expect(lightPower(lights[0])).toBeCloseTo(diskSurfaceIntegral(0.55, Math.PI, space) * Math.sin(0.33) ** 2, 12);
        glslangCheck(fragment, 'frag', 'mixed-aperture-' + space);
        const plain = generate({ ...scene, lights: [disk] }, strategies[1]).fragment;
        expect(plain).not.toMatch(/draw\.cosine|cos_divergence|softbeam|slope \* slope/);
        const beam = generate(scene, strategies[0]).fragment;
        expect(beam).not.toMatch(/disk_light|aperture_pdf|softbeam_light_pdf/);
        expect(generate(scene, strategies[2]).fragment).not.toMatch(/aperture_|ApertureDraw|softbeam_light/);
    });

    it('validates the spherical beam against the disk radius limit', () => {
        const { scene, strategies } = intrinsicBeam('spherical');
        scene.lights[0].radius = Math.PI;
        expect(() => new Compiler().compile(scene, strategies[0])).toThrow(/radius/);
    });

    it.each(spaces)('uses intrinsic areas for a sphere and a disk in %s', space => {
        const r = 0.7;
        const s = { euclidean: r, hyperbolic: Math.sinh(r), spherical: Math.sin(r) }[space];
        const area = { euclidean: Math.PI * r * r, hyperbolic: 2 * Math.PI * (Math.cosh(r) - 1),
            spherical: 2 * Math.PI * (1 - Math.cos(r)) }[space];
        expect(sphereSurfaceIntegral(r, 1, space)).toBeCloseTo(4 * Math.PI * s * s, 13);
        expect(diskSurfaceIntegral(r, 1, space)).toBeCloseTo(area, 13);
    });

    it.each(spaces)('specializes one shared point and spot connection draw in %s', type => {
        const { scene, strategies } = sphericalSources();
        for (const kind of ['point', 'spot']) {
            expect(lightSamplerSource(kind, type)).toBe(lightSamplerSource(kind, 'euclidean'));
        }
        const { fragment, blocks } = generate({ ...scene, ambientSpace: { type } }, strategies[0]);
        const paired = type === 'spherical';
        expect(blocks.filter(b => b.origin.startsWith('components/lights/connection/'))).toHaveLength(1);
        glslangCheck(fragment, 'frag', 'connections-' + type);
        expect(fragment.includes('ambient_other_aim(')).toBe(paired);
        expect(fragment.includes('sample_light_connection(')).toBe(paired);
        expect(fragment).not.toContain('light_connection_pmf(');
        expect(fragment.match(/\blighting_sample\(/g)).toHaveLength(2); // definition and one draw
        expect(fragment.match(/\blight_sample_direct\(/g)).toHaveLength(2);
    });

    it.each(spaces)('links only the requested aiming operations in %s', space => {
        const { scene, strategies } = aimWitness(space);
        const short = generate(scene, strategies[0]).fragment;
        expect(short).toContain('Aim ambient_aim(');
        expect(short).not.toMatch(/ambient_other_aim|LightSample|GeodesicSegment/);
        const room = diskCornell(space);
        expect(generate(room.scene, room.strategies[0]).fragment).not.toMatch(/\bAim\b|ambient_aim\(/);

        const long = aimWitness('spherical').strategies[1];
        if (space === 'spherical') {
            expect(generate(scene, long).fragment).toContain('Aim ambient_other_aim(');
        } else {
            expect(() => new Compiler().compile(scene, long)).toThrow(/requires a second connection/);
        }
    });

    it.each(['euclidean', 'hyperbolic'] as const)('keeps the direct aim local to the point sampler in %s', type => {
        const { scene, strategies } = hyperbolicLight('point');
        const { fragment } = generate({ ...scene, ambientSpace: { type } }, strategies[0]);
        expect(fragment.match(/\bambient_aim\(/g)).toHaveLength(2); // definition and call
        expect(fragment).not.toMatch(/ambient_other_aim|s3_|GeodesicSegment/);
        expect(fragment.includes('h3_relative(p, q)')).toBe(type === 'hyperbolic');
        if (type === 'euclidean') expect(fragment).not.toMatch(/asinh\(|h3_/);
    });

    it('uses identical surface sampling and visibility code before geometry specialization', () => {
        const consumers = spaces.map(space => {
            const { scene, strategies } = diskCornell(space);
            return generate(scene, strategies[0]).blocks.filter(b =>
                b.origin === 'components/transport/techniques/light/light.glsl' ||
                b.origin === 'components/transport/shadow/opaque/opaque.glsl');
        });
        expect(consumers[0]).toHaveLength(2);
        expect(consumers[1]).toEqual(consumers[0]);
        expect(consumers[2]).toEqual(consumers[0]);
    });

    it.each(spaces)('drops all segment and apparent-size queries without direct lighting in %s', space => {
        for (const room of [cornellBoxIn, diskCornell, tintedCornell]) {
            const { scene, strategies } = room(space);
            const { fragment } = generate(scene, strategies.find(s => s.id === 'bsdf')!);
            expect(fragment).not.toMatch(/GeodesicSegment|shadow_transmittance|cap_width|sphere_cone_entry|s3_sphere_return|disk_point|disk_width|disk_incidence/);
        }
    });

    it.each(spaces)('uses the sampled arc length for bounded attenuation in %s', space => {
        const { scene, strategies } = tintedCornell(space);
        for (const s of strategies) {
            const renderer = new Compiler().compile(scene, s);
            const { fragment } = renderer.shaders.get(renderer.id + '-main')!;
            glslangCheck(fragment, 'frag', 'absorbing-' + space + '-' + s.id);
            expect(fragment).not.toMatch(/ambient_resume_segment|shadow_crossings_left|medium_sample_analytic|medium_sample_delta/);
            if (s.id === 'mis' || s.id === 'nee') {
                expect(fragment).toContain('float dist = segment.distance - SHADOW_BACKOFF;');
                expect(fragment).toContain('primitive_intersect_any(segment.ray, dist)');
                expect(fragment).toContain('medium_transmittance(med_mat, segment.distance)');
            } else {
                expect(fragment).not.toContain('shadow_transmittance');
            }
        }
    });

    it.each(spaces)('resumes null crossings only on sampled light paths in %s', space => {
        const { scene, strategies } = nullCrossings(space);
        for (const s of strategies.slice(0, 3)) {
            const { fragment } = generate(scene, s);
            if (s.estimator.directLighting === 'none') {
                expect(fragment).not.toMatch(/GeodesicSegment|ambient_resume_segment|s3_aim_arc/);
            } else {
                expect(fragment).toContain('ambient_resume_segment(');
                expect(fragment).toContain('Point target;');
                expect(fragment.includes('s3_aim_arc')).toBe(space === 'spherical');
            }
            expect(fragment).not.toMatch(/kernel_sample_phase|medium_sample_delta|interaction_medium_eval/);
        }
    });

    it.each(spaces)('keeps homogeneous scattering on the analytic path in %s', space => {
        const { scene, strategies } = backscatter(space);
        const { fragment } = generate(scene, strategies[1]);
        expect(fragment).toContain('medium_sample_analytic(');
        expect(fragment).toContain('light_sample_direct_medium(');
        expect(fragment).not.toMatch(/medium_sample_delta|equiangular_sample_direct|ior_at\(/);
        const s = strategies[0];
        const ignored = generate(scene, { ...s, measurement: { ...s.measurement, scattering: 'ignored' } });
        expect(ignored.fragment).not.toMatch(/light_sample_direct_medium|kernel_sample_phase|hg_eval/);
    });

    it.each(['hyperbolic', 'spherical'] as const)('accepts homogeneous interior media in %s', space => {
        const { scene, strategies } = diskCornell(space);
        const compile = (glass: MaterialDescription, ambientMedium?: string) => new Compiler().compile({
            ...scene, materials: { ...scene.materials, glass }, ambientMedium,
        }, strategies[0]);
        const model = 'dielectric';
        expect(() => compile({ model: 'rough_dielectric', medium: { sigma_a: 0.5 } })).not.toThrow();
        expect(() => compile({ model, medium: { sigma_a: 0.5 } }, 'glass')).toThrow(/only interior media/);
        expect(() => compile({ model: 'none', medium: { sigma_a: 0.5 } })).not.toThrow();
        expect(() => compile({ model: 'lambert', medium: { sigma_a: 0.5 } })).toThrow(/null or dielectric/);
        expect(() => compile({ model, medium: { sigma_s: 0.5, model: 'rayleigh' } })).not.toThrow();
        expect(() => compile({ model, medium: { emission: 1 } })).not.toThrow();
        expect(() => compile({ model, medium: { ior: 1.5 } })).toThrow(/homogeneous media/);
        expect(() => compile({ model, medium: { sigma_a: { kind: 'glsl', source: 'vec3(0.5)' } } })).toThrow(/homogeneous media/);
        expect(() => compile({ model: 'none', medium: { phase_g: { kind: 'glsl', source: '0.1' }, sigma_s: 1 } })).toThrow(/homogeneous media/);
        const s = strategies[1];
        expect(() => new Compiler().compile(backscatter(space).scene, {
            ...s, estimator: { ...s.estimator, mediumLightSampling: 'equiangular' },
        })).toThrow(/equiangular sampling is unsupported/);
    });
});
