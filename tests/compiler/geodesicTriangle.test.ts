import { describe, expect, it } from 'vitest';
import { geodesicTriangle } from '../../demos/geodesicTriangle.js';
import { Compiler } from '../../src/compiler/index.js';
import { isPrimitiveObject, type PrimitiveObject } from '../../src/compiler/types.js';
import { AMBIENT_SPACES, framePoint, intrinsicFrame } from '../../src/components/ambient/index.js';
import { similarityFromTransform } from '../../src/components/geometry/similarity.js';

function close(actual: number[], expected: number[]) {
    expect(actual).toHaveLength(expected.length);
    actual.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 12));
}

for (const type of ['hyperbolic', 'euclidean', 'spherical'] as const) describe(type + ' triangle', () => {
    const { scene, strategies, closingLength } = geodesicTriangle(type);
    const space = AMBIENT_SPACES[type];
    function leaf(name: string) {
        const obj = scene.objects.find(o => o.name === 'triangle/' + name);
        if (!obj || !isPrimitiveObject(obj)) throw new Error('Missing leaf ' + name);
        return obj;
    }
    function pose(name: string) {
        const { translation, rotation, scale } = similarityFromTransform(leaf(name).transform);
        expect(scale).toBe(1);
        return intrinsicFrame(space, translation, rotation);
    }

    it('keeps transported normals based at the exact vertices as the leg length changes', () => {
        for (let i = 20; i <= 100; i++) {
            const leg = i / 100;
            const result = geodesicTriangle(type, leg);
            const expected = {
                hyperbolic: Math.acosh(Math.cosh(leg) ** 2),
                euclidean: Math.hypot(leg, leg),
                spherical: Math.acos(Math.cos(leg) ** 2),
            }[type];
            expect(result.closingLength).toBeCloseTo(expected, 12);
            expect(result.scene.objects.map(o => o.name)).toEqual(scene.objects.map(o => o.name));
        }
    });

    it('matches the right triangle law and joins both caps after group placement', () => {
        const leg = 0.55;
        const expected = {
            hyperbolic: Math.acosh(Math.cosh(leg) ** 2),
            euclidean: Math.hypot(leg, leg),
            spherical: Math.acos(Math.cos(leg) ** 2),
        }[type];
        expect(closingLength).toBeCloseTo(expected, 13);
        for (const edge of ['OA', 'AB', 'BO']) {
            const name = edge + '/rod';
            const h = Number(leaf(name).parameters.halfHeight);
            expect(2*h).toBeCloseTo(edge === 'AB' ? expected : leg, 13);
            const rod = pose(name);
            for (const i of [0, 1]) {
                const p: [number, number, number] = [0, i === 0 ? -h : h, 0];
                close(framePoint(rod, space.embedPoint?.(p) ?? p), pose(edge[i]).origin);
            }
        }
    });

    it('places the marker on the outward bisector with the correct roll', () => {
        // Central projection makes the hypotenuse straight. Its midpoint
        // has chart radius chart(leg)/√2 before the diagonal recentering.
        const r = {
            hyperbolic: Math.atanh(Math.tanh(0.55) / Math.SQRT2),
            euclidean: 0.55 / Math.SQRT2,
            spherical: Math.atan(Math.tan(0.55) / Math.SQRT2),
        }[type];
        const x = (r + 0.034) / Math.SQRT2 - 0.275;
        close(similarityFromTransform(leaf('AB/marker').transform).translation, [x, x, 0]);
    });

    it('emits the same program as a literal rod with the same resolved pose', () => {
        const rod = leaf('AB/rod');
        const literal: PrimitiveObject = {
            name: 'triangle/AB/rod', type: 'cylinder', material: 'gold',
            parameters: { radius: 0.025, halfHeight: closingLength / 2 },
            transform: { position: rod.transform?.position, rotation: rod.transform?.rotation },
        };
        const compiler = new Compiler();
        for (const strategy of strategies) {
            const compile = (object: PrimitiveObject) => compiler.compile({
                ...scene, objects: scene.objects.map(o => o === rod ? object : o),
            }, strategy);
            const actual = compile(rod), reference = compile(literal);
            expect(actual.shaders).toEqual(reference.shaders);
            expect(actual.pipeline).toEqual(reference.pipeline);
            const bindings = (r: typeof actual) => r.uniforms.map(({ uniform, parameters, type }) => ({ uniform, parameters, type }));
            expect(bindings(actual)).toEqual(bindings(reference));
            expect(actual.shaders.get(actual.id + '-main')!.fragment).not.toMatch(/intrinsic_basis|u_object\d+Placement/);
        }
    });
});
