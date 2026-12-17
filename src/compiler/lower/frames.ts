// compiler/lower/frames.ts
// Surface-frame narrowing passes:
//   - Lazy Euclidean tangent frame (Hit.frame -> Hit.n; local ONB in BSDF samplers)
//   - Redundant Hit.ng alias elimination (non-smooth scenes where hit.ng == hit.n)

import type { Expr, FnDefNode, GlslProgram, Stmt } from './ast.js';
import {
    type AnalysisCache,
    type TypeEnv,
    buildTypeEnv,
    cloneExpr,
    collectIdentsInStmt,
    computePureFunctions,
    exprEquals,
    fnInitScope,
    inferExprType,
    isSimpleAtom,
    recordVarStmtInScope,
    resolveType,
} from './analysis.js';

// ============================================================================
// Pass 5A: Lazy Euclidean Tangent Frame (Hit.frame -> Hit.n)
// ============================================================================

const KNOWN_UNIT_NORMAL_FNS = new Set([
    'normalize', 'sphere_normal', 'box_normal', 'cylinder_normal',
    'disk_normal', 'quad_normal', 'plane_normal', 'halfspace_normal',
    'tangle_normal',
]);

function evalConstNumber(e: Expr): number | null {
    if (e.kind === 'paren') return evalConstNumber(e.expr);
    if (e.kind === 'literal' && (e.litKind === 'float' || e.litKind === 'int')) return Number(e.raw);
    if (e.kind === 'unary' && e.prefix && e.op === '-') {
        const v = evalConstNumber(e.operand);
        return v === null ? null : -v;
    }
    return null;
}

function isKnownNormalized(e: Expr, hitTypeCheck: (x: Expr) => boolean): boolean {
    if (e.kind === 'paren') return isKnownNormalized(e.expr, hitTypeCheck);
    if (e.kind === 'unary' && e.prefix && e.op === '-') return isKnownNormalized(e.operand, hitTypeCheck);
    if (e.kind === 'call') {
        if (KNOWN_UNIT_NORMAL_FNS.has(e.callee)) return true;
        if (e.callee === 'vec3' && e.args.length === 3) {
            const x = evalConstNumber(e.args[0]);
            const y = evalConstNumber(e.args[1]);
            const z = evalConstNumber(e.args[2]);
            if (x !== null && y !== null && z !== null) {
                const len2 = x * x + y * y + z * z;
                return Math.abs(len2 - 1.0) < 1e-4;
            }
        }
    }
    if (e.kind === 'ident' && e.name === 'best_n') return true;
    if (e.kind === 'member' && (e.property === 'ng' || e.property === 'n') && hitTypeCheck(e.object)) {
        return true;
    }
    return false;
}

function isEuclideanAmbientFrame(fn: FnDefNode): boolean {
    if (fn.params.length !== 2 || fn.returnType !== 'Frame') return false;
    const pName = fn.params[0].name;
    if (!pName) return true;
    // Every occurrence of `pName` in fn.body must be directly as an arg of `return Frame(...)`.
    let valid = true;
    function checkExpr(e: Expr, allowDirectP: boolean): void {
        if (!valid) return;
        switch (e.kind) {
            case 'ident':
                if (e.name === pName && !allowDirectP) valid = false;
                break;
            case 'literal': break;
            case 'paren': checkExpr(e.expr, allowDirectP); break;
            case 'unary': checkExpr(e.operand, false); break;
            case 'binary': checkExpr(e.left, false); checkExpr(e.right, false); break;
            case 'assign': checkExpr(e.left, false); checkExpr(e.right, false); break;
            case 'ternary': checkExpr(e.cond, false); checkExpr(e.then, false); checkExpr(e.else, false); break;
            case 'member': checkExpr(e.object, false); break;
            case 'index': checkExpr(e.object, false); checkExpr(e.index, false); break;
            case 'seq': for (const x of e.exprs) checkExpr(x, false); break;
            case 'call': {
                const isFrameCtor = e.callee === 'Frame';
                for (const a of e.args) checkExpr(a, isFrameCtor);
                break;
            }
        }
    }
    function checkStmt(s: Stmt): void {
        if (!valid) return;
        switch (s.kind) {
            case 'block': for (const x of s.stmts) checkStmt(x); break;
            case 'var_stmt': for (const d of s.declarators) if (d.init) checkExpr(d.init, false); break;
            case 'expr_stmt': if (s.expr) checkExpr(s.expr, false); break;
            case 'return': if (s.value) checkExpr(s.value, false); break;
            default: valid = false; break;
        }
    }
    for (const s of fn.body) checkStmt(s);
    return valid;
}

export function lazyEuclideanFrame(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);
    const hitStruct = env.structs.get('Hit');
    const frameStruct = env.structs.get('Frame');
    if (!hitStruct || !frameStruct) return false;
    const frameFieldIdx = hitStruct.fields.findIndex((f) => f.name === 'frame' && resolveType(env, f.type) === 'Frame');
    if (frameFieldIdx < 0) return false;
    if (hitStruct.fields.some((f) => f.name === 'n')) return false;
    if (!frameStruct.fields.some((f) => f.name === 'n')) return false;

    const afDefs = program.items.filter((it): it is FnDefNode => it.kind === 'fn_def' && it.name === 'ambient_frame');
    if (afDefs.length !== 1 || !isEuclideanAmbientFrame(afDefs[0])) return false;

    const { pureFns } = cache ? cache.pureFunctions(program) : computePureFunctions(program);
    if (!pureFns.has('ambient_frame')) return false;

    // Validate all Hit / Frame usages across the entire program before rewriting.
    let eligible = true;
    const checkAll = () => {
        for (const item of program.items) {
            if (item.kind !== 'fn_def') continue;
            const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
            const checkExpr = (e: Expr, isDirectFrameWriteLhs: boolean, isOutArg: boolean): void => {
                if (!eligible) return;
                switch (e.kind) {
                    case 'ident':
                    case 'literal':
                        break;
                    case 'paren':
                        checkExpr(e.expr, isDirectFrameWriteLhs, isOutArg);
                        break;
                    case 'unary':
                        checkExpr(e.operand, false, e.op === '++' || e.op === '--');
                        break;
                    case 'binary':
                        checkExpr(e.left, false, false);
                        checkExpr(e.right, false, false);
                        break;
                    case 'assign': {
                        // Only allowed write to Hit.frame is `lhs.frame = ambient_frame(p, n)`.
                        if (e.left.kind === 'member' && e.left.property === 'frame'
                            && inferExprType(e.left.object, scopes, env) === 'Hit') {
                            if (e.op !== '=' || !isSimpleAtom(e.left.object)
                                || e.right.kind !== 'call' || e.right.callee !== 'ambient_frame'
                                || e.right.args.length !== 2) {
                                eligible = false;
                                return;
                            }
                            checkExpr(e.left.object, false, false);
                            checkExpr(e.right.args[0], false, false);
                            checkExpr(e.right.args[1], false, false);
                            return;
                        }
                        checkExpr(e.left, false, true);
                        checkExpr(e.right, false, false);
                        break;
                    }
                    case 'ternary':
                        checkExpr(e.cond, false, false);
                        checkExpr(e.then, false, false);
                        checkExpr(e.else, false, false);
                        break;
                    case 'member': {
                        const baseT = inferExprType(e.object, scopes, env);
                        if (baseT === 'Frame' && e.property === 'p') {
                            eligible = false;
                            return;
                        }
                        if (baseT === 'Hit' && e.property === 'frame') {
                            if (isOutArg || !isSimpleAtom(e.object)) {
                                eligible = false;
                                return;
                            }
                        }
                        checkExpr(e.object, false, isOutArg);
                        break;
                    }
                    case 'index':
                        checkExpr(e.object, false, isOutArg);
                        checkExpr(e.index, false, false);
                        break;
                    case 'seq':
                        for (const x of e.exprs) checkExpr(x, false, false);
                        break;
                    case 'call': {
                        if (e.callee === 'Hit') { eligible = false; return; }
                        const mask = env.outParamMask.get(e.callee);
                        for (let i = 0; i < e.args.length; i++) {
                            checkExpr(e.args[i], false, Boolean(mask?.[i]));
                        }
                        break;
                    }
                }
            };
            const checkStmt = (s: Stmt): void => {
                if (!eligible) return;
                switch (s.kind) {
                    case 'block': {
                        scopes.push(new Map());
                        for (const st of s.stmts) checkStmt(st);
                        scopes.pop();
                        break;
                    }
                    case 'var_stmt':
                        for (const d of s.declarators) if (d.init) checkExpr(d.init, false, false);
                        recordVarStmtInScope(s, scopes[scopes.length - 1], env);
                        break;
                    case 'expr_stmt':
                        if (s.expr) checkExpr(s.expr, false, false);
                        break;
                    case 'if':
                        checkExpr(s.cond, false, false);
                        checkStmt(s.then);
                        if (s.else) checkStmt(s.else);
                        break;
                    case 'for':
                        scopes.push(new Map());
                        if (s.init) {
                            if (s.init.kind === 'var_stmt') checkStmt(s.init);
                            else checkExpr(s.init, false, false);
                        }
                        if (s.cond) checkExpr(s.cond, false, false);
                        if (s.update) checkExpr(s.update, false, false);
                        checkStmt(s.body);
                        scopes.pop();
                        break;
                    case 'while':
                    case 'do_while':
                        checkExpr(s.cond, false, false);
                        checkStmt(s.body);
                        break;
                    case 'switch':
                        checkExpr(s.expr, false, false);
                        for (const c of s.cases) {
                            if (c.test) checkExpr(c.test, false, false);
                            for (const st of c.stmts) checkStmt(st);
                        }
                        break;
                    case 'return':
                        if (s.value) checkExpr(s.value, false, false);
                        break;
                    case 'break': case 'continue': case 'discard':
                        break;
                }
            };
            for (const s of item.body) checkStmt(s);
        }
    };
    checkAll();
    if (!eligible) return false;

    // Rewrite Hit.frame -> Direction n, writes -> hit.n = ..., reads of .frame.n -> .n,
    // and whole .frame reads -> ambient_frame(hit.p, hit.n) (hoisted when read 2+ times).
    hitStruct.fields[frameFieldIdx] = { qualifiers: [], type: 'Direction', name: 'n' };

    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const isHitExpr = (x: Expr) => inferExprType(x, scopes, env) === 'Hit';

        // Step 1: rewrite writes `lhs.frame = ambient_frame(p, n)` and reads `lhs.frame.n -> lhs.n`.
        const rewritePass1Expr = (e: Expr): Expr => {
            switch (e.kind) {
                case 'ident':
                case 'literal':
                    return e;
                case 'paren':
                    return { kind: 'paren', expr: rewritePass1Expr(e.expr) };
                case 'unary':
                    return { ...e, operand: rewritePass1Expr(e.operand) };
                case 'binary':
                    return { ...e, left: rewritePass1Expr(e.left), right: rewritePass1Expr(e.right) };
                case 'assign': {
                    if (e.op === '=' && e.left.kind === 'member' && e.left.property === 'frame'
                        && isHitExpr(e.left.object)
                        && e.right.kind === 'call' && e.right.callee === 'ambient_frame'
                        && e.right.args.length === 2) {
                        const lhsObj = rewritePass1Expr(e.left.object);
                        const rawN = rewritePass1Expr(e.right.args[1]);
                        // Normalize unless already a unit vector or a flip of hit.n / hit.ng.
                        const rhsN = isKnownNormalized(rawN, isHitExpr)
                            ? rawN
                            : { kind: 'call' as const, callee: 'normalize', args: [rawN] };
                        return {
                            kind: 'assign',
                            op: '=',
                            left: { kind: 'member', object: lhsObj, property: 'n' },
                            right: rhsN,
                        };
                    }
                    return { ...e, left: rewritePass1Expr(e.left), right: rewritePass1Expr(e.right) };
                }
                case 'ternary':
                    return {
                        kind: 'ternary',
                        cond: rewritePass1Expr(e.cond),
                        then: rewritePass1Expr(e.then),
                        else: rewritePass1Expr(e.else),
                    };
                case 'member': {
                    if (e.property === 'n' && e.object.kind === 'member' && e.object.property === 'frame'
                        && isHitExpr(e.object.object)) {
                        return { kind: 'member', object: rewritePass1Expr(e.object.object), property: 'n' };
                    }
                    return { kind: 'member', object: rewritePass1Expr(e.object), property: e.property };
                }
                case 'index':
                    return { kind: 'index', object: rewritePass1Expr(e.object), index: rewritePass1Expr(e.index) };
                case 'seq':
                    return { kind: 'seq', exprs: e.exprs.map(rewritePass1Expr) };
                case 'call':
                    return { ...e, args: e.args.map(rewritePass1Expr) };
            }
        };

        const rewritePass1Stmt = (s: Stmt): Stmt => {
            switch (s.kind) {
                case 'block': {
                    scopes.push(new Map());
                    const stmts = s.stmts.map(rewritePass1Stmt);
                    scopes.pop();
                    return { kind: 'block', stmts };
                }
                case 'var_stmt': {
                    const out: Stmt & { kind: 'var_stmt' } = {
                        ...s,
                        declarators: s.declarators.map((d) => ({
                            ...d,
                            init: d.init ? rewritePass1Expr(d.init) : undefined,
                        })),
                    };
                    recordVarStmtInScope(out, scopes[scopes.length - 1], env);
                    return out;
                }
                case 'expr_stmt':
                    return { kind: 'expr_stmt', expr: s.expr ? rewritePass1Expr(s.expr) : null };
                case 'if':
                    return {
                        kind: 'if',
                        cond: rewritePass1Expr(s.cond),
                        then: rewritePass1Stmt(s.then),
                        else: s.else ? rewritePass1Stmt(s.else) : undefined,
                    };
                case 'for': {
                    scopes.push(new Map());
                    const init = s.init === null
                        ? null
                        : s.init.kind === 'var_stmt'
                            ? (rewritePass1Stmt(s.init) as Stmt & { kind: 'var_stmt' })
                            : rewritePass1Expr(s.init);
                    const cond = s.cond ? rewritePass1Expr(s.cond) : null;
                    const update = s.update ? rewritePass1Expr(s.update) : null;
                    const body = rewritePass1Stmt(s.body);
                    scopes.pop();
                    return { kind: 'for', init, cond, update, body };
                }
                case 'while':
                    return { kind: 'while', cond: rewritePass1Expr(s.cond), body: rewritePass1Stmt(s.body) };
                case 'do_while':
                    return { kind: 'do_while', body: rewritePass1Stmt(s.body), cond: rewritePass1Expr(s.cond) };
                case 'switch':
                    return {
                        kind: 'switch',
                        expr: rewritePass1Expr(s.expr),
                        cases: s.cases.map((c) => ({
                            test: c.test ? rewritePass1Expr(c.test) : null,
                            stmts: c.stmts.map(rewritePass1Stmt),
                        })),
                    };
                case 'return':
                    return { kind: 'return', value: s.value ? rewritePass1Expr(s.value) : null };
                case 'break': case 'continue': case 'discard':
                    return s;
            }
        };
        item.body = item.body.map(rewritePass1Stmt);

        // Step 2: count remaining whole `<hit>.frame` reads inside this function.
        // Hoist `Frame _frame = ambient_frame(hit.p, hit.n);` when a read-only Hit parameter
        // reads `.frame` 2+ times (e.g. ggx_eval/sample/pdf, rough_dielectric_*).
        const wholeReads = new Map<string, number>();
        const mutatedParams = new Set<string>();
        const readOnlyHitParams = new Set(
            item.params
                .filter((p) => p.name && resolveType(env, p.type) === 'Hit'
                    && !p.qualifiers.includes('out') && !p.qualifiers.includes('inout'))
                .map((p) => p.name!),
        );
        const isUnshadowedParam = (name: string, scopes: Array<Map<string, string>>): boolean => {
            for (let i = 1; i < scopes.length; i++) if (scopes[i].has(name)) return false;
            return true;
        };
        const rootIdentName = (e: Expr): string | null => {
            let root = e;
            while (root.kind === 'member' || root.kind === 'index' || root.kind === 'paren') {
                root = root.kind === 'paren' ? root.expr : root.object;
            }
            return root.kind === 'ident' ? root.name : null;
        };
        const scanScopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const scanExpr = (e: Expr): void => {
            switch (e.kind) {
                case 'ident': case 'literal': break;
                case 'paren': scanExpr(e.expr); break;
                case 'unary': scanExpr(e.operand); break;
                case 'binary': scanExpr(e.left); scanExpr(e.right); break;
                case 'assign': {
                    const name = rootIdentName(e.left);
                    if (name && isUnshadowedParam(name, scanScopes)) mutatedParams.add(name);
                    scanExpr(e.left);
                    scanExpr(e.right);
                    break;
                }
                case 'ternary': scanExpr(e.cond); scanExpr(e.then); scanExpr(e.else); break;
                case 'member':
                    if (e.property === 'frame' && inferExprType(e.object, scanScopes, env) === 'Hit') {
                        if (e.object.kind === 'ident' && isUnshadowedParam(e.object.name, scanScopes)) {
                            wholeReads.set(e.object.name, (wholeReads.get(e.object.name) ?? 0) + 1);
                        }
                    }
                    scanExpr(e.object);
                    break;
                case 'index': scanExpr(e.object); scanExpr(e.index); break;
                case 'seq': for (const x of e.exprs) scanExpr(x); break;
                case 'call': {
                    const mask = env.outParamMask.get(e.callee);
                    for (let i = 0; i < e.args.length; i++) {
                        if (mask?.[i]) {
                            const name = rootIdentName(e.args[i]);
                            if (name && isUnshadowedParam(name, scanScopes)) mutatedParams.add(name);
                        }
                        scanExpr(e.args[i]);
                    }
                    break;
                }
            }
        };
        const scanStmt = (s: Stmt): void => {
            switch (s.kind) {
                case 'block': scanScopes.push(new Map()); for (const st of s.stmts) scanStmt(st); scanScopes.pop(); break;
                case 'var_stmt':
                    for (const d of s.declarators) if (d.init) scanExpr(d.init);
                    recordVarStmtInScope(s, scanScopes[scanScopes.length - 1], env);
                    break;
                case 'expr_stmt': if (s.expr) scanExpr(s.expr); break;
                case 'if': scanExpr(s.cond); scanStmt(s.then); if (s.else) scanStmt(s.else); break;
                case 'for':
                    scanScopes.push(new Map());
                    if (s.init) { if (s.init.kind === 'var_stmt') scanStmt(s.init); else scanExpr(s.init); }
                    if (s.cond) scanExpr(s.cond);
                    if (s.update) scanExpr(s.update);
                    scanStmt(s.body);
                    scanScopes.pop();
                    break;
                case 'while': case 'do_while': scanExpr(s.cond); scanStmt(s.body); break;
                case 'switch':
                    scanExpr(s.expr);
                    for (const c of s.cases) {
                        if (c.test) scanExpr(c.test);
                        for (const st of c.stmts) scanStmt(st);
                    }
                    break;
                case 'return': if (s.value) scanExpr(s.value); break;
                case 'break': case 'continue': case 'discard': break;
            }
        };
        for (const s of item.body) scanStmt(s);

        const hoisted = new Map<string, string>();
        const usedIdents = new Set<string>();
        for (const s of item.body) collectIdentsInStmt(s, usedIdents);
        const hoistDecls: Stmt[] = [];
        for (const [paramName, count] of wholeReads) {
            if (count >= 2 && readOnlyHitParams.has(paramName) && !mutatedParams.has(paramName)) {
                let localName = '_frame';
                let k = 1;
                while (usedIdents.has(localName)) localName = `_frame${k++}`;
                usedIdents.add(localName);
                hoisted.set(paramName, localName);
                hoistDecls.push({
                    kind: 'var_stmt',
                    qualifiers: [],
                    type: 'Frame',
                    declarators: [{
                        name: localName,
                        init: {
                            kind: 'call',
                            callee: 'ambient_frame',
                            args: [
                                { kind: 'member', object: { kind: 'ident', name: paramName }, property: 'p' },
                                { kind: 'member', object: { kind: 'ident', name: paramName }, property: 'n' },
                            ],
                        },
                    }],
                });
            }
        }

        const rwScopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const rewritePass2Expr = (e: Expr): Expr => {
            switch (e.kind) {
                case 'ident': case 'literal': return e;
                case 'paren': return { kind: 'paren', expr: rewritePass2Expr(e.expr) };
                case 'unary': return { ...e, operand: rewritePass2Expr(e.operand) };
                case 'binary': return { ...e, left: rewritePass2Expr(e.left), right: rewritePass2Expr(e.right) };
                case 'assign': return { ...e, left: rewritePass2Expr(e.left), right: rewritePass2Expr(e.right) };
                case 'ternary':
                    return {
                        kind: 'ternary',
                        cond: rewritePass2Expr(e.cond),
                        then: rewritePass2Expr(e.then),
                        else: rewritePass2Expr(e.else),
                    };
                case 'member':
                    if (e.property === 'frame' && inferExprType(e.object, rwScopes, env) === 'Hit') {
                        if (e.object.kind === 'ident' && hoisted.has(e.object.name) && isUnshadowedParam(e.object.name, rwScopes)) {
                            return { kind: 'ident', name: hoisted.get(e.object.name)! };
                        }
                        const base = rewritePass2Expr(e.object);
                        return {
                            kind: 'call',
                            callee: 'ambient_frame',
                            args: [
                                { kind: 'member', object: cloneExpr(base), property: 'p' },
                                { kind: 'member', object: cloneExpr(base), property: 'n' },
                            ],
                        };
                    }
                    return { kind: 'member', object: rewritePass2Expr(e.object), property: e.property };
                case 'index': return { kind: 'index', object: rewritePass2Expr(e.object), index: rewritePass2Expr(e.index) };
                case 'seq': return { kind: 'seq', exprs: e.exprs.map(rewritePass2Expr) };
                case 'call': return { ...e, args: e.args.map(rewritePass2Expr) };
            }
        };
        const rewritePass2Stmt = (s: Stmt): Stmt => {
            switch (s.kind) {
                case 'block': {
                    rwScopes.push(new Map());
                    const stmts = s.stmts.map(rewritePass2Stmt);
                    rwScopes.pop();
                    return { kind: 'block', stmts };
                }
                case 'var_stmt': {
                    const out: Stmt & { kind: 'var_stmt' } = {
                        ...s,
                        declarators: s.declarators.map((d) => ({
                            ...d,
                            init: d.init ? rewritePass2Expr(d.init) : undefined,
                        })),
                    };
                    recordVarStmtInScope(out, rwScopes[rwScopes.length - 1], env);
                    return out;
                }
                case 'expr_stmt': return { kind: 'expr_stmt', expr: s.expr ? rewritePass2Expr(s.expr) : null };
                case 'if':
                    return {
                        kind: 'if',
                        cond: rewritePass2Expr(s.cond),
                        then: rewritePass2Stmt(s.then),
                        else: s.else ? rewritePass2Stmt(s.else) : undefined,
                    };
                case 'for': {
                    rwScopes.push(new Map());
                    const init = s.init === null
                        ? null
                        : s.init.kind === 'var_stmt'
                            ? (rewritePass2Stmt(s.init) as Stmt & { kind: 'var_stmt' })
                            : rewritePass2Expr(s.init);
                    const cond = s.cond ? rewritePass2Expr(s.cond) : null;
                    const update = s.update ? rewritePass2Expr(s.update) : null;
                    const body = rewritePass2Stmt(s.body);
                    rwScopes.pop();
                    return { kind: 'for', init, cond, update, body };
                }
                case 'while': return { kind: 'while', cond: rewritePass2Expr(s.cond), body: rewritePass2Stmt(s.body) };
                case 'do_while': return { kind: 'do_while', body: rewritePass2Stmt(s.body), cond: rewritePass2Expr(s.cond) };
                case 'switch':
                    return {
                        kind: 'switch',
                        expr: rewritePass2Expr(s.expr),
                        cases: s.cases.map((c) => ({
                            test: c.test ? rewritePass2Expr(c.test) : null,
                            stmts: c.stmts.map(rewritePass2Stmt),
                        })),
                    };
                case 'return': return { kind: 'return', value: s.value ? rewritePass2Expr(s.value) : null };
                case 'break': case 'continue': case 'discard': return s;
            }
        };
        item.body = [...hoistDecls, ...item.body.map(rewritePass2Stmt)];
    }

    // Drop the redundant `normalize(n)` inside ambient_frame(p, n) only when every
    // surviving call in the program passes a proven-unit direction (custom illustration
    // shaders may call ambient_frame with arbitrary unnormalized directions).
    let allAfCallsUnit = true;
    for (const item of program.items) {
        if (item.kind !== 'fn_def' || !allAfCallsUnit) continue;
        const callScopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const isHit = (o: Expr) => inferExprType(o, callScopes, env) === 'Hit';
        const walkE = (e: Expr): void => {
            if (!allAfCallsUnit) return;
            switch (e.kind) {
                case 'ident': case 'literal': break;
                case 'paren': walkE(e.expr); break;
                case 'unary': walkE(e.operand); break;
                case 'binary': walkE(e.left); walkE(e.right); break;
                case 'assign': walkE(e.left); walkE(e.right); break;
                case 'ternary': walkE(e.cond); walkE(e.then); walkE(e.else); break;
                case 'member': walkE(e.object); break;
                case 'index': walkE(e.object); walkE(e.index); break;
                case 'seq': for (const x of e.exprs) walkE(x); break;
                case 'call':
                    if (e.callee === 'ambient_frame') {
                        if (e.args.length !== 2 || !isKnownNormalized(e.args[1], isHit)) {
                            allAfCallsUnit = false;
                            return;
                        }
                    }
                    for (const a of e.args) walkE(a);
                    break;
            }
        };
        const walkS = (s: Stmt): void => {
            if (!allAfCallsUnit) return;
            switch (s.kind) {
                case 'block': callScopes.push(new Map()); for (const st of s.stmts) walkS(st); callScopes.pop(); break;
                case 'var_stmt':
                    for (const d of s.declarators) if (d.init) walkE(d.init);
                    recordVarStmtInScope(s, callScopes[callScopes.length - 1], env);
                    break;
                case 'expr_stmt': if (s.expr) walkE(s.expr); break;
                case 'if': walkE(s.cond); walkS(s.then); if (s.else) walkS(s.else); break;
                case 'for':
                    callScopes.push(new Map());
                    if (s.init) { if (s.init.kind === 'var_stmt') walkS(s.init); else walkE(s.init); }
                    if (s.cond) walkE(s.cond);
                    if (s.update) walkE(s.update);
                    walkS(s.body);
                    callScopes.pop();
                    break;
                case 'while': case 'do_while': walkE(s.cond); walkS(s.body); break;
                case 'switch':
                    walkE(s.expr);
                    for (const c of s.cases) {
                        if (c.test) walkE(c.test);
                        for (const st of c.stmts) walkS(st);
                    }
                    break;
                case 'return': if (s.value) walkE(s.value); break;
                case 'break': case 'continue': case 'discard': break;
            }
        };
        for (const s of item.body) walkS(s);
    }

    const afFn = afDefs[0];
    const nParam = afFn.params[1]?.name;
    if (allAfCallsUnit && nParam) {
        for (const st of afFn.body) {
            if (st.kind === 'var_stmt') {
                for (const d of st.declarators) {
                    if (d.init && d.init.kind === 'call' && d.init.callee === 'normalize'
                        && d.init.args.length === 1 && d.init.args[0].kind === 'ident'
                        && d.init.args[0].name === nParam) {
                        d.init = { kind: 'ident', name: nParam };
                    }
                }
            }
        }
    }

    return true;
}

// ============================================================================
// Pass 5B: Redundant Hit.ng Alias Elimination (when hit.ng == hit.n everywhere)
// ============================================================================

function matchHitFieldAssign(s: Stmt, scopes: Array<Map<string, string>>, env: TypeEnv):
    { base: Expr; field: 'n' | 'ng'; rhs: Expr } | null {
    if (s.kind !== 'expr_stmt' || !s.expr || s.expr.kind !== 'assign' || s.expr.op !== '=') return null;
    const lhs = s.expr.left;
    if (lhs.kind !== 'member' || (lhs.property !== 'n' && lhs.property !== 'ng')) return null;
    if (inferExprType(lhs.object, scopes, env) !== 'Hit') return null;
    if (!isSimpleAtom(lhs.object)) return null;
    return { base: lhs.object, field: lhs.property, rhs: s.expr.right };
}

function isNegatedField(e: Expr, base: Expr, field: 'n' | 'ng'): boolean {
    return e.kind === 'unary' && e.prefix && e.op === '-'
        && e.operand.kind === 'member' && e.operand.property === field
        && exprEquals(e.operand.object, base);
}

function isSameField(e: Expr, base: Expr, field: 'n' | 'ng'): boolean {
    return e.kind === 'member' && e.property === field && exprEquals(e.object, base);
}

export function eliminateRedundantHitNg(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);
    const hitStruct = env.structs.get('Hit');
    if (!hitStruct) return false;
    if (!hitStruct.fields.some((f) => f.name === 'n') || !hitStruct.fields.some((f) => f.name === 'ng')) {
        return false;
    }

    // Verify that EVERY write to Hit.n or Hit.ng in the entire program occurs in one of the
    // 3 exact alias-preserving adjacent pairs:
    //   1) h.n = E; h.ng = h.n;
    //   2) h.ng = E; h.n = h.ng;
    //   3) h.n = -h.n; h.ng = -h.ng;   (in either order)
    let eligible = true;
    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const checkExprNoWrite = (e: Expr, isOutArg: boolean): void => {
            if (!eligible) return;
            switch (e.kind) {
                case 'ident': case 'literal': break;
                case 'paren': checkExprNoWrite(e.expr, isOutArg); break;
                case 'unary': checkExprNoWrite(e.operand, e.op === '++' || e.op === '--'); break;
                case 'binary': checkExprNoWrite(e.left, false); checkExprNoWrite(e.right, false); break;
                case 'assign':
                    checkExprNoWrite(e.left, true);
                    checkExprNoWrite(e.right, false);
                    break;
                case 'ternary':
                    checkExprNoWrite(e.cond, false);
                    checkExprNoWrite(e.then, false);
                    checkExprNoWrite(e.else, false);
                    break;
                case 'member':
                    if (isOutArg && (e.property === 'n' || e.property === 'ng')
                        && inferExprType(e.object, scopes, env) === 'Hit') {
                        eligible = false;
                        return;
                    }
                    checkExprNoWrite(e.object, isOutArg);
                    break;
                case 'index': checkExprNoWrite(e.object, isOutArg); checkExprNoWrite(e.index, false); break;
                case 'seq': for (const x of e.exprs) checkExprNoWrite(x, false); break;
                case 'call': {
                    if (e.callee === 'Hit') { eligible = false; return; }
                    const mask = env.outParamMask.get(e.callee);
                    for (let i = 0; i < e.args.length; i++) {
                        checkExprNoWrite(e.args[i], Boolean(mask?.[i]));
                    }
                    break;
                }
            }
        };
        const checkList = (stmts: Stmt[]): void => {
            for (let i = 0; i < stmts.length && eligible; i++) {
                const a = matchHitFieldAssign(stmts[i], scopes, env);
                if (a) {
                    const b = i + 1 < stmts.length ? matchHitFieldAssign(stmts[i + 1], scopes, env) : null;
                    if (!b || !exprEquals(a.base, b.base)) { eligible = false; return; }
                    const pair1 = a.field === 'n' && b.field === 'ng' && isSameField(b.rhs, a.base, 'n');
                    const pair2 = a.field === 'ng' && b.field === 'n' && isSameField(b.rhs, a.base, 'ng');
                    const pair3 = (a.field === 'n' && b.field === 'ng' && isNegatedField(a.rhs, a.base, 'n') && isNegatedField(b.rhs, b.base, 'ng'))
                        || (a.field === 'ng' && b.field === 'n' && isNegatedField(a.rhs, a.base, 'ng') && isNegatedField(b.rhs, b.base, 'n'));
                    if (!pair1 && !pair2 && !pair3) { eligible = false; return; }
                    checkExprNoWrite(a.rhs, false);
                    checkExprNoWrite(b.rhs, false);
                    i++; // consumed pair
                    continue;
                }
                checkStmt(stmts[i]);
            }
        };
        const checkStmt = (s: Stmt): void => {
            if (!eligible) return;
            switch (s.kind) {
                case 'block':
                    scopes.push(new Map());
                    checkList(s.stmts);
                    scopes.pop();
                    break;
                case 'var_stmt':
                    for (const d of s.declarators) if (d.init) checkExprNoWrite(d.init, false);
                    recordVarStmtInScope(s, scopes[scopes.length - 1], env);
                    break;
                case 'expr_stmt':
                    if (s.expr) checkExprNoWrite(s.expr, false);
                    break;
                case 'if':
                    checkExprNoWrite(s.cond, false);
                    checkStmt(s.then);
                    if (s.else) checkStmt(s.else);
                    break;
                case 'for':
                    scopes.push(new Map());
                    if (s.init) { if (s.init.kind === 'var_stmt') checkStmt(s.init); else checkExprNoWrite(s.init, false); }
                    if (s.cond) checkExprNoWrite(s.cond, false);
                    if (s.update) checkExprNoWrite(s.update, false);
                    checkStmt(s.body);
                    scopes.pop();
                    break;
                case 'while': case 'do_while':
                    checkExprNoWrite(s.cond, false);
                    checkStmt(s.body);
                    break;
                case 'switch':
                    checkExprNoWrite(s.expr, false);
                    for (const c of s.cases) {
                        if (c.test) checkExprNoWrite(c.test, false);
                        checkList(c.stmts);
                    }
                    break;
                case 'return':
                    if (s.value) checkExprNoWrite(s.value, false);
                    break;
                case 'break': case 'continue': case 'discard':
                    break;
            }
        };
        checkList(item.body);
    }
    if (!eligible) return false;

    // Rewrite: collapse pairs to write only `.n`, and replace all reads `.ng` -> `.n`.
    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const rwExpr = (e: Expr): Expr => {
            switch (e.kind) {
                case 'ident': case 'literal': return e;
                case 'paren': return { kind: 'paren', expr: rwExpr(e.expr) };
                case 'unary': return { ...e, operand: rwExpr(e.operand) };
                case 'binary': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
                case 'assign': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
                case 'ternary': return { kind: 'ternary', cond: rwExpr(e.cond), then: rwExpr(e.then), else: rwExpr(e.else) };
                case 'member':
                    if (e.property === 'ng' && inferExprType(e.object, scopes, env) === 'Hit') {
                        return { kind: 'member', object: rwExpr(e.object), property: 'n' };
                    }
                    return { kind: 'member', object: rwExpr(e.object), property: e.property };
                case 'index': return { kind: 'index', object: rwExpr(e.object), index: rwExpr(e.index) };
                case 'seq': return { kind: 'seq', exprs: e.exprs.map(rwExpr) };
                case 'call': return { ...e, args: e.args.map(rwExpr) };
            }
        };
        const rwList = (stmts: Stmt[]): Stmt[] => {
            const out: Stmt[] = [];
            for (let i = 0; i < stmts.length; i++) {
                const a = matchHitFieldAssign(stmts[i], scopes, env);
                if (a && i + 1 < stmts.length) {
                    const b = matchHitFieldAssign(stmts[i + 1], scopes, env)!;
                    if (a.field === 'n' && b.field === 'ng') {
                        out.push({
                            kind: 'expr_stmt',
                            expr: { kind: 'assign', op: '=', left: { kind: 'member', object: rwExpr(a.base), property: 'n' }, right: rwExpr(a.rhs) },
                        });
                        i++;
                        continue;
                    } else if (a.field === 'ng' && b.field === 'n') {
                        out.push({
                            kind: 'expr_stmt',
                            expr: { kind: 'assign', op: '=', left: { kind: 'member', object: rwExpr(a.base), property: 'n' }, right: rwExpr(a.rhs) },
                        });
                        i++;
                        continue;
                    }
                }
                out.push(rwStmt(stmts[i]));
            }
            return out;
        };
        const rwStmt = (s: Stmt): Stmt => {
            switch (s.kind) {
                case 'block': {
                    scopes.push(new Map());
                    const stmts = rwList(s.stmts);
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
                    const init = s.init === null
                        ? null
                        : s.init.kind === 'var_stmt'
                            ? (rwStmt(s.init) as Stmt & { kind: 'var_stmt' })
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
                        cases: s.cases.map((c) => ({ test: c.test ? rwExpr(c.test) : null, stmts: rwList(c.stmts) })),
                    };
                case 'return': return { kind: 'return', value: s.value ? rwExpr(s.value) : null };
                case 'break': case 'continue': case 'discard': return s;
            }
        };
        item.body = rwList(item.body);
    }

    return true;
}
