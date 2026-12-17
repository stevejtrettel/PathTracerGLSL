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
            ...(e.receiver ? { receiver: cloneExpr(e.receiver) } : {}),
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
            if (e.receiver) {
                return e.callee === 'length' && e.args.length === 0 && isPureExpr(e.receiver, pureFns, structNames);
            }
            if (!PURE_BUILTINS.has(e.callee) && !structNames.has(e.callee) && !pureFns.has(e.callee)) {
                return false;
            }
            return e.args.every((a) => isPureExpr(a, pureFns, structNames));
    }
}

// The PCG sampler permits unused draws to disappear. This preserves the sampling
// distribution but advances the stream differently. These calls are never pure.
const DROPPABLE_RNG_FNS = new Set(['random', 'random2']);

export function isDroppableUnusedExpr(e: Expr, pureFns: Set<string>, structNames: Set<string>): boolean {
    if (isPureExpr(e, pureFns, structNames)) return true;
    if (e.kind === 'paren') return isDroppableUnusedExpr(e.expr, pureFns, structNames);
    if (e.kind === 'call' && !e.receiver && DROPPABLE_RNG_FNS.has(e.callee) && e.args.length === 0) return true;
    return false;
}

export function collectWrittenIdentsInStmt(
    stmt: Stmt, out: Set<string>, fnOutParams: Map<string, Set<number>>, declarations?: Map<string, number>,
): void {
    const collectLhs = (e: Expr): void => {
        if (e.kind === 'ident') out.add(e.name);
        else if (e.kind === 'member' || e.kind === 'index') collectLhs(e.object);
        else if (e.kind === 'paren') collectLhs(e.expr);
    };
    visitStmt(
        stmt,
        (s) => {
            if (s.kind === 'var_stmt' && declarations) {
                for (const d of s.declarators) declarations.set(d.name, (declarations.get(d.name) ?? 0) + 1);
            }
        },
        (e) => {
            if (e.kind === 'unary' && (e.op === '++' || e.op === '--')) collectLhs(e.operand);
            else if (e.kind === 'assign') collectLhs(e.left);
            else if (e.kind === 'call' && !e.receiver) {
                const outs = fnOutParams.get(e.callee);
                if (outs) e.args.forEach((a, i) => { if (outs.has(i)) collectLhs(a); });
            }
        },
    );
}

// A Set collects names. The shading linker also reads arities and field accesses
// (a chart may be needed because of hit.uv even without a material lookup).
interface CallSink {
    add(name: string, arity: number): void;
    member?(name: string): void;
}

export function collectCallsInExpr(e: Expr, out: CallSink): void {
    visitExpr(e, (node) => {
        if (node.kind === 'call' && !node.receiver) out.add(node.callee, node.args.length);
        else if (node.kind === 'member') out.member?.(node.property);
    });
}

export function collectCallsInStmt(s: Stmt, out: CallSink): void {
    visitStmt(s, () => {}, (node) => {
        if (node.kind === 'call' && !node.receiver) out.add(node.callee, node.args.length);
        else if (node.kind === 'member') out.member?.(node.property);
    });
}

function containsDiscard(s: Stmt): boolean {
    let found = false;
    visitStmt(s, (st) => {
        if (found) return false;
        if (st.kind === 'discard') { found = true; return false; }
    });
    return found;
}

/** A side-effect-free call may still depend on mutable state. Loop motion
 *  checks those dependencies separately against the loop's write set. */
export function computePureFunctions(program: GlslProgram) {
    const fnOutParams = collectFnOutParams(program);
    const structNames = new Set<string>();
    const mutableGlobals = new Set<string>(['gl_FragDepth']);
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
    // Calls are resolved by name here. Every overload must be safe to drop, and
    // the call graph must include dependencies from every overload's body.
    const candidate = new Set(fns.map((fn) => fn.name));
    candidate.delete('main');
    for (const fn of fns) {
        if (!candidate.has(fn.name)) continue;
        if (fn.body.some(containsDiscard) || fn.params.some((p) => p.qualifiers.includes('out') || p.qualifiers.includes('inout'))) {
            candidate.delete(fn.name);
            continue;
        }
        const refs = new Set<string>();
        for (const s of fn.body) collectWrittenIdentsInStmt(s, refs, fnOutParams);
        if ([...mutableGlobals].some(g => refs.has(g))) {
            candidate.delete(fn.name);
            continue;
        }
        const calls = fnCalls.get(fn.name) ?? new Set<string>();
        for (const s of fn.body) collectCallsInStmt(s, calls);
        fnCalls.set(fn.name, calls);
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
    return { pureFns: candidate, structNames, mutableGlobals, fnOutParams };
}


/** Extend a loop's write set (or an initializer's read set) with the globals
 *  accessed inside its callees. Resolve by name across every overload. Summaries
 *  are local to one pass because later rewrites can change signatures and bodies. */
export function globalDependencies(program: GlslProgram, mutable: Set<string>, outs: Map<string, Set<number>>) {
    const definitions = new Map<string, FnDefNode[]>();
    for (const fn of program.items) {
        if (fn.kind !== 'fn_def') continue;
        const overloads = definitions.get(fn.name) ?? [];
        overloads.push(fn);
        definitions.set(fn.name, overloads);
    }
    const summaries = new Map<string, { calls: Set<string>; reads: Set<string>; writes: Set<string> }>();
    return (calls: Set<string>, mode: 'reads' | 'writes', out: Set<string>) => {
        // Iterating a growing Set visits each reachable function once.
        for (const name of calls) {
            const fns = definitions.get(name);
            if (!fns) continue;
            let summary = summaries.get(name);
            if (!summary) {
                summary = { calls: new Set(), reads: new Set(), writes: new Set() };
                for (const fn of fns) for (const s of fn.body) {
                    collectCallsInStmt(s, summary.calls);
                    collectIdentsInStmt(s, summary.reads);
                    collectWrittenIdentsInStmt(s, summary.writes, outs);
                }
                summaries.set(name, summary);
            }
            for (const dep of summary.calls) calls.add(dep);
            for (const global of mutable) if (summary[mode].has(global)) out.add(global);
        }
    };
}

export function cloneStmt(s: Stmt): Stmt {
    return mapStmtExprs(s, (x) => (x.kind === 'ident' || x.kind === 'literal' ? { ...x } : x));
}

export function collectIdentsInExpr(e: Expr, out: Set<string>): void {
    visitExpr(e, (node) => {
        if (node.kind === 'ident') out.add(node.name);
        else if (node.kind === 'call' && !node.receiver) out.add(node.callee);
    });
}

export function visitExpr(e: Expr, fn: (node: Expr) => boolean | void): void {
    if (fn(e) === false) return;
    switch (e.kind) {
        case 'ident': case 'literal': return;
        case 'paren': visitExpr(e.expr, fn); return;
        case 'unary': visitExpr(e.operand, fn); return;
        case 'binary': visitExpr(e.left, fn); visitExpr(e.right, fn); return;
        case 'assign': visitExpr(e.left, fn); visitExpr(e.right, fn); return;
        case 'ternary': visitExpr(e.cond, fn); visitExpr(e.then, fn); visitExpr(e.else, fn); return;
        case 'call':
            if (e.receiver) visitExpr(e.receiver, fn);
            if (e.calleeArraySize && e.calleeArraySize !== 'unsized') visitExpr(e.calleeArraySize, fn);
            for (const a of e.args) visitExpr(a, fn);
            return;
        case 'member': visitExpr(e.object, fn); return;
        case 'index': visitExpr(e.object, fn); visitExpr(e.index, fn); return;
        case 'seq': for (const x of e.exprs) visitExpr(x, fn); return;
    }
}

export function visitStmt(s: Stmt, onStmt: (node: Stmt) => boolean | void, onExpr?: (node: Expr) => boolean | void): void {
    if (onStmt(s) === false) return;
    const ve = (e: Expr) => { if (onExpr) visitExpr(e, onExpr); };
    switch (s.kind) {
        case 'block': for (const st of s.stmts) visitStmt(st, onStmt, onExpr); return;
        case 'var_stmt':
            if (s.typeArraySize) ve(s.typeArraySize);
            for (const d of s.declarators) {
                if (d.arraySize) ve(d.arraySize);
                if (d.init) ve(d.init);
            }
            return;
        case 'expr_stmt': if (s.expr) ve(s.expr); return;
        case 'if': ve(s.cond); visitStmt(s.then, onStmt, onExpr); if (s.else) visitStmt(s.else, onStmt, onExpr); return;
        case 'for':
            if (s.init) { if (s.init.kind === 'var_stmt') visitStmt(s.init, onStmt, onExpr); else ve(s.init); }
            if (s.cond) ve(s.cond);
            if (s.update) ve(s.update);
            visitStmt(s.body, onStmt, onExpr);
            return;
        case 'while': case 'do_while': ve(s.cond); visitStmt(s.body, onStmt, onExpr); return;
        case 'switch':
            ve(s.expr);
            for (const c of s.cases) {
                if (c.test) ve(c.test);
                for (const st of c.stmts) visitStmt(st, onStmt, onExpr);
            }
            return;
        case 'return': if (s.value) ve(s.value); return;
        case 'break': case 'continue': case 'discard': return;
    }
}

export function mapExpr(e: Expr, fn: (node: Expr) => Expr): Expr {
    switch (e.kind) {
        case 'ident': case 'literal': return fn(e);
        case 'paren': return fn({ kind: 'paren', expr: mapExpr(e.expr, fn) });
        case 'unary': return fn({ ...e, operand: mapExpr(e.operand, fn) });
        case 'binary': return fn({ ...e, left: mapExpr(e.left, fn), right: mapExpr(e.right, fn) });
        case 'assign': return fn({ ...e, left: mapExpr(e.left, fn), right: mapExpr(e.right, fn) });
        case 'ternary': return fn({ kind: 'ternary', cond: mapExpr(e.cond, fn), then: mapExpr(e.then, fn), else: mapExpr(e.else, fn) });
        case 'call': return fn({
            kind: 'call',
            ...(e.receiver ? { receiver: mapExpr(e.receiver, fn) } : {}),
            callee: e.callee,
            calleeArraySize: e.calleeArraySize === undefined || e.calleeArraySize === 'unsized'
                ? e.calleeArraySize
                : mapExpr(e.calleeArraySize, fn),
            args: e.args.map((a) => mapExpr(a, fn)),
        });
        case 'member': return fn({ kind: 'member', object: mapExpr(e.object, fn), property: e.property });
        case 'index': return fn({ kind: 'index', object: mapExpr(e.object, fn), index: mapExpr(e.index, fn) });
        case 'seq': return fn({ kind: 'seq', exprs: e.exprs.map((x) => mapExpr(x, fn)) });
    }
}

export function mapStmtExprs(s: Stmt, fn: (node: Expr) => Expr): Stmt {
    switch (s.kind) {
        case 'block': return { kind: 'block', stmts: s.stmts.map((st) => mapStmtExprs(st, fn)) };
        case 'var_stmt':
            return {
                ...s,
                typeArraySize: s.typeArraySize ? mapExpr(s.typeArraySize, fn) : undefined,
                declarators: s.declarators.map((d) => ({
                    ...d,
                    arraySize: d.arraySize ? mapExpr(d.arraySize, fn) : undefined,
                    init: d.init ? mapExpr(d.init, fn) : undefined,
                })),
            };
        case 'expr_stmt': return { kind: 'expr_stmt', expr: s.expr ? mapExpr(s.expr, fn) : null };
        case 'if': return { kind: 'if', cond: mapExpr(s.cond, fn), then: mapStmtExprs(s.then, fn), else: s.else ? mapStmtExprs(s.else, fn) : undefined };
        case 'for':
            return {
                kind: 'for',
                init: s.init === null ? null : s.init.kind === 'var_stmt' ? (mapStmtExprs(s.init, fn) as Stmt & { kind: 'var_stmt' }) : mapExpr(s.init, fn),
                cond: s.cond ? mapExpr(s.cond, fn) : null,
                update: s.update ? mapExpr(s.update, fn) : null,
                body: mapStmtExprs(s.body, fn),
            };
        case 'while': return { kind: 'while', cond: mapExpr(s.cond, fn), body: mapStmtExprs(s.body, fn) };
        case 'do_while': return { kind: 'do_while', body: mapStmtExprs(s.body, fn), cond: mapExpr(s.cond, fn) };
        case 'switch':
            return {
                kind: 'switch',
                expr: mapExpr(s.expr, fn),
                cases: s.cases.map((c) => ({ test: c.test ? mapExpr(c.test, fn) : null, stmts: c.stmts.map((st) => mapStmtExprs(st, fn)) })),
            };
        case 'return': return { kind: 'return', value: s.value ? mapExpr(s.value, fn) : null };
        case 'break': case 'continue': case 'discard': return { ...s };
    }
}

/** Walk a statement tree maintaining a lexical type-scope stack. */
export function visitScopedStmt(
    s: Stmt,
    scopes: Array<Map<string, string>>,
    env: TypeEnv,
    onExpr: (e: Expr, scopes: Array<Map<string, string>>) => void,
    onStmt?: (s: Stmt, scopes: Array<Map<string, string>>) => boolean | void,
): void {
    if (onStmt?.(s, scopes) === false) return;
    switch (s.kind) {
        case 'block':
            scopes.push(new Map());
            for (const st of s.stmts) visitScopedStmt(st, scopes, env, onExpr, onStmt);
            scopes.pop();
            return;
        case 'var_stmt':
            for (const d of s.declarators) if (d.init) onExpr(d.init, scopes);
            recordVarStmtInScope(s, scopes[scopes.length - 1], env);
            return;
        case 'expr_stmt': if (s.expr) onExpr(s.expr, scopes); return;
        case 'if':
            onExpr(s.cond, scopes);
            visitScopedStmt(s.then, scopes, env, onExpr, onStmt);
            if (s.else) visitScopedStmt(s.else, scopes, env, onExpr, onStmt);
            return;
        case 'for':
            scopes.push(new Map());
            if (s.init) {
                if (s.init.kind === 'var_stmt') visitScopedStmt(s.init, scopes, env, onExpr, onStmt);
                else onExpr(s.init, scopes);
            }
            if (s.cond) onExpr(s.cond, scopes);
            if (s.update) onExpr(s.update, scopes);
            visitScopedStmt(s.body, scopes, env, onExpr, onStmt);
            scopes.pop();
            return;
        case 'while':
        case 'do_while':
            onExpr(s.cond, scopes);
            visitScopedStmt(s.body, scopes, env, onExpr, onStmt);
            return;
        case 'switch':
            onExpr(s.expr, scopes);
            for (const c of s.cases) {
                if (c.test) onExpr(c.test, scopes);
                for (const st of c.stmts) visitScopedStmt(st, scopes, env, onExpr, onStmt);
            }
            return;
        case 'return': if (s.value) onExpr(s.value, scopes); return;
        case 'break': case 'continue': case 'discard': return;
    }
}

/** Rewrite expressions across a statement tree while maintaining lexical type scopes.
 *  If `onStmt` returns a `Stmt`, that replacement is used without default recursion. */
export function mapScopedStmt(
    s: Stmt,
    scopes: Array<Map<string, string>>,
    env: TypeEnv,
    rwExpr: (e: Expr, scopes: Array<Map<string, string>>) => Expr,
    onStmt?: (s: Stmt, scopes: Array<Map<string, string>>) => Stmt | undefined,
): Stmt {
    const custom = onStmt?.(s, scopes);
    if (custom !== undefined) return custom;
    switch (s.kind) {
        case 'block': {
            scopes.push(new Map());
            const stmts = s.stmts.map((st) => mapScopedStmt(st, scopes, env, rwExpr, onStmt));
            scopes.pop();
            return { kind: 'block', stmts };
        }
        case 'var_stmt': {
            const out: Stmt & { kind: 'var_stmt' } = {
                ...s,
                ...(s.typeArraySize ? { typeArraySize: rwExpr(s.typeArraySize, scopes) } : {}),
                declarators: s.declarators.map((d) => ({
                    ...d,
                    ...(d.arraySize ? { arraySize: rwExpr(d.arraySize, scopes) } : {}),
                    init: d.init ? rwExpr(d.init, scopes) : undefined,
                })),
            };
            recordVarStmtInScope(out, scopes[scopes.length - 1], env);
            return out;
        }
        case 'expr_stmt': return { kind: 'expr_stmt', expr: s.expr ? rwExpr(s.expr, scopes) : null };
        case 'if': return {
            kind: 'if',
            cond: rwExpr(s.cond, scopes),
            then: mapScopedStmt(s.then, scopes, env, rwExpr, onStmt),
            else: s.else ? mapScopedStmt(s.else, scopes, env, rwExpr, onStmt) : undefined,
        };
        case 'for': {
            scopes.push(new Map());
            const init = s.init === null ? null
                : s.init.kind === 'var_stmt'
                    ? (mapScopedStmt(s.init, scopes, env, rwExpr, onStmt) as Stmt & { kind: 'var_stmt' })
                    : rwExpr(s.init, scopes);
            const cond = s.cond ? rwExpr(s.cond, scopes) : null;
            const update = s.update ? rwExpr(s.update, scopes) : null;
            const body = mapScopedStmt(s.body, scopes, env, rwExpr, onStmt);
            scopes.pop();
            return { kind: 'for', init, cond, update, body };
        }
        case 'while': return { kind: 'while', cond: rwExpr(s.cond, scopes), body: mapScopedStmt(s.body, scopes, env, rwExpr, onStmt) };
        case 'do_while': return { kind: 'do_while', body: mapScopedStmt(s.body, scopes, env, rwExpr, onStmt), cond: rwExpr(s.cond, scopes) };
        case 'switch':
            return {
                kind: 'switch',
                expr: rwExpr(s.expr, scopes),
                cases: s.cases.map((c) => ({
                    test: c.test ? rwExpr(c.test, scopes) : null,
                    stmts: c.stmts.map((st) => mapScopedStmt(st, scopes, env, rwExpr, onStmt)),
                })),
            };
        case 'return': return { kind: 'return', value: s.value ? rwExpr(s.value, scopes) : null };
        case 'break': case 'continue': case 'discard': return s;
    }
}

/** Like `mapScopedStmt`, but allows `onStmt` to return `null` to delete a statement. */
export function filterMapScopedStmt(
    s: Stmt,
    scopes: Array<Map<string, string>>,
    env: TypeEnv,
    rwExpr: (e: Expr, scopes: Array<Map<string, string>>) => Expr,
    onStmt?: (s: Stmt, scopes: Array<Map<string, string>>) => Stmt | null | undefined,
): Stmt | null {
    const custom = onStmt?.(s, scopes);
    if (custom !== undefined) return custom;
    switch (s.kind) {
        case 'block': {
            scopes.push(new Map());
            const stmts: Stmt[] = [];
            for (const st of s.stmts) {
                const r = filterMapScopedStmt(st, scopes, env, rwExpr, onStmt);
                if (r !== null) stmts.push(r);
            }
            scopes.pop();
            return { kind: 'block', stmts };
        }
        case 'var_stmt': {
            const out: Stmt & { kind: 'var_stmt' } = {
                ...s,
                ...(s.typeArraySize ? { typeArraySize: rwExpr(s.typeArraySize, scopes) } : {}),
                declarators: s.declarators.map((d) => ({
                    ...d,
                    ...(d.arraySize ? { arraySize: rwExpr(d.arraySize, scopes) } : {}),
                    init: d.init ? rwExpr(d.init, scopes) : undefined,
                })),
            };
            recordVarStmtInScope(out, scopes[scopes.length - 1], env);
            return out;
        }
        case 'expr_stmt': return s.expr === null ? null : { kind: 'expr_stmt', expr: rwExpr(s.expr, scopes) };
        case 'if': return {
            kind: 'if',
            cond: rwExpr(s.cond, scopes),
            then: filterMapScopedStmt(s.then, scopes, env, rwExpr, onStmt) ?? { kind: 'block', stmts: [] },
            else: s.else ? (filterMapScopedStmt(s.else, scopes, env, rwExpr, onStmt) ?? undefined) : undefined,
        };
        case 'for': {
            scopes.push(new Map());
            const init = s.init === null ? null
                : s.init.kind === 'var_stmt'
                    ? (filterMapScopedStmt(s.init, scopes, env, rwExpr, onStmt) as (Stmt & { kind: 'var_stmt' }) | null)
                    : rwExpr(s.init, scopes);
            const cond = s.cond ? rwExpr(s.cond, scopes) : null;
            const update = s.update ? rwExpr(s.update, scopes) : null;
            const body = filterMapScopedStmt(s.body, scopes, env, rwExpr, onStmt) ?? { kind: 'block', stmts: [] };
            scopes.pop();
            return { kind: 'for', init, cond, update, body };
        }
        case 'while': return { kind: 'while', cond: rwExpr(s.cond, scopes), body: filterMapScopedStmt(s.body, scopes, env, rwExpr, onStmt) ?? { kind: 'block', stmts: [] } };
        case 'do_while': return { kind: 'do_while', body: filterMapScopedStmt(s.body, scopes, env, rwExpr, onStmt) ?? { kind: 'block', stmts: [] }, cond: rwExpr(s.cond, scopes) };
        case 'switch':
            return {
                kind: 'switch',
                expr: rwExpr(s.expr, scopes),
                cases: s.cases.map((c) => ({
                    test: c.test ? rwExpr(c.test, scopes) : null,
                    stmts: c.stmts
                        .map((st) => filterMapScopedStmt(st, scopes, env, rwExpr, onStmt))
                        .filter((x): x is Stmt => x !== null),
                })),
            };
        case 'return': return { kind: 'return', value: s.value ? rwExpr(s.value, scopes) : null };
        case 'break': case 'continue': case 'discard': return s;
    }
}

export function collectIdentsInStmt(s: Stmt, out: Set<string>): void {
    visitStmt(
        s,
        (st) => { if (st.kind === 'var_stmt') out.add(st.type); },
        (e) => {
            if (e.kind === 'ident') out.add(e.name);
            else if (e.kind === 'call' && !e.receiver) out.add(e.callee);
        },
    );
}

export function collectIdentsInTopLevel(item: TopLevel, out: Set<string>): void {
    switch (item.kind) {
        case 'directive':
            // Function-like macros remain opaque directives. Their bodies can
            // still name a uniform, a helper or another macro.
            for (const m of (item.defineBody ?? item.raw).matchAll(/[A-Za-z_]\w*/g)) out.add(m[0]);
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
    // Built-in output parameters have no declarations in the parsed shader.
    const fnOutParams = new Map<string, Set<number>>([['modf', new Set([1])], ['frexp', new Set([1])]]);
    for (const it of program.items) {
        if (it.kind === 'fn_def' || it.kind === 'fn_proto') {
            // A call may resolve to any overload, so retain every possible output slot.
            const outs = fnOutParams.get(it.name) ?? new Set<number>();
            it.params.forEach((p, idx) => {
                if (p.qualifiers.includes('out') || p.qualifiers.includes('inout')) outs.add(idx);
            });
            if (outs.size > 0) fnOutParams.set(it.name, outs);
        }
    }
    return fnOutParams;
}

/** Exact comparison for parsed AST fragments. Optional fields may be absent
 *  or undefined after a pass. No algebraic equivalences are assumed. */
export function sameSyntax(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length
            && a.every((v, i) => sameSyntax(v, b[i]));
    }
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return Object.keys(left).every((key) => sameSyntax(left[key], right[key]))
        && Object.keys(right).every((key) => key in left || right[key] === undefined);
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
            const recvEq = (a.receiver === undefined && bc.receiver === undefined)
                || (a.receiver !== undefined && bc.receiver !== undefined && exprEquals(a.receiver, bc.receiver));
            return recvEq && a.callee === bc.callee && a.args.length === bc.args.length && a.args.every((arg, i) => exprEquals(arg, bc.args[i]));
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
    // Only == and != are IEEE-754 NaN-preserving under negation; ordering operators
    // (<, <=, >, >=) must stay wrapped in !(...) so NaN guards cannot flip polarity.
    if (e.kind === 'binary') {
        if (e.op === '==') return { kind: 'binary', op: '!=', left: e.left, right: e.right };
        if (e.op === '!=') return { kind: 'binary', op: '==', left: e.left, right: e.right };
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
const MAT_ROW: Record<string, string> = {
    mat2: 'vec2', mat2x2: 'vec2', mat2x3: 'vec2', mat2x4: 'vec2',
    mat3: 'vec3', mat3x2: 'vec3', mat3x3: 'vec3', mat3x4: 'vec3',
    mat4: 'vec4', mat4x2: 'vec4', mat4x3: 'vec4', mat4x4: 'vec4',
};
const FLOAT_BUILTINS = new Set(['dot', 'length', 'distance', 'determinant', 'intBitsToFloat', 'uintBitsToFloat']);
const BOOL_BUILTINS = new Set(['all', 'any', 'isnan', 'isinf']);
const SAMPLER_BUILTINS = new Set(['texelFetch', 'texture', 'textureLod']);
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
            for (const d of item.declarators) {
                const isArray = item.typeArraySize !== undefined || d.arraySize !== undefined;
                globals.set(d.name, isArray ? `${t}[]` : t);
            }
        } else if (item.kind === 'fn_def' || item.kind === 'fn_proto') {
            const retBase = resolve(item.returnType);
            const ret = item.returnArraySize !== undefined ? `${retBase}[]` : retBase;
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

export type PureFunctions = ReturnType<typeof computePureFunctions>;

/** Lazily populated whole-program analyses shared across unchanged lowering passes.
 *  Invalidated by the driver whenever a pass mutates the AST. */
export class AnalysisCache {
    private env: TypeEnv | null = null;
    private pure: PureFunctions | null = null;

    typeEnv(program: GlslProgram): TypeEnv {
        if (this.env === null) this.env = buildTypeEnv(program);
        return this.env;
    }

    pureFunctions(program: GlslProgram): PureFunctions {
        if (this.pure === null) this.pure = computePureFunctions(program);
        return this.pure;
    }

    invalidate(): void {
        this.env = null;
        this.pure = null;
    }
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
            if (e.op === '*' && lt && lt in MAT_COL && rt && rt in VEC_BASES) return MAT_COL[lt];
            if (e.op === '*' && lt && lt in VEC_BASES && rt && rt in MAT_ROW) return MAT_ROW[rt];
            if (lt && lt in VEC_BASES) return lt;
            if (rt && rt in VEC_BASES) return rt;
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
                if (!f) return null;
                const ft = resolveType(env, f.type);
                return f.arraySize !== undefined ? `${ft}[]` : ft;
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
            if (base.endsWith('[]')) return base.slice(0, -2);
            if (base in MAT_COL) return MAT_COL[base];
            if (base in VEC_BASES) return VEC_BASES[base];
            return base;
        }
        case 'call': {
            if (e.receiver) {
                return e.callee === 'length' ? 'int' : null;
            }
            const canon = resolveType(env, e.callee);
            if (e.calleeArraySize !== undefined) return `${canon}[]`;
            if (env.structs.has(canon)) return canon;
            if (SCALAR_TYPES.has(canon) || canon in VEC_BASES || canon in MAT_COL) return canon;
            if (env.fnReturns.has(e.callee)) return env.fnReturns.get(e.callee) ?? null;
            if (FLOAT_BUILTINS.has(canon)) return 'float';
            if (BOOL_BUILTINS.has(canon)) return 'bool';
            if (SAMPLER_BUILTINS.has(canon)) {
                const s0 = e.args.length > 0 ? inferExprType(e.args[0], scopes, env) : null;
                if (s0?.startsWith('u')) return 'uvec4';
                if (s0?.startsWith('i')) return 'ivec4';
                return 'vec4';
            }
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
        if (p.name) {
            const t = resolveType(env, p.type);
            s.set(p.name, p.arraySize !== undefined ? `${t}[]` : t);
        }
    }
    return s;
}

export function recordVarStmtInScope(s: Stmt & { kind: 'var_stmt' }, scope: Map<string, string>, env: TypeEnv): void {
    const t = resolveType(env, s.type);
    for (const d of s.declarators) {
        const isArray = s.typeArraySize !== undefined || d.arraySize !== undefined;
        scope.set(d.name, isArray ? `${t}[]` : t);
    }
}
