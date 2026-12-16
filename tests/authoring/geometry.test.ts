import { describe, expect, it } from 'vitest';
import { SceneGeometry, shortestSegment, tangent } from '../../src/authoring/geometry.js';
import { insertMesh } from '../../src/authoring/insertMesh.js';
import { isMeshObject, type Vec3 } from '../../src/compiler/types.js';
import { AMBIENT_SPACES, intrinsicFrame, framePosition } from '../../src/components/ambient/index.js';
import { similarityFromTransform } from '../../src/components/geometry/similarity.js';

function close(actual: Vec3, expected: Vec3) {
    actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 12));
}

for (const type of ['euclidean', 'hyperbolic', 'spherical'] as const) describe(type + ' authoring', () => {
    const geometry = new SceneGeometry(type);

    it('keeps the embedded coordinates out of scene positions', () => {
        const p = geometry.point([1, 0, 0]);
        expect(p).not.toHaveProperty('position');
        const coords = geometry.position(p);
        close(coords, [1, 0, 0]);
        coords[0] = 4;
        close(geometry.position(p), [1, 0, 0]);
    });

    it('omits identity fields and rejects a reference at another point', () => {
        const o = geometry.point([0, 0, 0]), p = geometry.point([0, 0.2, 0]);
        const y = tangent(o, [0, 1, 0]), z = tangent(o, [0, 0, 1]);
        expect(geometry.frame(y, z).transform()).toBeUndefined();
        const segment = shortestSegment(o, p);
        expect(() => geometry.frame(segment.at(segment.length), z)).toThrow(/base/);
        const frame = geometry.frame(segment.at(segment.length), segment.transport(z));
        expect(frame.transform()?.scale).toBeUndefined();
        close(frame.position([0, 0, 0]), [0, 0.2, 0]);
    });

    it('composes a rotated parent with a fitted off-axis mesh in the selected space', () => {
        const p = geometry.point([0.3, -0.1, 0.4]);
        const frame = geometry.frame(tangent(p, [1, 1, 0]), tangent(p, [0, 0, 1]));
        const offset: Vec3 = [0.2, 0.3, -0.1];
        const mesh = insertMesh({
            kind: 'mesh', name: 'model', material: 'clay',
            positions: new Float32Array([0,0,0, 4,0,0, 0,3,0]), indices: new Uint32Array([0,1,2]),
        }, offset, 0.5);
        mesh.transform = { ...mesh.transform, rotation: { axis: [0, 0, 1], angle: Math.PI / 2 } };
        const layout = geometry.layout([{
            kind: 'group', name: 'assembly', transform: frame.transform(), children: [mesh],
        }]);
        expect(layout.ambientSpace).toEqual({ type });
        const [placed] = layout.objects;
        if (!isMeshObject(placed)) throw new Error('Expected a mesh');
        expect(placed.name).toBe('assembly/model');
        expect(placed.positions).toBe(mesh.positions);
        expect(placed.indices).toBe(mesh.indices);
        expect(mesh.transform.position).toEqual(offset);
        const world = similarityFromTransform(placed.transform);
        expect(world.scale).toBeCloseTo(0.2, 14);
        close(world.translation, frame.position(offset));

        // Check a second point too. Losing the child's rotation would leave
        // its pivot in the right place but move this local +X probe.
        const ambient = AMBIENT_SPACES[type];
        const local = similarityFromTransform(mesh.transform);
        const probe: Vec3 = [0.12, 0, 0];
        const childPoint = framePosition(intrinsicFrame(ambient, offset, local.rotation), probe);
        close(framePosition(intrinsicFrame(ambient, world.translation, world.rotation), probe),
            frame.position(childPoint));
    });
});

it('rejects a point from a different scene metric before emitting plain tuples', () => {
    const g = new SceneGeometry('hyperbolic');
    const p = new SceneGeometry('euclidean').point([1, 0, 0]);
    expect(() => g.position(p)).toThrow(/euclidean.*hyperbolic/);
    expect(() => g.frame(tangent(p, [0, 1, 0]), tangent(p, [0, 0, 1]))).toThrow(/euclidean.*hyperbolic/);
});
