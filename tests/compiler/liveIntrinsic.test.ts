import { describe, expect, it, vi } from 'vitest';
import { flattenGroups } from '../../src/authoring/flatten.js';
import { AMBIENT_SPACES, composeFrames, framePoint, frameTangent, intrinsicFrame, inverseFrame } from '../../src/components/ambient/index.js';
import { quatFromAxisAngle, similarityFromTransform } from '../../src/components/geometry/similarity.js';
import { planScene } from '../../src/compiler/plan/Planner.js';
import { isChartPlacement } from '../../src/compiler/plan/types.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { Compiler } from '../../src/compiler/index.js';
import type { Transform, Vec3 } from '../../src/compiler/types.js';
import { intrinsicShapes } from '../../demos/intrinsicShapes.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

function close(a: number[], b: number[]) {
    expect(a.length).toBe(b.length);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 11));
}

for (const type of ['hyperbolic', 'spherical'] as const) describe(type, () => {
    const space = AMBIENT_SPACES[type];
    const parent = { position: [0.4, -0.3, 0.1] as Vec3, rotation: quatFromAxisAngle([1, 2, 3], 1) };
    const child = { position: [0, 0.5, -0.2] as Vec3, rotation: quatFromAxisAngle([0, 1, 0], Math.PI), scale: 0.4 };
    const a = intrinsicFrame(space, parent.position, parent.rotation);
    const b = intrinsicFrame(space, child.position, child.rotation);
    const p = space.embedPoint!([0.4, 0.1, -0.2]);

    it('composes nested rigid groups and preserves the local size', () => {
        const [obj] = flattenGroups([{ kind: 'group', transform: parent, children: [
            { kind: 'group', transform: { position: child.position }, children: [
                { type: 'box', material: 'm', parameters: { halfSize: [1, 1, 1] },
                    transform: { rotation: child.rotation, scale: child.scale } },
            ] },
        ] }], type);
        if ('kind' in obj) throw new Error('Expected a box');
        const g = similarityFromTransform(obj.transform);
        expect(g.scale).toBe(child.scale);
        const actual = intrinsicFrame(space, g.translation, g.rotation);
        close(framePoint(actual, p), framePoint(a, framePoint(b, p)));
    });

    it('round trips points and tangents away from the pole', () => {
        const f = composeFrames(a, b);
        const g = inverseFrame(f);
        const x = framePoint(f, p);
        close(x, framePoint(a, framePoint(b, p)));
        close(framePoint(g, x), p);
        const v: Vec3 = [0.3, 0.5, -0.2];
        close(frameTangent(g, x, frameTangent(f, p, v)), v);
    });

    it('doubles a 0.6 intrinsic mesh radius to 1.2 without changing local vertices', () => {
        const { scene } = intrinsicShapes(type);
        const mesh = scene.objects.find(o => 'kind' in o && o.kind === 'mesh');
        if (!mesh || !('kind' in mesh) || mesh.kind !== 'mesh') throw new Error('Expected the diamond');
        const transform = { scale: { param: 'size', default: 0.6, min: 0.1 } };
        const { placement } = planScene({ ...scene, objects: [{ ...mesh, transform }] }, new DiagnosticBag()).meshes[0];
        if (!isChartPlacement(placement) || !placement.frame.live) throw new Error('Expected a live chart');
        const [q, ts] = placement.frame.live.uniforms;
        for (const size of [0.6, 1.2]) {
            const scale = type === 'spherical'
                ? Math.hypot(...q.compute!({ size }) as number[])
                : (ts.compute!({ size }) as number[])[3];
            const distance = type === 'spherical' ? Math.atan(scale) : Math.atanh(scale);
            expect(distance).toBeCloseTo(size, 12);
        }
    });

    it('rejects group dilation and leaves constant groups free of live code', () => {
        expect(() => flattenGroups([{ kind: 'group', transform: { scale: 2 }, children: [] }], type)).toThrow(/rigid/);
        const { scene, strategies } = intrinsicShapes(type);
        const objects = flattenGroups([{ kind: 'group', transform: parent, children: scene.objects }], type);
        const renderer = new Compiler().compile({ ...scene, objects }, strategies[0]);
        const shader = renderer.shaders.get(renderer.id + '-main')!.fragment;
        expect(shader).not.toMatch(/intrinsic_basis|u_object\d+Placement|placement_rigid/);
    });

    const transform: Transform = {
        position: { param: 'anchor', default: parent.position },
        rotation: { axis: [0, 1, 0], angle: { param: 'spin', default: 0.4 } },
        scale: { param: 'size', default: 0.4, min: 0.1, max: 0.75 },
    };
    it('links live analytic, marched and mesh queries with two uniforms per leaf', () => {
        const { scene, strategies } = intrinsicShapes(type);
        const objects = [...scene.objects, ...intrinsicShapes(type, true).scene.objects,
            { type: 'sphere', material: 'gold', parameters: { center: [0.3, 0.2, 0], radius: 0.1 } },
        ].map((obj, i) => ({ ...obj, name: 'leaf' + i, transform }));
        const renderer = new Compiler().compile({ ...scene, objects }, strategies[0]);
        const shader = renderer.shaders.get(renderer.id + '-main')!.fragment;
        glslangCheck(shader, 'frag', renderer.id);
        expect(shader.match(/uniform vec4 u_object\d+Placement/g)).toHaveLength(2 * objects.length);
        expect(shader).toContain('intrinsic_basis(');
        expect(shader).not.toContain('placement_rigid(');
        expect(shader).toContain('ambient_geodesic(vec');
    });
});

describe('S³ placement boundaries', () => {
    it('preserves orientation when a composition lands at the antipode', () => {
        const space = AMBIENT_SPACES.spherical;
        const step = { position: [0, Math.PI / 2, 0] as Vec3 };
        const turn = quatFromAxisAngle([1, 0, 0], Math.PI / 2);
        const [obj] = flattenGroups([{ kind: 'group', transform: step, children: [
            { type: 'box', material: 'm', parameters: { halfSize: [0.1, 0.2, 0.3] },
                transform: { ...step, rotation: turn } },
        ] }], 'spherical');
        if ('kind' in obj) throw new Error('Expected a box');
        const g = similarityFromTransform(obj.transform);
        const frame = intrinsicFrame(space, g.translation, g.rotation);
        close(frame.origin, [0, 0, 0, -1]);
        close(frame.axes[0], [-1, 0, 0]);
        close(frame.axes[1], [0, 0, -1]);
        close(frame.axes[2], [0, -1, 0]);
    });

    it('rejects a mesh starting outside its hemisphere and caps live growth inside it', () => {
        const { scene, strategies } = intrinsicShapes('spherical');
        const mesh = scene.objects.find(o => 'kind' in o && o.kind === 'mesh');
        if (!mesh || !('kind' in mesh) || mesh.kind !== 'mesh') throw new Error('Expected the diamond');
        const scaled = (size: number) => ({
            ...scene, objects: [{ ...mesh, transform: { scale: { param: 'size', default: size, min: 0.1 } } }],
        });
        expect(() => new Compiler().compile(scaled(Math.PI / 2), strategies[0])).toThrow(/mesh radius below pi/);
        const { placement } = planScene(scaled(1), new DiagnosticBag()).meshes[0];
        if (!isChartPlacement(placement) || !placement.frame.live) throw new Error('Expected a live chart');
        const q = placement.frame.live.uniforms[0];
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            for (const size of [2, 3]) {
                const r = Math.atan(Math.hypot(...q.compute!({ size }) as number[]));
                expect(r).toBeLessThan(Math.PI / 2);
                expect(r).toBeGreaterThan(1.57);
            }
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});
