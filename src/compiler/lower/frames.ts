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
    mapExpr,
    mapScopedStmt,
    resolveType,
    visitExpr,
    visitScopedStmt,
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
            for (const s of item.body) {
                visitScopedStmt(s, scopes, env, (e) => checkExpr(e, false, false), () => (eligible ? undefined : false));
            }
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
        const rewritePass1Expr = (e: Expr): Expr => mapExpr(e, (node) => {
            if (node.kind === 'assign' && node.op === '=' && node.left.kind === 'member' && node.left.property === 'frame'
                && isHitExpr(node.left.object)
                && node.right.kind === 'call' && node.right.callee === 'ambient_frame'
                && node.right.args.length === 2) {
                const rawN = node.right.args[1];
                // Normalize unless already a unit vector or a flip of hit.n / hit.ng.
                const rhsN = isKnownNormalized(rawN, isHitExpr)
                    ? rawN
                    : { kind: 'call' as const, callee: 'normalize', args: [rawN] };
                return {
                    kind: 'assign',
                    op: '=',
                    left: { kind: 'member', object: node.left.object, property: 'n' },
                    right: rhsN,
                };
            }
            if (node.kind === 'member' && node.property === 'n' && node.object.kind === 'member'
                && node.object.property === 'frame' && isHitExpr(node.object.object)) {
                return { kind: 'member', object: node.object.object, property: 'n' };
            }
            return node;
        });
        item.body = item.body.map((st) => mapScopedStmt(st, scopes, env, (e) => rewritePass1Expr(e)));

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
        const isUnshadowedParam = (name: string, sc: Array<Map<string, string>>): boolean => {
            for (let i = 1; i < sc.length; i++) if (sc[i].has(name)) return false;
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
        const scanExpr = (e: Expr, sc: Array<Map<string, string>>): void => {
            visitExpr(e, (node) => {
                if (node.kind === 'assign') {
                    const name = rootIdentName(node.left);
                    if (name && isUnshadowedParam(name, sc)) mutatedParams.add(name);
                } else if (node.kind === 'member') {
                    if (node.property === 'frame' && inferExprType(node.object, sc, env) === 'Hit'
                        && node.object.kind === 'ident' && isUnshadowedParam(node.object.name, sc)) {
                        wholeReads.set(node.object.name, (wholeReads.get(node.object.name) ?? 0) + 1);
                    }
                } else if (node.kind === 'call') {
                    const mask = env.outParamMask.get(node.callee);
                    if (mask) {
                        for (let i = 0; i < node.args.length; i++) {
                            if (mask[i]) {
                                const name = rootIdentName(node.args[i]);
                                if (name && isUnshadowedParam(name, sc)) mutatedParams.add(name);
                            }
                        }
                    }
                }
            });
        };
        for (const s of item.body) visitScopedStmt(s, scanScopes, env, scanExpr);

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
        const rewritePass2Expr = (e: Expr, sc: Array<Map<string, string>>): Expr => mapExpr(e, (node) => {
            if (node.kind === 'member' && node.property === 'frame' && inferExprType(node.object, sc, env) === 'Hit') {
                if (node.object.kind === 'ident' && hoisted.has(node.object.name) && isUnshadowedParam(node.object.name, sc)) {
                    return { kind: 'ident', name: hoisted.get(node.object.name)! };
                }
                return {
                    kind: 'call',
                    callee: 'ambient_frame',
                    args: [
                        { kind: 'member', object: cloneExpr(node.object), property: 'p' },
                        { kind: 'member', object: cloneExpr(node.object), property: 'n' },
                    ],
                };
            }
            return node;
        });
        item.body = [...hoistDecls, ...item.body.map((st) => mapScopedStmt(st, rwScopes, env, rewritePass2Expr))];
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
            visitExpr(e, (node) => {
                if (!allAfCallsUnit) return false;
                if (node.kind === 'call' && node.callee === 'ambient_frame') {
                    if (node.args.length !== 2 || !isKnownNormalized(node.args[1], isHit)) {
                        allAfCallsUnit = false;
                        return false;
                    }
                }
            });
        };
        for (const s of item.body) visitScopedStmt(s, callScopes, env, walkE, () => (allAfCallsUnit ? undefined : false));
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
            visitScopedStmt(
                s, scopes, env,
                (e) => checkExprNoWrite(e, false),
                (st, sc) => {
                    if (!eligible) return false;
                    if (st.kind === 'block') {
                        sc.push(new Map());
                        checkList(st.stmts);
                        sc.pop();
                        return false;
                    }
                    if (st.kind === 'switch') {
                        checkExprNoWrite(st.expr, false);
                        for (const c of st.cases) {
                            if (c.test) checkExprNoWrite(c.test, false);
                            checkList(c.stmts);
                        }
                        return false;
                    }
                },
            );
        };
        checkList(item.body);
    }
    if (!eligible) return false;

    // Rewrite: collapse pairs to write only `.n`, and replace all reads `.ng` -> `.n`.
    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const rwExpr = (e: Expr): Expr => mapExpr(e, (node) => {
            if (node.kind === 'member' && node.property === 'ng' && inferExprType(node.object, scopes, env) === 'Hit') {
                return { kind: 'member', object: node.object, property: 'n' };
            }
            return node;
        });
        const rwList = (stmts: Stmt[]): Stmt[] => {
            const out: Stmt[] = [];
            for (let i = 0; i < stmts.length; i++) {
                const a = matchHitFieldAssign(stmts[i], scopes, env);
                if (a && i + 1 < stmts.length) {
                    const b = matchHitFieldAssign(stmts[i + 1], scopes, env)!;
                    if ((a.field === 'n' && b.field === 'ng') || (a.field === 'ng' && b.field === 'n')) {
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
        const rwStmt = (s: Stmt): Stmt => mapScopedStmt(s, scopes, env, (e) => rwExpr(e), (st, sc) => {
            if (st.kind === 'block') {
                sc.push(new Map());
                const stmts = rwList(st.stmts);
                sc.pop();
                return { kind: 'block', stmts };
            }
            if (st.kind === 'switch') {
                return {
                    kind: 'switch',
                    expr: rwExpr(st.expr),
                    cases: st.cases.map((c) => ({ test: c.test ? rwExpr(c.test) : null, stmts: rwList(c.stmts) })),
                };
            }
            return undefined;
        });
        item.body = rwList(item.body);
    }

    return true;
}
