import { describe, expect, it } from 'vitest';
import { eyeHeight, horizon, levelCamera } from '../../demos/horizon.js';
import { distance, expMap, parallelTransport, SceneGeometry, tangent } from '../../src/authoring/geometry.js';
import { planScene } from '../../src/compiler/plan/Planner.js';
import { isPrimitiveObject } from '../../src/compiler/types.js';
import { AMBIENT_SPACES, framePosition, intrinsicFrame } from '../../src/components/ambient/index.js';
import { cameraBasis } from '../../src/components/camera/basis.js';
import { similarityFromTransform } from '../../src/components/geometry/similarity.js';
import { DiagnosticBag } from '../../src/errors/core/DiagnosticBag.js';

for (const type of ['hyperbolic', 'euclidean', 'spherical'] as const) describe(type + ' horizon', () => {
    const { scene, strategies } = horizon(type);

    it('keeps the centre ray horizontal throughout the height control', () => {
        for (const height of [0.05, eyeHeight, 0.60]) {
            const { position, target } = levelCamera(type, height);
            const { forward, up } = cameraBasis(position, target, AMBIENT_SPACES[type]);
            expect(position).toEqual([0, height, 0]);
            expect(forward[1]).toBeCloseTo(0, 12);
            expect(up[1]).toBeCloseTo(1, 12);
        }
    });

    it('places ten contact points at equal intervals on one floor geodesic', () => {
        const geometry = new SceneGeometry(type);
        const contacts = scene.objects.slice(1).map(ball => {
            if (!isPrimitiveObject(ball)) throw new Error('Expected a sphere');
            expect(ball.type).toBe('sphere');
            expect(ball.parameters.radius).toBe(0.085);
            const { translation } = similarityFromTransform(ball.transform);
            expect(translation[1]).toBeCloseTo(0, 12);
            return geometry.point(translation);
        });
        expect(contacts).toHaveLength(10);
        // Check straightness locally. The full row is longer than π in S³.
        for (let i = 1; i < contacts.length; i++) {
            expect(distance(contacts[i - 1], contacts[i])).toBeCloseTo(0.4, 10);
            if (i >= 2) expect(distance(contacts[i - 2], contacts[i])).toBeCloseTo(0.8, 10);
        }
    });

    it.each(['row', 'single'] as const)('rests every ball on the plane in %s mode', mode => {
        const { scene } = horizon(type, mode);
        const { objects } = planScene(scene, new DiagnosticBag());
        expect(objects[0].type).toBe('plane');
        for (const ball of objects.slice(1, scene.objects.length)) {
            // Signed distance to y = 0 follows directly from the embedded ordinate.
            const y = (ball.parameters.center as number[])[1];
            const height = { hyperbolic: Math.asinh(y), euclidean: y, spherical: Math.asin(y) }[type];
            expect(height).toBeCloseTo(Number(ball.parameters.radius), 12);
        }
    });

    it('starts both rows normal to one baseline and carries each column up the floor normal', () => {
        const geometry = new SceneGeometry(type);
        const origin = geometry.point([0, 0, 0]);
        const markers = horizon(type, 'parallels').scene.objects.slice(1).filter(isPrimitiveObject);
        const columns = horizon(type, 'colonnade').scene.objects.slice(1).filter(isPrimitiveObject);
        expect(markers).toHaveLength(12);
        expect(columns).toHaveLength(36);
        for (const [i, marker] of markers.entries()) {
            // Reconstruct each contact with transported tangents, independently of group placement.
            const baseline = tangent(origin, [i < 6 ? -0.3 : 0.3, 0, 0]);
            const along = Math.PI / 2 - 1 + 0.4 * (i % 6);
            const forward = parallelTransport(tangent(origin, [0, 0, -along]), baseline);
            const contact = expMap(forward);
            const up = parallelTransport(parallelTransport(tangent(origin, [0, 0.54, 0]), baseline), forward);
            const foot = geometry.point(similarityFromTransform(marker.transform).translation);
            expect(distance(foot, contact)).toBeCloseTo(0, 10);
            const parts = columns.slice(3 * i, 3 * i + 3);
            expect(parts[1].material).toBe(marker.material);
            let previous = contact;
            for (const part of parts) {
                expect(part.type).toBe('cylinder');
                const { translation, rotation } = similarityFromTransform(part.transform);
                const frame = intrinsicFrame(AMBIENT_SPACES[type], translation, rotation);
                const h = Number(part.parameters.halfHeight);
                const cap = (y: number) => geometry.point(framePosition(frame, [0, y, 0]));
                expect(distance(previous, cap(-h))).toBeCloseTo(0, 10);
                previous = cap(h);
            }
            expect(distance(previous, expMap(up))).toBeCloseTo(0, 10);
        }
    });

    it('keeps the floor, lighting and camera fixed when switching arrangements', () => {
        const bare = horizon(type, 'floor');
        const single = horizon(type, 'single');
        expect(bare.scene.objects).toEqual([scene.objects[0]]);
        expect(single.scene.objects).toHaveLength(2);
        for (const other of [bare, single, horizon(type, 'parallels'), horizon(type, 'colonnade')]) {
            expect(other.scene.objects[0]).toEqual(scene.objects[0]);
            expect(other.scene.lights).toEqual(scene.lights);
            expect(other.scene.environment).toEqual(scene.environment);
            expect(other.strategies).toEqual(strategies);
        }
    });
});
