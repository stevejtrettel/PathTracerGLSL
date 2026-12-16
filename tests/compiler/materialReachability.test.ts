import { describe, expect, it } from 'vitest';
import { Compiler, oneShot } from '../../src/compiler/index.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import type { CompiledRenderer, RenderStrategy, SceneDescription } from '../../src/compiler/types.js';
import { compiledJson } from '../helpers/compiledJson.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { instanceLightsTwin, instanceLightsMisStrategy } from '../witnesses/scenes/instanceLightsWitness.js';
import { fogArea, fogAreaMisStrategy } from '../witnesses/scenes/areaLightScenes.js';

const compiler = new Compiler();
const spectral: RenderStrategy = {
    ...minimalStrategy, id: 'spectral', measurement: { ...minimalStrategy.measurement, color: 'spectral' },
};
const flat = oneShot({ camera: minimalStrategy.measurement.camera, shading: 'flat' });
const fragment = (r: CompiledRenderer) => r.shaders.get(r.id + '-main')!.fragment;
const plan = (s: SceneDescription, strategy = minimalStrategy) =>
    planRenderers(analyze(s), s, [strategy], new DiagnosticBag('test')).plans[0];

describe('material reachability', () => {
    it.each([minimalStrategy, spectral, flat])('appending valid dormant definitions leaves $id unchanged', strategy => {
        const s = structuredClone(minimalScene);
        s.materials.spare = { model: 'dielectric', ior: { cauchy: [1.5, 0.01] } };
        s.materials.paint = { model: 'lambert', albedo: { kind: 'glsl', source: 'vec3(uv, 0.0)' } };
        s.materials.lamp = { model: 'emitter', emission: { blackbody: { kelvin: { param: 'lamp.k', default: 4000 } } } };
        s.materials.cloud = { model: 'none', medium: { sigma_s: 0.1, emission: 0.1 } };
        s.materials.lens = { model: 'none', medium: { ior: { kind: 'glsl', source: '1.0 + p.y * p.y' } } };
        expect(compiledJson(compiler.compileScene(s, [strategy])))
            .toEqual(compiledJson(compiler.compileScene(minimalScene, [strategy])));
    });

    it('still validates definitions, but only checks the estimator against active media', () => {
        const s = structuredClone(minimalScene);
        s.materials.extra = { model: 'none', medium: { sigma_a: -1 } };
        expect(() => compiler.compile(s, minimalStrategy)).toThrow(/sigma_a/);
        s.materials.extra = { model: 'none', medium: { sigma_s: 0.2, emission: 0.1 } };
        expect(() => compiler.compile(s, minimalStrategy)).not.toThrow();
        s.ambientMedium = 'extra';
        expect(() => compiler.compile(s, minimalStrategy)).toThrow(/delta-tracking/);
    });

    it('only checks a reflectance against the spectral lift if used as a surface', () => {
        const s = structuredClone(minimalScene);
        s.materials.extra = { model: 'lambert', albedo: 1.5, medium: { sigma_a: 0.1 } };
        s.ambientMedium = 'extra';
        expect(() => compiler.compile(s, spectral)).not.toThrow();
        s.objects.push({ type: 'sphere', parameters: { center: [4, 0, 0], radius: 1 }, material: 'extra' });
        expect(() => compiler.compile(s, spectral)).toThrow(/spectral material 'extra'/);
    });

    it('separates a medium from the surface model on its dictionary entry', () => {
        const s = structuredClone(minimalScene);
        s.materials.air = {
            model: 'ggx', roughness: { param: 'air.roughness', default: 0.3 },
            medium: { sigma_a: { param: 'air.density', default: 0.1 } },
        };
        s.ambientMedium = 'air';
        const r = compiler.compile(s, minimalStrategy);
        expect(r.parameters!['air.density']).toBeDefined();
        expect(r.parameters!['air.roughness']).toBeUndefined();
        expect(fragment(r)).not.toContain('ggx_');
        s.objects.push({ type: 'sphere', parameters: { center: [4, 0, 0], radius: 1 }, material: 'air' });
        const both = compiler.compile(s, minimalStrategy);
        expect(both.parameters!['air.roughness']).toBeDefined();
        expect(fragment(both)).toContain('ggx_sample');
        expect(both.uniforms.some(u => u.parameters.includes('air.roughness') && u.uniform.includes('alpha'))).toBe(true);
    });

    it('chooses phase parameters by event-producing IDs, even for a shared phase model', () => {
        const s = structuredClone(minimalScene);
        s.ambientMedium = 'air';
        s.materials.air = { model: 'none', medium: { sigma_s: 0.1, phase_g: { param: 'air.g', default: 0.3 } } };
        s.materials.sphere.medium = { sigma_a: 0.2, phase_g: { param: 'ink.g', default: 0.1 } };
        const r = compiler.compile(s, minimalStrategy);
        expect(r.parameters!['air.g']).toBeDefined();
        expect(r.parameters!['ink.g']).toBeUndefined();
        expect(fragment(r)).not.toContain('u_ink_g');
        s.materials.sphere.medium = { model: 'rayleigh', sigma_a: 0.2 };
        expect(plan(s).program.media.models).toEqual(['hg']);
        s.materials.sphere.medium.sigma_s = { param: 'ink.scatter', default: 0 };
        expect(new Set(plan(s).program.media.models)).toEqual(new Set(['hg', 'rayleigh']));
        glslangCheck(fragment(compiler.compile(s, minimalStrategy)), 'frag', 'live Rayleigh and HG');
    });

    it('drops ignored homogeneous scattering but keeps the coupled density ceiling', () => {
        const s = structuredClone(minimalScene);
        const medium = { sigma_s: { param: 'fog.smoke', default: 0.4 }, phase_g: { param: 'fog.g', default: 0.5 } };
        s.materials.air = { model: 'none', medium: { ...medium, sigma_a: 0.1 } };
        s.ambientMedium = 'air';
        const ignored: RenderStrategy = {
            ...minimalStrategy, id: 'ignored', measurement: { ...minimalStrategy.measurement, scattering: 'ignored' },
        };
        const [full, truncated] = compiler.compileScene(s, [minimalStrategy, ignored]).renderers;
        expect(full.parameters!['fog.smoke']).toBeDefined();
        expect(full.parameters!['fog.g']).toBeDefined();
        expect(truncated.parameters!['fog.smoke']).toBeUndefined();
        expect(truncated.parameters!['fog.g']).toBeUndefined();
        expect(fragment(truncated)).not.toContain('u_fog_smoke');
        const inert = compiler.compileScene(s, [{
            ...ignored, estimator: { ...ignored.estimator, mediumLightSampling: 'equiangular' },
        }]);
        expect(inert.warnings).toContainEqual(expect.stringMatching(/equiangular.*inert/));
        s.materials.air.medium = { ...medium, sigma_a: { kind: 'glsl', source: 'vec3(0.3 + abs(p.x))' }, majorant: 1 };
        const tracked = compiler.compile(s, { ...ignored, estimator: { ...ignored.estimator, volumeSampling: 'delta-tracking' } });
        expect(tracked.parameters!['fog.smoke']).toBeDefined();
        expect(tracked.parameters!['fog.g']).toBeUndefined();
        expect(fragment(tracked).match(/u_fog_smoke/g)?.length ?? 0).toBeGreaterThan(1);
        glslangCheck(fragment(tracked), 'frag', 'coupled ceiling');
    });

    it('keeps dense ids for batch light packing with a hole in the surface dispatch', () => {
        const s = structuredClone(instanceLightsTwin);
        s.materials = { spare: { model: 'dielectric', ior: 1.45 }, ...s.materials };
        const p = plan(s, instanceLightsMisStrategy);
        expect(p.boundaryMaterials.map(m => m.id)).toEqual([1, 2]);
        expect(p.materials[2].name).toBe('lamp');
        expect(p.instanceBatches[0].materialId).toBe(2);
        const result = compiler.compileScene(s, [instanceLightsMisStrategy]);
        const original = compiler.compileScene(instanceLightsTwin, [instanceLightsMisStrategy]);
        expect(result.sceneData.lightTree!.batchLights).toEqual(original.sceneData.lightTree!.batchLights);
        expect(fragment(result.renderers[0])).not.toContain('dielectric_');
        glslangCheck(fragment(result.renderers[0]), 'frag', 'placed instance emitter');
    });

    it('includes the synthesized emitter and keeps ambient and boundary roles separate', () => {
        const p = plan(fogArea, fogAreaMisStrategy);
        expect(p.boundaryMaterials.map(m => m.id)).toEqual([0, 1, 2, 3, 5]);
        expect(p.mediumMaterials.map(m => m.id)).toEqual([4]);
        expect(p.materials[5].model).toBe('emitter');
    });
});

describe('shared live controls', () => {
    it('an earlier dormant control cannot change a live default or uniform type', () => {
        for (const spare of [
            { model: 'lambert', albedo: { param: 'ink.tint', default: 0 } },
            { model: 'ggx', roughness: { param: 'ink.tint', default: 0.5 } },
        ]) {
            const s = structuredClone(minimalScene);
            s.materials = { spare, ...s.materials };
            s.materials.sphere.albedo = { param: 'ink.tint', default: [0.9, 0.2, 0.2] };
            for (const r of compiler.compileScene(s, [minimalStrategy, flat]).renderers) {
                expect(r.parameters!['ink.tint'].default).toEqual([0.9, 0.2, 0.2]);
                expect(r.uniforms.filter(u => u.uniform === 'u_ink_tint').map(u => u.type)).toEqual(['vec3']);
                glslangCheck(fragment(r), 'frag', 'live parameter wins');
            }
        }
    });

    it('only incompatible live readers are an error', () => {
        const s = structuredClone(minimalScene);
        s.materials.ground.albedo = { param: 'ink.tint', default: 0.2 };
        s.materials.sphere.albedo = { param: 'ink.tint', default: [0.2, 0.2, 0.2] };
        expect(compiler.compile(s, minimalStrategy).uniforms.filter(u => u.uniform === 'u_ink_tint')).toHaveLength(1);
        s.materials.sphere.albedo = { param: 'ink.tint', default: 0.3 };
        expect(() => compiler.compile(s, minimalStrategy)).toThrow(/ink.tint.*default/);
        s.materials.sphere = { model: 'ggx', roughness: { param: 'ink.tint', default: 0.2 } };
        expect(() => compiler.compile(s, minimalStrategy)).toThrow(/ink.tint.*color.*float/);
        expect(() => compiler.compile(s, flat)).not.toThrow();
    });
});
