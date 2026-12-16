import { describe, expect, it } from 'vitest';
import { galleryMesh, meshGallery, models } from '../../demos/meshGallery.js';
import { Compiler } from '../../src/compiler/index.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

describe('shared mesh gallery', () => {
    for (const { title, obj } of Object.values(models)) {
        it(title + ' shares the fitted mesh and the studio across spaces', () => {
            const mesh = galleryMesh(obj);
            const gallery = meshGallery(mesh, 0.6);
            const flat = gallery('euclidean');
            for (const type of ['hyperbolic', 'spherical'] as const) {
                const curved = gallery(type);
                expect(curved.scene.objects).toBe(flat.scene.objects);
                expect(curved.scene.materials).toBe(flat.scene.materials);
                expect(curved.scene.lights).toBe(flat.scene.lights);
                expect(curved.strategies).toBe(flat.strategies);
            }
            const small = meshGallery(mesh, 0.24)('euclidean').scene.objects[0];
            if (!('kind' in small) || small.kind !== 'mesh') throw new Error('Expected the gallery mesh');
            expect(small.positions).toBe(mesh.positions);
            expect(small.indices).toBe(mesh.indices);
            expect(small.normals).toBe(mesh.normals);
            expect(small.transform?.scale).toBeCloseTo(Number(mesh.transform?.scale) * 0.24);
        });
    }

    it('compiles the bunny with both strategies in all three spaces', () => {
        const gallery = meshGallery(galleryMesh(models.bunny.obj), 0.42);
        for (const type of ['hyperbolic', 'euclidean', 'spherical'] as const) {
            const { scene, strategies } = gallery(type);
            const { renderers } = new Compiler().compileScene(scene, strategies);
            for (const renderer of renderers) {
                const source = renderer.shaders.get(renderer.id + '-main')!.fragment;
                glslangCheck(source, 'frag', renderer.id);
                expect(source.includes('mesh_chart_ray')).toBe(type !== 'euclidean');
            }
        }
    });

    it('rejects malformed uploads and radius outside the common hemisphere', () => {
        expect(() => galleryMesh('v 0 1 2')).toThrow(/faces/);
        expect(() => galleryMesh('v 0 1 2\nf 1 2 3')).toThrow(/finite/);
        expect(() => meshGallery(galleryMesh(models.cactus.obj), Math.PI / 2)).toThrow(/radius/);
    });
});
