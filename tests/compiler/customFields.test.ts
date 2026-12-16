// Scene-local SDF fields (fable-sdf-contract §5.2) — the defineSDF door.
//
// Two layers of gate, both exercised here:
//   · DEFINITION time: name/row/symbol/bound checks throw in the scene module itself,
//     before any compile can confuse two shapes;
//   · COMPILE time: the Validator samples the definition's own TS twin against the
//     declared bound over each authored object's RESOLVED values — a clipping bound
//     is a compile error naming the object.
// The demo (demos/customFieldsScene.ts) is the standing glslang coverage: it rides
// glsl-compile.test.ts through the demo suite like every other card.

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { defineSDF, sdfModule } from '../../src/components/geometry/custom.js';
import { PRIMITIVES } from '../../src/components/geometry/index.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { customFieldsScene, customFieldsStrategy } from '../../demos/customFieldsScene.js';

const compiler = new Compiler();

/** A well-formed local field spec, cloneable per test. The field is a ball of
 *  radius `size` (twin exact), so bound honesty is trivially controllable. */
const ballSpec = (name: string, boundScale = 1.0) => ({
    name,
    params: [
        { name: 'size', kind: 'length' as const, shape: 'number' as const, required: true },
    ],
    glsl: `float ${name}_sdf(vec3 p, ${name[0].toUpperCase() + name.slice(1)} s) { return length(p) - s.size; }`,
    field: (p: number[], v: Record<string, number | number[]>) =>
        Math.hypot(p[0], p[1], p[2]) - (v.size as number),
    marchBound: { type: 'sphere', values: (v: Record<string, number | number[]>) => ({ radius: boundScale * (v.size as number) }) },
});

const sceneWith = (type: string): SceneDescription => ({
    id: `local-${type}`,
    name: `local ${type}`,
    ambientSpace: { type: 'euclidean' },
    objects: [
        { type: 'plane', name: 'ground', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'mat' },
        { type, name: 'blob', parameters: { size: 0.5 }, material: 'mat', transform: { position: [0, 1, 0] } },
    ],
    materials: { mat: { model: 'lambert', albedo: [0.5, 0.5, 0.5] } },
    lights: [{ kind: 'point', position: [0, 3, 0], emission: 5 }],
    environment: { type: 'constant', color: [0.1, 0.1, 0.1], intensity: 1 },
});

const strategy: RenderStrategy = {
    id: 'pathtracer',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'nee', russianRoulette: { startDepth: 4 }, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'agx' } },
};

describe('defineSDF — definition-time gates', () => {
    it('registers a well-formed field and returns its type name', () => {
        const type = defineSDF(ballSpec('testball'));
        expect(type).toBe('testball');
        expect(PRIMITIVES.testball?.local).toBe(true);
        expect(PRIMITIVES.testball?.provides).toEqual({ sdf: true, analytic: false });
    });

    it('reuses a declaration with the same callbacks and rejects different GLSL', () => {
        const spec = ballSpec('sharedBall');
        defineSDF(spec);
        const original = PRIMITIVES.sharedBall;
        expect(defineSDF({ ...spec, params: structuredClone(spec.params) })).toBe(spec.name);
        expect(PRIMITIVES.sharedBall).toBe(original);
        expect(() => defineSDF({ ...spec, glsl: spec.glsl + '\n// changed' })).toThrow(/glsl/i);
    });

    it('cannot replace an earlier scene’s bound with a different capture of the same function', () => {
        const spec = ballSpec('captureBall');
        defineSDF(spec);
        const { marchBound } = ballSpec(spec.name, 0.9);
        expect(() => defineSDF({ ...spec, marchBound })).toThrow(/captureBall.*marchBound/);
        expect(() => compiler.compile(sceneWith(spec.name), strategy)).not.toThrow();
    });

    it('releases only the defining module’s names on hot reload', () => {
        let dispose!: () => void;
        const register = sdfModule({ dispose: callback => { dispose = callback; } });
        const first = ballSpec('reloadBall');
        register(first);
        register(ballSpec('reloadOther'));
        expect(() => defineSDF(first)).toThrow(/another module/);
        expect(() => register(ballSpec('sphere'))).toThrow(/registry primitive/);
        dispose();
        expect(PRIMITIVES.reloadOther).toBeUndefined();
        expect(PRIMITIVES.sphere).toBeDefined();
        expect(() => register(first)).toThrow(/disposed/);
        const replacement = ballSpec('reloadBall');
        defineSDF(replacement);
        dispose();
        expect(PRIMITIVES.reloadBall.fieldTwin).toBe(replacement.field);
    });

    it('checks the entire field contract on every registration', () => {
        const spec = ballSpec('contractBall');
        defineSDF(spec);
        expect(() => defineSDF({ ...spec, field: undefined })).toThrow(/field/);
        expect(() => defineSDF({ ...spec, refine: 3 })).toThrow(/refine/);
        expect(() => defineSDF({ ...spec, stepBudget: 8 })).toThrow(/stepBudget/);
        expect(() => defineSDF({ ...spec, uvChart: true })).toThrow(/uvChart/);
        expect(() => defineSDF({ ...spec, marchBound: 'unbounded' })).toThrow(/marchBound/);
        expect(() => defineSDF({ ...spec, marchBound: { ...spec.marchBound, type: 'disk' } })).toThrow(/bounding primitive/);
        const params = [{ ...spec.params[0], constraint: { kind: 'positive' as const } }];
        expect(() => defineSDF({ ...spec, params })).toThrow(/params/);
    });

    it('keeps a snapshot of the rows and the bound even when the author edits the spec', () => {
        const spec = ballSpec('snapshotBall');
        defineSDF(spec);
        spec.params[0].name = 'other';
        spec.marchBound.values = () => ({ radius: 0.01 });
        expect(() => compiler.compile(sceneWith(spec.name), strategy)).not.toThrow();
    });

    it('rejects duplicate rows and invalid numerical march controls at definition time', () => {
        const spec = ballSpec('badMarch');
        expect(() => defineSDF({ ...spec, params: [...spec.params, ...spec.params] })).toThrow(/duplicate.*size/i);
        for (const stepBudget of [0, 1.5, Infinity]) expect(() => defineSDF({ ...spec, stepBudget })).toThrow(/stepBudget/);
        for (const refine of [0, NaN, Infinity]) expect(() => defineSDF({ ...spec, refine })).toThrow(/refine/);
        expect(PRIMITIVES.badMarch).toBeUndefined();
    });

    it('rejects a registry-colliding name', () => {
        expect(() => defineSDF(ballSpec('sphere'))).toThrow(/registry primitive/);
    });

    it('rejects a point row — scene-local fields are canonical', () => {
        const spec = ballSpec('centered');
        spec.params.unshift({ name: 'center', kind: 'point' as never, shape: 'vec3' as never, required: false, default: [0, 0, 0] } as never);
        expect(() => defineSDF(spec)).toThrow(/CANONICAL/);
    });

    it('rejects zero rows, required-with-default, bad names', () => {
        expect(() => defineSDF({ ...ballSpec('norows'), params: [] })).toThrow(/at least one parameter row/);
        const dbl = ballSpec('dblrow');
        dbl.params[0] = { ...dbl.params[0], required: true, default: 1 } as never;
        expect(() => defineSDF(dbl)).toThrow(/required XOR/);
        expect(() => defineSDF(ballSpec('Bad_Name' as string))).toThrow(/identifier/);
    });

    it('rejects glsl without the field signature, or with hand-written march/normal', () => {
        expect(() => defineSDF({ ...ballSpec('nosig'), glsl: 'float wrong(vec3 p) { return 0.0; }' }))
            .toThrow(/must define float nosig_sdf/);
        const withMarch = ballSpec('marched');
        withMarch.glsl += `\nbool marched_sdf_intersect(Ray r, Marched s, float a, float b, out float t) { return false; }`;
        expect(() => defineSDF(withMarch)).toThrow(/GENERATED/);
    });

    it('rejects an unregistered or non-bounding marchBound type', () => {
        const spec = ballSpec('badbound');
        spec.marchBound = { type: 'quad', values: (v: Record<string, number | number[]>) => v } as never;
        expect(() => defineSDF(spec)).toThrow(/bounding primitive/);
    });
});

describe('defineSDF — the twin is optional (owner-decided: omit = bound TRUSTED)', () => {
    it('a twin-less definition registers and compiles; the bound gate is skipped', () => {
        const spec = ballSpec('trusting', 0.9);   // a bound that WOULD clip — but no twin, no check
        delete (spec as { field?: unknown }).field;
        defineSDF(spec as never);
        expect(PRIMITIVES.trusting?.fieldTwin).toBeUndefined();
        expect(() => compiler.compile(sceneWith('trusting'), strategy)).not.toThrow();
    });
});

describe('defineSDF — compile-time gates (the Validator samples the twin)', () => {
    it('an honest bound compiles clean, end to end', () => {
        defineSDF(ballSpec('honest'));
        const result = compiler.compile(sceneWith('honest'), strategy);
        expect(result.shaders.size).toBeGreaterThan(0);
    });

    it('a bound shrunk 10% is a COMPILE ERROR naming the clip', () => {
        defineSDF(ballSpec('clipped', 0.9));
        expect(() => compiler.compile(sceneWith('clipped'), strategy)).toThrow(/CLIPS the field/);
    });

    it('an OVERESTIMATING field is a COMPILE ERROR (the conservativeness law)', () => {
        // 2× the true distance — exactly the class that marched through the tangle's
        // walls (fable-sdf-contract §4). The bound is honest; only the SLOPE lies.
        const spec = ballSpec('liar', 1.0);
        spec.glsl = `float liar_sdf(vec3 p, Liar s) { return 2.0 * (length(p) - s.size); }`;
        spec.field = (p, v) => 2.0 * (Math.hypot(p[0], p[1], p[2]) - (v.size as number));
        expect(() => defineSDF(spec)).not.toThrow();   // definition-time can't know — the gate is per-values
        expect(() => compiler.compile(sceneWith('liar'), strategy)).toThrow(/OVERESTIMATES distance/);
    });

    it('the demo scene compiles (gyroid + tangle through the whole pipeline)', () => {
        const result = compiler.compile(customFieldsScene, customFieldsStrategy);
        expect(result.shaders.size).toBeGreaterThan(0);
    });
});
