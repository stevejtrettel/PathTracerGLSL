import { describe, expect, it } from 'vitest';
import { foldConstants, hoistLoopInvariantPureCalls, parseGlsl, printGlsl } from '../../src/compiler/lower/index.js';

describe('unused results of overloaded GLSL functions', () => {
    const pure = 'float sampleValue(int x) { return float(x); }';
    const effects = [
        'float sampleValue(float x) { state += x; return state; }',
        'float sampleValue(float x) { return advance(x); }',
        'float sampleValue(inout float x) { x += 1.0; return x; }',
    ];

    function fold(definitions: string) {
        const program = parseGlsl(`
            float state;
            float advance(float x) { state += x; return state; }
            ${definitions}
            void main() {
                float unused = sampleValue(state);
            }
        `, 'test');
        foldConstants(program);
        return printGlsl(program).split('void main()').pop();
    }

    it.each(effects)('retains effects in either declaration order for %s', (effect) => {
        for (const definitions of [[effect, pure], [pure, effect]]) {
            expect(fold(definitions.join('\n'))).toContain('sampleValue(state)');
        }
    });

    it('can still eliminate calls when every overload is pure', () => {
        expect(fold(pure + '\nfloat sampleValue(float x) { return x; }')).not.toContain('sampleValue(state)');
    });
});

describe('loop-invariant calls', () => {
    function hoist(argument: string) {
        const program = parseGlsl(`
            float state;
            float draw() { state += 1.0; return state; }
            float square(float x) { return x * x; }
            out float result;
            void main() {
                for (int i = 0; i < 3; ++i) {
                    float value = square(${argument});
                    result += value;
                }
            }
        `, 'test');
        return hoistLoopInvariantPureCalls(program);
    }

    it('keeps stateful arguments inside the loop even when the callee is pure', () => {
        expect(hoist('draw()')).toBe(false);
    });

    it('still hoists pure calls on constant arguments', () => {
        expect(hoist('2.0')).toBe(true);
    });
});

describe('effects that survive lowering', () => {
    it('preserves a conditional discard even through a helper with an unused return value', () => {
        const program = parseGlsl(`
            uniform float x;
            float clipNegative(float n) { if (n < 0.0) discard; return n; }
            float checked(float n) { return clipNegative(n); }
            void main() { float unused = checked(x); }
        `, 'test');
        foldConstants(program);
        expect(printGlsl(program).split('void main()')[1]).toContain('checked(x)');
    });

    it.each(['lookup()', 'twice(lookup())', 'twice(state)'])('keeps %s inside the loop across a global update', (call) => {
        const program = parseGlsl(`
            float state;
            out float result;
            float readState() { return state; }
            float lookup() { return readState() * 2.0; }
            float twice(float x) { return x * 2.0; }
            void advance() { state += 1.0; }
            void main() {
                state = 1.0;
                result = 0.0;
                for (int i = 0; i < 3; ++i) {
                    float v = ${call};
                    result += v;
                    advance();
                }
            }
        `, 'test');
        expect(hoistLoopInvariantPureCalls(program)).toBe(false);
    });

    it('can still discard an unused read of mutable state', () => {
        const program = parseGlsl(`
            float state;
            float lookup() { return state * 2.0; }
            void main() { float unused = lookup(); }
        `, 'test');
        foldConstants(program);
        expect(printGlsl(program)).not.toContain('unused');
    });

    it.each([
        ['later declaration', '', 'float temp = 1.0; result += temp;'],
        ['global reference', 'uniform float temp;', 'result += temp;'],
        ['loop counter', '', ''],
    ])('avoids capturing a %s', (which, global, after) => {
        const name = which === 'loop counter' ? 'i' : 'temp';
        const program = parseGlsl(`
            ${global}
            uniform float x;
            out float result;
            float square(float a) { return a * a; }
            void main() {
                result = 0.0;
                for (int i = 0; i < 3; ++i) {
                    float ${name} = square(x);
                    result += ${name};
                }
                ${after}
            }
        `, 'test');
        expect(hoistLoopInvariantPureCalls(program)).toBe(false);
    });
});

describe('dependencies across calls in a loop', () => {
    function hoist(update: string) {
        const program = parseGlsl(`
            float wavelength;
            float seed;
            out float result;
            float lookup() { return wavelength * 2.0; }
            void increment(inout float x) { x += 1.0; }
            void stepState() { increment(${update}); }
            void main() {
                wavelength = 1.0;
                seed = 0.0;
                result = 0.0;
                for (int i = 0; i < 3; ++i) {
                    float v = lookup();
                    result += v;
                    stepState();
                }
            }
        `, 'test');
        return hoistLoopInvariantPureCalls(program);
    }

    it('retains the lookup when a nested inout call changes its input', () => {
        expect(hoist('wavelength')).toBe(false);
    });

    it('hoists the lookup when only the unrelated sampler state changes', () => {
        expect(hoist('seed')).toBe(true);
    });
});

describe('writes through output arguments', () => {
    it.each([
        ['built-in', '', 'float fractional = modf(1.5, x); result += fractional;'],
        ['user overload', 'void update(out float a, int b) { a = float(b); } void update(int a, out int b) { b = a; }', 'update(x, 2);'],
    ])('keeps a call inside the loop when a %s writes its argument', (_, helper, statement) => {
        const program = parseGlsl(`
            out float result;
            float square(float x) { return x * x; }
            ${helper}
            void main() {
                float x = 3.0;
                result = 0.0;
                for (int i = 0; i < 3; ++i) {
                    float y = square(x);
                    result += y;
                    ${statement}
                }
            }
        `, 'test');
        expect(hoistLoopInvariantPureCalls(program)).toBe(false);
    });
});
