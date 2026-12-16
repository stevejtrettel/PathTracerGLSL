import { describe, expect, it } from 'vitest';
import { Compiler, insertMesh, oneShot, pathTrace } from '../../src/compiler/index.js';
import type { MeshObject, SceneDescription } from '../../src/compiler/types.js';
import { intrinsicShapes, shapesCamera } from '../../demos/intrinsicShapes.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

const compiler = new Compiler();
const normal = oneShot({ camera: shapesCamera, shading: 'normal' });
const triangle: MeshObject = {
    kind: 'mesh', positions: new Float32Array([0,0,0, 4,0,0, 0,3,0]),
    indices: new Uint32Array([0,1,2]), material: 'gold',
    normals: new Float32Array([0,0,1, 0,0,1, 0,0,1]),
    uvs: new Float32Array([0,0, 1,0, 0,1]),
};

function source(scene: SceneDescription, strategy = normal) {
    const renderer = compiler.compile(scene, strategy);
    const shader = renderer.shaders.get(renderer.id + '-main')!.fragment;
    glslangCheck(shader, 'frag', renderer.id);
    return shader;
}

describe('shared primitive scenes', () => {
    it('changes only the ambient space and labels', () => {
        for (const second of [false, true]) {
            const { scene, strategies } = intrinsicShapes('euclidean', second);
            for (const space of ['hyperbolic', 'spherical'] as const) {
                const other = intrinsicShapes(space, second);
                expect(other.scene.objects).toBe(scene.objects);
                expect(other.scene.materials).toBe(scene.materials);
                expect(other.scene.lights).toBe(scene.lights);
                expect(other.strategies).toEqual(strategies);
            }
        }
    });

    it('fits the source mesh without changing its buffers', () => {
        const mesh = insertMesh(triangle, [0.3, 0, 0], 0.5);
        expect(mesh.transform).toEqual({ position: [0.3, 0, 0], scale: 0.2 });
        expect(mesh.positions.slice(0, 3)).toEqual(new Float32Array([-2, -1.5, 0]));
        expect(triangle.positions[0]).toBe(0);
        expect(mesh.uvs).toBe(triangle.uvs);
        expect(mesh.indices).toBe(triangle.indices);
        expect(() => insertMesh(triangle, [0,0,0], 0)).toThrow(/radius/);
    });

    for (const space of ['euclidean', 'hyperbolic', 'spherical'] as const) {
        const { scene } = intrinsicShapes(space);
        it(space + ' specializes a lone torus and its march bound', () => {
            const shader = source({ ...scene, lights: [], objects: [
                { type: 'torus', parameters: { ringRadius: 0.3, tubeRadius: 0.1 }, material: 'gold' },
            ] });
            expect(shader).toContain('torus_sdf_intersect');
            expect(shader.includes('cylinder_interval')).toBe(space === 'euclidean');
            expect(shader).not.toMatch(/mesh_chart_ray|roundedBox_project|prism_sdf/);
            if (space !== 'spherical') expect(shader).not.toContain('s3_relative');
            if (space !== 'hyperbolic') expect(shader).not.toContain('h3_relative');
        });

        it(space + ' supports smooth meshes and shadow rays with brute traversal', () => {
            const mesh = insertMesh(triangle, [0.3, 0.1, 0], 0.25);
            const shader = source({ ...scene, objects: [mesh] }, pathTrace({
                camera: shapesCamera, estimator: { meshTraversal: 'brute', directLighting: 'nee' },
            }));
            expect(shader.includes('mesh_chart_ray')).toBe(space !== 'euclidean');
            expect(shader).toContain('mesh_any_local');
            expect(shader).toContain('mesh_smooth_normal');
        });
    }

    it('diagnoses incompatible dimensions and backend requests', () => {
        const check = (scene: SceneDescription) => compiler.compile(scene, normal);
        const h = intrinsicShapes('hyperbolic').scene;
        const s = intrinsicShapes('spherical').scene;
        expect(() => check({ ...h, objects: [{ material: 'gold', type: 'roundedBox',
            parameters: { halfSize: [1,1,1], radius: 0.01 } }] })).toThrow(/finite rounded box/);
        expect(() => check({ ...s, objects: [{ material: 'gold', type: 'shell',
            parameters: { radius: 3, halfWidth: 0.3 } }] })).toThrow(/outer shell/);
        expect(() => check({ ...s, objects: [{ material: 'gold', type: 'box', backend: 'analytic',
            parameters: { halfSize: [0.2,0.2,0.2] } }] })).toThrow(/sdf backend/);
        expect(() => check({ ...s, objects: [{ ...triangle, closed: true }] })).toThrow(/thin mesh/);
    });
});
