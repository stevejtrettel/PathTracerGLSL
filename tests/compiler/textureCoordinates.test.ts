import { describe, expect, it } from 'vitest';
import { Compiler, oneShot, pathTrace } from '../../src/compiler/index.js';
import { planScene } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import type { SceneDescription, Vec3 } from '../../src/compiler/types.js';
import { texturedCornell } from '../../demos/cornellComparison.js';
import { materialGallery } from '../../demos/materialGallery.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

const camera = { type: 'pinhole', position: [0, 0, 0.9] as Vec3, target: [0, 0, 0] as Vec3, fov: 0.9 };
const chart = 'vec3 chart_shade(Hit h, Direction v) { return vec3(h.uv, 0.5); }';
const display = oneShot({ camera, shading: 'chart', shaders: { chart } });
const trace = pathTrace({ camera, estimator: { directLighting: 'none' } });
const compiler = new Compiler();
const expr = (source: string) => ({ kind: 'glsl' as const, source });
const transform = { rotation: { axis: [0, 1, 0] as Vec3, angle: Math.PI / 4 } };

for (const type of ['euclidean', 'hyperbolic', 'spherical'] as const) describe(type + ' texture coordinates', () => {
    const scene = (): SceneDescription => ({
        id: 'texture', ambientSpace: { type }, lights: [],
        objects: [{ type: 'sphere', parameters: { radius: 0.25 }, material: 'm', transform }],
        materials: { m: { model: 'lambert', albedo: 0.6 } },
    });
    const localRay = type === 'euclidean' ? 'placement_rigid(' : 'intrinsic_local(';
    it('keeps a static frame for a direct shader reader without changing its sibling', () => {
        const input = scene();
        const { renderers } = compiler.compileScene(input, [display, trace]);
        const [uv, plain] = renderers.map(r => r.shaders.get(r.id + '-main')!.fragment);
        expect(uv).toContain(localRay);
        expect(plain).not.toContain(localRay);
        expect(plain).not.toContain('sphere_uv(');
        const alone = compiler.compile(input, trace);
        expect(plain).toBe(alone.shaders.get(alone.id + '-main')!.fragment);
    });
    it('retains axes for secondary UV reads and for local 3D reads alone', () => {
        const reflection = oneShot({
            camera, shading: 'bounce', shaders: { chart,
                bounce: 'vec3 bounce_shade(Hit h, Direction v) { return reflection_probe(h, v); }' },
            probes: { reflection: { type: 'firstHit', shading: 'chart' } },
        });
        const local = oneShot({ camera, shading: 'coords', shaders: {
            coords: 'vec3 coords_shade(Hit h, Direction v) { return abs(h.localP); }',
        } });
        for (const strategy of [reflection, local]) {
            const r = compiler.compile(scene(), strategy);
            const source = r.shaders.get(r.id + '-main')!.fragment;
            glslangCheck(source, 'frag', r.id);
            expect(source).toContain(localRay);
            expect(source.includes('sphere_uv(')).toBe(strategy === reflection);
        }
    });
    it('does not link a UV sampler for an unrelated mesh or chart an unrelated sphere', () => {
        const input = scene();
        input.objects.push({ kind: 'mesh', material: 'm', positions: new Float32Array([0,0,0, 0.2,0,0, 0,0.2,0]),
            indices: new Uint32Array([0,1,2]) });
        input.objects.push({ type: 'plane', material: 'tiles', parameters: { normal: [0, 0, 1] } });
        input.materials.tiles = { model: 'checker' };
        const result = compiler.compileScene(input, [trace]);
        const r = result.renderers[0];
        const source = r.shaders.get(r.id + '-main')!.fragment;
        glslangCheck(source, 'frag', r.id);
        expect(source).not.toMatch(/sphere_uv|mesh_interp_uv|u_data_uvs|localP/);
        expect(result.sceneData.layout.totals.uvs).toBe(0);
        expect(result.warnings.join()).not.toContain('no vertex UVs');
        expect(compiler.compileScene(input, [display]).warnings.join()).toContain('no vertex UVs');
        input.materials.m = { model: 'ggx', roughness: expr('uv.x') };
        const flat = oneShot({ camera, shading: 'flat' });
        expect(compiler.compileScene(input, [flat]).warnings.join()).not.toContain('no vertex UVs');
        expect(compiler.compileScene(input, [trace]).warnings.join()).toContain('no vertex UVs');
    });
    it('shares the complete comparison setups', () => {
        for (const make of [texturedCornell, materialGallery]) {
            const ref = make('euclidean');
            const item = make(type);
            expect(item.scene).toEqual({ ...ref.scene, id: item.scene.id, name: item.scene.name, ambientSpace: { type } });
            expect(item.strategies).toEqual(ref.strategies);
        }
    });
    it('uses the same world-space lamp for constant, position-only and UV albedo', () => {
        const input = scene();
        const lamps = [0.6, expr('vec3(abs(worldP.x)) /* uv p */'), expr('vec3(uv, 0.4)'), expr('vec3(abs(p.x))')].map(albedo => {
            input.materials.m = { model: 'lambert', albedo, emission: 1, sampleAsLight: true };
            input.objects = [{ type: 'sphere', material: 'm', parameters: { radius: 0.12, center: [0.1, 0, 0] },
                transform: { ...transform, scale: 1.2, position: [0.1, 0, 0] } }];
            const r = compiler.compile(input, pathTrace({ camera, estimator: { directLighting: 'mis' } }));
            const source = r.shaders.get(r.id + '-main')!.fragment;
            glslangCheck(source, 'frag', r.id);
            expect(source.includes(localRay)).toBe(typeof albedo === 'object' && !albedo.source.includes('worldP'));
            return planScene(input, new DiagnosticBag()).lights[0].values;
        });
        expect(lamps[1]).toEqual(lamps[0]);
        expect(lamps[2]).toEqual(lamps[0]);
        expect(lamps[3]).toEqual(lamps[0]);
    });
});

it('keeps direct chart frames out of shared folded table records in either order', () => {
    const input: SceneDescription = {
        id: 'table', ambientSpace: { type: 'euclidean' }, lights: [],
        objects: [
            { type: 'sphere', material: 'm', parameters: { radius: 0.2 }, transform },
            { type: 'sphere', material: 'm', parameters: { center: [0.5, 0, 0], radius: 0.1 } },
        ],
        materials: { m: { model: 'lambert' } },
    };
    const strategy = { ...display, estimator: { ...display.estimator, objectDispatch: 'table' as const } };
    for (const order of [[strategy, trace], [trace, strategy]]) {
        const { renderers } = compiler.compileScene(input, order);
        const r = renderers[order.indexOf(strategy)];
        const source = r.shaders.get(r.id + '-main')!.fragment;
        glslangCheck(source, 'frag', r.id);
        expect(source).toContain('placement_rigid(');
        expect(source).toContain('sphere_from_record(');
    }
});
