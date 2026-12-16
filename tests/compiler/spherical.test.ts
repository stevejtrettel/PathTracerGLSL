import { describe, expect, it } from 'vitest';
import { Compiler, pathTrace } from '../../src/compiler/index.js';
import { analyze } from '../../src/compiler/analyze/Analyzer.js';
import { lightPower, computeSelectPdf } from '../../src/compiler/generate/features/lighting.js';
import { planRenderers } from '../../src/compiler/plan/Planner.js';
import { samplableEmitterObjects } from '../../src/compiler/plan/dataTenants.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import type { CameraDescription, SceneDescription } from '../../src/compiler/types.js';
import { sphericalPoint, sphericalRelative } from '../../src/components/ambient/spherical/spherical.js';
import { sphericalReturn, sphericalRoom, sphericalRoomViews, sphericalViews } from '../../demos/sphericalScene.js';
import { glslangCheck } from '../helpers/glslangCheck.js';
import { sphericalDisk } from '../witnesses/scenes/spherical.js';

const compiler = new Compiler();
const camera: CameraDescription = { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 1 };
const pt = pathTrace({ camera, estimator: { directLighting: 'none' } });

describe('S³ disk lights', () => {
    it('uses intrinsic disk area in the selection distribution alongside sphere lights', () => {
        const { scene, strategies } = sphericalDisk('short');
        const r = 2.2, s = 0.45;
        scene.lights = [
            { kind: 'disk', position: [0, 0, 1], normal: [0, 0, -3], radius: r, emission: 2 },
            { kind: 'sphere', position: [0.5, 0, 0], radius: s, emission: 1 },
        ];
        const bag = new DiagnosticBag('test');
        const plan = planRenderers(analyze(scene), scene, [strategies[1]], bag).plans[0];
        bag.throwIfErrors();
        const [disk] = plan.lights;
        expect(disk.values).toMatchObject(plan.objects[disk.regionId!].parameters);
        expect(disk.values.normal).toEqual([0, 0, -1]);
        const diskFlux = 2 * Math.PI * (2 * Math.PI * (1 - Math.cos(r)));
        const sphereFlux = 4 * Math.PI ** 2 * Math.sin(s) ** 2;
        expect(lightPower(disk)).toBeCloseTo(diskFlux, 12);
        expect(computeSelectPdf(plan.lights, 'power')[0]).toBeCloseTo(diskFlux / (diskFlux + sphereFlux), 12);
        const renderer = compiler.compile(scene, strategies[1]);
        glslangCheck(renderer.shaders.get(renderer.id + '-main')!.fragment, 'frag', renderer.id);
    });

    it('transforms the emitter centre and normal and respects the material opt-out', () => {
        const { scene, strategies } = sphericalDisk('tilted');
        const bag = new DiagnosticBag('test');
        const [lamp] = planRenderers(analyze(scene), scene, [strategies[1]], bag).plans[0].lights;
        bag.throwIfErrors();
        expect(lamp.values.center).toEqual(sphericalPoint([0, 0, 1.35]).map(x => expect.closeTo(x, 12)));
        // In the left-invariant frame the pose rotates by 0.7, then
        // radial parallel transport around z contributes another -0.35.
        const tilt = 0.85, azimuth = 0.7 - 0.35;
        expect(lamp.values.normal).toEqual([
            Math.sin(tilt) * Math.cos(azimuth), Math.sin(tilt) * Math.sin(azimuth), -Math.cos(tilt),
        ].map(x => expect.closeTo(x, 12)));
        expect(lamp.values.radius).toBeCloseTo(0.62, 12);
        scene.materials.lamp.sampleAsLight = false;
        expect(samplableEmitterObjects(scene)).toEqual([]);
    });

    it('shares first crossings and keeps cone sampling and its MIS density only when requested', () => {
        const { scene, strategies } = sphericalDisk('long');
        const [nee, mis, bsdf] = strategies.map(strategy => {
            const renderer = compiler.compile(scene, strategy);
            return renderer.shaders.get(renderer.id + '-main')!.fragment;
        });
        for (const shader of [nee, mis]) {
            expect(shader).toContain('s3_disk_width(');
            expect(shader).toContain('s3_aim_arc(');
            expect(shader).not.toContain('ambient_resume_segment(');
            expect(shader).not.toMatch(/h3_|sphere_light|concentric_disk|disk_uv/);
        }
        expect(mis).toContain('float disk_light_pdf(DiskLight l, Point p)');
        expect(nee).not.toContain('disk_light_pdf');
        expect(bsdf).toContain('s3_disk_crossing(');
        expect(bsdf).not.toMatch(/disk_light|s3_disk_width|s3_disk_query_level|GeodesicSegment|firstFront/);
    });

    it('applies the same open radius limit to authored and transformed disks', () => {
        const { scene, strategies } = sphericalDisk('short');
        scene.lights[0].radius = Math.PI;
        expect(() => compiler.compile(scene, strategies[1])).toThrow(/radius below pi/);
        scene.lights = [];
        scene.objects = [{ type: 'disk', parameters: { radius: Math.PI / 2 }, transform: { scale: 2 }, material: 'paint' }];
        expect(() => compiler.compile(scene, strategies[2])).toThrow(/radius below pi/);
    });
});

describe('S³ geometry', () => {
    it('retains both hemispheres and updates the live camera in the quaternion frame', () => {
        const renderer = compiler.compile(sphericalReturn, pt);
        const pose = { 'camera.position': [Math.PI / 2, 0, 0], 'camera.target': [0, Math.PI / 2, 0] };
        const value = (name: string) => renderer.uniforms.find(u => u.uniform === name)!.compute(pose) as number[];
        expect(value('u_cameraPosition')[0]).toBeCloseTo(1, 12);
        expect(value('u_cameraPosition')[3]).toBeCloseTo(0, 12);
        expect(value('u_cameraForward')[2]).toBeCloseTo(-1, 12);
        expect(sphericalPoint([0, 0, Math.PI])[3]).toBeCloseTo(-1, 12);
        expect(sphericalRelative([0, 0, 0], [0, 0, 1.5 * Math.PI])[2]).toBeCloseTo(-1, 12);
    });

    it('embeds static positions on the CPU and removes unused geometry and lighting', () => {
        const renderer = compiler.compile(sphericalReturn, sphericalViews[0]);
        const shader = renderer.shaders.get(renderer.id + '-main')!.fragment;
        expect(shader).toContain('#define Point vec4');
        expect(shader).toContain('uniform vec4 u_cameraPosition');
        expect(shader).toContain('Sphere(vec4(');
        expect(shader).not.toMatch(/plane_intersect|sphere_light|ambient_ray_tangent|h3_relative|sdf_intersect/);
    });

    it('compiles nested containment for marched spherical glass', () => {
        const scene: SceneDescription = { ...sphericalRoom, objects: sphericalRoom.objects.map(o =>
            'type' in o && o.material === 'glass' ? { ...o, backend: 'sdf' } : o) };
        for (const strategy of [sphericalRoomViews[0], sphericalRoomViews[2]]) {
            const renderer = compiler.compile(scene, strategy);
            const source = renderer.shaders.get(renderer.id + '-main')!.fragment;
            expect(source).toContain('scene_region_at(vec4 p)');
            glslangCheck(source, 'frag', renderer.id);
        }
    });

    it('specializes the oriented visibility query to spherical direct lighting', () => {
        for (const directLighting of ['nee', 'mis', 'none'] as const) {
            const renderer = compiler.compile(sphericalRoom, pathTrace({ camera, estimator: { directLighting } }));
            const source = renderer.shaders.get(renderer.id + '-main')!.fragment;
            glslangCheck(source, 'frag', renderer.id);
            expect(source.includes('s3_aim_arc(')).toBe(directLighting !== 'none');
            expect(source).not.toContain('ambient_resume_segment(');
            expect(source.includes('sphere_light_pdf(')).toBe(directLighting === 'mis');
            expect(source).not.toContain('ambient_distance(shadow_ray.origin, light_p)');
        }
    });

    it('rejects unsupported connections, degenerate spheres and ambiguous camera poses', () => {
        const reject = (scene: Partial<SceneDescription>, error: RegExp, strategy = pt) =>
            expect(() => compiler.compile({ ...sphericalReturn, ...scene }, strategy)).toThrow(error);
        reject({ lights: [{ kind: 'directional', direction: [0, 1, 0], emission: 1 }] }, /no intrinsic sampler/);
        reject({ lights: [{ kind: 'sphere', position: [0, 1, 0], radius: Math.PI, emission: 1 }] }, /radius/);
        reject({ environment: { type: 'constant', color: [1, 1, 1] } }, /no sky/);
        reject({ ambientSpace: { type: 'spherical', parameters: { curvature: -1 } } }, /curvature/);
        reject({ objects: [{ type: 'sphere', parameters: { radius: Math.PI }, material: 'silver' }] }, /radius/);
        reject({}, /antipodal/, pathTrace({ camera: { ...camera, target: [0, Math.PI, 0] }, estimator: { directLighting: 'none' } }));
    });
});
