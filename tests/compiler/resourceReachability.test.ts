import { describe, expect, it } from 'vitest';
import { Compiler, oneShot } from '../../src/compiler/index.js';
import { lowerShaderBlocks } from '../../src/compiler/lower/index.js';
import { externalTextureIds } from '../../src/compiler/resources.js';
import { packSceneData } from '../../src/app/sceneData.js';
import type { SceneDescription } from '../../src/compiler/types.js';
import { compiledJson } from '../helpers/compiledJson.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { meshFurnace, meshFurnaceStrategy } from '../witnesses/scenes/meshWitness.js';

const compiler = new Compiler();

describe('resources of the lowered main fragment', () => {
    it('follows surviving references through macros, helpers and array indices and keeps unowned interfaces', () => {
        const source = `#version 300 es
precision highp float;
uniform float u_weights[2];
uniform int u_index;
uniform float u_dead;
uniform float u_unmanaged;
uniform sampler2D u_previous;
out vec4 color;
#define LOAD(i) u_weights[i]
float unused() { return u_dead; }
void main() { color = vec4(LOAD(u_index)); }`;
        const result = lowerShaderBlocks([{ origin: 'test', source }], new Set(['u_index', 'u_weights', 'u_dead']));
        expect(result.uniforms).toEqual(new Set(['u_index', 'u_weights', 'u_unmanaged', 'u_previous']));
        const glsl = result.blocks.map(b => b.source).join('\n');
        expect(glsl).not.toContain('u_dead');
        glslangCheck(glsl, 'frag', 'reachable macro and array');
    });

    it('keeps a live roughness control through its CPU-computed alpha and drops only the raw uniform', () => {
        const scene = structuredClone(minimalScene);
        scene.materials.sphere = { model: 'ggx', roughness: { param: 'ball.roughness', default: 0.5 } };
        const r = compiler.compile(scene, minimalStrategy);
        expect(r.parameters!['ball.roughness'].default).toBe(0.5);
        const readers = r.uniforms.filter(u => u.parameters.includes('ball.roughness'));
        expect(readers).toHaveLength(1);
        expect(readers[0].uniform).toContain('alpha');
        expect(readers[0].compute({ 'ball.roughness': 0.5 })).toBe(0.25);
        expect(readers[0].compute({ 'ball.roughness': 0.1 })).toBeCloseTo(0.01);
        expect(r.shaders.get(r.id + '-main')!.fragment).not.toContain('u_ball_roughness');
        // Another surface can still need the raw value at the same path.
        scene.materials.ground.albedo = {
            kind: 'glsl', source: 'vec3(u_ball_roughness)', params: [{ param: 'ball.roughness', default: 0.5 }],
        };
        const both = compiler.compile(scene, minimalStrategy);
        expect(both.uniforms.filter(u => u.parameters.includes('ball.roughness'))).toHaveLength(2);
        expect(both.shaders.get(both.id + '-main')!.fragment).toContain('uniform float u_ball_roughness;');
    });

    it('removes controls explicitly declared by an expression with no surviving reader', () => {
        const scene = structuredClone(minimalScene);
        scene.materials.sphere.albedo = {
            kind: 'glsl', source: 'vec3(0.3)', params: [{ param: 'paint.idle', default: 0.2 }],
        };
        const r = compiler.compile(scene, minimalStrategy);
        expect(r.uniforms.some(u => u.parameters.includes('paint.idle'))).toBe(false);
        expect(r.parameters).not.toHaveProperty(['paint.idle']);
    });
});

describe('shared uploads', () => {
    it('packs the UV channel only when a renderer reads it, in either strategy order', async () => {
        const scene: SceneDescription = {
            ...minimalScene,
            objects: [{
                kind: 'mesh', material: 'sphere',
                positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
                indices: new Uint32Array([0,1,2]), uvs: new Float32Array([0,0, 1,0, 0,1]),
            }],
            materials: { sphere: { model: 'lambert', albedo: { kind: 'glsl', source: 'vec3(uv, 0.0)' } } },
        };
        const normals = oneShot({ camera: minimalStrategy.measurement.camera, shading: 'normal' });
        const only = compiler.compileScene(scene, [normals]);
        expect(only.sceneData.layout.totals.uvs).toBe(0);
        const flat = await packSceneData(only.sceneData);
        expect(flat!.channels.uvs).toBeUndefined();
        expect(flat!.channels.normals).toBeUndefined();
        for (const strategies of [[minimalStrategy, normals], [normals, minimalStrategy]]) {
            const both = compiler.compileScene(scene, strategies);
            const illustration = both.renderers.find(r => r.id === only.renderers[0].id)!;
            expect(compiledJson(illustration)).toEqual(compiledJson(only.renderers[0]));
            expect(externalTextureIds([illustration]).has('data_uvs')).toBe(false);
            expect(externalTextureIds(both.renderers).has('data_uvs')).toBe(true);
            expect(both.sceneData.layout.totals.uvs).toBe(3);
            const packed = await packSceneData(both.sceneData);
            expect(Array.from(packed!.channels.uvs!.data.slice(4, 10))).toEqual([1,0,0,0, 0,1]);
            expect(compiledJson(packed!.channels.vertices)).toEqual(compiledJson(flat!.channels.vertices));
        }
    });

    it('can hit a luminous mesh without constructing its direct-light sampler', async () => {
        const only = compiler.compileScene(meshFurnace, [meshFurnaceStrategy]);
        expect(only.dataReads.meshLights).toBe(false);
        expect(only.sceneData.meshLights).toEqual([]);
        expect(only.sceneData.layout.totals.vertices).toBe(24);
        expect((await packSceneData(only.sceneData))!.channels.records).toBeUndefined();
        const both = compiler.compileScene(meshFurnace, [meshFurnaceStrategy, minimalStrategy]);
        expect(both.dataReads.meshLights).toBe(true);
        expect(both.sceneData.meshLights).toHaveLength(1);
        expect(both.sceneData.layout.totals.vertices).toBe(48);
        expect(compiledJson(both.renderers[0])).toEqual(compiledJson(only.renderers[0]));
        expect(externalTextureIds([both.renderers[1]]).has('data_records')).toBe(true);
        expect((await packSceneData(both.sceneData))!.channels.records).toBeDefined();
    });
});
