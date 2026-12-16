import { cornellH3, cornellH3Strategies } from '../../demos/hyperbolicCornellScene.js';
import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { planRenderers, planScene } from '../../src/compiler/plan/Planner.js';
import { computeSelectPdf, lightPower } from '../../src/compiler/generate/features/lighting.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { hyperbolicPoint, hyperbolicRelative } from '../../src/components/ambient/hyperbolic/hyperbolic.js';
import { Compiler, fromHyperboloid, fromKleinBall, fromPoincareBall, oneShot, pathTrace } from '../../src/compiler/index.js';
import { samplableEmitterObjects } from '../../src/compiler/plan/dataTenants.js';
import type { CameraDescription, RenderStrategy, SceneDescription, Vec3 } from '../../src/compiler/types.js';
import { isPrimitiveObject } from '../../src/compiler/types.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { hyperbolicDisk, hyperbolicWitness } from '../witnesses/scenes/hyperbolic.js';
import { hyperbolicScene, hyperbolicStrategies } from '../../demos/hyperbolicScene.js';

const compiler = new Compiler();
const { scene, strategies } = hyperbolicWitness('analytic');
const camera = strategies[0].measurement.camera;
const flat = oneShot({ camera, shading: 'flat' });
const pt = strategies[1];
function fragment(s: SceneDescription, strategy: RenderStrategy): string {
    const renderer = compiler.compile(s, strategy);
    const source = renderer.shaders.get(renderer.id + '-main')!.fragment;
    glslangCheck(source, 'frag', renderer.id);
    return source;
}

function distance(x: Vec3, y: Vec3) {
    return Math.acosh(Math.hypot(1, ...x) * Math.hypot(1, ...y) - x.reduce((s, a, i) => s + a * y[i], 0));
}

describe('H³ disk emitters', () => {
    function lightingPlan(scene: SceneDescription, strategy: RenderStrategy) {
        const bag = new DiagnosticBag('test');
        const plan = planRenderers(analyze(scene), scene, [strategy], bag).plans[0];
        bag.throwIfErrors();
        return plan;
    }

    it('uses the embedded centre and the same unit normal for sampling and intersection', () => {
        const { scene, strategies } = hyperbolicDisk('front');
        const position: Vec3 = [0.8, 0.6, -0.3];
        const plan = lightingPlan({ ...scene, lights: [
            { kind: 'disk', position, radius: 1.4, normal: [0, 3, 4], emission: 2 },
            { kind: 'point', position: [0, 1, 0], emission: 1 },
        ] }, strategies[1]);
        const disk = plan.lights[0];
        const parameters = plan.objects[disk.regionId!].parameters;
        expect(parameters.center).toEqual(hyperbolicPoint(position));
        expect(parameters.normal).toEqual([0, expect.closeTo(0.6, 12), 0.8]);
        expect(disk.values).toMatchObject(parameters);
        const flux = 2 * Math.PI * (2 * Math.PI * (Math.cosh(1.4) - 1));
        expect(lightPower(disk)).toBeCloseTo(flux, 12);
        expect(computeSelectPdf(plan.lights, 'power')[0]).toBeCloseTo(flux / (flux + 4 * Math.PI), 12);
    });

    it('moves a placed disk normal at its own centre and folds the intrinsic scale once', () => {
        const { scene, strategies } = hyperbolicDisk('pair');
        const plan = lightingPlan(scene, strategies[1]);
        expect(plan.lights).toHaveLength(2);
        const receiver = hyperbolicPoint([1.2, 0, 0]);
        for (const lamp of plan.lights) {
            const center = lamp.values.center as Vec3;
            expect(distance(center, receiver)).toBeCloseTo(0.8, 12);
            const v = hyperbolicRelative(center, receiver);
            const toward = v.map(x => expect.closeTo(x / Math.hypot(...v), 12));
            expect(lamp.values.normal).toEqual(toward);
            expect(lamp.values.radius).toBeCloseTo(0.85, 12);
        }
        expect(computeSelectPdf(plan.lights, 'power')[0]).toBeCloseTo(1 / 3, 12);
        scene.materials.red.sampleAsLight = false;
        expect(samplableEmitterObjects(scene)).toEqual([{ index: 2, kind: 'disk' }]);
    });

    it('uses the unshifted endpoints for MIS and only emits reachable disk sampling code', () => {
        const { scene, strategies } = hyperbolicDisk('front');
        const [nee, mis, bsdf] = strategies.map(s => fragment(scene, s));
        for (const src of [nee, mis]) {
            expect(src).toContain('h3_disk_point(');
            expect(src).toContain('h3_disk_density(');
            expect(src).not.toMatch(/GeodesicSegment|sphere_light|disk_uv/);
        }
        expect(mis).toContain('float disk_light_pdf(DiskLight l, Point p, Point light_p)');
        expect(mis).toContain('lighting_pdf(s.prev_query, lid, hit)');
        expect(nee).not.toContain('disk_light_pdf');
        expect(bsdf).toContain('disk_intersect(');
        expect(bsdf).not.toMatch(/h3_boost|h3_disk_point|h3_disk_density|disk_light|concentric_disk/);
        const flat = fragment({ ...scene, ambientSpace: { type: 'euclidean' } }, strategies[1]);
        expect(flat).toContain('disk_light_pdf(');
        expect(flat).not.toMatch(/h3_|sinh\(|GeodesicSegment/);
    });
});

describe('H³ chart and camera', () => {
    it('converts Poincaré positions and rejects the ideal boundary and exterior', () => {
        const p = fromPoincareBall([0.3, -0.4, 0]);
        expect(Math.hypot(...p)).toBeCloseTo(2 * Math.atanh(0.5), 12);
        expect(p[0] / p[1]).toBeCloseTo(-0.75, 12);
        for (const x of [1, 1.001, Infinity, NaN]) expect(() => fromPoincareBall([x, 0, 0])).toThrow(/norm/);
    });

    it('accepts the same radial distances from all three H³ models', () => {
        for (const d of [0, 0.1, 1, 2]) {
            const v: Vec3 = [0, 0, -d];
            const x = hyperbolicPoint(v);
            expect(x[2]).toBeCloseTo(-Math.sinh(d), 12);
            expect(fromHyperboloid(x)[2]).toBeCloseTo(-d, 12);
            expect(fromKleinBall([0, 0, -Math.tanh(d)])[2]).toBeCloseTo(-d, 12);
            expect(fromPoincareBall([0, 0, -Math.tanh(d/2)])[2]).toBeCloseTo(-d, 12);
        }
    });

    it('switches spaces on one scene without modifying its authored points', () => {
        const center: Vec3 = [0, 0, -1.2];
        const shared: SceneDescription = {
            ...scene, lights: [], environment: undefined,
            objects: [{ type: 'sphere', parameters: { center, radius: 0.2 }, material: 'paint' }],
        };
        const points = {
            euclidean: [0, 0, -1.2],
            hyperbolic: [0, 0, -Math.sinh(1.2)],
            spherical: [0, 0, -Math.sin(1.2), Math.cos(1.2)],
        };
        for (const type of ['euclidean', 'hyperbolic', 'spherical'] as const) {
            const variant = { ...shared, ambientSpace: { type } };
            const { parameters } = planScene(variant, new DiagnosticBag('test')).objects[0];
            expect(parameters.radius).toBe(0.2);
            expect(parameters.center).toEqual(points[type].map(x => expect.closeTo(x, 12)));
            expect(compiler.compile(variant, pt)).toBeDefined();
        }
        expect(shared.objects[0]).toMatchObject({ parameters: { center: [0, 0, -1.2] } });
    });

    it('embeds the explicit lamp once for both sampling and intersection', () => {
        const position: Vec3 = [0, 0, 1.2];
        const plan = planScene({ ...scene, lights: [
            { kind: 'sphere', position, radius: 0.25, emission: 1 },
        ] }, new DiagnosticBag('test'));
        const lamp = plan.lights[0];
        expect(lamp.values.center).toEqual([0, 0, expect.closeTo(Math.sinh(1.2), 12)]);
        expect(plan.objects[lamp.regionId!].parameters.center).toEqual(lamp.values.center);
        expect(position).toEqual([0, 0, 1.2]);
    });

    it('updates the live look-at frame by projecting onto the tangent plane at the camera', () => {
        const renderer = compiler.compile(scene, flat);
        const forward = renderer.uniforms.find(u => u.uniform === 'u_cameraForward')!;
        const origin = renderer.uniforms.find(u => u.uniform === 'u_cameraPosition')!;
        const check = (from: Vec3, to: Vec3) => {
            const x = hyperbolicPoint(from), y = hyperbolicPoint(to);
            const pose = { 'camera.position': from, 'camera.target': to };
            expect(origin.compute(pose)).toEqual(x);
            // Normalized projection (Y - cosh(d) X) / sinh(d) in the ambient R³,¹.
            // Apply the forward boost to the uploaded coefficients for comparison.
            const v = forward.compute(pose) as Vec3;
            const d = distance(x, y);
            const t = x.reduce((sum, a, i) => sum + a * v[i], 0);
            expect(Math.hypot(...v)).toBeCloseTo(1, 12);
            x.forEach((a, i) => {
                const lifted = v[i] + a * t / (1 + Math.hypot(1, ...x));
                expect(lifted).toBeCloseTo((y[i] - Math.cosh(d) * a) / Math.sinh(d), 11);
            });
        };
        check(camera.position!, camera.target!);
        check([0.4, -1.2, 0.5], [-1, 1.5, 0.7]);
        check([0, 0, 0], [0, 1, 0]);
    });

    it('preserves the ordered {3,7} patch from the original Lorentz construction', () => {
        // Independent reference in hyperboloid spatial coordinates. Boost
        // the local neighbours along +X, then rotate the whole sector.
        const turn = 2 * Math.PI / 7;
        const edge = 2 * Math.acosh(0.5 / Math.sin(turn / 2));
        const s = Math.sinh(edge), c = Math.cosh(edge);
        const expected: { position: Vec3; material: string }[] = [{ position: [0, 0, 0], material: 'sun' }];
        for (let i = 0; i < 7; i++) {
            const a = Math.PI / 2 + i * turn;
            const rotate = (x: number, y: number): Vec3 =>
                [x*Math.cos(a) - y*Math.sin(a), x*Math.sin(a) + y*Math.cos(a), 0];
            expected.push({ position: rotate(s, 0), material: 'sea' });
            for (const k of [2, 3, 4]) {
                expected.push({
                    position: rotate(s*c*(1 - Math.cos(k*turn)), s*Math.sin(k*turn)),
                    material: k === 2 ? 'coral' : 'iris',
                });
            }
        }
        expect(hyperbolicScene.objects).toHaveLength(expected.length + 1);
        expected.forEach(({ position, material }, i) => {
            const bead = hyperbolicScene.objects[i];
            if (!isPrimitiveObject(bead)) throw new Error('Expected a primitive');
            expect(bead.type).toBe('sphere');
            expect(bead.material).toBe(material);
            expect(bead.parameters.radius).toBeCloseTo(0.30 * edge, 14);
            const actual = hyperbolicPoint(bead.parameters.center as Vec3);
            actual.forEach((x, j) => expect(x).toBeCloseTo(position[j], 12));
        });
        expect(hyperbolicScene.objects[expected.length]).toMatchObject({ material: 'lamp' });
    });

    it('builds two shells of the {3,7} tessellation with the correct edge lengths', () => {
        const points = hyperbolicScene.objects.filter(isPrimitiveObject)
            .filter(o => o.material !== 'lamp').map(o => hyperbolicPoint(o.parameters.center as Vec3));
        const edge = distance(points[0], points[1]);
        expect(points).toHaveLength(29);
        for (const [i, p] of points.entries()) {
            const ds = points.filter(q => q !== p).map(q => distance(p, q));
            expect(Math.min(...ds)).toBeCloseTo(edge, 11);
            if (i === 0 || i % 4 === 1) expect(ds.filter(d => d < edge + 1e-10)).toHaveLength(7);
        }
    });
});

describe('metric specialization', () => {
    it('keeps the exact and marched programs separate and supports both in one scene', () => {
        const exact = fragment(scene, flat);
        expect(exact).toContain('sphere_intersect(');
        expect(exact).toContain('h3_relative(');
        expect(exact).not.toMatch(/sphere_sdf|sphere_interval|random2|rng_init|lambert_sample/);
        const marched = hyperbolicWitness('sdf').scene;
        const sdf = fragment(marched, flat);
        expect(sdf).toContain('sphere_sdf(ambient_geodesic(');
        expect(sdf).not.toContain('bool sphere_intersect(');
        const both = fragment({ ...scene, objects: [...scene.objects, ...marched.objects] }, pt);
        expect(both).toContain('bool sphere_intersect(');
        expect(both).toContain('bool sphere_sdf_intersect(');
        expect(both).toContain('normalize(ambient_parallel_transport(wi, p, escaped))');
        expect(both).not.toContain('ray.origin + t * ray.direction');
    });

    it('uses intrinsic distance for a finite shadow and transports the reflected view to its hit', () => {
        const ink = hyperbolicStrategies[0];
        const style = ink.measurement.illustration!;
        const withNormals = oneShot({ camera, shading: 'ink', probes: {
            ...style.probes, reflection: { type: 'firstHit', shading: 'facing' },
        }, shaders: { facing: `vec3 facing_shade(Hit h, Direction view) {
            Direction n = h.frame.n;
            return vec3(ambient_dot(view, n, h.p));
        }` } });
        const source = fragment(hyperbolicScene, withNormals);
        expect(source).toContain('h3_relative(shadow.origin, target)');
        expect(source).toContain('ambient_parallel_transport(probe.direction, probe.origin, other.p)');
        expect(source).not.toMatch(/random2|rng_init|lambert_sample|light_pdf/);
    });

    it('uses intrinsic containment and incident directions for glass in both renderers', () => {
        const glass: SceneDescription = {
            ...scene, materials: { ...scene.materials, window: { model: 'dielectric', ior: 1.5 } },
            objects: [...scene.objects, { type: 'sphere', parameters: { radius: 0.2 }, material: 'window' }],
        };
        const through = oneShot({ camera, shading: 'flat', interfaces: {
            dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings: 2 },
        } });
        for (const strategy of [through, pt]) {
            const source = fragment(glass, strategy);
            expect(source).toContain('scene_region_at(ambient_geodesic(');
            expect(source).toContain('sphere_sdf(p, Sphere(');
            expect(source).toMatch(/-ambient_parallel_transport\((s\.)?ray.direction,/);
        }
    });

    it('registers analytic H³ emitters when a matching sampler exists and honors opt-out', () => {
        const glow: SceneDescription = { ...scene, materials: { paint: { model: 'emitter', emission: [2, 1, 0.5] } } };
        expect(samplableEmitterObjects(glow)).toEqual([{ index: 0, kind: 'sphere' }]);
        const source = fragment(glow, pt);
        expect(source).toContain('vec3(2.0, 1.0, 0.5)');
        expect(source).not.toMatch(/sphere_light|light_pdf|light_sample/);
        glow.materials.paint.sampleAsLight = true;
        const mis = pathTrace({ camera, estimator: { directLighting: 'mis' } });
        const sampled = fragment({
            ...glow,
            objects: [...glow.objects, { type: 'plane', parameters: { normal: [0, 0, 1] }, material: 'wall' }],
            materials: { ...glow.materials, wall: { model: 'lambert', albedo: [1, 1, 1] } },
        }, mis);
        expect(sampled).toContain('h3_sphere_chord(');
        expect(sampled).toContain('sphere_light_pdf(');
        const marched = { ...glow, objects: hyperbolicWitness('sdf').scene.objects };
        expect(samplableEmitterObjects(marched)).toEqual([]);
        expect(() => compiler.compile(marched, mis)).toThrow(/sampleAsLight requires/);
        glow.materials.paint.sampleAsLight = false;
        expect(samplableEmitterObjects(glow)).toEqual([]);
        expect(() => compiler.compile(glow, mis)).toThrow(/no lights/);
    });

    it('specializes geodesic walls and lighting for each Cornell strategy', () => {
        const [mis, nee, bsdf, normals] = cornellH3Strategies.map(s => fragment(cornellH3, s));
        expect(mis).toContain('plane_intersect(');
        expect(mis).not.toMatch(/inv_dir|best_n/);
        expect(mis).toContain('h3_cap_width');
        expect(mis.match(/h3_relative\(shadow_ray\.origin, light_p\)/g)).toHaveLength(1);
        expect(mis).toContain('float sdist = asinh(length(sd));');
        expect(mis).not.toContain('atanh(');
        expect(nee).toContain('sphere_light_sample');
        for (const source of [bsdf, normals]) expect(source).not.toMatch(/h3_cap_width|sphere_light_sample/);
    });

    it('rejects settings without a hyperbolic interpretation', () => {
        const unsupported = (s: Partial<SceneDescription>, error: RegExp, strategy = pt) =>
            expect(() => compiler.compile({ ...scene, ...s }, strategy)).toThrow(error);
        unsupported({ ambientSpace: { type: 'hyperbolic', parameters: { curvature: -2 } } }, /curvature/);
        unsupported({}, /no lights/, pathTrace({ camera }));
        unsupported({}, /table dispatch/, pathTrace({ camera, estimator: { directLighting: 'none', objectDispatch: 'table' } }));
        const ortho: CameraDescription = { ...camera, type: 'orthographic', scale: 1 };
        unsupported({}, /pinhole/, oneShot({ camera: ortho, shading: 'flat' }));
        unsupported({ objects: [{ type: 'knob', parameters: { radius: 1 }, material: 'paint' }] }, /intrinsic.*knob/);
        unsupported({ environment: { type: 'image', url: '/sky.hdr' } }, /constant sky/);
        unsupported({ environment: { type: 'constant', color: [1, 1, 1], sampleAsLight: true } }, /sampleAsLight/);
        unsupported({ objects: [{
            kind: 'mesh', positions: new Float32Array([0, 0, 0, 12, 0, 0, 0, 1, 0]),
            indices: new Uint32Array([0, 1, 2]), material: 'paint',
        }] }, /Klein boundary/);
    });
});
