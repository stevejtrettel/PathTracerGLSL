import { describe, expect, it } from 'vitest';
import { Compiler, insertMesh, oneShot, pathTrace } from '../../src/compiler/index.js';
import { planScene } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { AMBIENT_SPACES } from '../../src/components/ambient/index.js';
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
            expect(shader.includes('sphere_bound_interval')).toBe(space !== 'euclidean');
            expect(shader).not.toMatch(/sphere_intersect\(|sphere_sdf\(|sphere_uv\(/);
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

    for (const space of ['hyperbolic', 'spherical'] as const) {
        const { scene } = intrinsicShapes(space);

        it(space + ' folds scale before embedding the field and its enclosing sphere', () => {
            const { objects: [cylinder] } = planScene({ ...scene, lights: [], objects: [{
                type: 'cylinder', material: 'gold', transform: { scale: 2, position: [0.1, 0.2, 0] },
                parameters: { center: [0, 0.125, 0], radius: 0.125, halfHeight: 0.25 },
            }] }, new DiagnosticBag());
            const center = AMBIENT_SPACES[space].embedPoint!([0, 0.25, 0]);
            expect(cylinder.parameters.center).toEqual(center);
            expect(cylinder.marchBound).toEqual({ type: 'sphere', parameters: { center, radius: 0.75 } });
        });

        it(space + ' shares a live local bound between nearest and finite shadow queries', () => {
            const shader = source({ ...scene, objects: [{
                type: 'capsule', material: 'gold', parameters: { radius: 0.125, halfHeight: 0.25 },
                transform: { scale: { param: 'size', default: 0.5 }, position: [0.1, 0.2, 0] },
            }] }, pathTrace({ camera: shapesCamera, estimator: { directLighting: 'nee' } }));
            const tests = shader.split('\n').filter(line => line.includes('if (sphere_bound_interval(lray'));
            expect(tests).toHaveLength(2);
            for (const line of tests) expect(line).toMatch(/u_object\d+Placement.*\* 0\.375\)/);
            expect(shader).toContain('capsule_sdf_intersect(lray, shape, 0.0, min(b1, min(hit.t,');
            expect(shader).toContain('capsule_sdf_intersect(lray, shape, 0.0, min(b1, min(maxDist,');
        });

        it(space + ' computes corners after fixed scale even with a live position', () => {
            const { objects: [box] } = planScene({ ...scene, lights: [], objects: [{
                type: 'box', material: 'gold', parameters: { halfSize: [0.3, 0.3, 0.3], center: [0, 0.1, 0] },
                transform: { scale: 2, position: { param: 'where', default: [0, 0, 0] } },
            }] }, new DiagnosticBag());
            expect(box.marchBound).toEqual({
                type: 'sphere', parameters: {
                    center: AMBIENT_SPACES[space].embedPoint!([0, 0.2, 0]),
                    radius: expect.closeTo(space === 'hyperbolic'
                        ? Math.atanh(Math.sqrt(3) * Math.tanh(0.6))
                        : Math.atan(Math.sqrt(3) * Math.tan(0.6)), 12),
                },
            });
        });

        it(space + ' omits nonlinear enclosures for live size', () => {
            const transform = { scale: { param: 'size', default: 0.5 } };
            const shader = source({ ...scene, lights: [], objects: [{
                type: 'box', material: 'gold', transform, parameters: { halfSize: [0.3, 0.3, 0.3] },
            }, {
                type: 'roundedBox', material: 'gold', transform, parameters: { halfSize: [0.1, 0.2, 0.3], radius: 0.02 },
            }, {
                type: 'prism', material: 'gold', transform, parameters: { halfHeight: 0.2, inradius: 0.2 },
            }, {
                type: 'pyramid', material: 'gold', transform, parameters: { halfHeight: 0.2, inradius: 0.2 },
            }] });
            expect(shader).toContain('box_sdf_intersect(lray, shape, 0.0, min(hit.t,');
            expect(shader).not.toMatch(/sphere_interval|sphere_bound_interval|box_interval/);
        });
    }

    it('keeps H³ ideal and hyperideal solids out of the bound shader', () => {
        const { scene } = intrinsicShapes('hyperbolic');
        const h = Math.atanh(1 / Math.sqrt(3));
        const shader = source({ ...scene, lights: [], objects: [
            { type: 'box', material: 'gold', parameters: { halfSize: [h, h, h] } },
            { type: 'box', material: 'gold', parameters: { halfSize: [1, 1, 1] } },
            { type: 'prism', material: 'gold', parameters: { halfHeight: 0.5, inradius: 0.5, sides: 3 } },
            { type: 'pyramid', material: 'gold', parameters: { halfHeight: 0.5, inradius: Math.atanh(0.5), sides: 3 } },
        ] });
        expect(shader).not.toMatch(/sphere_interval|sphere_bound_interval|box_interval|Infinity|NaN/);
        expect(shader).toContain('box_sdf_intersect(ray, shape, 0.0, min(hit.t, 32.0)');
    });

    it('allows different bound decisions for two H³ boxes in the same shader', () => {
        const { scene } = intrinsicShapes('hyperbolic');
        const shader = source({ ...scene, objects: [0.5, 1].map(h => ({
            type: 'box', material: 'gold', parameters: { halfSize: [h, h, h] },
        })) }, pathTrace({ camera: shapesCamera, estimator: { directLighting: 'nee' } }));
        expect(shader.match(/if \(sphere_bound_interval\(/g)).toHaveLength(2);
        for (const limit of ['hit.t', 'maxDist']) {
            expect(shader).toContain(`box_sdf_intersect(ray, shape, 0.0, min(b1, min(${limit}, 32.0))`);
            expect(shader).toContain(`box_sdf_intersect(ray, shape, 0.0, min(${limit}, 32.0)`);
        }
    });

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
