import { describe, expect, it } from 'vitest';
import { Compiler, oneShot, pathTrace } from '../../src/compiler/index.js';
import { planScene } from '../../src/compiler/plan/Planner.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { PRIMITIVES } from '../../src/components/geometry/index.js';
import type { PrimitiveObject, SceneDescription, Vec3 } from '../../src/compiler/types.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

const camera = { type: 'pinhole', position: [0, 0, 1] as Vec3, target: [0, 0, 0] as Vec3, fov: 1 };
const flat = oneShot({ camera, shading: 'flat' });
const compiler = new Compiler();
const transform = { position: [0.12, 0, -0.3] as Vec3, rotation: { axis: [1, 2, 3] as Vec3, angle: 0.6 }, scale: 0.8 };
const parameters: Record<string, PrimitiveObject['parameters']> = {
    sphere: { radius: 0.15 }, plane: { normal: [0, 1, 0] }, halfspace: { normal: [0, 0, 1] },
    slab: { halfWidth: 0.1 }, shell: { radius: 0.2, halfWidth: 0.03 }, tube: { radius: 0.12 },
    capsule: { halfHeight: 0.2, radius: 0.1 }, torus: { tubeRadius: 0.04, ringRadius: 0.14 },
    disk: { radius: 0.15 }, cylinder: { halfHeight: 0.1, radius: 0.1 }, cone: { halfAngle: 0.4 },
    box: { halfSize: [0.1, 0.2, 0.3] }, roundedBox: { halfSize: [0.12, 0.1, 0.14], radius: 0.05 },
    wedge: { halfAngle: 0.5 }, prism: { inradius: 0.1, halfHeight: 0.15 }, pyramid: { inradius: 0.2, halfHeight: 0.1 },
};
const scene = (type: SceneDescription['ambientSpace']['type'], objects: PrimitiveObject[]): SceneDescription => ({
    id: 'pose', ambientSpace: { type }, objects, lights: [],
    materials: {
        paint: { model: 'lambert', albedo: [1, 1, 1] },
        uv: { model: 'lambert', albedo: { kind: 'glsl', source: 'vec3(uv, 0.5)' } },
        glass: { model: 'dielectric', ior: 1.4, transmittance: { kind: 'glsl', source: 'vec3(uv, 0.9)' } },
        glow: { model: 'emitter', emission: [2, 2, 2] },
    },
});

describe('primitive placement', () => {
    it('keeps every built-in marched-only shape canonical', () => {
        for (const d of Object.values(PRIMITIVES)) {
            if (d.local || d.provides.analytic) continue;
            expect(d.params.filter(p => p.kind === 'point'), d.type).toEqual([]);
            expect(d.similarityClosed, d.type).toBe(false);
        }
    });

    for (const space of ['euclidean', 'hyperbolic', 'spherical'] as const) {
        it(space + ' compiles all shared primitives with a static pose, local UVs and volume queries', () => {
            for (const [name, d] of Object.entries(PRIMITIVES)) {
                if (d.intrinsic) {
                    expect(parameters, name).toHaveProperty(name);
                    expect(d.uvChart, name).toBe(true);
                }
            }
            const objects = Object.entries(parameters).map(([type, params]) => ({
                type, parameters: params, transform, material: type === 'capsule' ? 'glass' : 'uv',
            }));
            const input = scene(space, objects);
            input.lights.push({ kind: 'sphere', position: [0, 0.5, 0], radius: 0.1, emission: [2, 2, 2] });
            const renderer = compiler.compile(input, pathTrace({ camera, estimator: { directLighting: 'mis' } }));
            const shader = renderer.shaders.get(renderer.id + '-main')!.fragment;
            glslangCheck(shader, 'frag', renderer.id);
            expect(shader.includes('intrinsic_local(')).toBe(space !== 'euclidean');
            if (space !== 'euclidean') {
                expect(shader).toContain('p = intrinsic_local(p,');
                expect(shader).toContain('torus_uv(ambient_geodesic(lray');
                expect(shader).not.toContain('placement_rigid(');
            }
        });

        it(space + ' migrates a legacy centre without mutating the scene', () => {
            const input = scene(space, [{ type: 'capsule', parameters: { ...parameters.capsule, center: [0, 0, 0.5] }, material: 'paint' }]);
            const compiled = compiler.compileScene(input, [flat]);
            expect(compiled.warnings.join(' ')).toContain('transform.position');
            expect(input.objects[0]).not.toHaveProperty('transform');
            const shader = compiled.renderers[0].shaders.get(compiled.renderers[0].id + '-main')!.fragment;
            glslangCheck(shader, 'frag', 'legacy-' + space);
        });
    }

    for (const space of ['hyperbolic', 'spherical'] as const) {
        it(space + ' folds an offset sphere into the identical sampler and intersection centre', () => {
            const input = scene(space, [{
                type: 'sphere', parameters: { center: [0.1, 0, 0], radius: 0.04 }, material: 'glow',
                transform: { position: [0, 0, -0.6], rotation: { axis: [0, 1, 0], angle: Math.PI/2 }, scale: 2 },
            }]);
            const plan = planScene(input, new DiagnosticBag());
            const { center, radius } = plan.objects[0].parameters;
            expect((center as number[])[2]).toBeCloseTo(space === 'hyperbolic' ? -Math.sinh(0.8) : -Math.sin(0.8), 12);
            expect(radius).toBeCloseTo(0.08);
            expect(plan.lights[0].values).toMatchObject({ center, radius });
            const renderer = compiler.compile(input, flat);
            expect(renderer.shaders.get(renderer.id + '-main')!.fragment).not.toContain('intrinsic_local(');
        });
    }

    it('validates curved dimensions after scaling', () => {
        const input = scene('spherical', [{ type: 'shell', material: 'paint', parameters: parameters.shell, transform: { scale: 15 } }]);
        expect(() => compiler.compile(input, flat)).toThrow(/outer shell radius/);
    });
});
