// compiler/lower/inline.ts
// Trivial wrapper inlining, builder collapse, fused shadow-ray length,
// thin transport-seam inlining, and call-graph tree-shaking from main().

import type { Expr, FnDefNode, GlslProgram, Stmt } from './ast.js';
import {
    blockHasVarDecl,
    boolLiteral,
    cloneExpr,
    cloneStmt,
    collectCallsInExpr,
    collectCallsInStmt,
    collectIdentsInTopLevel,
    computePureFunctions,
    exprEquals,
    isPureExpr,
    isSimpleAtom,
    negateCond,
} from './analysis.js';

// ABI-seam & single-purpose plumbing wrappers eligible for single-return expression inlining
// (never mathematical domain helpers like lambert_*, dielectric_*, hg_*, quad_light_*,
// point_light_*, power_heuristic, ray_spawn, roulette, ambient_frame).
const INLINEABLE_WRAPPERS = new Set([
    'ambient_dot',
    'ambient_geodesic',
    'ambient_parallel_transport',
    'ambient_direction_to',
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
        case 'call': return { ...e, args: e.args.map((a) => substExpr(a, subs)) };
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
        case 'call': for (const a of e.args) collectIdentOrder(a, names, out); break;
        case 'member': collectIdentOrder(e.object, names, out); break;
        case 'index': collectIdentOrder(e.object, names, out); collectIdentOrder(e.index, names, out); break;
        case 'seq': for (const x of e.exprs) collectIdentOrder(x, names, out); break;
    }
}

function isVoidNoop(fn: FnDefNode): boolean {
    if (fn.returnType !== 'void' || fn.name === 'main') return false;
    if (fn.body.length === 0) return true;
    return fn.body.length === 1 && fn.body[0].kind === 'return' && fn.body[0].value === null;
}

export function inlineTrivialWrappers(program: GlslProgram): boolean {
    const { pureFns, structNames } = computePureFunctions(program);
    const noopVoidFns = new Set<string>();
    const inlineFns = new Map<string, { fn: FnDefNode; retExpr: Expr }>();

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
                inlineFns.set(item.name, { fn: item, retExpr });
            }
        }
    }

    if (noopVoidFns.size === 0 && inlineFns.size === 0) return false;

    let changed = false;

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
                const args = e.args.map(rewriteExpr);
                const target = inlineFns.get(e.callee);
                if (target && args.length === target.fn.params.length) {
                    const subs = new Map<string, Expr>();
                    let ok = true;
                    const impureParamOrder: string[] = [];
                    for (let i = 0; i < args.length; i++) {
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
                    // Preserve strict left-to-right evaluation order of all impure arguments (e.g. RNG calls).
                    if (ok && impureParamOrder.length > 1) {
                        const seenOrder: string[] = [];
                        collectIdentOrder(target.retExpr, new Set(impureParamOrder), seenOrder);
                        if (seenOrder.length !== impureParamOrder.length
                            || seenOrder.some((name, idx) => name !== impureParamOrder[idx])) {
                            ok = false;
                        }
                    }
                    if (ok) {
                        changed = true;
                        return substExpr(cloneExpr(target.retExpr), subs);
                    }
                }
                return { ...e, args };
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
                if (s.expr.kind === 'call' && noopVoidFns.has(s.expr.callee)) {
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


export function inlineTransportSeams(program: GlslProgram): boolean {
    const fns = new Map<string, FnDefNode>();
    for (const item of program.items) {
        if (item.kind === 'fn_def') fns.set(item.name, item);
    }
    let changed = false;

    // 1. Fuse shadow-ray aim normalize() + length() in light_sample_direct when shadow_transmittance
    //    is the opaque or uniform-ambient 2-param form (saves 1 sqrt + 1 inversesqrt per NEE ray).
    const lsd = fns.get('light_sample_direct');
    const stFn = fns.get('shadow_transmittance');
    if (lsd && stFn && stFn.params.length === 2) {
        const isOpaqueShadow = stFn.body.length === 2
            && stFn.body[0].kind === 'var_stmt'
            && stFn.body[1].kind === 'return'
            && stFn.body[1].value?.kind === 'ternary'
            && stFn.body[1].value.cond.kind === 'call'
            && (stFn.body[1].value.cond.callee === 'scene_intersect_any' || stFn.body[1].value.cond.callee === 'primitive_intersect_any')
            && stFn.body[1].value.then.kind === 'ident' && stFn.body[1].value.then.name === 'SPECTRUM_ZERO'
            && stFn.body[1].value.else.kind === 'ident' && stFn.body[1].value.else.name === 'SPECTRUM_ONE';

        const isAmbientShadow = stFn.body.length === 4
            && stFn.body[0].kind === 'var_stmt'
            && stFn.body[1].kind === 'if'
            && stFn.body[2].kind === 'if'
            && stFn.body[3].kind === 'return'
            && stFn.body[3].value?.kind === 'call'
            && stFn.body[3].value.callee === 'medium_transmittance';

        if (isOpaqueShadow || isAmbientShadow) {
            const anyCallee = isOpaqueShadow
                ? ((stFn.body[1] as Stmt & { kind: 'return' }).value as Expr & { kind: 'ternary' }).cond as Expr & { kind: 'call' }
                : ((stFn.body[2] as Stmt & { kind: 'if' }).cond as Expr & { kind: 'call' });
            const anyName = anyCallee.callee;
            const body = lsd.body;
            for (let i = 0; i + 1 < body.length; i++) {
                const sAim = body[i];
                const sVis = body[i + 1];
                // Match: shadow_ray.direction = normalize(light_p - shadow_ray.origin);
                if (sAim.kind !== 'expr_stmt' || sAim.expr?.kind !== 'assign' || sAim.expr.op !== '='
                    || sAim.expr.left.kind !== 'member' || sAim.expr.left.object.kind !== 'ident'
                    || sAim.expr.left.property !== 'direction'
                    || sAim.expr.right.kind !== 'call' || sAim.expr.right.callee !== 'normalize'
                    || sAim.expr.right.args.length !== 1 || sAim.expr.right.args[0].kind !== 'binary'
                    || sAim.expr.right.args[0].op !== '-') continue;
                const rayVar = sAim.expr.left.object.name;
                const lightP = sAim.expr.right.args[0].left;
                const rayOrigin = sAim.expr.right.args[0].right;
                if (rayOrigin.kind !== 'member' || rayOrigin.object.kind !== 'ident'
                    || rayOrigin.object.name !== rayVar || rayOrigin.property !== 'origin') continue;
                // Match: Spectrum vis = shadow_transmittance(shadow_ray, light_p);
                if (sVis.kind !== 'var_stmt' || sVis.declarators.length !== 1) continue;
                const visDecl = sVis.declarators[0];
                if (!visDecl.init || visDecl.init.kind !== 'call' || visDecl.init.callee !== 'shadow_transmittance'
                    || visDecl.init.args.length !== 2) continue;
                if (visDecl.init.args[0].kind !== 'ident' || visDecl.init.args[0].name !== rayVar) continue;
                if (!exprEquals(visDecl.init.args[1], lightP)) continue;

                const sdStmt: Stmt = {
                    kind: 'var_stmt', qualifiers: [], type: 'vec3',
                    declarators: [{ name: 'sd', init: cloneExpr(sAim.expr.right.args[0]) }],
                };
                const sdistStmt: Stmt = {
                    kind: 'var_stmt', qualifiers: [], type: 'float',
                    declarators: [{ name: 'sdist', init: { kind: 'call', callee: 'length', args: [{ kind: 'ident', name: 'sd' }] } }],
                };
                const dirStmt: Stmt = {
                    kind: 'expr_stmt',
                    expr: {
                        kind: 'assign', op: '=',
                        left: { kind: 'member', object: { kind: 'ident', name: rayVar }, property: 'direction' },
                        right: { kind: 'binary', op: '/', left: { kind: 'ident', name: 'sd' }, right: { kind: 'ident', name: 'sdist' } },
                    },
                };
                const maxDistExpr: Expr = {
                    kind: 'binary', op: '-',
                    left: { kind: 'ident', name: 'sdist' },
                    right: { kind: 'ident', name: 'SHADOW_BACKOFF' },
                };

                if (isOpaqueShadow) {
                    // Check if next statement is `if (spectrum_is_black(vis)) return;` and remaining uses of `vis` are `* vis`.
                    const sChk = body[i + 2];
                    if (sChk?.kind === 'if' && sChk.else === undefined && sChk.then.kind === 'return'
                        && sChk.cond.kind === 'call' && sChk.cond.callee === 'spectrum_is_black'
                        && sChk.cond.args.length === 1 && sChk.cond.args[0].kind === 'ident'
                        && sChk.cond.args[0].name === visDecl.name) {
                        const occStmt: Stmt = {
                            kind: 'if',
                            cond: { kind: 'call', callee: anyName, args: [{ kind: 'ident', name: rayVar }, maxDistExpr] },
                            then: { kind: 'return', value: null },
                        };
                        body.splice(i, 3, sdStmt, sdistStmt, dirStmt, occStmt);
                        // Replace `* vis` with `* 1.0` in remaining statements so foldConstants cleans it up.
                        const subs = new Map<string, Expr>([[visDecl.name, { kind: 'literal', litKind: 'float', raw: '1.0' }]]);
                        for (let k = i + 4; k < body.length; k++) body[k] = substStmt(body[k], subs);
                        changed = true;
                        break;
                    }
                } else if (isAmbientShadow) {
                    const medCall = cloneExpr((stFn.body[3] as Stmt & { kind: 'return' }).value!) as Expr & { kind: 'call' };
                    // Replace shadow_ray & dist params in medium_transmittance call.
                    const medSubs = new Map<string, Expr>([
                        [stFn.params[0].name!, { kind: 'ident', name: rayVar }],
                        [(stFn.body[0] as Stmt & { kind: 'var_stmt' }).declarators[0].name, { kind: 'ident', name: 'mdist' }],
                    ]);
                    const mdistStmt: Stmt = {
                        kind: 'var_stmt', qualifiers: [], type: 'float',
                        declarators: [{ name: 'mdist', init: maxDistExpr }],
                    };
                    const visInitStmt: Stmt = {
                        kind: 'var_stmt', qualifiers: [], type: 'Spectrum',
                        declarators: [{ name: visDecl.name, init: { kind: 'ident', name: 'SPECTRUM_ONE' } }],
                    };
                    const ambIfStmt: Stmt = {
                        kind: 'if',
                        cond: { kind: 'binary', op: '>', left: { kind: 'ident', name: 'mdist' }, right: { kind: 'literal', litKind: 'float', raw: '0.0' } },
                        then: {
                            kind: 'block',
                            stmts: [
                                {
                                    kind: 'if',
                                    cond: { kind: 'call', callee: anyName, args: [{ kind: 'ident', name: rayVar }, { kind: 'ident', name: 'mdist' }] },
                                    then: { kind: 'return', value: null },
                                },
                                {
                                    kind: 'expr_stmt',
                                    expr: { kind: 'assign', op: '=', left: { kind: 'ident', name: visDecl.name }, right: substExpr(medCall, medSubs) },
                                },
                            ],
                        },
                    };
                    body.splice(i, 2, sdStmt, sdistStmt, dirStmt, mdistStmt, visInitStmt, ambIfStmt);
                    changed = true;
                    break;
                }
            }
        }
    }

    // 2. Inline thin transport-walk seam helpers (kernel_record, kernel_score_miss,
    //    path_state_init, kernel_score_emitter_hit, kernel_sample_continuation).
    const simpleVoidInline = new Set(['kernel_record', 'kernel_score_miss']);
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
                && s.cond.operand.kind === 'call' && s.cond.operand.callee === 'kernel_sample_continuation') {
                const call = s.cond.operand;
                const fn = fns.get('kernel_sample_continuation');
                if (fn && fn.params.length === call.args.length && fn.body.length >= 2) {
                    const last = fn.body[fn.body.length - 1];
                    if (last.kind === 'return' && last.value && boolLiteral(last.value) === true) {
                        const subs = new Map<string, Expr>();
                        fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, call.args[idx]); });
                        let ok = true;
                        const inlined: Stmt[] = [];
                        for (let k = 0; k < fn.body.length - 1; k++) {
                            const st = substStmt(cloneStmt(fn.body[k]), subs);
                            if (st.kind === 'if' && st.else === undefined
                                && st.then.kind === 'return' && st.then.value && boolLiteral(st.then.value) === false) {
                                inlined.push({ kind: 'if', cond: st.cond, then: { kind: 'break' } });
                            } else if (st.kind === 'return') {
                                ok = false; break;
                            } else {
                                inlined.push(st);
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
                && s.declarators[0].init.callee === 'path_state_init') {
                const fn = fns.get('path_state_init');
                const call = s.declarators[0].init;
                if (fn && call.args.length === fn.params.length && fn.body.length >= 2
                    && fn.body[0].kind === 'var_stmt' && fn.body[0].declarators.length === 1
                    && fn.body[fn.body.length - 1].kind === 'return') {
                    const retVar = fn.body[0].declarators[0].name;
                    const subs = new Map<string, Expr>([[retVar, { kind: 'ident', name: s.declarators[0].name }]]);
                    fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, call.args[idx]); });
                    out.push({ kind: 'var_stmt', qualifiers: [], type: s.type, declarators: [{ name: s.declarators[0].name }] });
                    for (let k = 1; k < fn.body.length - 1; k++) {
                        out.push(substStmt(cloneStmt(fn.body[k]), subs));
                    }
                    changed = true;
                    continue;
                }
            }

            // Inline `kernel_record(...)` / `kernel_score_miss(...)` (void helpers with no early returns or locals).
            if (s.kind === 'expr_stmt' && s.expr?.kind === 'call' && simpleVoidInline.has(s.expr.callee)) {
                const fn = fns.get(s.expr.callee);
                if (fn && fn.params.length === s.expr.args.length
                    && !fn.body.some((st) => st.kind === 'return' || st.kind === 'var_stmt')) {
                    const subs = new Map<string, Expr>();
                    fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, s.expr!.kind === 'call' ? s.expr!.args[idx] : s.expr!); });
                    for (const st of fn.body) out.push(substStmt(cloneStmt(st), subs));
                    changed = true;
                    continue;
                }
            }

            // Inline `kernel_score_emitter_hit(...)` (guard `if (cond) return; rest...` -> `if (!cond) { rest... }`).
            if (s.kind === 'expr_stmt' && s.expr?.kind === 'call' && s.expr.callee === 'kernel_score_emitter_hit') {
                const fn = fns.get('kernel_score_emitter_hit');
                if (fn && fn.params.length === s.expr.args.length && fn.body.length >= 2) {
                    const guardIdx = fn.body.findIndex((st) => st.kind === 'if' && st.else === undefined
                        && (st.then.kind === 'return' || (st.then.kind === 'block' && st.then.stmts.length === 1 && st.then.stmts[0].kind === 'return')));
                    const hasOtherReturn = fn.body.some((st, idx) => idx !== guardIdx && st.kind === 'return');
                    if (guardIdx >= 0 && !hasOtherReturn) {
                        const subs = new Map<string, Expr>();
                        fn.params.forEach((p, idx) => { if (p.name) subs.set(p.name, (s.expr as Expr & { kind: 'call' }).args[idx]); });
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
            item.body = inlineVoidCalls(item.body);
        }
    }

    return changed;
}


// ============================================================================
// Pass 3: Call-Graph Reachability Tree-Shaking + Minimal Forward Declarations
// ============================================================================

export function treeShake(program: GlslProgram): boolean {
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
            const isInterface = it.layout !== undefined
                || it.qualifiers.includes('uniform')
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
    // (a reachable caller appears BEFORE the function's own definition in emission order).
    const firstDefPos = new Map<string, number>();
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'fn_def' && keep.has(i) && !firstDefPos.has(it.name)) {
            firstDefPos.set(it.name, i);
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
            const defIdx = firstDefPos.get(c);
            if (defIdx !== undefined && i <= defIdx) {
                needsProto.add(c);
            }
        }
    }

    // Keep at most one FnProto per needed function (the first one).
    const emittedProto = new Set<string>();
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (it.kind === 'fn_proto' && needsProto.has(it.name) && !emittedProto.has(it.name)) {
            keep.add(i);
            emittedProto.add(it.name);
        }
    }

    if (keep.size === items.length) return false;
    program.items = items.filter((_, i) => keep.has(i));
    return true;
}

