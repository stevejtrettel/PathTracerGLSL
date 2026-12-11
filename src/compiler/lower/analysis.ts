// compiler/lower/analysis.ts
// Shared AST analysis utilities for GLSL ES 3.00 lowering:
//   - Expression/statement cloning & structural equality
//   - Identifier, call, write, and out-parameter collectors
//   - Pure-function & droppable-expression analysis
//   - Lightweight static TypeEnv for expression type inference

import type { Expr, FnDefNode, GlslProgram, Stmt, StructDeclNode, TopLevel } from './ast.js';

// Builtin GLSL ES 3.00 functions and constructors with no side effects.
export const PURE_BUILTINS = new Set([
    'bool', 'int', 'uint', 'float',
    'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4', 'uvec2', 'uvec3', 'uvec4', 'bvec2', 'bvec3', 'bvec4',
    'mat2', 'mat3', 'mat4', 'mat2x2', 'mat2x3', 'mat2x4', 'mat3x2', 'mat3x3', 'mat3x4', 'mat4x2', 'mat4x3', 'mat4x4',
    'Spectrum', 'Radiance', 'Point', 'Direction',
    'abs', 'sign', 'floor', 'trunc', 'round', 'roundEven', 'ceil', 'fract', 'mod',
    'min', 'max', 'clamp', 'mix', 'step', 'smoothstep', 'isnan', 'isinf',
    'length', 'distance', 'dot', 'cross', 'normalize', 'faceforward', 'reflect', 'refract',
    'sqrt', 'inversesqrt', 'pow', 'exp', 'exp2', 'log', 'log2',
    'radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
    'all', 'any', 'not', 'lessThan', 'lessThanEqual', 'greaterThan', 'greaterThanEqual', 'equal', 'notEqual',
    'matrixCompMult', 'outerProduct', 'transpose', 'determinant', 'inverse',
    'floatBitsToInt', 'floatBitsToUint', 'intBitsToFloat', 'uintBitsToFloat',
    'texelFetch', 'texture', 'textureSize', 'textureLod',
]);

// ============================================================================
// AST Traversal & Purity Helpers
// ============================================================================

export function cloneExpr(e: Expr): Expr {
    switch (e.kind) {
        case 'ident': return { ...e };
        case 'literal': return { ...e };
        case 'paren': return { kind: 'paren', expr: cloneExpr(e.expr) };
        case 'unary': return { ...e, operand: cloneExpr(e.operand) };
        case 'binary': return { ...e, left: cloneExpr(e.left), right: cloneExpr(e.right) };
        case 'assign': return { ...e, left: cloneExpr(e.left), right: cloneExpr(e.right) };
        case 'ternary': return { kind: 'ternary', cond: cloneExpr(e.cond), then: cloneExpr(e.then), else: cloneExpr(e.else) };
        case 'call': return {
            kind: 'call',
            callee: e.callee,
            calleeArraySize: e.calleeArraySize === undefined || e.calleeArraySize === 'unsized'
                ? e.calleeArraySize
                : cloneExpr(e.calleeArraySize),
            args: e.args.map(cloneExpr),
        };
        case 'member': return { kind: 'member', object: cloneExpr(e.object), property: e.property };
        case 'index': return { kind: 'index', object: cloneExpr(e.object), index: cloneExpr(e.index) };
        case 'seq': return { kind: 'seq', exprs: e.exprs.map(cloneExpr) };
    }
}

export function isSimpleAtom(e: Expr): boolean {
    if (e.kind === 'ident' || e.kind === 'literal') return true;
    if (e.kind === 'member') return isSimpleAtom(e.object);
    if (e.kind === 'paren') return isSimpleAtom(e.expr);
    return false;
}

export function isPureExpr(e: Expr, pureFns: Set<string>, structNames: Set<string>): boolean {
    switch (e.kind) {
        case 'ident':
        case 'literal':
            return true;
        case 'paren':
            return isPureExpr(e.expr, pureFns, structNames);
        case 'unary':
            if (e.op === '++' || e.op === '--') return false;
            return isPureExpr(e.operand, pureFns, structNames);
        case 'binary':
            return isPureExpr(e.left, pureFns, structNames) && isPureExpr(e.right, pureFns, structNames);
        case 'assign':
            return false;
        case 'ternary':
            return isPureExpr(e.cond, pureFns, structNames)
                && isPureExpr(e.then, pureFns, structNames)
                && isPureExpr(e.else, pureFns, structNames);
        case 'member':
            return isPureExpr(e.object, pureFns, structNames);
        case 'index':
            return isPureExpr(e.object, pureFns, structNames) && isPureExpr(e.index, pureFns, structNames);
        case 'seq':
            return e.exprs.every((x) => isPureExpr(x, pureFns, structNames));
        case 'call':
            if (!PURE_BUILTINS.has(e.callee) && !structNames.has(e.callee) && !pureFns.has(e.callee)) {
                return false;
            }
            return e.args.every((a) => isPureExpr(a, pureFns, structNames));
    }
}

// Stateless RNG draws whose result may be safely elided when completely unused
// (advancing PRNG state by one step has no statistical effect on unbiased Monte Carlo).
const DROPPABLE_RNG_FNS = new Set(['random', 'random2']);

export function isDroppableUnusedExpr(e: Expr, pureFns: Set<string>, structNames: Set<string>): boolean {
    if (isPureExpr(e, pureFns, structNames)) return true;
    if (e.kind === 'paren') return isDroppableUnusedExpr(e.expr, pureFns, structNames);
    if (e.kind === 'call' && DROPPABLE_RNG_FNS.has(e.callee) && e.args.length === 0) return true;
    return false;
}

export function collectWrittenIdentsInExpr(e: Expr, out: Set<string>): void {
    switch (e.kind) {
        case 'assign': {
            let root = e.left;
            while (root.kind === 'member' || root.kind === 'index' || root.kind === 'paren') {
                root = root.kind === 'paren' ? root.expr : root.object;
            }
            if (root.kind === 'ident') out.add(root.name);
            collectWrittenIdentsInExpr(e.left, out);
            collectWrittenIdentsInExpr(e.right, out);
            break;
        }
        case 'unary':
            if (e.op === '++' || e.op === '--') {
                let root = e.operand;
                while (root.kind === 'member' || root.kind === 'index' || root.kind === 'paren') {
                    root = root.kind === 'paren' ? root.expr : root.object;
                }
                if (root.kind === 'ident') out.add(root.name);
            }
            collectWrittenIdentsInExpr(e.operand, out);
            break;
        case 'binary':
            collectWrittenIdentsInExpr(e.left, out);
            collectWrittenIdentsInExpr(e.right, out);
            break;
        case 'ternary':
            collectWrittenIdentsInExpr(e.cond, out);
            collectWrittenIdentsInExpr(e.then, out);
            collectWrittenIdentsInExpr(e.else, out);
            break;
        case 'call':
            for (const a of e.args) collectWrittenIdentsInExpr(a, out);
            break;
        case 'member':
            collectWrittenIdentsInExpr(e.object, out);
            break;
        case 'index':
            collectWrittenIdentsInExpr(e.object, out);
            collectWrittenIdentsInExpr(e.index, out);
            break;
        case 'paren':
            collectWrittenIdentsInExpr(e.expr, out);
            break;
        case 'seq':
            for (const x of e.exprs) collectWrittenIdentsInExpr(x, out);
            break;
        case 'ident':
        case 'literal':
            break;
    }
}

export function collectWrittenIdentsInStmt(s: Stmt, out: Set<string>): void {
    switch (s.kind) {
        case 'block': for (const x of s.stmts) collectWrittenIdentsInStmt(x, out); break;
        case 'var_stmt': for (const d of s.declarators) if (d.init) collectWrittenIdentsInExpr(d.init, out); break;
        case 'expr_stmt': if (s.expr) collectWrittenIdentsInExpr(s.expr, out); break;
        case 'if':
            collectWrittenIdentsInExpr(s.cond, out);
            collectWrittenIdentsInStmt(s.then, out);
            if (s.else) collectWrittenIdentsInStmt(s.else, out);
            break;
        case 'for':
            if (s.init) {
                if (s.init.kind === 'var_stmt') collectWrittenIdentsInStmt(s.init, out);
                else collectWrittenIdentsInExpr(s.init, out);
            }
            if (s.cond) collectWrittenIdentsInExpr(s.cond, out);
            if (s.update) collectWrittenIdentsInExpr(s.update, out);
            collectWrittenIdentsInStmt(s.body, out);
            break;
        case 'while':
        case 'do_while':
            collectWrittenIdentsInExpr(s.cond, out);
            collectWrittenIdentsInStmt(s.body, out);
            break;
        case 'switch':
            collectWrittenIdentsInExpr(s.expr, out);
            for (const c of s.cases) for (const st of c.stmts) collectWrittenIdentsInStmt(st, out);
            break;
        case 'return': if (s.value) collectWrittenIdentsInExpr(s.value, out); break;
        case 'break': case 'continue': case 'discard': break;
    }
}

export function collectCallsInExpr(e: Expr, out: Set<string>): void {
    switch (e.kind) {
        case 'call':
            out.add(e.callee);
            for (const a of e.args) collectCallsInExpr(a, out);
            break;
        case 'unary': collectCallsInExpr(e.operand, out); break;
        case 'binary': collectCallsInExpr(e.left, out); collectCallsInExpr(e.right, out); break;
        case 'assign': collectCallsInExpr(e.left, out); collectCallsInExpr(e.right, out); break;
        case 'ternary': collectCallsInExpr(e.cond, out); collectCallsInExpr(e.then, out); collectCallsInExpr(e.else, out); break;
        case 'member': collectCallsInExpr(e.object, out); break;
        case 'index': collectCallsInExpr(e.object, out); collectCallsInExpr(e.index, out); break;
        case 'paren': collectCallsInExpr(e.expr, out); break;
        case 'seq': for (const x of e.exprs) collectCallsInExpr(x, out); break;
        case 'ident': case 'literal': break;
    }
}

export function collectCallsInStmt(s: Stmt, out: Set<string>): void {
    switch (s.kind) {
        case 'block': for (const x of s.stmts) collectCallsInStmt(x, out); break;
        case 'var_stmt': for (const d of s.declarators) if (d.init) collectCallsInExpr(d.init, out); break;
        case 'expr_stmt': if (s.expr) collectCallsInExpr(s.expr, out); break;
        case 'if':
            collectCallsInExpr(s.cond, out);
            collectCallsInStmt(s.then, out);
            if (s.else) collectCallsInStmt(s.else, out);
            break;
        case 'for':
            if (s.init) {
                if (s.init.kind === 'var_stmt') collectCallsInStmt(s.init, out);
                else collectCallsInExpr(s.init, out);
            }
            if (s.cond) collectCallsInExpr(s.cond, out);
            if (s.update) collectCallsInExpr(s.update, out);
            collectCallsInStmt(s.body, out);
            break;
        case 'while': case 'do_while':
            collectCallsInExpr(s.cond, out);
            collectCallsInStmt(s.body, out);
            break;
        case 'switch':
            collectCallsInExpr(s.expr, out);
            for (const c of s.cases) for (const st of c.stmts) collectCallsInStmt(st, out);
            break;
        case 'return': if (s.value) collectCallsInExpr(s.value, out); break;
        case 'break': case 'continue': case 'discard': break;
    }
}

/** Fixpoint purity analysis: a user function is pure iff it has no out/inout params,
 *  writes no mutable globals, and calls only pure builtins / structs / pure user functions. */
export function computePureFunctions(program: GlslProgram): { pureFns: Set<string>; structNames: Set<string> } {
    const structNames = new Set<string>();
    const mutableGlobals = new Set<string>();
    const fns: FnDefNode[] = [];
    for (const item of program.items) {
        if (item.kind === 'struct') structNames.add(item.name);
        else if (item.kind === 'var' && !item.qualifiers.includes('const') && !item.qualifiers.includes('uniform')) {
            for (const d of item.declarators) mutableGlobals.add(d.name);
        } else if (item.kind === 'fn_def') {
            fns.push(item);
        }
    }

    const fnCalls = new Map<string, Set<string>>();
    const candidate = new Set<string>();
    for (const fn of fns) {
        if (fn.name === 'main') continue;
        if (fn.params.some((p) => p.qualifiers.includes('out') || p.qualifiers.includes('inout'))) continue;
        const written = new Set<string>();
        for (const s of fn.body) collectWrittenIdentsInStmt(s, written);
        let touchesGlobal = false;
        for (const g of mutableGlobals) if (written.has(g)) { touchesGlobal = true; break; }
        if (touchesGlobal) continue;
        const calls = new Set<string>();
        for (const s of fn.body) collectCallsInStmt(s, calls);
        fnCalls.set(fn.name, calls);
        candidate.add(fn.name);
    }

    // Remove candidates that call any non-pure function until fixed point.
    let changed = true;
    while (changed) {
        changed = false;
        for (const name of [...candidate]) {
            const calls = fnCalls.get(name)!;
            for (const c of calls) {
                if (!PURE_BUILTINS.has(c) && !structNames.has(c) && !candidate.has(c)) {
                    candidate.delete(name);
                    changed = true;
                    break;
                }
            }
        }
    }
    return { pureFns: candidate, structNames };
}


export function cloneStmt(s: Stmt): Stmt {
    switch (s.kind) {
        case 'block': return { kind: 'block', stmts: s.stmts.map(cloneStmt) };
        case 'var_stmt':
            return { ...s, declarators: s.declarators.map((d) => ({ ...d, init: d.init ? cloneExpr(d.init) : undefined })) };
        case 'expr_stmt': return { kind: 'expr_stmt', expr: s.expr ? cloneExpr(s.expr) : null };
        case 'if': return { kind: 'if', cond: cloneExpr(s.cond), then: cloneStmt(s.then), else: s.else ? cloneStmt(s.else) : undefined };
        case 'for':
            return {
                kind: 'for',
                init: s.init === null ? null : s.init.kind === 'var_stmt' ? (cloneStmt(s.init) as Stmt & { kind: 'var_stmt' }) : cloneExpr(s.init),
                cond: s.cond ? cloneExpr(s.cond) : null,
                update: s.update ? cloneExpr(s.update) : null,
                body: cloneStmt(s.body),
            };
        case 'while': return { kind: 'while', cond: cloneExpr(s.cond), body: cloneStmt(s.body) };
        case 'do_while': return { kind: 'do_while', body: cloneStmt(s.body), cond: cloneExpr(s.cond) };
        case 'switch':
            return {
                kind: 'switch',
                expr: cloneExpr(s.expr),
                cases: s.cases.map((c) => ({ test: c.test ? cloneExpr(c.test) : null, stmts: c.stmts.map(cloneStmt) })),
            };
        case 'return': return { kind: 'return', value: s.value ? cloneExpr(s.value) : null };
        case 'break': case 'continue': case 'discard': return { ...s };
    }
}


export function collectIdentsInExpr(e: Expr, out: Set<string>): void {
    switch (e.kind) {
        case 'ident': out.add(e.name); break;
        case 'literal': break;
        case 'paren': collectIdentsInExpr(e.expr, out); break;
        case 'unary': collectIdentsInExpr(e.operand, out); break;
        case 'binary': collectIdentsInExpr(e.left, out); collectIdentsInExpr(e.right, out); break;
        case 'assign': collectIdentsInExpr(e.left, out); collectIdentsInExpr(e.right, out); break;
        case 'ternary':
            collectIdentsInExpr(e.cond, out);
            collectIdentsInExpr(e.then, out);
            collectIdentsInExpr(e.else, out);
            break;
        case 'call':
            out.add(e.callee);
            if (e.calleeArraySize && e.calleeArraySize !== 'unsized') collectIdentsInExpr(e.calleeArraySize, out);
            for (const a of e.args) collectIdentsInExpr(a, out);
            break;
        case 'member': collectIdentsInExpr(e.object, out); break;
        case 'index': collectIdentsInExpr(e.object, out); collectIdentsInExpr(e.index, out); break;
        case 'seq': for (const x of e.exprs) collectIdentsInExpr(x, out); break;
    }
}

export function collectIdentsInStmt(s: Stmt, out: Set<string>): void {
    switch (s.kind) {
        case 'block': for (const x of s.stmts) collectIdentsInStmt(x, out); break;
        case 'var_stmt':
            out.add(s.type);
            if (s.typeArraySize) collectIdentsInExpr(s.typeArraySize, out);
            for (const d of s.declarators) {
                if (d.arraySize) collectIdentsInExpr(d.arraySize, out);
                if (d.init) collectIdentsInExpr(d.init, out);
            }
            break;
        case 'expr_stmt': if (s.expr) collectIdentsInExpr(s.expr, out); break;
        case 'if':
            collectIdentsInExpr(s.cond, out);
            collectIdentsInStmt(s.then, out);
            if (s.else) collectIdentsInStmt(s.else, out);
            break;
        case 'for':
            if (s.init) {
                if (s.init.kind === 'var_stmt') collectIdentsInStmt(s.init, out);
                else collectIdentsInExpr(s.init, out);
            }
            if (s.cond) collectIdentsInExpr(s.cond, out);
            if (s.update) collectIdentsInExpr(s.update, out);
            collectIdentsInStmt(s.body, out);
            break;
        case 'while': case 'do_while':
            collectIdentsInExpr(s.cond, out);
            collectIdentsInStmt(s.body, out);
            break;
        case 'switch':
            collectIdentsInExpr(s.expr, out);
            for (const c of s.cases) {
                if (c.test) collectIdentsInExpr(c.test, out);
                for (const st of c.stmts) collectIdentsInStmt(st, out);
            }
            break;
        case 'return': if (s.value) collectIdentsInExpr(s.value, out); break;
        case 'break': case 'continue': case 'discard': break;
    }
}

export function collectIdentsInTopLevel(item: TopLevel, out: Set<string>): void {
    switch (item.kind) {
        case 'directive':
            if (item.defineBody) {
                for (const m of item.defineBody.matchAll(/[A-Za-z_]\w*/g)) out.add(m[0]);
            }
            break;
        case 'precision':
            break;
        case 'struct':
            for (const f of item.fields) {
                out.add(f.type);
                if (f.arraySize) collectIdentsInExpr(f.arraySize, out);
            }
            break;
        case 'var':
            out.add(item.type);
            if (item.typeArraySize) collectIdentsInExpr(item.typeArraySize, out);
            for (const d of item.declarators) {
                if (d.arraySize) collectIdentsInExpr(d.arraySize, out);
                if (d.init) collectIdentsInExpr(d.init, out);
            }
            break;
        case 'fn_proto':
            out.add(item.returnType);
            if (item.returnArraySize) collectIdentsInExpr(item.returnArraySize, out);
            for (const p of item.params) {
                out.add(p.type);
                if (p.arraySize) collectIdentsInExpr(p.arraySize, out);
            }
            break;
        case 'fn_def':
            out.add(item.returnType);
            if (item.returnArraySize) collectIdentsInExpr(item.returnArraySize, out);
            for (const p of item.params) {
                out.add(p.type);
                if (p.arraySize) collectIdentsInExpr(p.arraySize, out);
            }
            for (const s of item.body) collectIdentsInStmt(s, out);
            break;
    }
}


export function collectFnOutParams(program: GlslProgram): Map<string, Set<number>> {
    const fnOutParams = new Map<string, Set<number>>();
    for (const it of program.items) {
        if (it.kind === 'fn_def' || it.kind === 'fn_proto') {
            const outs = new Set<number>();
            it.params.forEach((p, idx) => {
                if (p.qualifiers.includes('out') || p.qualifiers.includes('inout')) outs.add(idx);
            });
            if (outs.size > 0) fnOutParams.set(it.name, outs);
        }
    }
    return fnOutParams;
}

export function exprEquals(a: Expr, b: Expr): boolean {
    if (a.kind !== b.kind) return false;
    switch (a.kind) {
        case 'ident': return a.name === (b as typeof a).name;
        case 'literal': return a.litKind === (b as typeof a).litKind && a.raw === (b as typeof a).raw;
        case 'paren': return exprEquals(a.expr, (b as typeof a).expr);
        case 'unary': return a.op === (b as typeof a).op && a.prefix === (b as typeof a).prefix && exprEquals(a.operand, (b as typeof a).operand);
        case 'binary': return a.op === (b as typeof a).op && exprEquals(a.left, (b as typeof a).left) && exprEquals(a.right, (b as typeof a).right);
        case 'member': return a.property === (b as typeof a).property && exprEquals(a.object, (b as typeof a).object);
        case 'index': return exprEquals(a.object, (b as typeof a).object) && exprEquals(a.index, (b as typeof a).index);
        case 'call': {
            const bc = b as typeof a;
            return a.callee === bc.callee && a.args.length === bc.args.length && a.args.every((arg, i) => exprEquals(arg, bc.args[i]));
        }
        default: return false;
    }
}


// ============================================================================
// Lightweight Static Type Environment for GLSL ES 3.00 AST
// ============================================================================

export function boolLiteral(e: Expr): boolean | null {
    if (e.kind === 'literal' && e.litKind === 'bool') return e.raw === 'true';
    if (e.kind === 'paren') return boolLiteral(e.expr);
    return null;
}

export function blockHasVarDecl(stmts: Stmt[]): boolean {
    return stmts.some((s) => s.kind === 'var_stmt');
}

export function negateCond(e: Expr): Expr {
    if (e.kind === 'paren') return negateCond(e.expr);
    if (e.kind === 'unary' && e.op === '!') return e.operand;
    if (e.kind === 'binary') {
        const flip: Record<string, string> = { '==': '!=', '!=': '==', '<': '>=', '<=': '>', '>': '<=', '>=': '<' };
        if (e.op in flip) return { kind: 'binary', op: flip[e.op], left: e.left, right: e.right };
    }
    return { kind: 'unary', op: '!', operand: e.kind === 'ident' || e.kind === 'call' ? e : { kind: 'paren', expr: e }, prefix: true };
}

export interface TypeEnv {
    aliases: Map<string, string>;
    structs: Map<string, StructDeclNode>;
    globals: Map<string, string>;
    fnReturns: Map<string, string | null>;
    outParamMask: Map<string, boolean[]>;
    defineIdents: Set<string>;
}

const SCALAR_TYPES = new Set(['bool', 'int', 'uint', 'float']);
const VEC_BASES: Record<string, string> = {
    vec2: 'float', vec3: 'float', vec4: 'float',
    ivec2: 'int', ivec3: 'int', ivec4: 'int',
    uvec2: 'uint', uvec3: 'uint', uvec4: 'uint',
    bvec2: 'bool', bvec3: 'bool', bvec4: 'bool',
};
const MAT_COL: Record<string, string> = {
    mat2: 'vec2', mat2x2: 'vec2', mat2x3: 'vec3', mat2x4: 'vec4',
    mat3: 'vec3', mat3x2: 'vec2', mat3x3: 'vec3', mat3x4: 'vec4',
    mat4: 'vec4', mat4x2: 'vec2', mat4x3: 'vec3', mat4x4: 'vec4',
};
const FLOAT_BUILTINS = new Set(['dot', 'length', 'distance', 'determinant', 'intBitsToFloat', 'uintBitsToFloat']);
const BOOL_BUILTINS = new Set(['all', 'any', 'isnan', 'isinf']);
const VEC4_BUILTINS = new Set(['texelFetch', 'texture', 'textureLod']);
const SAME_ARG0_BUILTINS = new Set([
    'abs', 'sign', 'floor', 'trunc', 'round', 'roundEven', 'ceil', 'fract', 'mod',
    'min', 'max', 'clamp', 'mix', 'step', 'smoothstep',
    'normalize', 'cross', 'faceforward', 'reflect', 'refract',
    'sqrt', 'inversesqrt', 'pow', 'exp', 'exp2', 'log', 'log2',
    'radians', 'degrees', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan',
    'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'not',
]);

export function buildTypeEnv(program: GlslProgram): TypeEnv {
    const aliases = new Map<string, string>();
    const structs = new Map<string, StructDeclNode>();
    const globals = new Map<string, string>();
    const fnReturns = new Map<string, string | null>();
    const outParamMask = new Map<string, boolean[]>();
    const defineIdents = new Set<string>();

    for (const item of program.items) {
        if (item.kind === 'directive' && item.defineName && item.defineBody) {
            const body = item.defineBody.trim();
            if (/^[A-Za-z_]\w*$/.test(body)) aliases.set(item.defineName, body);
            for (const m of body.matchAll(/[A-Za-z_]\w*/g)) defineIdents.add(m[0]);
        } else if (item.kind === 'struct') {
            structs.set(item.name, item);
        }
    }

    const resolve = (t: string): string => {
        let cur = t;
        for (let i = 0; i < 8; i++) {
            const next = aliases.get(cur);
            if (!next || next === cur) break;
            cur = next;
        }
        return cur;
    };

    for (const item of program.items) {
        if (item.kind === 'var') {
            const t = resolve(item.type);
            for (const d of item.declarators) globals.set(d.name, t);
        } else if (item.kind === 'fn_def' || item.kind === 'fn_proto') {
            const ret = resolve(item.returnType);
            if (!fnReturns.has(item.name)) fnReturns.set(item.name, ret);
            else if (fnReturns.get(item.name) !== ret) fnReturns.set(item.name, null);
            const mask = item.params.map((p) => p.qualifiers.includes('out') || p.qualifiers.includes('inout'));
            const prev = outParamMask.get(item.name);
            if (!prev) outParamMask.set(item.name, mask);
            else {
                const merged: boolean[] = [];
                const len = Math.max(prev.length, mask.length);
                for (let i = 0; i < len; i++) merged.push(Boolean(prev[i] || mask[i]));
                outParamMask.set(item.name, merged);
            }
        }
    }

    return { aliases, structs, globals, fnReturns, outParamMask, defineIdents };
}

export function resolveType(env: TypeEnv, t: string): string {
    let cur = t;
    for (let i = 0; i < 8; i++) {
        const next = env.aliases.get(cur);
        if (!next || next === cur) break;
        cur = next;
    }
    return cur;
}

function makeVecType(scalar: string, n: number): string {
    if (n === 1) return scalar;
    const prefix = scalar === 'float' ? 'vec' : scalar === 'int' ? 'ivec' : scalar === 'uint' ? 'uvec' : 'bvec';
    return `${prefix}${n}`;
}

export function lookupScope(scopes: Array<Map<string, string>>, env: TypeEnv, name: string): string | null {
    for (let i = scopes.length - 1; i >= 0; i--) {
        const hit = scopes[i].get(name);
        if (hit !== undefined) return hit;
    }
    return env.globals.get(name) ?? null;
}

export function inferExprType(e: Expr, scopes: Array<Map<string, string>>, env: TypeEnv): string | null {
    switch (e.kind) {
        case 'ident':
            return lookupScope(scopes, env, e.name);
        case 'literal':
            return e.litKind;
        case 'paren':
            return inferExprType(e.expr, scopes, env);
        case 'unary':
            if (e.op === '!') return 'bool';
            return inferExprType(e.operand, scopes, env);
        case 'binary': {
            if (e.op === '==' || e.op === '!=' || e.op === '<' || e.op === '<='
                || e.op === '>' || e.op === '>=' || e.op === '&&' || e.op === '||') {
                return 'bool';
            }
            const lt = inferExprType(e.left, scopes, env);
            const rt = inferExprType(e.right, scopes, env);
            if (lt && lt in VEC_BASES) return lt;
            if (rt && rt in VEC_BASES) return rt;
            if (lt && lt in MAT_COL && rt && rt in VEC_BASES) return MAT_COL[lt];
            return lt ?? rt;
        }
        case 'assign':
            return inferExprType(e.left, scopes, env);
        case 'ternary':
            return inferExprType(e.then, scopes, env) ?? inferExprType(e.else, scopes, env);
        case 'member': {
            const base = inferExprType(e.object, scopes, env);
            if (!base) return null;
            const st = env.structs.get(base);
            if (st) {
                const f = st.fields.find((x) => x.name === e.property);
                return f ? resolveType(env, f.type) : null;
            }
            const vecScalar = VEC_BASES[base];
            if (vecScalar && e.property.length >= 1 && e.property.length <= 4) {
                return makeVecType(vecScalar, e.property.length);
            }
            return null;
        }
        case 'index': {
            const base = inferExprType(e.object, scopes, env);
            if (!base) return null;
            if (base in MAT_COL) return MAT_COL[base];
            if (base in VEC_BASES) return VEC_BASES[base];
            return base;
        }
        case 'call': {
            const canon = resolveType(env, e.callee);
            if (env.structs.has(canon)) return canon;
            if (SCALAR_TYPES.has(canon) || canon in VEC_BASES || canon in MAT_COL) return canon;
            if (env.fnReturns.has(e.callee)) return env.fnReturns.get(e.callee) ?? null;
            if (FLOAT_BUILTINS.has(canon)) return 'float';
            if (BOOL_BUILTINS.has(canon)) return 'bool';
            if (VEC4_BUILTINS.has(canon)) return 'vec4';
            if (SAME_ARG0_BUILTINS.has(canon) && e.args.length > 0) {
                return inferExprType(e.args[0], scopes, env);
            }
            return null;
        }
        case 'seq':
            return e.exprs.length > 0 ? inferExprType(e.exprs[e.exprs.length - 1], scopes, env) : null;
    }
}

export function fnInitScope(fn: FnDefNode, env: TypeEnv): Map<string, string> {
    const s = new Map<string, string>();
    for (const p of fn.params) {
        if (p.name) s.set(p.name, resolveType(env, p.type));
    }
    return s;
}

export function recordVarStmtInScope(s: Stmt & { kind: 'var_stmt' }, scope: Map<string, string>, env: TypeEnv): void {
    const t = resolveType(env, s.type);
    for (const d of s.declarators) scope.set(d.name, t);
}
