import { describe, expect, it } from 'vitest';
import { AMBIENT_SPACES, intrinsicFrame } from '../../src/components/ambient/index.js';
import { IDENTITY_QUAT, quatFromAxisAngle } from '../../src/components/geometry/similarity.js';
import { Compiler } from '../../src/compiler/index.js';
import { planScene } from '../../src/compiler/plan/Planner.js';
import { isChartPlacement } from '../../src/compiler/plan/types.js';
import type { Vec3 } from '../../src/compiler/types.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';
import { galleryMesh, meshGallery } from '../../demos/meshGallery.js';
import { glslangCheck } from '../helpers/glslangCheck.js';

function close(actual: number[], expected: number[]) {
    expect(actual).toHaveLength(expected.length);
    actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 12));
}

describe('intrinsic mesh placement', () => {
    const position: Vec3 = [0.4, -0.6, 0.3];
    const rotation = quatFromAxisAngle([0, 1, 0], Math.PI / 2);
    const rotated = [[0, 0, -1], [0, 1, 0], [1, 0, 0]];

    it('preserves local rotation in Cartesian and boost frames', () => {
        for (const space of [AMBIENT_SPACES.euclidean, AMBIENT_SPACES.hyperbolic]) {
            const frame = intrinsicFrame(space, position, rotation);
            frame.axes.forEach((axis, i) => close(axis, rotated[i]));
        }
    });

    it('matches the independent rotation in the radial 4D plane after a local turn', () => {
        const { axes, origin } = intrinsicFrame(AMBIENT_SPACES.spherical, position, rotation);
        if (origin.length !== 4) throw new Error('Expected an embedded S³ point');
        const [x, y, z, w] = origin;
        const r = Math.hypot(...position);
        const u = position.map(v => v / r);
        axes.forEach(([a, b, c], i) => {
            // Lift the left-frame coefficients by quaternion multiplication.
            const lifted = [w*a + y*c - z*b, w*b + z*a - x*c, w*c + x*b - y*a, -x*a - y*b - z*c];
            const v = rotated[i];
            const along = v.reduce((sum, n, j) => sum + n*u[j], 0);
            close(lifted, [...v.map((n, j) => n + (Math.cos(r)-1)*along*u[j]), -Math.sin(r)*along]);
        });
    });

    it('retains the radial path at the antipode and the quarter-turn sign', () => {
        const frame = (v: Vec3) => intrinsicFrame(AMBIENT_SPACES.spherical, v, IDENTITY_QUAT);
        close(frame([Math.PI/2, 0, 0]).axes[1], [0, 0, -1]);
        const x = frame([Math.PI, 0, 0]), y = frame([0, Math.PI, 0]);
        close(x.origin, y.origin);
        close(x.axes[1], [0, -1, 0]);
        close(y.axes[1], [0, 1, 0]);
    });

    const mesh = galleryMesh('v 0 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3');
    for (const type of ['hyperbolic', 'spherical'] as const) {
        it(type + ' separates the planned frame from insertion scale and compiles both queries', () => {
            const gallery = (r: number) => meshGallery(mesh, r, { position, rotation })(type);
            const plan = (r: number) => {
                const p = planScene(gallery(r).scene, new DiagnosticBag()).meshes[0].placement;
                if (!isChartPlacement(p)) throw new Error('Expected a chart placement');
                return p;
            };
            const a = plan(0.2), b = plan(0.6);
            expect(a.frame).toEqual(b.frame);
            const distance = type === 'spherical' ? Math.atan : Math.atanh;
            const extent = 1 / Number(mesh.transform!.scale);
            expect(distance(a.scale * extent)).toBeCloseTo(0.2);
            expect(distance(b.scale * extent)).toBeCloseTo(0.6);
            if (type === 'spherical') expect(b.radius).toBeCloseTo(Math.tan(0.6));
            const { scene, strategies } = gallery(0.2);
            const renderer = new Compiler().compile(scene, strategies[0]);
            const shader = renderer.shaders.get(renderer.id + '-main')!.fragment;
            glslangCheck(shader, 'frag', renderer.id);
            const maps = shader.match(/vec3 localD = mat3\([^;]+;/g);
            expect(maps).toHaveLength(2);
            expect(maps![0]).toEqual(maps![1]);
            expect(shader).not.toContain('placement_rigid(');
        });
    }
});
