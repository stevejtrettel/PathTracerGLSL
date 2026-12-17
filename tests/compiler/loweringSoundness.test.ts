import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import {
    eliminateRedundantHitNg,
    foldConstants,
    hoistLoopInvariantPureCalls,
    inlineTransportSeams,
    inlineTrivialWrappers,
    lazyEuclideanFrame,
    lowerShaderBlocks,
    narrowStructs,
    parseGlsl,
    printGlsl,
    propagateConstantStructFields,
    treeShake,
    unboxSingleFieldStructs,
} from '../../src/compiler/lower/index.js';
import { buildTypeEnv, fnInitScope, inferExprType } from '../../src/compiler/lower/analysis.js';
import { minimalScene, minimalStrategy } from '../witnesses/scenes/minimalScene.js';
import { witnessSuite } from '../witnesses/index.js';
import type { RenderStrategy, SceneDescription } from '../../src/compiler/types.js';

const compiler = new Compiler();

function compileMain(scene: SceneDescription, strategy: RenderStrategy): string {
    const renderer = compiler.compile(scene, strategy);
    return [...renderer.shaders.values()].find((s) => s.fragment.includes('transport_trace'))!.fragment;
}

describe('plan-driven surface cosine in light_sample_direct', () => {
    it('keeps abs(dot(...)) for rough_dielectric even without light BVH', () => {
        const scene: SceneDescription = {
            ...structuredClone(minimalScene),
            materials: {
                ground: { model: 'lambert', albedo: [0.6, 0.6, 0.6] },
                sphere: { model: 'rough_dielectric', ior: 1.5, roughness: 0.2 },
            },
        };
        const strategy: RenderStrategy = {
            ...structuredClone(minimalStrategy),
            estimator: { ...minimalStrategy.estimator, lightSelection: 'power' },
        };
        const frag = compileMain(scene, strategy);
        expect(frag).not.toContain('light_surface_cos(');
        expect(frag).toContain('float cos_i = abs(dot(ls.wi, hit.n));');
    });

    it('keeps abs(dot(...)) when smooth mesh normals are present, and strips abs on flat one-sided scenes', () => {
        const flat = witnessSuite['cornell-area'];
        const flatFrag = compileMain(flat.scene, flat.strategies[0]);
        expect(flatFrag).toContain('float cos_i = dot(ls.wi, hit.n);');

        const smooth = witnessSuite['mesh-light-smooth'];
        const smoothFrag = compileMain(smooth.scene, smooth.strategies[0]);
        expect(smoothFrag).toContain('float cos_i = abs(dot(ls.wi, hit.n));');
    });
});

describe('parser and static analysis soundness', () => {
    it('classifies hex integer literals with e/f digits as int/uint rather than float', () => {
        const prog = parseGlsl('void main() { int a = 0x1e; int b = 0x7fffffff; uint c = 0xdeadbeefu; float d = 1e-3; }', 'test');
        const mainFn = prog.items[0];
        expect(mainFn.kind).toBe('fn_def');
        if (mainFn.kind !== 'fn_def') return;
        const kinds = mainFn.body.map((s) => (s.kind === 'var_stmt' && s.declarators[0].init?.kind === 'literal' ? s.declarators[0].init.litKind : null));
        expect(kinds).toEqual(['int', 'int', 'uint', 'float']);
    });

    it('preserves method call receivers and keeps receiver locals alive across dead-var pruning', () => {
        const prog = parseGlsl(`
            struct Box { float a[4]; };
            out int res;
            void main() {
                Box b;
                b.a[0] = 1.0;
                float arr[3];
                arr[0] = 2.0;
                res = b.a.length() + arr.length();
            }
        `, 'test');
        foldConstants(prog);
        const printed = printGlsl(prog);
        expect(printed).toContain('b.a.length()');
        expect(printed).toContain('arr.length()');
        expect(printed).toContain('float arr[3];');
    });

    it('keeps ordering comparisons NaN-safe when negating conditions in foldConstants', () => {
        const prog = parseGlsl(`
            uniform float x;
            out float y;
            void main() {
                if (x > 0.0) {} else { y = 1.0; }
            }
        `, 'test');
        foldConstants(prog);
        const printed = printGlsl(prog);
        expect(printed).toContain('if (!(x > 0.0))');
        expect(printed).not.toContain('x <= 0.0');
    });

    it('infers mat*vec, array indexing, and usampler2D texelFetch types accurately', () => {
        const prog = parseGlsl(`
            uniform usampler2D u_idx;
            void main() {
                mat3x4 m;
                vec3 v;
                vec3 pts[4];
                vec4 a = m * v;
                vec3 b = pts[0];
                uvec4 c = texelFetch(u_idx, ivec2(0), 0);
            }
        `, 'test');
        const env = buildTypeEnv(prog);
        const mainFn = prog.items.find((i) => i.kind === 'fn_def')!;
        if (mainFn.kind !== 'fn_def') return;
        const scopes = [fnInitScope(mainFn, env)];
        const inferred: Array<string | null> = [];
        for (const s of mainFn.body) {
            if (s.kind !== 'var_stmt') continue;
            const init = s.declarators[0].init;
            if (init) inferred.push(inferExprType(init, scopes, env));
            scopes[0].set(s.declarators[0].name, s.declarators[0].arraySize ? `${s.type}[]` : s.type);
        }
        expect(inferred).toEqual(['vec4', 'vec3', 'uvec4']);
    });
});

describe('frames.ts soundness', () => {
    it('retains normalize(n) in ambient_frame when another call passes an unnormalized direction', () => {
        const prog = parseGlsl(`
            struct Frame { vec3 p; vec3 t; vec3 b; vec3 n; };
            struct Hit { vec3 p; Frame frame; };
            Frame ambient_frame(vec3 p, vec3 n) {
                vec3 nn = normalize(n);
                return Frame(p, vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), nn);
            }
            Frame helper(vec3 p, vec3 rawDir) {
                return ambient_frame(p, rawDir);
            }
            out vec3 col;
            void main() {
                Hit h;
                h.p = vec3(0.0);
                h.frame = ambient_frame(h.p, vec3(0.0, 1.0, 0.0));
                col = h.frame.n + helper(h.p, vec3(2.0, 3.0, 4.0)).n;
            }
        `, 'test');
        expect(lazyEuclideanFrame(prog)).toBe(true);
        expect(printGlsl(prog)).toContain('normalize(n)');
    });

    it('rejects lazyEuclideanFrame on nested Hit.frame.t writes and eliminateRedundantHitNg on Hit.n.x writes', () => {
        const frameWrite = parseGlsl(`
            struct Frame { vec3 p; vec3 t; vec3 b; vec3 n; };
            struct Hit { vec3 p; Frame frame; };
            Frame ambient_frame(vec3 p, vec3 n) { return Frame(p, vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), normalize(n)); }
            void main() {
                Hit h;
                h.frame = ambient_frame(h.p, vec3(0.0, 1.0, 0.0));
                h.frame.t = vec3(0.0, 0.0, 1.0);
            }
        `, 'test');
        expect(lazyEuclideanFrame(frameWrite)).toBe(false);

        const ngWrite = parseGlsl(`
            struct Hit { vec3 n; vec3 ng; };
            void main() {
                Hit h;
                h.n = vec3(0.0, 1.0, 0.0);
                h.ng = h.n;
                h.n.x = 0.5;
            }
        `, 'test');
        expect(eliminateRedundantHitNg(ngWrite)).toBe(false);
    });

    it('does not hoist _frame across an out-param mutation of a Hit parameter', () => {
        const prog = parseGlsl(`
            struct Frame { vec3 p; vec3 t; vec3 b; vec3 n; };
            struct Hit { vec3 p; Frame frame; };
            Frame ambient_frame(vec3 p, vec3 n) { return Frame(p, vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), normalize(n)); }
            void resetHit(out Hit h) { h.p = vec3(1.0); h.frame = ambient_frame(h.p, vec3(0.0, 0.0, 1.0)); }
            vec3 useFrame(Frame f) { return f.t; }
            vec3 evalPair(Hit h) {
                vec3 a = useFrame(h.frame);
                resetHit(h);
                vec3 b = useFrame(h.frame);
                return a + b;
            }
            out vec3 col;
            void main() {
                Hit h;
                h.p = vec3(0.0);
                h.frame = ambient_frame(h.p, vec3(0.0, 1.0, 0.0));
                col = evalPair(h);
            }
        `, 'test');
        expect(lazyEuclideanFrame(prog)).toBe(true);
        const evalBody = printGlsl(prog).split('vec3 evalPair(')[1].split('void main()')[0];
        expect(evalBody).not.toContain('Frame _frame');
    });
});

describe('inline.ts and treeShake soundness', () => {
    it('prevents caller-local capture and impure callee-body reordering in inlineTrivialWrappers', () => {
        const shadowProg = parseGlsl(`
            uniform float g;
            float lighting_pdf(float x) { return x + g; }
            out float res;
            void main() {
                float g = 10.0;
                res = lighting_pdf(g);
            }
        `, 'test');
        expect(inlineTrivialWrappers(shadowProg)).toBe(false);

        const orderProg = parseGlsl(`
            float st;
            float draw() { st += 1.0; return st; }
            float lighting_pdf(float x) { return draw() * 2.0 + x; }
            out float res;
            void main() {
                res = lighting_pdf(draw());
            }
        `, 'test');
        expect(inlineTrivialWrappers(orderProg)).toBe(false);
    });

    it('rejects unsafe inlineTransportSeams cases (nested return, local collision, aliasing, initialized path_state_init)', () => {
        const nestedRet = parseGlsl(`
            struct PathState { float x; };
            void kernel_score_miss(inout PathState s) {
                if (s.x > 0.0) { return; }
                s.x = 1.0;
            }
            void main() {
                PathState s;
                s.x = 0.0;
                kernel_score_miss(s);
            }
        `, 'test');
        expect(inlineTransportSeams(nestedRet)).toBe(false);

        const collision = parseGlsl(`
            struct PathState { float x; };
            void kernel_score_emitter_hit(inout PathState s, float v) {
                float emit = v;
                if (emit <= 0.0) return;
                s.x += emit;
            }
            void main() {
                PathState s;
                float emit = 5.0;
                kernel_score_emitter_hit(s, emit);
            }
        `, 'test');
        expect(inlineTransportSeams(collision)).toBe(false);

        const initDrop = parseGlsl(`
            struct PathState { float x; };
            PathState path_state_init(float v) {
                PathState s = PathState(v);
                s.x += 1.0;
                return s;
            }
            void main() {
                PathState s = path_state_init(2.0);
            }
        `, 'test');
        expect(inlineTransportSeams(initDrop)).toBe(false);
    });

    it('keeps forward declarations for all distinct overloads in treeShake', () => {
        const prog = parseGlsl(`
            float f(float x);
            float f(vec2 x);
            out float res;
            void main() { res = f(1.0) + f(vec2(1.0)); }
            float f(float x) { return x; }
            float f(vec2 x) { return x.x; }
        `, 'test');
        treeShake(prog);
        const printed = printGlsl(prog);
        expect(printed).toContain('float f(float x);');
        expect(printed).toContain('float f(vec2 x);');
    });
});

describe('structs.ts and fold.ts soundness', () => {
    it('keeps impure LHS dead-field writes, for-loop writes, and struct-array constructors intact in narrowStructs', () => {
        const prog = parseGlsl(`
            struct Pair { float live; float dead; };
            int idx;
            int bump() { idx += 1; return idx; }
            out float res;
            void main() {
                Pair arr[2] = Pair[2](Pair(1.0, 2.0), Pair(3.0, 4.0));
                arr[bump()].dead = 5.0;
                res = arr[0].live;
            }
        `, 'test');
        narrowStructs(prog);
        const printed = printGlsl(prog);
        expect(printed).toContain('arr[bump()].dead = 5.0;');
        expect(printed).toContain('Pair[2](Pair(1.0, 2.0), Pair(3.0, 4.0))');
    });

    it('does not unbox a single-field struct returned by an overloaded function', () => {
        const prog = parseGlsl(`
            struct Wrap { float v; };
            Wrap make(float x) { return Wrap(x); }
            Wrap make(int x) { return Wrap(float(x)); }
            out float res;
            void main() { res = make(1.0).v + make(2).v; }
        `, 'test');
        expect(unboxSingleFieldStructs(prog)).toBe(false);
    });

    it('marks nested uniform struct bool fields varying and respects parenthesized LHS in propagateConstantStructFields', () => {
        const nested = parseGlsl(`
            struct Inner { bool flag; };
            struct Outer { Inner inner; };
            uniform Outer u_o;
            out float res;
            void main() {
                Inner local = Inner(true);
                res = (u_o.inner.flag && local.flag) ? 1.0 : 0.0;
            }
        `, 'test');
        expect(propagateConstantStructFields(nested)).toBe(false);

        const parenLhs = parseGlsl(`
            struct Flagged { bool flag; };
            out float res;
            void main() {
                Flagged f = Flagged(true);
                (f.flag) = false;
                res = f.flag ? 1.0 : 0.0;
            }
        `, 'test');
        expect(propagateConstantStructFields(parenLhs)).toBe(false);
    });

    it('does not reorder impure field assignments in struct-builder collapse or rewrite random2().x', () => {
        const builder = parseGlsl(`
            struct Pair { float a; float b; };
            float st;
            float draw() { st += 1.0; return st; }
            Pair makePair() {
                Pair p;
                p.b = draw();
                p.a = draw();
                return p;
            }
            out float res;
            void main() { Pair p = makePair(); res = p.a - p.b; }
        `, 'test');
        foldConstants(builder);
        const printed = printGlsl(builder);
        expect(printed).toContain('p.b = draw();');
        expect(printed).toContain('p.a = draw();');

        const rng = parseGlsl(`
            vec2 random2() { return vec2(0.1, 0.2); }
            out float res;
            void main() { res = random2().x; }
        `, 'test');
        foldConstants(rng);
        expect(printGlsl(rng)).toContain('random2().x');
    });

    it('does not hoist pure calls out of 0-trip or input-guarded loops', () => {
        const zeroTrip = parseGlsl(`
            uniform int n;
            out float res;
            float lookup(int k) { return float(k); }
            void main() {
                res = 0.0;
                for (int i = 0; i < n; i++) {
                    float v = lookup(n - 1);
                    res += v;
                }
            }
        `, 'test');
        expect(hoistLoopInvariantPureCalls(zeroTrip)).toBe(false);

        const guarded = parseGlsl(`
            uniform int idx;
            out float res;
            float lookup(int k) { return float(k); }
            void main() {
                res = 0.0;
                for (int i = 0; i < 4; i++) {
                    if (idx < 0) break;
                    float v = lookup(idx);
                    res += v;
                }
            }
        `, 'test');
        expect(hoistLoopInvariantPureCalls(guarded)).toBe(false);
    });

    it('reports convergence and collects all sampler uniform types from the AST', () => {
        const res = lowerShaderBlocks([
            {
                origin: 'generated:header',
                source: '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;',
            },
            {
                origin: 'generated:uniforms',
                source: 'uniform sampler2D u_a;\nuniform highp usampler2D u_b;\nuniform isampler2D u_c;\nout vec4 fragColor;',
            },
            {
                origin: 'generated:main',
                source: 'void main() { fragColor = texelFetch(u_a, ivec2(0), 0) + vec4(texelFetch(u_b, ivec2(0), 0)) + vec4(texelFetch(u_c, ivec2(0), 0)); }',
            },
        ], new Set(['u_a', 'u_b', 'u_c']));
        expect(res.converged).toBe(true);
        expect(res.samplers).toEqual(['u_a', 'u_b', 'u_c']);
    });
});
