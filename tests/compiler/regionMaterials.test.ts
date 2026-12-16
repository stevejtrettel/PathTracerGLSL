// The region→material decomposition (impl-plan-region-materials).
//
// Under TABLE dispatch, region→material is DATA (one rail fetch against the
// regionMaterials tenant) and ior_of decomposes to ior_of_material(material_of(r), p)
// — generated size follows the MATERIAL count. Under UNROLLED dispatch the baked
// mapping may simplify only when its values prove the shortcut.
// The ids the App packs come from the Planner's own region/material assignment (the
// scene-data plan), so the desugared-light case below checks that assignment.

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { bakedRegionLookup } from '../../src/compiler/plan/regionMaterials.js';
import { analyticMinimal, analyticStrategy } from '../witnesses/scenes/analyticMinimal.js';
import { fogArea, fogAreaMisStrategy } from '../witnesses/scenes/areaLightScenes.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';

const compiler = new Compiler();

/** A scene with every region class the mirror must count: primitives (mixed
 *  materials), a desugared HITTABLE light (quad → minted region + material), and a
 *  delta light (no region — must NOT shift ids). */
const scene: SceneDescription = {
    id: 'region-materials-fixture',
    name: 'region materials fixture',
    ambientSpace: { type: 'euclidean' },
    objects: [
        { type: 'plane', name: 'ground', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'a' },
        { type: 'sphere', name: 's1', parameters: { radius: 0.5 }, material: 'b', transform: { position: [0, 1, 0] } },
        { type: 'sphere', name: 's2', parameters: { radius: 0.4 }, material: 'glass', transform: { position: [1.5, 1, 0] } },
        { type: 'box', name: 'block', parameters: { halfSize: [0.3, 0.3, 0.3] }, material: 'a', transform: { position: [-1.5, 0.3, 0] } },
    ],
    materials: {
        a: { model: 'lambert', albedo: [0.5, 0.5, 0.5] },
        b: { model: 'lambert', albedo: [0.7, 0.3, 0.3] },
        glass: { model: 'dielectric', ior: 1.5, albedo: [0.95, 0.95, 0.95] },
    },
    lights: [
        { kind: 'point', position: [0, 3, 2], emission: 5 },                                     // delta: no region
        { kind: 'quad', corner: [-1, 3, -1], edge1: [2, 0, 0], edge2: [0, 0, 2], emission: 6 },  // hittable: region 4, material 3
    ],
    environment: { type: 'constant', color: [0.1, 0.1, 0.1], intensity: 1 },
};

const strategy = (objectDispatch: 'unrolled' | 'table'): RenderStrategy => ({
    id: `rm-${objectDispatch}`,
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'nee', objectDispatch, russianRoulette: { startDepth: 4 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'agx' } },
});

const mainSource = (dispatch: 'unrolled' | 'table'): string => {
    const result = compiler.compile(scene, strategy(dispatch));
    for (const [id, prog] of result.shaders) {
        if (id.endsWith('-main')) return prog.fragment;
    }
    throw new Error('no main program');
};

describe('region→material decomposition (impl-plan-region-materials)', () => {
    it('agrees with the original map over every assignment of up to five regions to three materials', () => {
        for (let n = 0; n <= 5; n++) {
            for (let code = 0; code < 3 ** n; code++) {
                const owners = Array.from({ length: n }, (_, index) =>
                    ({ index, materialId: Math.floor(code / 3 ** index) % 3 }));
                for (const ambient of [-1, 0, 1, 2]) {
                    const lookup = bakedRegionLookup(owners, ambient);
                    const ids = [-1, ...owners.map(o => o.index)];
                    const actual = ids.map(id => {
                        if (lookup.kind === 'identity') return id;
                        if (lookup.guardExterior && id < 0) return ambient;
                        return lookup.rows.find(row => row.index === id)?.materialId ?? lookup.fallback;
                    });
                    expect(actual).toEqual([ambient, ...owners.map(o => o.materialId)]);
                }
            }
        }
    });

    it('keeps the ambient fallback across holes in a sparse owner list', () => {
        const owners = [0, 1, 3].map(index => ({ index, materialId: 0 }));
        expect(bakedRegionLookup(owners, -1)).toEqual({
            kind: 'lookup', rows: owners, fallback: -1, guardExterior: false,
        });
    });

    it('the packed ids cover every region class (delta lights shift nothing)', () => {
        // objects a,b,glass,a = ids [0,1,2,0]; the quad light mints material 3 as region 4.
        const { sceneData } = compiler.compileScene(scene, [strategy('table')]);
        expect(sceneData.regionMaterials?.ids).toEqual([0, 1, 2, 0, 3]);
        expect(sceneData.regionMaterials?.texels).toBe(2);
    });

    it("'table' dispatch emits the DATA forms — a fetch, no per-region arms", () => {
        const glsl = mainSource('table');
        expect(glsl).toMatch(/int material_of\(int region\) \{\n {4}if \(region < 0\)/);
        expect(glsl).toContain('ids = texelFetch(u_data_records');
        expect(glsl).toContain('float ior_of_material(int mat)');
        expect(glsl).toContain('return ior_of_material(material_of(region));');
        // No per-region constant arm survives in either table.
        expect(glsl).not.toMatch(/material_of[\s\S]{0,400}if \(region == 2\) return/);
    });

    it("'unrolled' keeps individual rows when a shared default would save no comparisons", () => {
        const glsl = mainSource('unrolled');
        expect(glsl).toContain('if (region == 0) return 0;');
        expect(glsl).toContain('if (region == 2) return 2;');    // the glass sphere's ior row path
        expect(glsl).not.toContain('ior_of_material');
        expect(glsl).not.toMatch(/material_of\(int region\) \{[\s\S]{0,200}texelFetch/);
    });

    it('removes the identity on all owners and the vacuum sentinel', () => {
        const r = compiler.compile(analyticMinimal, analyticStrategy);
        const glsl = r.shaders.get(r.id + '-main')!.fragment;
        expect(glsl).not.toContain('material_of(');
        expect(glsl).toContain('int mat = hit.region_owner;');
    });

    it('checks actual assignments even when material and region counts coincide', () => {
        const { sphere, ground } = analyticMinimal.materials;
        const r = compiler.compile({ ...analyticMinimal, materials: { sphere, ground } }, analyticStrategy);
        const glsl = r.shaders.get(r.id + '-main')!.fragment;
        expect(glsl).toContain('if (region == 0) return 1;');
        expect(glsl).toContain('return region == 1 ? 0 : -1;');
    });

    it('keeps a non-vacuum exterior even if all owner rows are identity', () => {
        const r = compiler.compile({
            ...analyticMinimal,
            materials: { ...analyticMinimal.materials, haze: fogArea.materials.haze },
            ambientMedium: 'haze',
        }, analyticStrategy);
        const glsl = r.shaders.get(r.id + '-main')!.fragment;
        expect(glsl).toContain('return region == 1 ? 1 : 2;');
    });

    it('shares the white room material while preserving the fog and the minted lamp', () => {
        const r = compiler.compile(fogArea, fogAreaMisStrategy);
        const glsl = r.shaders.get(r.id + '-main')!.fragment;
        const body = glsl.match(/int material_of\(int region\) \{([^}]*)\}/)?.[1];
        expect(body).toContain('if (region < 0 || region >= 9) return 4;');
        expect(body).toContain('return region == 8 ? 5 : 0;');
        expect(body).not.toMatch(/region == [01256]\b/);
        expect(glsl).toContain('if (hit.region_to == 8)');
        expect(glsl).not.toContain('material_of(hit.region_to)');
    });

    it('both forms agree on the compile-time mirror (the Planner assert ran)', () => {
        // The 'table' compile above already exercised the assert; this pins that a
        // compile with a desugared light region does not throw the drift error.
        expect(() => mainSource('table')).not.toThrow();
    });
});
