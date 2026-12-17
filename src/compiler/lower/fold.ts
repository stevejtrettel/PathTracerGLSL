// compiler/lower/fold.ts
// Constant folding, algebraic identities (SPECTRUM_ZERO / SPECTRUM_ONE),
// dead-branch & dead-pure-local pruning, decl/assign merging, pure-var sinking,
// and loop-invariant pure-call hoisting.

import type { Expr, ForStmt, GlslProgram, Stmt } from './ast.js';
import { parseGlsl } from './parser.js';
import {
    type AnalysisCache,
    PURE_BUILTINS,
    blockHasVarDecl,
    boolLiteral,
    buildTypeEnv,
    cloneStmt,
    collectCallsInExpr,
    collectCallsInStmt,
    collectWrittenIdentsInStmt,
    globalDependencies,
    collectIdentsInExpr,
    collectIdentsInStmt,
    computePureFunctions,
    exprEquals,
    fnInitScope,
    inferExprType,
    isDroppableUnusedExpr,
    isPureExpr,
    negateCond,
    recordVarStmtInScope,
    resolveType,
    sameSyntax,
    visitStmt,
} from './analysis.js';

function isTrivialConstExpr(e: Expr): boolean {
    if (e.kind === 'literal') return true;
    if (e.kind === 'ident' && (e.name === 'SPECTRUM_ZERO' || e.name === 'SPECTRUM_ONE')) return true;
    if (e.kind === 'unary' && (e.op === '-' || e.op === '+') && e.operand.kind === 'literal') return true;
    return false;
}

// ============================================================================
// Pass 2: Constant Folding & Dead-Branch Pruning
// ============================================================================

function isScalarFloatVal(e: Expr, target: number): boolean {
    if (e.kind === 'paren') return isScalarFloatVal(e.expr, target);
    if (e.kind === 'literal' && e.litKind === 'float') return Number(e.raw) === target;
    return false;
}

function isTerminatingStmt(s: Stmt): boolean {
    if (s.kind === 'return' || s.kind === 'break' || s.kind === 'continue' || s.kind === 'discard') return true;
    if (s.kind === 'block') return s.stmts.some(isTerminatingStmt);
    if (s.kind === 'if' && s.else !== undefined) return isTerminatingStmt(s.then) && isTerminatingStmt(s.else);
    return false;
}

function isEmptyStmt(s: Stmt): boolean {
    if (s.kind === 'expr_stmt' && s.expr === null) return true;
    if (s.kind === 'block' && s.stmts.length === 0) return true;
    return false;
}

// Match complete reductions, including the order of traversal and the final
// normalization. A component with a different formula keeps its own loop.
// Parse the rules once, then clone only the replacement so subsequent passes
// cannot mutate a rule shared by later shaders.
function reductionRule(name: string, original: string, rgb: string, spectral: string) {
    const body = (source: string) => {
        const fn = parseGlsl(`float ${name}(Spectrum s) { ${source} }`).items[0];
        if (fn.kind !== 'fn_def') throw new Error(`Invalid reduction rule for ${name}`);
        return fn.body;
    };
    return { original: body(original), 3: body(rgb), 4: body(spectral) };
}

const reductions = new Map([
    ['spectrum_max', reductionRule('spectrum_max', `
        float m = s[SPECTRUM_N - 1];
        for (int i = SPECTRUM_N - 2; i >= 0; --i) m = max(s[i], m);
        return m;
    `, 'return max(s.x, max(s.y, s.z));', 'return max(max(s.x, s.y), max(s.z, s.w));')],
    ['spectrum_average', reductionRule('spectrum_average', `
        float sum = s[0];
        for (int i = 1; i < SPECTRUM_N; ++i) sum += s[i];
        return sum * (1.0 / float(SPECTRUM_N));
    `, 'return (s.x + s.y + s.z) * (1.0 / 3.0);', 'return dot(s, vec4(0.25));')],
]);

function specializeReductions(program: GlslProgram): boolean {
    const width = program.items.find((item) => item.kind === 'directive' && item.defineName === 'SPECTRUM_N');
    if (width?.kind !== 'directive') return false;
    const n = Number(width.defineBody);
    if (n !== 3 && n !== 4) return false;
    let changed = false;
    for (const item of program.items) {
        if (item.kind !== 'fn_def' || item.returnType !== 'float' || item.params.length !== 1) continue;
        const rule = reductions.get(item.name);
        const p = item.params[0];
        if (!rule || p.type !== 'Spectrum' || p.name !== 's' || p.qualifiers.length || p.arraySize
            || !sameSyntax(item.body, rule.original)) continue;
        item.body = rule[n].map(cloneStmt);
        changed = true;
    }
    return changed;
}

export function foldConstants(program: GlslProgram, cache?: AnalysisCache): boolean {
    const { pureFns, structNames } = cache ? cache.pureFunctions(program) : computePureFunctions(program);
    let changed = specializeReductions(program);

    const structFieldOrder = new Map<string, string[]>();
    for (const item of program.items) {
        if (item.kind === 'struct') structFieldOrder.set(item.name, item.fields.map((f) => f.name));
    }

    function foldExpr(e: Expr): Expr {
        switch (e.kind) {
            case 'ident':
            case 'literal':
                return e;
            case 'paren': {
                const inner = foldExpr(e.expr);
                if (inner.kind === 'ident' || inner.kind === 'literal' || inner.kind === 'call'
                    || inner.kind === 'member' || inner.kind === 'index' || inner.kind === 'paren') {
                    changed = true;
                    return inner;
                }
                return { kind: 'paren', expr: inner };
            }
            case 'unary': {
                const op = foldExpr(e.operand);
                if (e.prefix && e.op === '!') {
                    const b = boolLiteral(op);
                    if (b !== null) {
                        changed = true;
                        return { kind: 'literal', litKind: 'bool', raw: b ? 'false' : 'true' };
                    }
                }
                return { ...e, operand: op };
            }
            case 'binary': {
                const l = foldExpr(e.left);
                const r = foldExpr(e.right);
                if (e.op === '&&') {
                    const lb = boolLiteral(l);
                    if (lb === false) { changed = true; return { kind: 'literal', litKind: 'bool', raw: 'false' }; }
                    if (lb === true) { changed = true; return r; }
                    const rb = boolLiteral(r);
                    if (rb === true) { changed = true; return l; }
                    if (rb === false && isPureExpr(l, pureFns, structNames)) {
                        changed = true;
                        return { kind: 'literal', litKind: 'bool', raw: 'false' };
                    }
                } else if (e.op === '||') {
                    const lb = boolLiteral(l);
                    if (lb === true) { changed = true; return { kind: 'literal', litKind: 'bool', raw: 'true' }; }
                    if (lb === false) { changed = true; return r; }
                    const rb = boolLiteral(r);
                    if (rb === false) { changed = true; return l; }
                    if (rb === true && isPureExpr(l, pureFns, structNames)) {
                        changed = true;
                        return { kind: 'literal', litKind: 'bool', raw: 'true' };
                    }
                } else if (e.op === '*') {
                    // Multiplying by scalar float 1.0 preserves both scalar and vector types.
                    if (isScalarFloatVal(r, 1.0)) { changed = true; return l; }
                    if (isScalarFloatVal(l, 1.0)) { changed = true; return r; }
                    if (r.kind === 'ident' && r.name === 'SPECTRUM_ZERO' && isPureExpr(l, pureFns, structNames)) {
                        changed = true; return r;
                    }
                    if (l.kind === 'ident' && l.name === 'SPECTRUM_ZERO' && isPureExpr(r, pureFns, structNames)) {
                        changed = true; return l;
                    }
                } else if (e.op === '/') {
                    if (isScalarFloatVal(r, 1.0)) { changed = true; return l; }
                    if (l.kind === 'ident' && l.name === 'SPECTRUM_ZERO' && isPureExpr(r, pureFns, structNames)) {
                        changed = true; return l;
                    }
                } else if (e.op === '+') {
                    if (isScalarFloatVal(r, 0.0)) { changed = true; return l; }
                    if (isScalarFloatVal(l, 0.0)) { changed = true; return r; }
                } else if (e.op === '-') {
                    if (isScalarFloatVal(r, 0.0)) { changed = true; return l; }
                }
                return { kind: 'binary', op: e.op, left: l, right: r };
            }
            case 'assign':
                return { ...e, left: foldExpr(e.left), right: foldExpr(e.right) };
            case 'ternary': {
                const cond = foldExpr(e.cond);
                const lb = boolLiteral(cond);
                if (lb === true) { changed = true; return foldExpr(e.then); }
                if (lb === false) { changed = true; return foldExpr(e.else); }
                return { kind: 'ternary', cond, then: foldExpr(e.then), else: foldExpr(e.else) };
            }
            case 'call':
                return {
                    ...e,
                    ...(e.receiver ? { receiver: foldExpr(e.receiver) } : {}),
                    args: e.args.map(foldExpr),
                };
            case 'member': {
                const obj = foldExpr(e.object);
                // Fold `StructCtor(a0, a1, ...).field_k` -> `a_k` when all args are pure.
                if (obj.kind === 'call' && !obj.receiver && obj.calleeArraySize === undefined) {
                    const fields = structFieldOrder.get(obj.callee);
                    if (fields && fields.length === obj.args.length) {
                        const idx = fields.indexOf(e.property);
                        if (idx >= 0 && obj.args.every((a) => isPureExpr(a, pureFns, structNames))) {
                            changed = true;
                            return obj.args[idx];
                        }
                    }
                }
                return { kind: 'member', object: obj, property: e.property };
            }
            case 'index':
                return { kind: 'index', object: foldExpr(e.object), index: foldExpr(e.index) };
            case 'seq':
                return { kind: 'seq', exprs: e.exprs.map(foldExpr) };
        }
    }

    function singleReturnBool(s: Stmt): boolean | null {
        if (s.kind === 'return' && s.value !== null) return boolLiteral(s.value);
        if (s.kind === 'block' && s.stmts.length === 1) return singleReturnBool(s.stmts[0]);
        return null;
    }

    function foldStmtList(stmts: Stmt[], allowDeadVar = true): Stmt[] {
        const out: Stmt[] = [];
        for (let i = 0; i < stmts.length; i++) {
            const folded = foldStmt(stmts[i]);
            for (const s of folded) {
                if (isEmptyStmt(s)) { changed = true; continue; }
                // Flatten nested blocks that introduce no local variable declarations.
                if (s.kind === 'block' && !blockHasVarDecl(s.stmts)) {
                    changed = true;
                    out.push(...s.stmts);
                } else {
                    out.push(s);
                }
            }
            if (out.length > 0 && isTerminatingStmt(out[out.length - 1])) {
                if (i + 1 < stmts.length) changed = true;
                break;
            }
        }
        // Peephole: `if (cond) return true; return false;` -> `return cond;`
        // and `if (cond) return litA; return litB;` -> `return cond ? litA : litB;`
        if (out.length >= 2) {
            const prev = out[out.length - 2];
            const last = out[out.length - 1];
            if (prev.kind === 'if' && prev.else === undefined) {
                const bThen = singleReturnBool(prev.then);
                const bLast = singleReturnBool(last);
                if (bThen === true && bLast === false) {
                    out.splice(out.length - 2, 2, { kind: 'return', value: prev.cond });
                    changed = true;
                } else if (bThen === false && bLast === true) {
                    out.splice(out.length - 2, 2, { kind: 'return', value: { kind: 'unary', op: '!', operand: prev.cond, prefix: true } });
                    changed = true;
                } else {
                    const thenRet = prev.then.kind === 'return' ? prev.then.value
                        : (prev.then.kind === 'block' && prev.then.stmts.length === 1 && prev.then.stmts[0].kind === 'return'
                            ? prev.then.stmts[0].value : null);
                    const lastRet = last.kind === 'return' ? last.value : null;
                    if (thenRet && lastRet && isTrivialConstExpr(thenRet) && isTrivialConstExpr(lastRet)) {
                        out.splice(out.length - 2, 2, {
                            kind: 'return',
                            value: { kind: 'ternary', cond: prev.cond, then: thenRet, else: lastRet },
                        });
                        changed = true;
                    }
                }
            }
        }
        // Merge `T x; x = expr;` (or `T x = <pure>; x = expr;`) -> `T x = expr;` when `expr` does not reference `x`.
        for (let i = 0; i + 1 < out.length; i++) {
            const a = out[i];
            const b = out[i + 1];
            if (a.kind === 'var_stmt' && a.declarators.length === 1
                && (a.declarators[0].init === undefined || isPureExpr(a.declarators[0].init, pureFns, structNames))
                && b.kind === 'expr_stmt' && b.expr?.kind === 'assign' && b.expr.op === '='
                && b.expr.left.kind === 'ident' && b.expr.left.name === a.declarators[0].name) {
                const rhsRefs = new Set<string>();
                collectIdentsInExpr(b.expr.right, rhsRefs);
                if (!rhsRefs.has(a.declarators[0].name)) {
                    out.splice(i, 2, {
                        ...a,
                        declarators: [{ ...a.declarators[0], init: b.expr.right }],
                    });
                    changed = true;
                }
            }
        }
        // Collapse `T tmp; tmp = expr; return tmp;` -> `return expr;` (e.g. single-light lighting_sample).
        if (out.length === 2
            && out[0].kind === 'var_stmt' && out[0].declarators.length === 1 && out[0].declarators[0].init !== undefined
            && out[1].kind === 'return' && out[1].value?.kind === 'ident' && out[1].value.name === out[0].declarators[0].name) {
            out.splice(0, 2, { kind: 'return', value: out[0].declarators[0].init });
            changed = true;
        }
        if (out.length === 3
            && out[0].kind === 'var_stmt' && out[0].declarators.length === 1 && out[0].declarators[0].init === undefined
            && out[1].kind === 'expr_stmt' && out[1].expr?.kind === 'assign' && out[1].expr.op === '='
            && out[1].expr.left.kind === 'ident' && out[1].expr.left.name === out[0].declarators[0].name
            && out[2].kind === 'return' && out[2].value?.kind === 'ident' && out[2].value.name === out[0].declarators[0].name) {
            const rhsRefs = new Set<string>();
            collectIdentsInExpr(out[1].expr.right, rhsRefs);
            if (!rhsRefs.has(out[0].declarators[0].name)) {
                out.splice(0, 3, { kind: 'return', value: out[1].expr.right });
                changed = true;
            }
        }
        // Drop `lhs += SPECTRUM_ZERO;` no-op assignments (e.g. black-sky miss scoring).
        for (let i = out.length - 1; i >= 0; i--) {
            const s = out[i];
            if (s.kind === 'expr_stmt' && s.expr?.kind === 'assign' && s.expr.op === '+='
                && s.expr.right.kind === 'ident' && s.expr.right.name === 'SPECTRUM_ZERO'
                && isPureExpr(s.expr.left, pureFns, structNames)) {
                out.splice(i, 1);
                changed = true;
            }
        }
        // Sink pure single-var declarations past `if (cond) break;` when `cond` doesn't use them
        // (avoids fetching material properties on the final bounce of non-emissive scenes).
        if (allowDeadVar) {
            for (let i = out.length - 2; i >= 0; i--) {
                const a = out[i];
                const b = out[i + 1];
                if (a.kind !== 'var_stmt' || a.declarators.length !== 1) continue;
                const d = a.declarators[0];
                if (!d.init || !isPureExpr(d.init, pureFns, structNames)) continue;
                if (b.kind !== 'if' || b.else !== undefined) continue;
                const isBreak = b.then.kind === 'break'
                    || (b.then.kind === 'block' && b.then.stmts.length === 1 && b.then.stmts[0].kind === 'break');
                if (!isBreak || !isPureExpr(b.cond, pureFns, structNames)) continue;
                const condRefs = new Set<string>();
                collectIdentsInExpr(b.cond, condRefs);
                if (!condRefs.has(d.name)) {
                    out[i] = b;
                    out[i + 1] = a;
                    changed = true;
                }
            }
        }
        // Dead pure local variable elimination: drop a local var_stmt whose declarators are
        // never referenced in any later statement of this block and have droppable initializers.
        if (allowDeadVar) {
            const laterRefs = new Set<string>();
            for (let i = out.length - 1; i >= 0; i--) {
                const s = out[i];
                if (s.kind !== 'var_stmt') {
                    collectIdentsInStmt(s, laterRefs);
                    continue;
                }
                const liveDecls = s.declarators.filter((d, idx) => {
                    if (laterRefs.has(d.name)) return true;
                    // Keep if referenced by a later declarator in the same var_stmt.
                    for (let k = idx + 1; k < s.declarators.length; k++) {
                        const init = s.declarators[k].init;
                        if (init) {
                            const refs = new Set<string>();
                            collectIdentsInExpr(init, refs);
                            if (refs.has(d.name)) return true;
                        }
                    }
                    if (d.init && !isDroppableUnusedExpr(d.init, pureFns, structNames)) return true;
                    return false;
                });
                if (liveDecls.length === 0) {
                    out.splice(i, 1);
                    changed = true;
                } else {
                    if (liveDecls.length < s.declarators.length) {
                        out[i] = { ...s, declarators: liveDecls };
                        changed = true;
                    }
                    collectIdentsInStmt(out[i], laterRefs);
                }
            }
        }
        return out;
    }

    function foldStmt(s: Stmt): Stmt[] {
        switch (s.kind) {
            case 'block':
                return [{ kind: 'block', stmts: foldStmtList(s.stmts) }];
            case 'var_stmt':
                return [{
                    ...s,
                    declarators: s.declarators.map((d) => ({ ...d, init: d.init ? foldExpr(d.init) : undefined })),
                }];
            case 'expr_stmt':
                if (s.expr === null) { changed = true; return []; }
                return [{ kind: 'expr_stmt', expr: foldExpr(s.expr) }];
            case 'if': {
                const cond = foldExpr(s.cond);
                const lb = boolLiteral(cond);
                if (lb === true) {
                    changed = true;
                    const t = foldStmt(s.then);
                    // Preserve block scoping if the branch declares local variables.
                    return t;
                }
                if (lb === false) {
                    changed = true;
                    return s.else ? foldStmt(s.else) : [];
                }
                const thenFolded = foldSingleBranch(s.then);
                const elseFolded = s.else ? foldSingleBranch(s.else) : undefined;
                const finalElse = elseFolded && isEmptyStmt(elseFolded) ? undefined : elseFolded;
                if (finalElse === undefined && isEmptyStmt(thenFolded) && isPureExpr(cond, pureFns, structNames)) {
                    changed = true;
                    return [];
                }
                if (finalElse !== undefined && isEmptyStmt(thenFolded)) {
                    changed = true;
                    return [{ kind: 'if', cond: negateCond(cond), then: finalElse }];
                }
                if (finalElse !== s.else && finalElse === undefined && s.else !== undefined) changed = true;
                return [{ kind: 'if', cond, then: thenFolded, else: finalElse }];
            }
            case 'for': {
                const init = s.init === null
                    ? null
                    : s.init.kind === 'var_stmt'
                        ? (foldStmt(s.init)[0] as Stmt & { kind: 'var_stmt' })
                        : foldExpr(s.init);
                const cond = s.cond ? foldExpr(s.cond) : null;
                const update = s.update ? foldExpr(s.update) : null;
                const body = foldSingleBranch(s.body);
                return [{ kind: 'for', init, cond, update, body }];
            }
            case 'while':
                return [{ kind: 'while', cond: foldExpr(s.cond), body: foldSingleBranch(s.body) }];
            case 'do_while':
                return [{ kind: 'do_while', body: foldSingleBranch(s.body), cond: foldExpr(s.cond) }];
            case 'switch':
                return [{
                    kind: 'switch',
                    expr: foldExpr(s.expr),
                    cases: s.cases.map((c) => ({
                        test: c.test ? foldExpr(c.test) : null,
                        stmts: foldStmtList(c.stmts, false),
                    })),
                }];
            case 'return':
                return [{ kind: 'return', value: s.value ? foldExpr(s.value) : null }];
            case 'break':
            case 'continue':
            case 'discard':
                return [s];
        }
    }

    function foldSingleBranch(s: Stmt): Stmt {
        const list = foldStmt(s);
        if (list.length === 0) return { kind: 'block', stmts: [] };
        if (list.length === 1) return list[0];
        return { kind: 'block', stmts: list };
    }

    for (const item of program.items) {
        if (item.kind === 'fn_def') {
            item.body = foldStmtList(item.body);
            // Collapse `S r; r.f0 = e0; ... r.fk = ek; return r;` -> `return S(e0, ..., ek);`
            // (e.g. make_ray -> Ray(origin, dir)). Never reorder impure RHS expressions.
            if (item.body.length >= 2 && item.body[0].kind === 'var_stmt'
                && item.body[0].declarators.length === 1 && item.body[0].declarators[0].init === undefined) {
                const stFields = structFieldOrder.get(item.body[0].type);
                const vName = item.body[0].declarators[0].name;
                const last = item.body[item.body.length - 1];
                if (stFields && item.body.length === stFields.length + 2
                    && last.kind === 'return' && last.value?.kind === 'ident' && last.value.name === vName) {
                    const assigned = new Map<string, Expr>();
                    const assignedOrder: string[] = [];
                    let ok = true;
                    for (let k = 1; k < item.body.length - 1; k++) {
                        const st = item.body[k];
                        if (st.kind !== 'expr_stmt' || st.expr?.kind !== 'assign' || st.expr.op !== '='
                            || st.expr.left.kind !== 'member' || st.expr.left.object.kind !== 'ident'
                            || st.expr.left.object.name !== vName) {
                            ok = false; break;
                        }
                        const refs = new Set<string>();
                        collectIdentsInExpr(st.expr.right, refs);
                        if (refs.has(vName)) { ok = false; break; }
                        assignedOrder.push(st.expr.left.property);
                        assigned.set(st.expr.left.property, st.expr.right);
                    }
                    const inFieldOrder = assignedOrder.length === stFields.length
                        && assignedOrder.every((name, idx) => name === stFields[idx]);
                    const allPure = [...assigned.values()].every((rhs) => isPureExpr(rhs, pureFns, structNames));
                    if (ok && stFields.every((fn) => assigned.has(fn)) && (inFieldOrder || allPure)) {
                        item.body = [{
                            kind: 'return',
                            value: { kind: 'call', callee: item.body[0].type, args: stFields.map((fn) => assigned.get(fn)!) },
                        }];
                        changed = true;
                    }
                }
            }
            // Fold `return SPECTRUM_ONE * p;` when `p` has Spectrum/Radiance type (e.g. RGB color_to_pixel).
            if (item.body.length === 1 && item.body[0].kind === 'return' && item.body[0].value?.kind === 'binary'
                && item.body[0].value.op === '*') {
                const { left, right } = item.body[0].value;
                const isSpecParam = (e: Expr) => e.kind === 'ident' && item.params.some(
                    (p) => p.name === e.name && (p.type === 'Spectrum' || p.type === 'Radiance'),
                );
                if (left.kind === 'ident' && left.name === 'SPECTRUM_ONE' && isSpecParam(right)) {
                    item.body[0].value = right;
                    changed = true;
                } else if (right.kind === 'ident' && right.name === 'SPECTRUM_ONE' && isSpecParam(left)) {
                    item.body[0].value = left;
                    changed = true;
                }
            }
            // Strip redundant trailing `return;` in void functions so empty stubs collapse to `{}`.
            if (item.returnType === 'void' && item.body.length > 0) {
                const last = item.body[item.body.length - 1];
                if (last.kind === 'return' && last.value === null) {
                    item.body.pop();
                    changed = true;
                }
            }
        }
    }
    return changed;
}


// ============================================================================
// Pass 6C: Type-Aware SPECTRUM_ONE Identity Folding (`SPECTRUM_ONE * L -> L`)
// ============================================================================

export function foldSpectrumIdentities(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);
    const specType = resolveType(env, 'Spectrum');
    let changed = false;

    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const rwExpr = (e: Expr): Expr => {
            switch (e.kind) {
                case 'ident': case 'literal': return e;
                case 'paren': return { kind: 'paren', expr: rwExpr(e.expr) };
                case 'unary': return { ...e, operand: rwExpr(e.operand) };
                case 'binary': {
                    const l = rwExpr(e.left);
                    const r = rwExpr(e.right);
                    if (e.op === '*') {
                        if (l.kind === 'ident' && l.name === 'SPECTRUM_ONE' && inferExprType(r, scopes, env) === specType) {
                            changed = true;
                            return r;
                        }
                        if (r.kind === 'ident' && r.name === 'SPECTRUM_ONE' && inferExprType(l, scopes, env) === specType) {
                            changed = true;
                            return l;
                        }
                    }
                    return { kind: 'binary', op: e.op, left: l, right: r };
                }
                case 'assign': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
                case 'ternary': return { kind: 'ternary', cond: rwExpr(e.cond), then: rwExpr(e.then), else: rwExpr(e.else) };
                case 'member': return { kind: 'member', object: rwExpr(e.object), property: e.property };
                case 'index': return { kind: 'index', object: rwExpr(e.object), index: rwExpr(e.index) };
                case 'seq': return { kind: 'seq', exprs: e.exprs.map(rwExpr) };
                case 'call': return { ...e, args: e.args.map(rwExpr) };
            }
        };
        const rwStmt = (s: Stmt): Stmt => {
            switch (s.kind) {
                case 'block': {
                    scopes.push(new Map());
                    const stmts = s.stmts.map(rwStmt);
                    scopes.pop();
                    return { kind: 'block', stmts };
                }
                case 'var_stmt': {
                    const out: Stmt & { kind: 'var_stmt' } = {
                        ...s,
                        declarators: s.declarators.map((d) => ({ ...d, init: d.init ? rwExpr(d.init) : undefined })),
                    };
                    recordVarStmtInScope(out, scopes[scopes.length - 1], env);
                    return out;
                }
                case 'expr_stmt': return { kind: 'expr_stmt', expr: s.expr ? rwExpr(s.expr) : null };
                case 'if': return { kind: 'if', cond: rwExpr(s.cond), then: rwStmt(s.then), else: s.else ? rwStmt(s.else) : undefined };
                case 'for': {
                    scopes.push(new Map());
                    const init = s.init === null ? null
                        : s.init.kind === 'var_stmt' ? (rwStmt(s.init) as Stmt & { kind: 'var_stmt' })
                        : rwExpr(s.init);
                    const cond = s.cond ? rwExpr(s.cond) : null;
                    const update = s.update ? rwExpr(s.update) : null;
                    const body = rwStmt(s.body);
                    scopes.pop();
                    return { kind: 'for', init, cond, update, body };
                }
                case 'while': return { kind: 'while', cond: rwExpr(s.cond), body: rwStmt(s.body) };
                case 'do_while': return { kind: 'do_while', body: rwStmt(s.body), cond: rwExpr(s.cond) };
                case 'switch':
                    return {
                        kind: 'switch',
                        expr: rwExpr(s.expr),
                        cases: s.cases.map((c) => ({ test: c.test ? rwExpr(c.test) : null, stmts: c.stmts.map(rwStmt) })),
                    };
                case 'return': return { kind: 'return', value: s.value ? rwExpr(s.value) : null };
                case 'break': case 'continue': case 'discard': return s;
            }
        };
        item.body = item.body.map(rwStmt);
    }
    return changed;
}

// ============================================================================
// Pass 6D: Hoist Loop-Invariant Pure User-Function Calls Out of `for` Loops
// ============================================================================

function replaceExprMatchesInStmt(stmt: Stmt, target: Expr, replacementName: string): void {
    const rwExpr = (e: Expr): Expr => {
        if (exprEquals(e, target)) return { kind: 'ident', name: replacementName };
        switch (e.kind) {
            case 'ident': case 'literal': return e;
            case 'paren': return { kind: 'paren', expr: rwExpr(e.expr) };
            case 'unary': return { ...e, operand: rwExpr(e.operand) };
            case 'binary': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
            case 'assign': return { ...e, left: e.left, right: rwExpr(e.right) };
            case 'ternary': return { kind: 'ternary', cond: rwExpr(e.cond), then: rwExpr(e.then), else: rwExpr(e.else) };
            case 'member': return { kind: 'member', object: rwExpr(e.object), property: e.property };
            case 'index': return { kind: 'index', object: rwExpr(e.object), index: rwExpr(e.index) };
            case 'seq': return { kind: 'seq', exprs: e.exprs.map(rwExpr) };
            case 'call': return { ...e, args: e.args.map(rwExpr) };
        }
    };
    const rwStmt = (s: Stmt): void => {
        switch (s.kind) {
            case 'block': s.stmts.forEach(rwStmt); return;
            case 'var_stmt':
                for (const d of s.declarators) if (d.init) d.init = rwExpr(d.init);
                return;
            case 'expr_stmt': if (s.expr) s.expr = rwExpr(s.expr); return;
            case 'if': s.cond = rwExpr(s.cond); rwStmt(s.then); if (s.else) rwStmt(s.else); return;
            case 'for':
                if (s.init) {
                    if (s.init.kind === 'var_stmt') rwStmt(s.init);
                    else s.init = rwExpr(s.init);
                }
                if (s.cond) s.cond = rwExpr(s.cond);
                if (s.update) s.update = rwExpr(s.update);
                rwStmt(s.body);
                return;
            case 'while': case 'do_while': s.cond = rwExpr(s.cond); rwStmt(s.body); return;
            case 'switch':
                s.expr = rwExpr(s.expr);
                for (const c of s.cases) {
                    if (c.test) c.test = rwExpr(c.test);
                    c.stmts.forEach(rwStmt);
                }
                return;
            case 'return': if (s.value) s.value = rwExpr(s.value); return;
            case 'break': case 'continue': case 'discard': return;
        }
    };
    rwStmt(stmt);
}

function evalConstIntExpr(e: Expr, defines: Map<string, number>): number | null {
    switch (e.kind) {
        case 'literal':
            return e.litKind === 'int' || e.litKind === 'uint' ? Number.parseInt(e.raw, 0) : null;
        case 'ident':
            return defines.get(e.name) ?? null;
        case 'paren':
            return evalConstIntExpr(e.expr, defines);
        case 'unary': {
            const v = evalConstIntExpr(e.operand, defines);
            if (v === null) return null;
            if (e.op === '-') return -v;
            if (e.op === '+') return v;
            return null;
        }
        case 'binary': {
            const l = evalConstIntExpr(e.left, defines);
            const r = evalConstIntExpr(e.right, defines);
            if (l === null || r === null) return null;
            if (e.op === '+') return l + r;
            if (e.op === '-') return l - r;
            if (e.op === '*') return l * r;
            return null;
        }
        default:
            return null;
    }
}

function loopEntersAtLeastOnce(s: ForStmt, defines: Map<string, number>): boolean {
    if (!s.cond) return true;
    const cb = boolLiteral(s.cond);
    if (cb !== null) return cb;
    if (!s.init || s.init.kind !== 'var_stmt' || s.init.declarators.length !== 1) return false;
    const d = s.init.declarators[0];
    if (!d.init) return false;
    const start = evalConstIntExpr(d.init, defines);
    if (start === null) return false;
    const cond = s.cond.kind === 'paren' ? s.cond.expr : s.cond;
    if (cond.kind !== 'binary' || cond.left.kind !== 'ident' || cond.left.name !== d.name) return false;
    const limit = evalConstIntExpr(cond.right, defines);
    if (limit === null) return false;
    if (cond.op === '<') return start < limit;
    if (cond.op === '<=') return start <= limit;
    if (cond.op === '>') return start > limit;
    if (cond.op === '>=') return start >= limit;
    return false;
}

function stmtMayExit(s: Stmt): boolean {
    let exits = false;
    visitStmt(s, (node) => {
        if (node.kind === 'break' || node.kind === 'continue' || node.kind === 'return' || node.kind === 'discard') {
            exits = true;
            return false;
        }
    });
    return exits;
}

function stmtContainsExprMatch(s: Stmt, target: Expr): boolean {
    let found = false;
    visitStmt(s, () => {}, (e) => {
        if (exprEquals(e, target)) { found = true; return false; }
    });
    return found;
}

/** Hoist loop-invariant pure user-function declarations (e.g. `Spectrum mp = scene_medium_properties(med, ray.wl);`
 *  inside GRIN ODE loops when spatial `p` was eliminated) above their enclosing `for` loop. */
export function hoistLoopInvariantPureCalls(program: GlslProgram, cache?: AnalysisCache): boolean {
    const { pureFns, structNames, mutableGlobals, fnOutParams } = cache ? cache.pureFunctions(program) : computePureFunctions(program);
    const addGlobals = globalDependencies(program, mutableGlobals, fnOutParams);
    let changed = false;

    // Collect integer #define constants so `for (int i = 0; i < N; i++)` trip counts resolve statically.
    const intDefines = new Map<string, number>();
    // Moving a local to an outer block can also shadow a global used *after* the loop.
    const globals = new Set<string>();
    for (const item of program.items) {
        if (item.kind === 'var') for (const d of item.declarators) globals.add(d.name);
        if (item.kind === 'directive' && item.defineName) {
            globals.add(item.defineName);
            const body = item.defineBody?.trim();
            if (body && /^-?\d+$/.test(body)) intDefines.set(item.defineName, Number.parseInt(body, 10));
        }
        if ('name' in item) globals.add(item.name);
    }

    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const fnOuterNames = new Set<string>();
        for (const p of item.params) if (p.name) fnOuterNames.add(p.name);
        const processList = (stmts: Stmt[]): Stmt[] => {
            // Reserve the entire destination block before visiting any loop.
            for (const s of stmts) {
                if (s.kind === 'var_stmt') for (const d of s.declarators) fnOuterNames.add(d.name);
            }
            const out: Stmt[] = [];
            for (const s of stmts) {
                if (s.kind === 'block') {
                    out.push({ kind: 'block', stmts: processList(s.stmts) });
                    continue;
                }
                if (s.kind === 'if') {
                    const thenS = s.then.kind === 'block' ? { kind: 'block' as const, stmts: processList(s.then.stmts) } : s.then;
                    const elseS = s.else?.kind === 'block' ? { kind: 'block' as const, stmts: processList(s.else.stmts) } : s.else;
                    out.push({ ...s, then: thenS, else: elseS });
                    continue;
                }
                if (s.kind === 'for' && s.body.kind === 'block' && loopEntersAtLeastOnce(s, intDefines)) {
                    const bodyStmts = s.body.stmts;
                    const candidates = bodyStmts
                        .map((st, idx) => ({ st, idx }))
                        .filter(({ st }) => {
                            if (st.kind !== 'var_stmt' || st.declarators.length !== 1) return false;
                            const { name, init } = st.declarators[0];
                            // Check the whole expression. A pure callee can consume a fresh draw.
                            return init?.kind === 'call' && !init.receiver && pureFns.has(init.callee)
                                && !PURE_BUILTINS.has(init.callee) && !structNames.has(init.callee)
                                && !globals.has(name) && !fnOuterNames.has(name)
                                && isPureExpr(init, pureFns, structNames);
                        });
                    if (!candidates.length) {
                        out.push(s);
                        continue;
                    }

                    // Keep declarations separate from writes. A local must be
                    // declared exactly once and never reassigned, even through out arguments.
                    const written = new Set<string>();
                    const declared = new Map<string, number>();
                    collectWrittenIdentsInStmt(s, written, fnOutParams, declared);
                    const loopCalls = new Set<string>();
                    collectCallsInStmt(s, loopCalls);
                    addGlobals(loopCalls, 'writes', written);
                    const hoisted = candidates
                        .filter(({ st, idx }) => {
                            if (st.kind !== 'var_stmt') return false;
                            const { name, init } = st.declarators[0];
                            if (!init || declared.get(name) !== 1 || written.has(name)) return false;
                            const reads = new Set<string>();
                            const calls = new Set<string>();
                            collectIdentsInExpr(init, reads);
                            collectCallsInExpr(init, calls);
                            addGlobals(calls, 'reads', reads);
                            if (![...reads].every(id => !written.has(id) && !declared.has(id))) return false;
                            // Do not hoist past an early exit that guards an input of `init`
                            // (unless that early-exit branch itself already evaluates `init`).
                            for (let k = 0; k < idx; k++) {
                                const prev = bodyStmts[k];
                                if (!stmtMayExit(prev)) continue;
                                if (stmtContainsExprMatch(prev, init)) continue;
                                const guardRefs = new Set<string>();
                                if (prev.kind === 'if') collectIdentsInExpr(prev.cond, guardRefs);
                                else collectIdentsInStmt(prev, guardRefs);
                                for (const r of reads) {
                                    if (guardRefs.has(r)) return false;
                                }
                            }
                            return true;
                        })
                        .map(({ st }) => st);
                    if (hoisted.length > 0) {
                        changed = true;
                        const keptBody = bodyStmts.filter(st => !hoisted.includes(st));
                        const newFor: Stmt = { ...s, body: { kind: 'block', stmts: keptBody } };
                        for (const h of hoisted) {
                            if (h.kind === 'var_stmt' && h.declarators[0].init) {
                                fnOuterNames.add(h.declarators[0].name);
                                replaceExprMatchesInStmt(newFor, h.declarators[0].init, h.declarators[0].name);
                            }
                            out.push(h);
                        }
                        out.push(newFor);
                        continue;
                    }
                }
                out.push(s);
            }
            return out;
        };
        item.body = processList(item.body);
    }
    return changed;
}
