import { expect, it, vi } from 'vitest';
import { compiledJson, hashText } from '../helpers/compiledJson.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';

// Start with a fresh registry each time. Reordering the scene itself would change region IDs.
async function compile(jadeFirst: boolean) {
    vi.resetModules();
    const jade = () => import('../../demos/showcase/carvedJadeScene.js');
    const gold = () => import('../../demos/showcase/goldRingScene.js');
    if (jadeFirst) { await jade(); await gold(); }
    else { await gold(); await jade(); }
    const { Compiler } = await import('../../src/compiler/Compiler.js');
    const scene = structuredClone(minimalScene);
    scene.objects = [
        { type: 'jadeMedallion', parameters: { outerR: 0.82, innerR: 0.26 }, material: 'sphere' },
        { type: 'goldBand', parameters: { radius: 0.64, halfThick: 0.04, halfHeight: 0.19 },
            transform: { position: [2, 0, 0] }, material: 'ground' },
    ];
    const result = new Compiler().compileScene(scene, (['table', 'unrolled'] as const).map(objectDispatch => ({
        ...minimalStrategy, id: objectDispatch, estimator: { ...minimalStrategy.estimator, objectDispatch },
    })));
    const records = result.sceneData.sceneTable!.records;
    expect(records.length).toBeGreaterThan(0);
    expect(records[0]).not.toBe(records[records.length / 2]);
    return {
        records: Array.from(records),
        programs: result.renderers.map(r => hashText(compiledJson(r.shaders))),
    };
}

it('keeps geometry records and both dispatch programs identical across real module import orders', async () => {
    expect(await compile(true)).toEqual(await compile(false));
});
