import { describe, expect, it, vi } from 'vitest';
import { sceneResources, releaseUnusedTextures } from '../../src/app/sceneResources.js';
import { Compiler, oneShot } from '../../src/compiler/index.js';
import { TextureRegistry } from '../../src/engine/TextureRegistry.js';
import { buildEnvImportanceTable, measureEnvWeight } from '../../src/components/env/importance.js';
import { glStub } from '../engine/glStub.js';
import {
    procSkyScene, procSkyMisCompStrategy, skyScene, skyPtStrategy, skyMisOctStrategy,
    skyNeeStrategy, skyLampScene,
} from '../witnesses/scenes/envScenes.js';

const compiler = new Compiler();

describe('scene resource lifetime', () => {
    it('separates map lookup, direct procedural evaluation and sampling a direction', () => {
        const path = compiler.compile(skyScene, skyPtStrategy);
        expect(sceneResources([path])).toMatchObject({ image: true, tables: [], measureWeight: false });
        const formula = compiler.compile(procSkyScene, skyPtStrategy);
        expect(sceneResources([formula])).toMatchObject({ image: false, tables: [] });
        const sampled = compiler.compile(procSkyScene, procSkyMisCompStrategy);
        expect(sceneResources([formula, sampled]).tables).toMatchObject([{ chart: 'equirect', compensation: true }]);
        const plot = compiler.compile(skyScene, oneShot({ camera: skyPtStrategy.measurement.camera, shading: 'normal' }));
        expect(sceneResources([plot]).image).toBe(false);
        expect(sceneResources([plot], 'requested.hdr').image).toBe(true);
    });

    it('adds each requested proposal once, independently of the default table', () => {
        const oct = compiler.compile(skyScene, skyMisOctStrategy);
        const eq = compiler.compile(skyScene, skyNeeStrategy);
        expect(sceneResources([oct]).tables.map(t => t.chart)).toEqual(['octahedral']);
        const both = sceneResources([oct, eq, oct]);
        expect(both.tables.map(t => t.chart)).toEqual(['equirect', 'octahedral']);
        expect(sceneResources([eq, oct])).toEqual(both);
    });

    it('retains the original image mass for a derived light-selection probability', () => {
        const oct = compiler.compile(skyLampScene, skyMisOctStrategy);
        const plan = sceneResources([oct]);
        expect(plan.measureWeight).toBe(true);
        expect(plan.tables.map(t => t.chart)).toEqual(['octahedral']);
        const rgb = Float32Array.from({ length: 9 * 7 * 3 }, (_, i) => (i % 13) ** 3 / 7);
        expect(measureEnvWeight(rgb, 9, 7)).toBe(buildEnvImportanceTable(rgb, 9, 7).totalWeight);
    });

    it('releases only obsolete app textures, preserving a sibling renderer and external registrations', () => {
        const gl = glStub();
        gl.deleteTexture = vi.fn();
        const registry = new TextureRegistry(gl);
        for (const id of ['data_uvs', 'env_map', 'env_cdf_cond', 'env_cdf_marg', 'blue_noise', 'other_plugin']) {
            registry.register(id, gl.createTexture()!);
        }
        const path = compiler.compile(skyScene, skyPtStrategy);
        const nee = compiler.compile(skyScene, skyNeeStrategy);
        releaseUnusedTextures(registry, sceneResources([path, nee]).textures);
        expect(registry.names()).toEqual(['env_map', 'env_cdf_cond', 'env_cdf_marg', 'blue_noise', 'other_plugin']);
        releaseUnusedTextures(registry, sceneResources([path]).textures);
        expect(registry.names()).toEqual(['env_map', 'blue_noise', 'other_plugin']);
        expect(gl.deleteTexture).toHaveBeenCalledTimes(3);
    });
});
