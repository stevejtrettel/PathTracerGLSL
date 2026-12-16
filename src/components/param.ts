// components/param.ts — the live-parameter spelling `{ param, default, min?, max? }`, shared by
// every authored value that can be bound to a slider.

import type { Value, ValueParam } from '../compiler/types.js';

type Inputs = Record<string, unknown>;

/** Plain declaration data only. Lists are ordered, record keys are named,
 * and a callback matches only itself, including its captured environment. */
export function sameDeclaration(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (!Object.hasOwn(a, i) || !Object.hasOwn(b, i) || !sameDeclaration(a[i], b[i])) return false;
        }
        return true;
    }
    if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k)
        && sameDeclaration((a as Inputs)[k], (b as Inputs)[k]));
}

export type UniformComputation = ((inputs: Inputs) => number | number[]) & {
    /** The operation is used only for identity. Its argument types stay inside the closure. */
    readonly calculation?: { readonly operation: object; readonly args: readonly unknown[] };
};

/** Bind a pure calculation to plain, validated scene values. Readers can share
 * the operation only if they also supply the same arguments. The full argument
 * tuple matters even when a GLSL name contains a short hash of the value. */
export function sharedCalculation<A extends unknown[]>(
    operation: (inputs: Inputs, ...args: A) => number | number[], ...args: A
): UniformComputation {
    const compute = (inputs: Inputs) => operation(inputs, ...args);
    return Object.assign(compute, { calculation: { operation, args } });
}

export function sameComputation(a?: UniformComputation, b?: UniformComputation): boolean {
    return a === b || (a?.calculation !== undefined && b?.calculation !== undefined
        && a.calculation.operation === b.calculation.operation
        && sameDeclaration(a.calculation.args, b.calculation.args));
}

export function isValueParam<T>(v: Value<T>): v is ValueParam<T> {
    return typeof v === 'object' && v !== null && !Array.isArray(v) && 'param' in v;
}

/** The keys a slider may have. */
export const SLIDER_KEYS = ['param', 'default', 'min', 'max'] as const;

/** "an unknown key 'x' (its keys: a, b)" when `value` has a key outside `keys`, else null. One
 *  wording for every authored value whose form fixes its keys: a slider, a formula, a named
 *  spectrum kind. */
export function unknownKeysProblem(value: object, keys: readonly string[]): string | null {
    const unknown = Object.keys(value).filter((k) => !keys.includes(k));
    if (unknown.length === 0) return null;
    return `${unknown.length === 1 ? 'an unknown key' : 'unknown keys'} ${unknown.map((k) => `'${k}'`).join(', ')} (its keys: ${keys.join(', ')})`;
}

/** What is wrong with a slider's structure, whatever the shape and domain of its value: the
 *  parameter path must be a non-empty string, a default must be given, and finite bounds must be
 *  ordered. Its keys are checked separately (`unknownKeysProblem` with `SLIDER_KEYS`), and so is
 *  its default against its bounds, once the default's shape is known. */
export function valueParamProblems(v: { param?: unknown; default?: unknown; min?: unknown; max?: unknown }): string[] {
    const problems: string[] = [];
    if (typeof v.param !== 'string' || v.param.trim() === '') problems.push('parameter path must be a non-empty string');
    // No default means no value until something sets the parameter: the uniform keeps GL's 0
    // (an ior of 0, a black albedo) with no diagnostic anywhere.
    if (v.default === undefined) problems.push(`{param: '${String(v.param)}'} needs a default — the value the render starts with`);
    const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
    if (finite(v.min) && finite(v.max) && v.min > v.max) problems.push('parameter min must be <= max');
    return problems;
}
