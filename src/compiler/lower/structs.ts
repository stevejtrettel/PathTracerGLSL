// compiler/lower/structs.ts
// Struct and function-signature narrowing passes:
//   - Constant-bool struct-field propagation (e.g. LightQuery.two_sided)
//   - Type-aware dead struct-field & phantom empty-struct elimination
//   - Dead function parameter & unused pure/RNG argument elision
//   - 1-field wrapper struct unboxing (LightQuery -> Point, MaterialProperties -> Spectrum, ...)

import type { Expr, GlslProgram, Stmt } from './ast.js';
import {
    type AnalysisCache,
    type TypeEnv,
    buildTypeEnv,
    collectFnOutParams,
    collectIdentsInStmt,
    computePureFunctions,
    filterMapScopedStmt,
    fnInitScope,
    inferExprType,
    isDroppableUnusedExpr,
    isPureExpr,
    mapExpr,
    mapScopedStmt,
    mapStmtExprs,
    recordVarStmtInScope,
    resolveType,
    visitExpr,
    visitScopedStmt,
    visitStmt,
} from './analysis.js';

// ============================================================================
// Pass 5C: Type-Aware Dead Struct-Field & Phantom Empty-Struct Elimination
// ============================================================================

export function narrowStructs(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);
    if (env.structs.size === 0) return false;
    const { pureFns, structNames } = cache ? cache.pureFunctions(program) : computePureFunctions(program);

    const liveFields = new Map<string, Set<string>>();
    for (const name of env.structs.keys()) liveFields.set(name, new Set());
    const markLive = (structName: string, field: string) => {
        liveFields.get(structName)?.add(field);
    };
    const markAllLive = (structName: string) => {
        const st = env.structs.get(structName);
        if (!st) return;
        for (const f of st.fields) markLive(structName, f.name);
    };

    // Analyze all field reads and impure writes across the program.
    for (const item of program.items) {
        if (item.kind === 'var') {
            const scopes: Array<Map<string, string>> = [];
            for (const d of item.declarators) {
                if (d.init) analyzeExpr(d.init, scopes, false);
            }
            continue;
        }
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        for (const s of item.body) analyzeStmt(s, scopes);
    }

    function analyzeExpr(e: Expr, scopes: Array<Map<string, string>>, isDiscardedPlainAssignStmt: boolean): void {
        switch (e.kind) {
            case 'ident':
            case 'literal':
                break;
            case 'paren':
                analyzeExpr(e.expr, scopes, false);
                break;
            case 'unary':
                analyzeExpr(e.operand, scopes, false);
                break;
            case 'binary':
                if (e.op === '==' || e.op === '!=') {
                    const lt = inferExprType(e.left, scopes, env);
                    const rt = inferExprType(e.right, scopes, env);
                    if (lt && env.structs.has(lt)) markAllLive(lt);
                    if (rt && env.structs.has(rt)) markAllLive(rt);
                }
                analyzeExpr(e.left, scopes, false);
                analyzeExpr(e.right, scopes, false);
                break;
            case 'assign':
                if (isDiscardedPlainAssignStmt && e.op === '=' && e.left.kind === 'member') {
                    const baseT = inferExprType(e.left.object, scopes, env);
                    if (baseT && env.structs.has(baseT)) {
                        // Writing to `obj.field = rhs` does not read `field`, unless either the
                        // LHS base or the RHS has side effects that cannot be dropped.
                        if (!isPureExpr(e.left.object, pureFns, structNames)
                            || !isDroppableUnusedExpr(e.right, pureFns, structNames)) {
                            markLive(baseT, e.left.property);
                        }
                        analyzeExpr(e.left.object, scopes, false);
                        analyzeExpr(e.right, scopes, false);
                        return;
                    }
                }
                analyzeExpr(e.left, scopes, false);
                analyzeExpr(e.right, scopes, false);
                break;
            case 'ternary':
                analyzeExpr(e.cond, scopes, false);
                analyzeExpr(e.then, scopes, false);
                analyzeExpr(e.else, scopes, false);
                break;
            case 'member': {
                const baseT = inferExprType(e.object, scopes, env);
                if (baseT && env.structs.has(baseT)) {
                    markLive(baseT, e.property);
                } else if (baseT === null) {
                    // Conservative: unknown base type -> mark field live on any struct defining it.
                    for (const [sn, st] of env.structs) {
                        if (st.fields.some((f) => f.name === e.property)) markLive(sn, e.property);
                    }
                }
                analyzeExpr(e.object, scopes, false);
                break;
            }
            case 'index':
                analyzeExpr(e.object, scopes, false);
                analyzeExpr(e.index, scopes, false);
                break;
            case 'seq':
                for (const x of e.exprs) analyzeExpr(x, scopes, false);
                break;
            case 'call': {
                if (e.receiver) analyzeExpr(e.receiver, scopes, false);
                const st = !e.receiver && e.calleeArraySize === undefined ? env.structs.get(e.callee) : undefined;
                if (st) {
                    if (e.args.length !== st.fields.length) {
                        markAllLive(st.name);
                    } else {
                        for (let i = 0; i < e.args.length; i++) {
                            if (!isDroppableUnusedExpr(e.args[i], pureFns, structNames)) {
                                markLive(st.name, st.fields[i].name);
                            }
                        }
                    }
                }
                for (const a of e.args) analyzeExpr(a, scopes, false);
                break;
            }
        }
    }

    function analyzeStmt(s: Stmt, scopes: Array<Map<string, string>>): void {
        visitScopedStmt(
            s, scopes, env,
            (e, sc) => analyzeExpr(e, sc, false),
            (st, sc) => {
                if (st.kind === 'expr_stmt') {
                    if (st.expr) analyzeExpr(st.expr, sc, true);
                    return false;
                }
            },
        );
    }

    // 1. Check for completely dead (phantom) structs (0 live fields) like Wavelengths in RGB mode.
    const phantomStructs = new Set<string>();
    for (const [name, live] of liveFields) {
        if (live.size === 0 && !env.defineIdents.has(name) && canEliminatePhantomStruct(name, program, env, pureFns, structNames)) {
            phantomStructs.add(name);
        }
    }
    if (phantomStructs.size > 0) {
        eliminatePhantomStructs(program, env, phantomStructs);
        return true;
    }

    // 2. Partial field narrowing: drop dead fields from structs that still have >= 1 live field.
    const keptIndices = new Map<string, number[]>();
    const deadFieldSet = new Map<string, Set<string>>();
    for (const [name, st] of env.structs) {
        const live = liveFields.get(name)!;
        if (live.size === 0 || live.size === st.fields.length) continue;
        const kept: number[] = [];
        const dead = new Set<string>();
        st.fields.forEach((f, idx) => {
            if (live.has(f.name)) kept.push(idx);
            else dead.add(f.name);
        });
        keptIndices.set(name, kept);
        deadFieldSet.set(name, dead);
    }

    if (keptIndices.size === 0) return false;

    // Update struct definitions.
    for (const [name, kept] of keptIndices) {
        const st = env.structs.get(name)!;
        st.fields = kept.map((idx) => st.fields[idx]);
    }

    // Rewrite constructor calls and delete dead field assignments.
    const rwExpr = (e: Expr): Expr => mapExpr(e, (node) => {
        if (node.kind !== 'call' || node.receiver || node.calleeArraySize !== undefined) return node;
        const kept = keptIndices.get(node.callee);
        return kept ? { ...node, args: kept.map((idx) => node.args[idx]) } : node;
    });

    for (const item of program.items) {
        if (item.kind === 'var') {
            for (const d of item.declarators) if (d.init) d.init = rwExpr(d.init);
            continue;
        }
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const next: Stmt[] = [];
        for (const s of item.body) {
            const r = filterMapScopedStmt(s, scopes, env, (e) => rwExpr(e), (st, sc) => {
                if (st.kind === 'expr_stmt' && st.expr?.kind === 'assign' && st.expr.op === '=' && st.expr.left.kind === 'member') {
                    const baseT = inferExprType(st.expr.left.object, sc, env);
                    if (baseT && deadFieldSet.get(baseT)?.has(st.expr.left.property)) return null;
                }
                return undefined;
            });
            if (r !== null) next.push(r);
        }
        item.body = next;
    }
    return true;
}

function canEliminatePhantomStruct(
    name: string,
    program: GlslProgram,
    env: TypeEnv,
    pureFns: Set<string>,
    structNames: Set<string>,
): boolean {
    const defCounts = new Map<string, number>();
    for (const it of program.items) {
        if (it.kind === 'fn_def') defCounts.set(it.name, (defCounts.get(it.name) ?? 0) + 1);
    }

    for (const item of program.items) {
        if (item.kind === 'var' && resolveType(env, item.type) === name) {
            const isInterface = item.layout !== undefined || item.qualifiers.includes('uniform')
                || item.qualifiers.includes('in') || item.qualifiers.includes('out');
            if (isInterface || item.typeArraySize) return false;
            if (item.declarators.some((d) => d.arraySize !== undefined)) return false;
        } else if (item.kind === 'struct') {
            for (const f of item.fields) {
                if (resolveType(env, f.type) === name && f.arraySize !== undefined) return false;
            }
        } else if (item.kind === 'fn_def' || item.kind === 'fn_proto') {
            if (resolveType(env, item.returnType) === name) {
                if (item.returnArraySize !== undefined) return false;
                if (item.kind === 'fn_def' && !pureFns.has(item.name)) return false;
            }
            for (const p of item.params) {
                if (resolveType(env, p.type) === name) {
                    if (p.qualifiers.includes('out') || p.qualifiers.includes('inout') || p.arraySize !== undefined) {
                        return false;
                    }
                    if ((defCounts.get(item.name) ?? 0) > 1 || env.defineIdents.has(item.name)) return false;
                }
            }
        }
    }

    // Verify all call-site args and var inits of type `name` are droppable.
    const fnParamIsPhantom = new Map<string, boolean[]>();
    for (const item of program.items) {
        if (item.kind === 'fn_def') {
            const mask = item.params.map((p) => resolveType(env, p.type) === name);
            if (mask.some(Boolean)) fnParamIsPhantom.set(item.name, mask);
        }
    }
    let ok = true;
    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const checkExpr = (e: Expr, sc: Array<Map<string, string>>): void => {
            if (!ok) return;
            visitExpr(e, (node) => {
                if (!ok) return false;
                if (node.kind === 'assign') {
                    if (inferExprType(node.left, sc, env) === name
                        && !isDroppableUnusedExpr(node.right, pureFns, structNames)) {
                        ok = false;
                        return false;
                    }
                } else if (node.kind === 'call') {
                    const mask = fnParamIsPhantom.get(node.callee);
                    if (mask) {
                        if (mask.length !== node.args.length) { ok = false; return false; }
                        for (let i = 0; i < node.args.length; i++) {
                            if (mask[i] && !isDroppableUnusedExpr(node.args[i], pureFns, structNames)) {
                                ok = false;
                                return false;
                            }
                        }
                    }
                }
            });
        };
        for (const s of item.body) {
            visitScopedStmt(s, scopes, env, checkExpr, (st) => {
                if (!ok) return false;
                if (st.kind === 'var_stmt' && resolveType(env, st.type) === name) {
                    if (st.typeArraySize || st.declarators.some((d) => d.arraySize !== undefined)) { ok = false; return false; }
                    for (const d of st.declarators) {
                        if (d.init && !isDroppableUnusedExpr(d.init, pureFns, structNames)) { ok = false; return false; }
                    }
                }
            });
        }
    }
    return ok;
}

function eliminatePhantomStructs(program: GlslProgram, env: TypeEnv, phantoms: Set<string>): void {
    const isPhantom = (t: string) => phantoms.has(resolveType(env, t));

    // Record which struct constructor slots and function parameter slots are kept.
    const structKept = new Map<string, number[]>();
    const fnKept = new Map<string, number[]>();
    const phantomFields = new Map<string, Set<string>>();

    for (const item of program.items) {
        if (item.kind === 'struct' && !phantoms.has(item.name)) {
            const kept: number[] = [];
            const dead = new Set<string>();
            item.fields.forEach((f, idx) => {
                if (isPhantom(f.type)) dead.add(f.name);
                else kept.push(idx);
            });
            if (dead.size > 0) {
                structKept.set(item.name, kept);
                phantomFields.set(item.name, dead);
            }
        } else if (item.kind === 'fn_def' && !isPhantom(item.returnType)) {
            const kept: number[] = [];
            item.params.forEach((p, idx) => {
                if (!isPhantom(p.type)) kept.push(idx);
            });
            if (kept.length < item.params.length) fnKept.set(item.name, kept);
        }
    }

    // Rewrite expressions & statements before dropping declarations (so types still resolve).
    const rwExpr = (e: Expr): Expr => mapExpr(e, (node) => {
        if (node.kind !== 'call') return node;
        const sk = structKept.get(node.callee);
        if (sk) {
            const nextArgs = sk.length === 0
                ? [{ kind: 'literal' as const, litKind: 'float' as const, raw: '0.0' }]
                : sk.map((i) => node.args[i]);
            return { ...node, args: nextArgs };
        }
        const fk = fnKept.get(node.callee);
        return fk ? { ...node, args: fk.map((i) => node.args[i]) } : node;
    });

    for (const item of program.items) {
        if (item.kind !== 'fn_def' || isPhantom(item.returnType)) continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const next: Stmt[] = [];
        for (const s of item.body) {
            const r = filterMapScopedStmt(s, scopes, env, (e) => rwExpr(e), (st, sc) => {
                if (st.kind === 'var_stmt' && isPhantom(st.type)) {
                    recordVarStmtInScope(st, sc[sc.length - 1], env);
                    return null;
                }
                if (st.kind === 'expr_stmt' && st.expr !== null) {
                    if (st.expr.kind === 'assign' && st.expr.op === '=') {
                        const lt = inferExprType(st.expr.left, sc, env);
                        if (lt && phantoms.has(lt)) return null;
                        if (st.expr.left.kind === 'member') {
                            const bt = inferExprType(st.expr.left.object, sc, env);
                            if (bt && phantomFields.get(bt)?.has(st.expr.left.property)) return null;
                        }
                    } else {
                        const et = inferExprType(st.expr, sc, env);
                        if (et && phantoms.has(et)) return null;
                    }
                }
                return undefined;
            });
            if (r !== null) next.push(r);
        }
        item.body = next;
    }

    // Update top-level struct definitions, function signatures, and drop phantom items.
    const nextItems = [];
    for (const item of program.items) {
        if (item.kind === 'struct') {
            if (phantoms.has(item.name)) continue;
            const kept = structKept.get(item.name);
            if (kept) {
                // If removing phantom fields leaves another struct empty, keep a sentinel field
                // ONLY for this iteration — next fixpoint iteration will cleanly eliminate it too!
                if (kept.length === 0) {
                    item.fields = [{ qualifiers: [], type: 'float', name: '_unused' }];
                } else {
                    item.fields = kept.map((i) => item.fields[i]);
                }
            }
            nextItems.push(item);
        } else if (item.kind === 'var') {
            if (isPhantom(item.type)) continue;
            for (const d of item.declarators) if (d.init) d.init = rwExpr(d.init);
            nextItems.push(item);
        } else if (item.kind === 'fn_def' || item.kind === 'fn_proto') {
            if (isPhantom(item.returnType)) continue;
            const fk = fnKept.get(item.name);
            if (fk) item.params = fk.map((i) => item.params[i]);
            nextItems.push(item);
        } else {
            nextItems.push(item);
        }
    }
    program.items = nextItems;
}

// ============================================================================
// Pass 5D: Dead Function Parameter & Unused Pure/RNG Argument Elision
// ============================================================================

export function pruneDeadParams(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);
    const { pureFns, structNames } = cache ? cache.pureFunctions(program) : computePureFunctions(program);

    const defCounts = new Map<string, number>();
    for (const item of program.items) {
        if (item.kind === 'fn_def') defCounts.set(item.name, (defCounts.get(item.name) ?? 0) + 1);
    }

    // Find candidate unused parameter indices per non-overloaded, non-main function.
    const candidates = new Map<string, { paramCount: number; dead: Set<number> }>();
    for (const item of program.items) {
        if (item.kind !== 'fn_def' || item.name === 'main') continue;
        if ((defCounts.get(item.name) ?? 0) !== 1) continue;
        if (env.defineIdents.has(item.name)) continue;
        const used = new Set<string>();
        for (const s of item.body) collectIdentsInStmt(s, used);
        const dead = new Set<number>();
        item.params.forEach((p, idx) => {
            if (p.qualifiers.includes('out') || p.qualifiers.includes('inout')) return;
            if (p.name === undefined || !used.has(p.name)) dead.add(idx);
        });
        if (dead.size > 0) candidates.set(item.name, { paramCount: item.params.length, dead });
    }
    if (candidates.size === 0) return false;

    // Validate every call site: keep any parameter whose call-site argument is non-droppable.
    const onCall = (e: Expr): void => {
        if (e.kind !== 'call') return;
        const cand = candidates.get(e.callee);
        if (!cand) return;
        if (e.args.length !== cand.paramCount) {
            candidates.delete(e.callee);
        } else {
            for (const idx of [...cand.dead]) {
                if (!isDroppableUnusedExpr(e.args[idx], pureFns, structNames)) {
                    cand.dead.delete(idx);
                }
            }
            if (cand.dead.size === 0) candidates.delete(e.callee);
        }
    };
    for (const item of program.items) {
        if (item.kind === 'var') {
            for (const d of item.declarators) if (d.init) visitExpr(d.init, onCall);
        } else if (item.kind === 'fn_def') {
            for (const s of item.body) visitStmt(s, () => {}, onCall);
        }
    }
    if (candidates.size === 0) return false;

    // Rewrite function definitions, prototypes, and all call sites.
    const rwNode = (e: Expr): Expr => {
        if (e.kind !== 'call') return e;
        const cand = candidates.get(e.callee);
        return cand ? { ...e, args: e.args.filter((_, idx) => !cand.dead.has(idx)) } : e;
    };

    for (const item of program.items) {
        if (item.kind === 'var') {
            for (const d of item.declarators) if (d.init) d.init = mapExpr(d.init, rwNode);
        } else if (item.kind === 'fn_proto') {
            const cand = candidates.get(item.name);
            if (cand && item.params.length === cand.paramCount) {
                item.params = item.params.filter((_, idx) => !cand.dead.has(idx));
            }
        } else if (item.kind === 'fn_def') {
            const cand = candidates.get(item.name);
            if (cand) item.params = item.params.filter((_, idx) => !cand.dead.has(idx));
            item.body = item.body.map((st) => mapStmtExprs(st, rwNode));
        }
    }
    return true;
}

// ============================================================================
// Pass 6B: Unbox 1-Field Wrapper Structs (LightQuery -> Point, etc.)
// ============================================================================

// Keep Wavelengths nominal in spectral mode so wavelength vectors remain distinct from colors.
const KEEP_NOMINAL_STRUCTS = new Set(['Wavelengths']);

export function unboxSingleFieldStructs(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);
    const defCounts = new Map<string, number>();
    for (const item of program.items) {
        if (item.kind === 'fn_def') defCounts.set(item.name, (defCounts.get(item.name) ?? 0) + 1);
    }

    // Collect single-field non-array structs safe to unbox.
    const unboxMap = new Map<string, { fieldName: string; rawType: string }>();
    for (const [name, st] of env.structs) {
        if (KEEP_NOMINAL_STRUCTS.has(name)) continue;
        if (st.fields.length !== 1) continue;
        const f = st.fields[0];
        if (f.arraySize !== undefined) continue;
        if (env.defineIdents.has(name)) continue;
        // Skip if used as an array, interface var, or overloaded function param.
        let safe = true;
        for (const item of program.items) {
            if (item.kind === 'var' && resolveType(env, item.type) === name) {
                const isInterface = item.layout !== undefined || item.qualifiers.includes('uniform')
                    || item.qualifiers.includes('in') || item.qualifiers.includes('out');
                if (isInterface || item.typeArraySize || item.declarators.some((d) => d.arraySize !== undefined)) {
                    safe = false; break;
                }
            } else if (item.kind === 'struct' && item.name !== name) {
                for (const sf of item.fields) {
                    if (resolveType(env, sf.type) === name && sf.arraySize !== undefined) { safe = false; break; }
                }
            } else if (item.kind === 'fn_def' || item.kind === 'fn_proto') {
                if (resolveType(env, item.returnType) === name
                    && (item.returnArraySize !== undefined || (defCounts.get(item.name) ?? 0) > 1)) {
                    safe = false; break;
                }
                for (const p of item.params) {
                    if (resolveType(env, p.type) === name) {
                        if (p.arraySize !== undefined || (defCounts.get(item.name) ?? 0) > 1) { safe = false; break; }
                    }
                }
                if (item.kind === 'fn_def') {
                    // Ensure no local array var of type `name`.
                    const checkLocalArray = (s: Stmt): void => {
                        if (!safe) return;
                        if (s.kind === 'block') s.stmts.forEach(checkLocalArray);
                        else if (s.kind === 'var_stmt' && resolveType(env, s.type) === name) {
                            if (s.typeArraySize || s.declarators.some((d) => d.arraySize !== undefined)) safe = false;
                        } else if (s.kind === 'if') { checkLocalArray(s.then); if (s.else) checkLocalArray(s.else); }
                        else if (s.kind === 'for') { if (s.init?.kind === 'var_stmt') checkLocalArray(s.init); checkLocalArray(s.body); }
                        else if (s.kind === 'while' || s.kind === 'do_while') checkLocalArray(s.body);
                        else if (s.kind === 'switch') s.cases.forEach((c) => c.stmts.forEach(checkLocalArray));
                    };
                    item.body.forEach(checkLocalArray);
                }
            }
            if (!safe) break;
        }
        if (safe) unboxMap.set(name, { fieldName: f.name, rawType: f.type });
    }

    // Avoid unboxing chains in one pass (let the fixpoint loop handle nested single-field structs).
    for (const [name, info] of [...unboxMap]) {
        if (unboxMap.has(resolveType(env, info.rawType))) unboxMap.delete(name);
    }
    if (unboxMap.size === 0) return false;

    const mapType = (t: string): string => unboxMap.get(resolveType(env, t))?.rawType ?? t;

    // Rewrite expressions & statements before modifying top-level type signatures so inference works.
    const makeRwExpr = (scopes: Array<Map<string, string>>) => {
        const rwExpr = (e: Expr): Expr => {
            switch (e.kind) {
                case 'ident': case 'literal': return e;
                case 'paren': return { kind: 'paren', expr: rwExpr(e.expr) };
                case 'unary': return { ...e, operand: rwExpr(e.operand) };
                case 'binary': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
                case 'assign': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
                case 'ternary': return { kind: 'ternary', cond: rwExpr(e.cond), then: rwExpr(e.then), else: rwExpr(e.else) };
                case 'member': {
                    const baseT = inferExprType(e.object, scopes, env);
                    const info = baseT ? unboxMap.get(baseT) : undefined;
                    if (info && e.property === info.fieldName) {
                        return rwExpr(e.object);
                    }
                    return { kind: 'member', object: rwExpr(e.object), property: e.property };
                }
                case 'index': return { kind: 'index', object: rwExpr(e.object), index: rwExpr(e.index) };
                case 'seq': return { kind: 'seq', exprs: e.exprs.map(rwExpr) };
                case 'call': {
                    const receiver = e.receiver ? rwExpr(e.receiver) : undefined;
                    const args = e.args.map(rwExpr);
                    if (!receiver && e.calleeArraySize === undefined && unboxMap.has(e.callee) && args.length === 1) {
                        return args[0];
                    }
                    return { ...e, ...(receiver ? { receiver } : {}), args };
                }
            }
        };
        return rwExpr;
    };

    const globalRwExpr = makeRwExpr([new Map(env.globals)]);
    for (const item of program.items) {
        if (item.kind === 'var') {
            for (const d of item.declarators) if (d.init) d.init = globalRwExpr(d.init);
            continue;
        }
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const rwExpr = makeRwExpr(scopes);
        item.body = item.body.map((st) => mapScopedStmt(st, scopes, env, (e) => rwExpr(e), (s, sc) => {
            if (s.kind !== 'var_stmt') return undefined;
            const out: Stmt & { kind: 'var_stmt' } = {
                ...s,
                type: mapType(s.type),
                declarators: s.declarators.map((d) => ({ ...d, init: d.init ? rwExpr(d.init) : undefined })),
            };
            // Record ORIGINAL type in scope so subsequent `.field` reads inside this function match!
            recordVarStmtInScope(s, sc[sc.length - 1], env);
            return out;
        }));
    }

    // Rewrite top-level declarations and remove unboxed struct definitions.
    const nextItems = [];
    for (const item of program.items) {
        if (item.kind === 'struct') {
            if (unboxMap.has(item.name)) continue;
            item.fields = item.fields.map((f) => ({ ...f, type: mapType(f.type) }));
            nextItems.push(item);
        } else if (item.kind === 'var') {
            item.type = mapType(item.type);
            nextItems.push(item);
        } else if (item.kind === 'fn_def' || item.kind === 'fn_proto') {
            item.returnType = mapType(item.returnType);
            item.params = item.params.map((p) => ({ ...p, type: mapType(p.type) }));
            nextItems.push(item);
        } else {
            nextItems.push(item);
        }
    }
    program.items = nextItems;
    return true;
}

// ============================================================================
// Pass 6E: Constant Boolean Struct-Field Propagation (e.g. LightQuery.two_sided)
// ============================================================================

export function propagateConstantStructFields(program: GlslProgram, cache?: AnalysisCache): boolean {
    const env = cache ? cache.typeEnv(program) : buildTypeEnv(program);

    // Track state of every `bool` field of every struct: 'unset' | 'true' | 'false' | 'varying'.
    type FieldState = 'unset' | 'true' | 'false' | 'varying';
    const states = new Map<string, Map<string, FieldState>>();
    for (const [sName, st] of env.structs) {
        const m = new Map<string, FieldState>();
        for (const f of st.fields) {
            if (f.type === 'bool' && !f.arraySize) m.set(f.name, 'unset');
        }
        if (m.size > 0) states.set(sName, m);
    }
    if (states.size === 0) return false;
    const { pureFns, structNames } = cache ? cache.pureFunctions(program) : computePureFunctions(program);

    const markAllVarying = (sName: string, visited = new Set<string>()): void => {
        if (visited.has(sName)) return;
        visited.add(sName);
        const m = states.get(sName);
        if (m) for (const k of m.keys()) m.set(k, 'varying');
        const st = env.structs.get(sName);
        if (!st) return;
        for (const f of st.fields) {
            const ft = resolveType(env, f.type);
            if (env.structs.has(ft)) markAllVarying(ft, visited);
        }
    };
    const markFieldVaryingAll = (field: string): void => {
        for (const m of states.values()) {
            if (m.has(field)) m.set(field, 'varying');
        }
    };
    const joinField = (sName: string, field: string, rhs: Expr): void => {
        const m = states.get(sName);
        if (!m || !m.has(field)) return;
        const cur = m.get(field)!;
        if (cur === 'varying') return;
        if (rhs.kind === 'literal' && rhs.litKind === 'bool' && (rhs.raw === 'true' || rhs.raw === 'false')) {
            if (cur === 'unset') m.set(field, rhs.raw);
            else if (cur !== rhs.raw) m.set(field, 'varying');
        } else {
            m.set(field, 'varying');
        }
    };
    const unwrapParens = (e: Expr): Expr => {
        let cur = e;
        while (cur.kind === 'paren') cur = cur.expr;
        return cur;
    };

    // Defined non-overloaded functions have their bodies scanned directly below, so an `inout`
    // parameter cannot introduce an unscanned write. Only `out` parameters (which may leave a
    // field uninitialized) or calls without a visible body need call-site varying marking.
    const definedFns = new Map<string, FnDefNode[]>();
    for (const it of program.items) {
        if (it.kind === 'fn_def') {
            const list = definedFns.get(it.name) ?? [];
            list.push(it);
            definedFns.set(it.name, list);
        }
    }
    const callArgMayCreateUnknown = (callee: string, idx: number): boolean => {
        const defs = definedFns.get(callee);
        if (!defs || defs.length === 0) return true;
        return defs.some((fn) => idx < fn.params.length && fn.params[idx].qualifiers.includes('out'));
    };

    const fnOutParams = collectFnOutParams(program);

    const scanExpr = (e: Expr, scopes: Array<Map<string, string>>): void => {
        switch (e.kind) {
            case 'ident': case 'literal': return;
            case 'paren': scanExpr(e.expr, scopes); return;
            case 'unary': scanExpr(e.operand, scopes); return;
            case 'binary': scanExpr(e.left, scopes); scanExpr(e.right, scopes); return;
            case 'ternary': scanExpr(e.cond, scopes); scanExpr(e.then, scopes); scanExpr(e.else, scopes); return;
            case 'member': scanExpr(e.object, scopes); return;
            case 'index': scanExpr(e.object, scopes); scanExpr(e.index, scopes); return;
            case 'seq': e.exprs.forEach((x) => scanExpr(x, scopes)); return;
            case 'assign': {
                const lhs = unwrapParens(e.left);
                if (lhs.kind === 'member') {
                    const ot = inferExprType(lhs.object, scopes, env);
                    if (ot && states.has(ot)) {
                        if (e.op === '=') joinField(ot, lhs.property, e.right);
                        else states.get(ot)!.set(lhs.property, 'varying');
                    } else if (ot === null) {
                        markFieldVaryingAll(lhs.property);
                    }
                }
                scanExpr(e.left, scopes);
                scanExpr(e.right, scopes);
                return;
            }
            case 'call': {
                if (e.receiver) scanExpr(e.receiver, scopes);
                const st = !e.receiver && e.calleeArraySize === undefined ? env.structs.get(e.callee) : undefined;
                if (st && states.has(e.callee)) {
                    st.fields.forEach((f, idx) => {
                        if (states.get(e.callee)!.has(f.name) && idx < e.args.length) {
                            joinField(e.callee, f.name, e.args[idx]);
                        }
                    });
                }
                const outs = e.receiver ? undefined : fnOutParams.get(e.callee);
                e.args.forEach((a, idx) => {
                    if (outs?.has(idx) && callArgMayCreateUnknown(e.callee, idx)) {
                        const ua = unwrapParens(a);
                        const at = inferExprType(ua, scopes, env);
                        if (at && env.structs.has(at)) markAllVarying(at);
                        else if (ua.kind === 'member') {
                            const ot = inferExprType(ua.object, scopes, env);
                            if (ot && states.get(ot)?.has(ua.property)) states.get(ot)!.set(ua.property, 'varying');
                            else if (ot === null) markFieldVaryingAll(ua.property);
                        } else if (at === null) {
                            // Only mark struct types that actually appear in this callee's out/inout slot.
                            for (const it of program.items) {
                                if ((it.kind === 'fn_def' || it.kind === 'fn_proto') && it.name === e.callee && idx < it.params.length) {
                                    const pt = resolveType(env, it.params[idx].type);
                                    if (env.structs.has(pt)) markAllVarying(pt);
                                }
                            }
                        }
                    }
                    scanExpr(a, scopes);
                });
                return;
            }
        }
    };

    const scanStmt = (s: Stmt, scopes: Array<Map<string, string>>): void => {
        visitScopedStmt(
            s, scopes, env,
            (e, sc) => scanExpr(e, sc),
            (st) => {
                if (st.kind === 'var_stmt') {
                    const rt = resolveType(env, st.type);
                    for (const d of st.declarators) {
                        if (!d.init && env.structs.has(rt)) markAllVarying(rt);
                    }
                }
            },
        );
    };

    for (const item of program.items) {
        if (item.kind === 'var') {
            const rt = resolveType(env, item.type);
            for (const d of item.declarators) {
                if (!d.init && env.structs.has(rt)) markAllVarying(rt);
                if (d.init) scanExpr(d.init, [new Map(env.globals)]);
            }
            continue;
        }
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        for (const st of item.body) scanStmt(st, scopes);
    }

    // Collect constant bool fields.
    const constFields = new Map<string, Map<string, 'true' | 'false'>>();
    for (const [sName, fm] of states) {
        for (const [fName, st] of fm) {
            if (st === 'true' || st === 'false') {
                if (!constFields.has(sName)) constFields.set(sName, new Map());
                constFields.get(sName)!.set(fName, st);
            }
        }
    }
    if (constFields.size === 0) return false;

    let changed = false;
    for (const item of program.items) {
        if (item.kind !== 'fn_def') continue;
        const scopes: Array<Map<string, string>> = [fnInitScope(item, env)];
        const rwExpr = (e: Expr, isLhs = false): Expr => {
            switch (e.kind) {
                case 'ident': case 'literal': return e;
                case 'paren': return { kind: 'paren', expr: rwExpr(e.expr, isLhs) };
                case 'unary': return { ...e, operand: rwExpr(e.operand, e.op === '++' || e.op === '--') };
                case 'binary': return { ...e, left: rwExpr(e.left), right: rwExpr(e.right) };
                case 'assign': return { ...e, left: rwExpr(e.left, true), right: rwExpr(e.right) };
                case 'ternary': return { kind: 'ternary', cond: rwExpr(e.cond), then: rwExpr(e.then), else: rwExpr(e.else) };
                case 'member': {
                    const obj = rwExpr(e.object);
                    if (!isLhs) {
                        const ot = inferExprType(obj, scopes, env);
                        const val = ot ? constFields.get(ot)?.get(e.property) : undefined;
                        if (val !== undefined && isPureExpr(obj, pureFns, structNames)) {
                            changed = true;
                            return { kind: 'literal', litKind: 'bool', raw: val };
                        }
                    }
                    return { kind: 'member', object: obj, property: e.property };
                }
                case 'index': return { kind: 'index', object: rwExpr(e.object), index: rwExpr(e.index) };
                case 'seq': return { kind: 'seq', exprs: e.exprs.map((x) => rwExpr(x)) };
                case 'call': {
                    const outs = fnOutParams.get(e.callee);
                    return { ...e, args: e.args.map((a, idx) => rwExpr(a, Boolean(outs?.has(idx)))) };
                }
            }
        };
        item.body = item.body.map((st) => mapScopedStmt(st, scopes, env, (e) => rwExpr(e)));
    }
    return changed;
}

