// compiler/lower/inline.ts
// Trivial wrapper inlining, builder collapse, fused shadow-ray length,
// thin transport-seam inlining, and call-graph tree-shaking from main().

import type { CallExpr, Expr, FnDefNode, FnProtoNode, GlslProgram, Stmt } from './ast.js';
import {
    type AnalysisCache,
    blockHasVarDecl,
    boolLiteral,
    cloneExpr,
    cloneStmt,
    collectCallsInExpr,
    collectCallsInStmt,
    collectIdentsInExpr,
    collectIdentsInStmt,
    collectIdentsInTopLevel,
    collectWrittenIdentsInStmt,
    computePureFunctions,
    sameSyntax,
    isPureExpr,
    isSimpleAtom,
    negateCond,
    PURE_BUILTINS,
    visitStmt,
} from './analysis.js';

// ABI-seam & single-purpose plumbing wrappers eligible for single-return expression inlining
// (never mathematical domain helpers like lambert_*, dielectric_*, hg_*, quad_light_*,
// point_light_*, power_heuristic, ray_spawn, roulette, ambient_frame).
const INLINEABLE_WRAPPERS = new Set([
    'ambient_dot',
    'ambient_geodesic',
    'ambient_parallel_transport',
    'ambient_direction_to',
    'ambient_distance',
    'ambient_spread_vector',
    'ambient_transverse_scale',
    'ambient_distance_from_spread',
    'ambient_spawn_direction',
    'ambient_ray_tangent',
    'ray_tangent_at',
    'ray_from_offset',
    'spectrum_exp',
    'make_ray',
    'spawn_eps_fp',
    'medium_emission',
    'interaction_surface_eval',
    'interaction_surface_sample',
    'interaction_surface_pdf',
    'interaction_surface_emission',
    'interaction_medium_eval',
    'interaction_medium_sample',
    'interaction_medium_pdf',
    'combiner_w_light',
    'combiner_w_emitter',
    'combiner_w_env',
    'combiner_w_medium_light',
    'combiner_w_medium_scatter',
    'light_query_surface',
    'light_query_medium',
    'light_surface_cos',
    'pixel_sample',
    'scene_intersect_any',
    'material_terminates',
    'material_is_emissive',
    'emitter_emission',
    'light_get_0',
    'lighting_sample',
    'lighting_pdf',
    'light_of',
    'environment_radiance',
    'color_to_pixel',
    'sphere_normal',
    'disk_area_from_chart_radius',
    'disk_incidence_cosine',
    'path_state_init',
    'medium_sample',
    'medium_survival',
    'medium_transmittance',
    'scene_medium_properties',
]);


// ============================================================================
// Pass 1: Readability-Preserving Trivial Wrapper Inlining
// ============================================================================

function isTrivialConstExpr(e: Expr): boolean {
    if (e.kind === 'literal') return true;
    if (e.kind === 'ident' && (e.name === 'SPECTRUM_ZERO' || e.name === 'SPECTRUM_ONE')) return true;
    if (e.kind === 'unary' && (e.op === '-' || e.op === '+') && e.operand.kind === 'literal') return true;
    return false;
}

function countIdentUses(e: Expr, name: string, inConditional = false): { count: number; conditional: boolean } {
    switch (e.kind) {
        case 'ident':
            return e.name === name ? { count: 1, conditional: inConditional } : { count: 0, conditional: false };
        case 'literal':
            return { count: 0, conditional: false };
        case 'paren':
            return countIdentUses(e.expr, name, inConditional);
        case 'unary':
            return countIdentUses(e.operand, name, inConditional);
        case 'member':
            return countIdentUses(e.object, name, inConditional);
        case 'index': {
            const a = countIdentUses(e.object, name, inConditional);
            const b = countIdentUses(e.index, name, inConditional);
            return { count: a.count + b.count, conditional: a.conditional || b.conditional };
        }
        case 'binary': {
            const shortCircuit = e.op === '&&' || e.op === '||';
            const a = countIdentUses(e.left, name, inConditional);
            const b = countIdentUses(e.right, name, inConditional || shortCircuit);
            return { count: a.count + b.count, conditional: a.conditional || b.conditional };
        }
        case 'assign': {
            const a = countIdentUses(e.left, name, inConditional);
            const b = countIdentUses(e.right, name, inConditional);
            return { count: a.count + b.count, conditional: a.conditional || b.conditional };
        }
        case 'ternary': {
            const a = countIdentUses(e.cond, name, inConditional);
            const b = countIdentUses(e.then, name, true);
            const c = countIdentUses(e.else, name, true);
            return { count: a.count + b.count + c.count, conditional: a.conditional || b.conditional || c.conditional };
        }
        case 'call': {
            let count = 0, conditional = false;
            if (e.receiver) {
                const r = countIdentUses(e.receiver, name, inConditional);
                count += r.count;
                conditional ||= r.conditional;
            }
            for (const arg of e.args) {
                const r = countIdentUses(arg, name, inConditional);
                count += r.count;
                conditional ||= r.conditional;
            }
            return { count, conditional };
        }
        case 'seq': {
            let count = 0, conditional = false;
            for (const x of e.exprs) {
                const r = countIdentUses(x, name, inConditional);
                count += r.count;
                conditional ||= r.conditional;
            }
            return { count, conditional };
        }
    }
}

function substExpr(e: Expr, subs: Map<string, Expr>): Expr {
    switch (e.kind) {
        case 'ident': {
            const rep = subs.get(e.name);
            return rep ? cloneExpr(rep) : e;
        }
        case 'literal': return e;
        case 'paren': return { kind: 'paren', expr: substExpr(e.expr, subs) };
        case 'unary': return { ...e, operand: substExpr(e.operand, subs) };
        case 'binary': return { ...e, left: substExpr(e.left, subs), right: substExpr(e.right, subs) };
        case 'assign': return { ...e, left: substExpr(e.left, subs), right: substExpr(e.right, subs) };
        case 'ternary': return {
            kind: 'ternary',
            cond: substExpr(e.cond, subs),
            then: substExpr(e.then, subs),
            else: substExpr(e.else, subs),
        };
        case 'call': return {
            ...e,
            ...(e.receiver ? { receiver: substExpr(e.receiver, subs) } : {}),
            args: e.args.map((a) => substExpr(a, subs)),
        };
        case 'member': return { kind: 'member', object: substExpr(e.object, subs), property: e.property };
        case 'index': return { kind: 'index', object: substExpr(e.object, subs), index: substExpr(e.index, subs) };
        case 'seq': return { kind: 'seq', exprs: e.exprs.map((x) => substExpr(x, subs)) };
    }
}

function isIdentityReturn(retExpr: Expr, params: FnDefNode['params']): boolean {
    const inner = retExpr.kind === 'paren' ? retExpr.expr : retExpr;
    return inner.kind === 'ident' && params.some((p) => p.name === inner.name);
}

function collectIdentOrder(e: Expr, names: Set<string>, out: string[]): void {
    switch (e.kind) {
        case 'ident': if (names.has(e.name)) out.push(e.name); break;
        case 'literal': break;
        case 'paren': collectIdentOrder(e.expr, names, out); break;
        case 'unary': collectIdentOrder(e.operand, names, out); break;
        case 'binary': collectIdentOrder(e.left, names, out); collectIdentOrder(e.right, names, out); break;
        case 'assign': collectIdentOrder(e.left, names, out); collectIdentOrder(e.right, names, out); break;
        case 'ternary':
            collectIdentOrder(e.cond, names, out);
            collectIdentOrder(e.then, names, out);
            collectIdentOrder(e.else, names, out);
            break;
        case 'call':
            if (e.receiver) collectIdentOrder(e.receiver, names, out);
            for (const a of e.args) collectIdentOrder(a, names, out);
            break;
        case 'member': collectIdentOrder(e.object, names, out); break;
        case 'index': collectIdentOrder(e.object, names, out); collectIdentOrder(e.index, names, out); break;
        case 'seq': for (const x of e.exprs) collectIdentOrder(x, names, out); break;
    }
}

/** True iff an impure operation inside `expr` evaluates before any parameter in `impureParams`. */
function impureBodyPrecedesParam(
    expr: Expr,
    impureParams: Set<string>,
    pureFns: Set<string>,
    structNames: Set<string>,
): boolean {
    let seenImpureBody = false;
    let violated = false;
    const walk = (e: Expr): void => {
        if (violated) return;
        switch (e.kind) {
            case 'ident':
                if (seenImpureBody && impureParams.has(e.name)) violated = true;
                return;
            case 'literal': return;
            case 'paren': walk(e.expr); return;
            case 'unary':
                walk(e.operand);
                if (e.op === '++' || e.op === '--') seenImpureBody = true;
                return;
            case 'binary': walk(e.left); walk(e.right); return;
            case 'assign':
                walk(e.left);
                walk(e.right);
                seenImpureBody = true;
                return;
            case 'ternary':
                walk(e.cond);
                walk(e.then);
                walk(e.else);
                return;
            case 'member': walk(e.object); return;
            case 'index': walk(e.object); walk(e.index); return;
            case 'seq': for (const x of e.exprs) walk(x); return;
            case 'call':
                if (e.receiver) walk(e.receiver);
                for (const a of e.args) walk(a);
                if (e.receiver) {
                    if (!(e.callee === 'length' && e.args.length === 0)) seenImpureBody = true;
                } else if (!PURE_BUILTINS.has(e.callee) && !structNames.has(e.callee) && !pureFns.has(e.callee)) {
                    seenImpureBody = true;
                }
                return;
        }
    };
    walk(expr);
    return violated;
}

function collectDeclaredLocals(fn: FnDefNode): Set<string> {
    const locals = new Set<string>();
    for (const p of fn.params) if (p.name) locals.add(p.name);
    for (const st of fn.body) {
        visitStmt(st, (s) => {
            if (s.kind === 'var_stmt') {
                for (const d of s.declarators) locals.add(d.name);
            }
        });
    }
    return locals;
}

function isVoidNoop(fn: FnDefNode): boolean {
    if (fn.returnType !== 'void' || fn.name === 'main') return false;
    if (fn.body.length === 0) return true;
    return fn.body.length === 1 && fn.body[0].kind === 'return' && fn.body[0].value === null;
}

export function inlineTrivialWrappers(program: GlslProgram, cache?: AnalysisCache): boolean {
    const { pureFns, structNames } = cache ? cache.pureFunctions(program) : computePureFunctions(program);
    const noopVoidFns = new Set<string>();
    const inlineFns = new Map<string, { fn: FnDefNode; retExpr: Expr; freeIdents: Set<string> }>();

    // Disallow inlining overloaded functions (same name defined more than once).
    const defCounts = new Map<string, number>();
    for (const item of program.items) {
        if (item.kind === 'fn_def') defCounts.set(item.name, (defCounts.get(item.name) ?? 0) + 1);
    }

    for (const item of program.items) {
        if (item.kind !== 'fn_def' || item.name === 'main') continue;
        if ((defCounts.get(item.name) ?? 0) !== 1) continue;
        if (isVoidNoop(item)) {
            noopVoidFns.add(item.name);
            continue;
        }
        if (item.params.some((p) => p.qualifiers.includes('out') || p.qualifiers.includes('inout'))) continue;
        if (item.body.length !== 1 || item.body[0].kind !== 'return' || item.body[0].value === null) continue;
        const retExpr = item.body[0].value;
        // Rule 1: ANY constant-returning function (material_has_nondelta_lobes -> true, etc.)
        // Rule 2: ANY single-return identity function (e.g. RGB passthrough lifts `return c;`)
        // Rule 3: Allow-listed single-return ABI indirection wrappers (Euclidean ambient_*,
        // single-model interaction_surface_*, combiner_w_*, etc.)
        if (isTrivialConstExpr(retExpr) || isIdentityReturn(retExpr, item.params) || INLINEABLE_WRAPPERS.has(item.name)) {
            // Never self-inline a recursive function.
            const calls = new Set<string>();
            collectCallsInExpr(retExpr, calls);
            if (!calls.has(item.name)) {
                const freeIdents = new Set<string>();
                collectIdentsInExpr(retExpr, freeIdents);
                for (const p of item.params) if (p.name) freeIdents.delete(p.name);
                inlineFns.set(item.name, { fn: item, retExpr, freeIdents });
            }
        }
    }

    if (noopVoidFns.size === 0 && inlineFns.size === 0) return false;

    let changed = false;
    let currentCallerLocals = new Set<string>();

    function rewriteExpr(e: Expr): Expr {
        switch (e.kind) {
            case 'ident':
            case 'literal':
                return e;
            case 'paren':
                return { kind: 'paren', expr: rewriteExpr(e.expr) };
            case 'unary':
                return { ...e, operand: rewriteExpr(e.operand) };
            case 'binary':
                return { ...e, left: rewriteExpr(e.left), right: rewriteExpr(e.right) };
            case 'assign':
                return { ...e, left: rewriteExpr(e.left), right: rewriteExpr(e.right) };
            case 'ternary':
                return { kind: 'ternary', cond: rewriteExpr(e.cond), then: rewriteExpr(e.then), else: rewriteExpr(e.else) };
            case 'member':
                return { kind: 'member', object: rewriteExpr(e.object), property: e.property };
            case 'index':
                return { kind: 'index', object: rewriteExpr(e.object), index: rewriteExpr(e.index) };
            case 'seq':
                return { kind: 'seq', exprs: e.exprs.map(rewriteExpr) };
            case 'call': {
                const receiver = e.receiver ? rewriteExpr(e.receiver) : undefined;
                const args = e.args.map(rewriteExpr);
                const target = receiver ? undefined : inlineFns.get(e.callee);
                if (target && args.length === target.fn.params.length) {
                    const subs = new Map<string, Expr>();
                    let ok = true;
                    // Never capture a caller local that shadows a global/uniform/fn read by the callee.
                    for (const free of target.freeIdents) {
                        if (currentCallerLocals.has(free)) { ok = false; break; }
                    }
                    const impureParamOrder: string[] = [];
                    for (let i = 0; i < args.length && ok; i++) {
                        const paramName = target.fn.params[i].name;
                        const arg = args[i];
                        const argPure = isPureExpr(arg, pureFns, structNames);
                        if (paramName === undefined) {
                            if (!argPure) { ok = false; break; }
                            continue;
                        }
                        const use = countIdentUses(target.retExpr, paramName);
                        if (use.count === 0) {
                            if (!argPure) { ok = false; break; }
                        } else if (use.count === 1) {
                            if (!argPure && use.conditional) { ok = false; break; }
                            if (!argPure) impureParamOrder.push(paramName);
                            subs.set(paramName, arg);
                        } else {
                            // Multiple uses: only substitute cheap atomic pure expressions (never duplicate work or RNG).
                            if (!argPure || !isSimpleAtom(arg)) { ok = false; break; }
                            subs.set(paramName, arg);
                        }
                    }
                    // Preserve strict left-to-right evaluation order of all impure arguments (e.g. RNG calls),
                    // and never let an impure callee sub-expression run before an impure argument.
                    if (ok && impureParamOrder.length > 0) {
                        const impureSet = new Set(impureParamOrder);
                        if (impureParamOrder.length > 1) {
                            const seenOrder: string[] = [];
                            collectIdentOrder(target.retExpr, impureSet, seenOrder);
                            if (seenOrder.length !== impureParamOrder.length
                                || seenOrder.some((name, idx) => name !== impureParamOrder[idx])) {
                                ok = false;
                            }
                        }
                        if (ok && impureBodyPrecedesParam(target.retExpr, impureSet, pureFns, structNames)) {
                            ok = false;
                        }
                    }
                    if (ok) {
                        changed = true;
                        return substExpr(cloneExpr(target.retExpr), subs);
                    }
                }
                return { ...e, ...(receiver ? { receiver } : {}), args };
            }
        }
    }

    function rewriteStmt(s: Stmt): Stmt | null {
        switch (s.kind) {
            case 'block': {
                const out: Stmt[] = [];
                for (const st of s.stmts) {
                    const r = rewriteStmt(st);
                    if (r !== null) out.push(r);
                }
                return { kind: 'block', stmts: out };
            }
            case 'var_stmt':
                return {
                    ...s,
                    declarators: s.declarators.map((d) => ({ ...d, init: d.init ? rewriteExpr(d.init) : undefined })),
                };
            case 'expr_stmt': {
                if (s.expr === null) return null;
                if (s.expr.kind === 'call' && !s.expr.receiver && noopVoidFns.has(s.expr.callee)) {
                    if (s.expr.args.every((a) => isPureExpr(a, pureFns, structNames))) {
                        changed = true;
                        return null;
                    }
                }
                return { kind: 'expr_stmt', expr: rewriteExpr(s.expr) };
            }
            case 'if': {
                const cond = rewriteExpr(s.cond);
                const thenStmt = rewriteStmt(s.then) ?? { kind: 'block', stmts: [] };
                const elseStmt = s.else ? (rewriteStmt(s.else) ?? undefined) : undefined;
                return { kind: 'if', cond, then: thenStmt, else: elseStmt };
            }
            case 'for': {
                const init = s.init === null
                    ? null
                    : s.init.kind === 'var_stmt'
                        ? (rewriteStmt(s.init) as Stmt & { kind: 'var_stmt' })
                        : rewriteExpr(s.init);
                const cond = s.cond ? rewriteExpr(s.cond) : null;
                const update = s.update ? rewriteExpr(s.update) : null;
                const body = rewriteStmt(s.body) ?? { kind: 'block', stmts: [] };
                return { kind: 'for', init, cond, update, body };
            }
            case 'while':
                return { kind: 'while', cond: rewriteExpr(s.cond), body: rewriteStmt(s.body) ?? { kind: 'block', stmts: [] } };
            case 'do_while':
                return { kind: 'do_while', body: rewriteStmt(s.body) ?? { kind: 'block', stmts: [] }, cond: rewriteExpr(s.cond) };
            case 'switch':
                return {
                    kind: 'switch',
                    expr: rewriteExpr(s.expr),
                    cases: s.cases.map((c) => ({
                        test: c.test ? rewriteExpr(c.test) : null,
                        stmts: c.stmts.map(rewriteStmt).filter((x): x is Stmt => x !== null),
                    })),
                };
            case 'return':
                return { kind: 'return', value: s.value ? rewriteExpr(s.value) : null };
            case 'break':
            case 'continue':
            case 'discard':
                return s;
        }
    }

    for (const item of program.items) {
        if (item.kind === 'fn_def') {
            currentCallerLocals = collectDeclaredLocals(item);
            const nextBody: Stmt[] = [];
            for (const s of item.body) {
                const r = rewriteStmt(s);
                if (r !== null) nextBody.push(r);
            }
            item.body = nextBody;
        }
    }
    return changed;
}


// ============================================================================
// Pass 6A/6B: Fused Shadow-Ray Distance & Thin Transport-Seam Inlining
// ============================================================================

function substStmt(s: Stmt, subs: Map<string, Expr>): Stmt {
    switch (s.kind) {
        case 'block': return { kind: 'block', stmts: s.stmts.map((x) => substStmt(x, subs)) };
        case 'var_stmt':
            return { ...s, declarators: s.declarators.map((d) => ({ ...d, init: d.init ? substExpr(d.init, subs) : undefined })) };
        case 'expr_stmt': return { kind: 'expr_stmt', expr: s.expr ? substExpr(s.expr, subs) : null };
        case 'if': return { kind: 'if', cond: substExpr(s.cond, subs), then: substStmt(s.then, subs), else: s.else ? substStmt(s.else, subs) : undefined };
        case 'for':
            return {
                kind: 'for',
                init: s.init === null ? null : s.init.kind === 'var_stmt' ? (substStmt(s.init, subs) as Stmt & { kind: 'var_stmt' }) : substExpr(s.init, subs),
                cond: s.cond ? substExpr(s.cond, subs) : null,
                update: s.update ? substExpr(s.update, subs) : null,
                body: substStmt(s.body, subs),
            };
        case 'while': return { kind: 'while', cond: substExpr(s.cond, subs), body: substStmt(s.body, subs) };
        case 'do_while': return { kind: 'do_while', body: substStmt(s.body, subs), cond: substExpr(s.cond, subs) };
        case 'switch':
            return {
                kind: 'switch',
                expr: substExpr(s.expr, subs),
                cases: s.cases.map((c) => ({ test: c.test ? substExpr(c.test, subs) : null, stmts: c.stmts.map((x) => substStmt(x, subs)) })),
            };
        case 'return': return { kind: 'return', value: s.value ? substExpr(s.value, subs) : null };
        case 'break': case 'continue': case 'discard': return s;
    }
}


// Keep the component's exact cutoff. Only expressions independent of
// the shadow helper's local scope can move into the caller.
function isBackoff(e: Expr): boolean {
    if (e.kind === 'paren') return isBackoff(e.expr);
    if (e.kind === 'binary' && ['+', '-', '*', '/'].includes(e.op)) return isBackoff(e.left) && isBackoff(e.right);
    return (e.kind === 'ident' && e.name === 'SHADOW_BACKOFF') || (e.kind === 'literal' && e.litKind === 'float');
}

function ident(name: string): Expr { return { kind: 'ident', name }; }

function matchShadow(fn: FnDefNode) {
    if (fn.params.length !== 1 || fn.params[0].qualifiers.length || fn.params[0].arraySize) return;
    const segment = fn.params[0].name;
    if (!segment || fn.params[0].type !== 'GeodesicSegment') return;
    const ray: Expr = { kind: 'member', object: ident(segment), property: 'ray' };
    const length: Expr = { kind: 'member', object: ident(segment), property: 'distance' };
    const [decl, first, last] = fn.body;
    if (decl?.kind !== 'var_stmt' || decl.type !== 'float' || decl.qualifiers.length
        || decl.declarators.length !== 1) return;
    const { name: dist, init } = decl.declarators[0];
    if (init?.kind !== 'binary' || init.op !== '-' || !isBackoff(init.right) || !sameSyntax(init.left, length)) return;
    const occlusion = (e: Expr): e is CallExpr => e.kind === 'call'
        && (e.callee === 'scene_intersect_any' || e.callee === 'primitive_intersect_any')
        && sameSyntax(e.args, [ray, ident(dist)]);

    if (fn.body.length === 2 && first.kind === 'return' && first.value?.kind === 'ternary'
        && occlusion(first.value.cond) && sameSyntax(first.value.then, ident('SPECTRUM_ZERO'))
        && sameSyntax(first.value.else, ident('SPECTRUM_ONE'))) {
        return { bound: init, blocked: first.value.cond };
    }

    if (fn.body.length === 3 && first.kind === 'if' && !first.else && occlusion(first.cond)
        && sameSyntax(first.then, { kind: 'return', value: ident('SPECTRUM_ZERO') })
        && last.kind === 'return' && last.value?.kind === 'call' && last.value.callee === 'medium_transmittance'
        && last.value.args.every(a => a.kind === 'literal' || sameSyntax(a, ray) || sameSyntax(a, length))) {
        return { bound: init, blocked: first.cond, attenuation: last.value };
    }
}

// Converting a zero/one transmittance into an early return also consumes
// the caller's black test. A custom threshold or a side effect must survive.
function isStandardBlackTest(fn: FnDefNode): boolean {
    if (fn.params.length !== 1 || !fn.params[0].name || fn.params[0].qualifiers.length) return false;
    return sameSyntax(fn.body, [{
        kind: 'return',
        value: { kind: 'call', callee: 'all', args: [{
            kind: 'call', callee: 'lessThanEqual', args: [ident(fn.params[0].name), ident('SPECTRUM_ZERO')],
        }] },
    }]);
}

// Inline a straight-line segment constructor and substitute its two
// returned locals into the visibility test. All geometry comes from the
// constructor, including the aim and the computation of arc length.
function fuseShadowSegment(light: FnDefNode, shadow: FnDefNode, build: FnDefNode): boolean {
    const match = matchShadow(shadow);
    const ret = build.body.at(-1);
    if (!match || build.returnType !== 'GeodesicSegment' || ret?.kind !== 'return'
        || ret.value?.kind !== 'call' || ret.value.callee !== 'GeodesicSegment' || ret.value.args.length !== 2
        || build.params.some(p => !p.name || p.qualifiers.length || p.arraySize)) return false;
    const { body } = light;
    const names = new Set<string>();
    for (const p of light.params) if (p.name) names.add(p.name);
    collectIdentsInTopLevel(light, names);
    for (const stmt of body) {
        if (stmt.kind === 'var_stmt') for (const d of stmt.declarators) names.add(d.name);
    }
    const prefix = build.body.slice(0, -1);
    const locals = new Set<string>();
    for (const st of prefix) {
        if (st.kind === 'var_stmt') {
            for (const d of st.declarators) {
                if (names.has(d.name)) return false;
                locals.add(d.name);
            }
        } else if (st.kind !== 'expr_stmt' || st.expr?.kind !== 'assign'
            || st.expr.left.kind !== 'member' || st.expr.left.object.kind !== 'ident'
            || !locals.has(st.expr.left.object.name)) return false;
    }
    const [ray, length] = ret.value.args;
    if (ray.kind !== 'ident' || length.kind !== 'ident' || !locals.has(ray.name) || !locals.has(length.name)) return false;
    const bound: Expr = { ...match.bound, left: length };
    for (let i = 0; i + 2 < body.length; i++) {
        const aim = body[i], vis = body[i + 1], check = body[i + 2];
        if (aim.kind !== 'var_stmt' || aim.declarators.length !== 1 || aim.qualifiers.length) continue;
        const entry = aim.declarators[0];
        const call = entry.init;
        if (call?.kind !== 'call' || call.callee !== build.name || call.args.length !== build.params.length
            || !call.args.every(isSimpleAtom)) continue;
        if (vis.kind !== 'var_stmt' || vis.declarators.length !== 1 || vis.qualifiers.length) continue;
        const { name, init } = vis.declarators[0];
        if (init?.kind !== 'call' || init.callee !== shadow.name || !sameSyntax(init.args, [ident(entry.name)])) continue;
        if (check.kind !== 'if' || check.else || check.then.kind !== 'return' || check.then.value !== null
            || !sameSyntax(check.cond, { kind: 'call', callee: 'spectrum_is_black', args: [ident(name)] })) continue;
        const later = new Set<string>();
        collectIdentsInTopLevel({ ...light, body: body.slice(i + 3) }, later);
        if (later.has(entry.name)) return false;

        const subs = new Map(build.params.map((p, j) => [p.name!, call.args[j]]));
        const segment = prefix.map(st => substStmt(cloneStmt(st), subs));
        const blocked: Stmt = { kind: 'if', cond: {
            ...match.blocked, args: [ray, bound],
        }, then: check.then };

        if (match.attenuation) {
            const args = match.attenuation.args.map(a => a.kind !== 'member' ? a : a.property === 'ray' ? ray : length);
            segment.push(blocked, { ...vis, declarators: [{ name, init: { ...match.attenuation, args } }] });
            body.splice(i, 2, ...segment);
        } else {
            // The unblocked branch has unit spectral visibility. Let typed
            // identity folding decide which products can lose that factor.
            const score = body[i + 3];
            if (i + 4 !== body.length || score.kind !== 'expr_stmt' || score.expr?.kind !== 'assign'
                || score.expr.op !== '+=' || score.expr.left.kind !== 'member' || score.expr.left.property !== 'radiance') continue;
            const unit = new Map([[name, ident('SPECTRUM_ONE')]]);
            body.splice(i, 4, ...segment, blocked, substStmt(score, unit));
        }
        return true;
    }
    return false;
}

function hasReturnStmt(s: Stmt): boolean {
    let found = false;
    visitStmt(s, (node) => {
        if (node.kind === 'return') { found = true; return false; }
    });
    return found;
}

function exprRootIdent(e: Expr): string | null {
    let cur = e;
    while (cur.kind === 'member' || cur.kind === 'index' || cur.kind === 'paren') {
        cur = cur.kind === 'paren' ? cur.expr : cur.object;
    }
    return cur.kind === 'ident' ? cur.name : null;
}

function canSpliceSeamCall(
    fn: FnDefNode,
    args: Expr[],
    callerLocals: Set<string>,
    pureFns: Set<string>,
    structNames: Set<string>,
    fnOutParams: Map<string, Set<number>>,
    ignoredCalleeLocal?: string,
): boolean {
    if (args.length !== fn.params.length) return false;
    const paramNames = new Set(fn.params.map((p) => p.name).filter((n): n is string => n !== undefined));
    const calleeLocals = new Set<string>();
    for (const st of fn.body) {
        visitStmt(st, (node) => {
            if (node.kind === 'var_stmt') {
                for (const d of node.declarators) calleeLocals.add(d.name);
            }
        });
    }
    // Callee locals spliced into the caller must not collide with caller locals.
    for (const name of calleeLocals) {
        if (name !== ignoredCalleeLocal && callerLocals.has(name)) return false;
    }
    // Free globals/uniforms/functions referenced by the callee must not be shadowed by caller locals.
    const calleeRefs = new Set<string>();
    for (const st of fn.body) collectIdentsInStmt(st, calleeRefs);
    for (const ref of calleeRefs) {
        if (!paramNames.has(ref) && !calleeLocals.has(ref) && callerLocals.has(ref)) return false;
    }
    // Check parameter mutation, aliasing, and argument purity.
    const written = new Set<string>();
    for (const st of fn.body) collectWrittenIdentsInStmt(st, written, fnOutParams);
    const writtenOutRoots = new Set<string>();
    for (let i = 0; i < fn.params.length; i++) {
        const p = fn.params[i];
        const isOut = p.qualifiers.includes('out') || p.qualifiers.includes('inout');
        if (!isOut) continue;
        if (!isSimpleAtom(args[i])) return false;
        if (p.name && written.has(p.name)) {
            const root = exprRootIdent(args[i]);
            if (root) writtenOutRoots.add(root);
        }
    }
    for (let i = 0; i < fn.params.length; i++) {
        const p = fn.params[i];
        const isOut = p.qualifiers.includes('out') || p.qualifiers.includes('inout');
        if (isOut) continue;
        if (p.name && written.has(p.name)) return false;
        const arg = args[i];
        if (!isPureExpr(arg, pureFns, structNames)) return false;
        if (!isSimpleAtom(arg)) {
            let uses = 0;
            if (p.name) {
                for (const st of fn.body) {
                    visitStmt(st, () => {}, (e) => { if (e.kind === 'ident' && e.name === p.name) uses++; });
                }
            }
            if (uses > 1) return false;
        }
        if (writtenOutRoots.size > 0) {
            const argIdents = new Set<string>();
            collectIdentsInExpr(arg, argIdents);
            for (const id of argIdents) {
                if (writtenOutRoots.has(id)) return false;
            }
        }
    }
    return true;
}

export function inlineTransportSeams(program: GlslProgram, cache?: AnalysisCache): boolean {
    const { pureFns, structNames, fnOutParams } = cache ? cache.pureFunctions(program) : computePureFunctions(program);
    const fns = new Map<string, FnDefNode>();
    const overloaded = new Set<string>();
    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        if (fns.has(item.name)) overloaded.add(item.name);
        fns.set(item.name, item);
    }
    for (const name of overloaded) fns.delete(name);
    const light = fns.get('light_sample_direct');
    const shadow = fns.get('shadow_transmittance');
    const black = fns.get('spectrum_is_black');
    const build = fns.get('ambient_shadow_segment');
    let changed = light && shadow && build && black && isStandardBlackTest(black) ? fuseShadowSegment(light, shadow, build) : false;

    // Inline thin transport-walk seam helpers (kernel_record, kernel_score_miss,
    //    path_state_init, kernel_score_emitter_hit, kernel_sample_continuation).
    const simpleVoidInline = new Set(['kernel_record', 'kernel_score_miss']);
    let currentCallerLocals = new Set<string>();
    const inlineVoidCalls = (stmts: Stmt[]): Stmt[] => {
        const out: Stmt[] = [];
        for (const s of stmts) {
            if (s.kind === 'block') {
                out.push({ kind: 'block', stmts: inlineVoidCalls(s.stmts) });
                continue;
            }
            // Inline `if (!kernel_sample_continuation(..., bs)) break;` inside transport_trace loop.
            if (s.kind === 'if' && s.else === undefined
                && (s.then.kind === 'break' || (s.then.kind === 'block' && s.then.stmts.length === 1 && s.then.stmts[0].kind === 'break'))
                && s.cond.kind === 'unary' && s.cond.prefix && s.cond.op === '!'
                && s.cond.operand.kind === 'call' && !s.cond.operand.receiver && s.cond.operand.callee === 'kernel_sample_continuation') {
                const call = s.cond.operand;
                const fn = fns.get('kernel_sample_continuation');
                if (fn && fn.body.length >= 2
                    && canSpliceSeamCall(fn, call.args, currentCallerLocals, pureFns, structNames, fnOutParams)) {
                    const last = fn.body[fn.body.length - 1];
                    if (last.kind === 'return' && last.value && boolLiteral(last.value) === true) {
                        const subs = new Map<string, Expr>();
                        fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, call.args[idx]); });
                        let ok = true;
                        const inlined: Stmt[] = [];
                        for (let k = 0; k < fn.body.length - 1; k++) {
                            const orig = fn.body[k];
                            if (orig.kind === 'if' && orig.else === undefined
                                && orig.then.kind === 'return' && orig.then.value && boolLiteral(orig.then.value) === false) {
                                inlined.push({ kind: 'if', cond: substExpr(cloneExpr(orig.cond), subs), then: { kind: 'break' } });
                            } else if (hasReturnStmt(orig)) {
                                ok = false; break;
                            } else {
                                inlined.push(substStmt(cloneStmt(orig), subs));
                            }
                        }
                        if (ok) {
                            out.push(...inlined);
                            changed = true;
                            continue;
                        }
                    }
                }
            }
            if (s.kind === 'if') {
                const rwBranch = (b: Stmt): Stmt => {
                    const list = inlineVoidCalls(b.kind === 'block' ? b.stmts : [b]);
                    return list.length === 1 && !blockHasVarDecl(list) ? list[0] : { kind: 'block', stmts: list };
                };
                out.push({ kind: 'if', cond: s.cond, then: rwBranch(s.then), else: s.else ? rwBranch(s.else) : undefined });
                continue;
            }
            if (s.kind === 'for') {
                const list = inlineVoidCalls(s.body.kind === 'block' ? s.body.stmts : [s.body]);
                out.push({ ...s, body: { kind: 'block', stmts: list } });
                continue;
            }
            if (s.kind === 'while') {
                const list = inlineVoidCalls(s.body.kind === 'block' ? s.body.stmts : [s.body]);
                out.push({ ...s, body: { kind: 'block', stmts: list } });
                continue;
            }
            if (s.kind === 'do_while') {
                const list = inlineVoidCalls(s.body.kind === 'block' ? s.body.stmts : [s.body]);
                out.push({ ...s, body: { kind: 'block', stmts: list } });
                continue;
            }

            // Inline `PathState s = path_state_init(ray);`
            if (s.kind === 'var_stmt' && s.declarators.length === 1 && s.declarators[0].init?.kind === 'call'
                && !s.declarators[0].init.receiver && s.declarators[0].init.callee === 'path_state_init') {
                const fn = fns.get('path_state_init');
                const call = s.declarators[0].init;
                if (fn && fn.body.length >= 2
                    && fn.body[0].kind === 'var_stmt' && fn.body[0].declarators.length === 1
                    && fn.body[0].declarators[0].init === undefined) {
                    const retVar = fn.body[0].declarators[0].name;
                    const last = fn.body[fn.body.length - 1];
                    const mid = fn.body.slice(1, -1);
                    if (last.kind === 'return' && last.value?.kind === 'ident' && last.value.name === retVar
                        && !mid.some(hasReturnStmt)
                        && canSpliceSeamCall(fn, call.args, currentCallerLocals, pureFns, structNames, fnOutParams, retVar)) {
                        const subs = new Map<string, Expr>([[retVar, { kind: 'ident', name: s.declarators[0].name }]]);
                        fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, call.args[idx]); });
                        out.push({ kind: 'var_stmt', qualifiers: [], type: s.type, declarators: [{ name: s.declarators[0].name }] });
                        for (const st of mid) {
                            out.push(substStmt(cloneStmt(st), subs));
                        }
                        changed = true;
                        continue;
                    }
                }
            }

            // Inline `kernel_record(...)` / `kernel_score_miss(...)` (void helpers with no returns or locals).
            if (s.kind === 'expr_stmt' && s.expr?.kind === 'call' && !s.expr.receiver && simpleVoidInline.has(s.expr.callee)) {
                const fn = fns.get(s.expr.callee);
                if (fn && !fn.body.some((st) => hasReturnStmt(st) || st.kind === 'var_stmt')
                    && canSpliceSeamCall(fn, s.expr.args, currentCallerLocals, pureFns, structNames, fnOutParams)) {
                    const subs = new Map<string, Expr>();
                    fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, (s.expr as CallExpr).args[idx]); });
                    for (const st of fn.body) out.push(substStmt(cloneStmt(st), subs));
                    changed = true;
                    continue;
                }
            }

            // Inline `kernel_score_emitter_hit(...)` (guard `if (cond) return; rest...` -> `if (!cond) { rest... }`).
            if (s.kind === 'expr_stmt' && s.expr?.kind === 'call' && !s.expr.receiver && s.expr.callee === 'kernel_score_emitter_hit') {
                const fn = fns.get('kernel_score_emitter_hit');
                if (fn && fn.body.length >= 2
                    && canSpliceSeamCall(fn, s.expr.args, currentCallerLocals, pureFns, structNames, fnOutParams)) {
                    const guardIdx = fn.body.findIndex((st) => st.kind === 'if' && st.else === undefined
                        && (st.then.kind === 'return' || (st.then.kind === 'block' && st.then.stmts.length === 1 && st.then.stmts[0].kind === 'return')));
                    const hasOtherReturn = fn.body.some((st, idx) => idx !== guardIdx && hasReturnStmt(st));
                    if (guardIdx >= 0 && !hasOtherReturn) {
                        const subs = new Map<string, Expr>();
                        fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, (s.expr as CallExpr).args[idx]); });
                        for (let k = 0; k < guardIdx; k++) out.push(substStmt(cloneStmt(fn.body[k]), subs));
                        const guard = fn.body[guardIdx] as Stmt & { kind: 'if' };
                        const rest = fn.body.slice(guardIdx + 1).map((st) => substStmt(cloneStmt(st), subs));
                        out.push({
                            kind: 'if',
                            cond: negateCond(substExpr(cloneExpr(guard.cond), subs)),
                            then: { kind: 'block', stmts: rest },
                        });
                        changed = true;
                        continue;
                    }
                }
            }

            out.push(s);
        }
        return out;
    };

    for (const item of program.items) {
        if (item.kind === 'fn_def' && !simpleVoidInline.has(item.name)) {
            currentCallerLocals = collectDeclaredLocals(item);
            item.body = inlineVoidCalls(item.body);
        }
    }

    return changed;
}


// ============================================================================
// Pass 3: Call-Graph Reachability Tree-Shaking + Minimal Forward Declarations
// ============================================================================

/** Only uniforms whose bindings the caller can remove participate in pruning.
 * Keep the rest of the shader interface, including framebuffer inputs, as roots. */
export function treeShake(program: GlslProgram, managedUniforms?: ReadonlySet<string>): boolean {
    const items = program.items;
    const bySymbol = new Map<string, number[]>();
    const addSym = (name: string, idx: number) => {
        const list = bySymbol.get(name);
        if (list) list.push(idx);
        else bySymbol.set(name, [idx]);
    };

    const keep = new Set<number>();
    const queue: number[] = [];
    const mark = (idx: number) => {
        if (!keep.has(idx)) { keep.add(idx); queue.push(idx); }
    };

    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'directive') {
            if (it.defineName !== undefined) addSym(it.defineName, i);
            else mark(i);   // #version, #extension, #ifdef, etc.
        } else if (it.kind === 'precision') {
            mark(i);
        } else if (it.kind === 'struct') {
            addSym(it.name, i);
        } else if (it.kind === 'var') {
            const pinnedUniform = it.qualifiers.includes('uniform')
                && it.declarators.some(d => !managedUniforms?.has(d.name));
            const isInterface = it.layout !== undefined
                || pinnedUniform
                || it.qualifiers.includes('in')
                || it.qualifiers.includes('out');
            if (isInterface) mark(i);
            for (const d of it.declarators) addSym(d.name, i);
        } else if (it.kind === 'fn_def') {
            addSym(it.name, i);
            if (it.name === 'main') mark(i);
        }
    }

    // BFS reachability over symbol references.
    while (queue.length > 0) {
        const idx = queue.pop()!;
        const refs = new Set<string>();
        collectIdentsInTopLevel(items[idx], refs);
        for (const sym of refs) {
            const targets = bySymbol.get(sym);
            if (!targets) continue;
            for (const t of targets) mark(t);
        }
    }

    // Determine which reachable functions genuinely need a forward declaration
    // (a reachable caller appears BEFORE any of the function's definitions in emission order).
    const lastDefPos = new Map<string, number>();
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'fn_def' && keep.has(i)) {
            lastDefPos.set(it.name, i);
        }
    }
    const needsProto = new Set<string>();
    for (let i = 0; i < items.length; i++) {
        if (!keep.has(i)) continue;
        const it = items[i];
        if (it.kind !== 'fn_def' && it.kind !== 'var') continue;
        const calls = new Set<string>();
        if (it.kind === 'fn_def') {
            for (const s of it.body) collectCallsInStmt(s, calls);
        } else {
            for (const d of it.declarators) if (d.init) collectCallsInExpr(d.init, calls);
        }
        for (const c of calls) {
            const defIdx = lastDefPos.get(c);
            if (defIdx !== undefined && i <= defIdx) {
                needsProto.add(c);
            }
        }
    }

    // Keep one FnProto per distinct overload signature so multi-overload forward declarations survive.
    const protoSig = (p: FnProtoNode): string => `${p.name}(${p.params.map((x) => `${x.qualifiers.join(' ')}:${x.type}`).join(',')})`;
    const emittedProto = new Set<string>();
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'fn_proto' && needsProto.has(it.name)) {
            const sig = protoSig(it);
            if (!emittedProto.has(sig)) {
                keep.add(i);
                emittedProto.add(sig);
            }
        }
    }

    if (keep.size === items.length) return false;
    program.items = items.filter((_, i) => keep.has(i));
    return true;
}

