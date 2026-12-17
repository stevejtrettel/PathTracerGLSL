// compiler/lower/printer.ts
// Clean, human-readable GLSL ES 3.00 pretty-printer that groups surviving top-level
// declarations back into ShaderBlock[] by origin so BlockMapping provenance stays exact.

import type { ShaderBlock } from '../generate/ShaderIR.js';
import type {
    Expr,
    FnParam,
    GlslProgram,
    Stmt,
    TopLevel,
    VarDeclarator,
    VarDeclStmt,
} from './ast.js';
import {
    type ShaderDocContext,
    commentForTopLevel,
    formatShaderHeader,
    transportLoopComments,
} from './comments.js';

const BIN_PREC: Record<string, number> = {
    '||': 1,
    '^^': 2,
    '&&': 3,
    '|': 4,
    '^': 5,
    '&': 6,
    '==': 7, '!=': 7,
    '<': 8, '<=': 8, '>': 8, '>=': 8,
    '<<': 9, '>>': 9,
    '+': 10, '-': 10,
    '*': 11, '/': 11, '%': 11,
};

function exprPrec(e: Expr): number {
    switch (e.kind) {
        case 'seq': return 0;
        case 'assign': return 0.5;
        case 'ternary': return 0.75;
        case 'binary': return BIN_PREC[e.op] ?? 10;
        case 'unary': return e.prefix ? 12 : 13;
        default: return 14;
    }
}

export function printExpr(e: Expr, parentPrec = 0, isRightChild = false): string {
    let s: string;
    const myPrec = exprPrec(e);
    switch (e.kind) {
        case 'ident':
            return e.name;
        case 'literal':
            return e.raw;
        case 'paren':
            return `(${printExpr(e.expr, 0)})`;
        case 'unary': {
            const inner = printExpr(e.operand, myPrec);
            // Avoid `--x` or `++x` ambiguity when `-` wraps another unary `-`
            const sep = e.prefix && e.op.length === 1 && inner.startsWith(e.op) ? ' ' : '';
            s = e.prefix ? `${e.op}${sep}${inner}` : `${inner}${e.op}`;
            break;
        }
        case 'binary': {
            const l = printExpr(e.left, myPrec, false);
            const r = printExpr(e.right, myPrec, true);
            s = `${l} ${e.op} ${r}`;
            break;
        }
        case 'assign': {
            const l = printExpr(e.left, 1, false);
            const r = printExpr(e.right, 0.5, false);
            s = `${l} ${e.op} ${r}`;
            break;
        }
        case 'ternary': {
            const c = printExpr(e.cond, 1);
            const t = printExpr(e.then, 0);
            const f = printExpr(e.else, 0.5);
            s = `${c} ? ${t} : ${f}`;
            break;
        }
        case 'call': {
            const recv = e.receiver ? `${printExpr(e.receiver, 14)}.` : '';
            const arr = e.calleeArraySize === undefined
                ? ''
                : e.calleeArraySize === 'unsized' ? '[]' : `[${printExpr(e.calleeArraySize)}]`;
            return `${recv}${e.callee}${arr}(${e.args.map((a) => printExpr(a, 0.5)).join(', ')})`;
        }
        case 'member':
            return `${printExpr(e.object, 14)}.${e.property}`;
        case 'index':
            return `${printExpr(e.object, 14)}[${printExpr(e.index, 0)}]`;
        case 'seq':
            s = e.exprs.map((x) => printExpr(x, 0.5)).join(', ');
            break;
    }
    const needParens = myPrec < parentPrec || (isRightChild && myPrec === parentPrec && e.kind === 'binary');
    return needParens ? `(${s})` : s;
}

function printDeclarator(d: VarDeclarator): string {
    const arr = d.arraySize ? `[${printExpr(d.arraySize)}]` : '';
    const init = d.init ? ` = ${printExpr(d.init, 0.5)}` : '';
    return `${d.name}${arr}${init}`;
}

function printVarDecl(v: VarDeclStmt, withSemi = true): string {
    const q = v.qualifiers.length > 0 ? `${v.qualifiers.join(' ')} ` : '';
    const arr = v.typeArraySize ? `[${printExpr(v.typeArraySize)}]` : '';
    const decls = v.declarators.map(printDeclarator).join(', ');
    return `${q}${v.type}${arr} ${decls}${withSemi ? ';' : ''}`;
}

function printParam(p: FnParam): string {
    const q = p.qualifiers.length > 0 ? `${p.qualifiers.join(' ')} ` : '';
    const arr = p.arraySize ? `[${printExpr(p.arraySize)}]` : '';
    return p.name ? `${q}${p.type} ${p.name}${arr}` : `${q}${p.type}${arr}`;
}

function printStmt(stmt: Stmt, indent: string, inElseIf = false, loopComments?: Map<number, string>): string {
    switch (stmt.kind) {
        case 'block': {
            if (stmt.stmts.length === 0) return `${indent}{}`;
            const inner = stmt.stmts.map((s) => printStmt(s, indent + '    ')).join('\n');
            return `${indent}{\n${inner}\n${indent}}`;
        }
        case 'var_stmt':
            return `${indent}${printVarDecl(stmt, true)}`;
        case 'expr_stmt':
            return stmt.expr ? `${indent}${printExpr(stmt.expr)};` : `${indent};`;
        case 'return':
            return stmt.value ? `${indent}return ${printExpr(stmt.value)};` : `${indent}return;`;
        case 'break':
        case 'continue':
        case 'discard':
            return `${indent}${stmt.kind};`;
        case 'if': {
            const cond = printExpr(stmt.cond);
            let head: string;
            if (stmt.then.kind === 'block') {
                const body = stmt.then.stmts.map((s) => printStmt(s, indent + '    ')).join('\n');
                head = `${indent}if (${cond}) {\n${body}\n${indent}}`;
            } else if (stmt.then.kind === 'if' || stmt.then.kind === 'for' || stmt.then.kind === 'while' || stmt.then.kind === 'switch') {
                const inner = printStmt(stmt.then, indent + '    ');
                head = `${indent}if (${cond}) {\n${inner}\n${indent}}`;
            } else if (stmt.else === undefined && !inElseIf) {
                head = `${indent}if (${cond}) ${printStmt(stmt.then, '').trimStart()}`;
            } else {
                head = `${indent}if (${cond})\n${printStmt(stmt.then, indent + '    ')}`;
            }
            if (stmt.else === undefined) return head;
            if (stmt.else.kind === 'if') {
                const elseIf = printStmt(stmt.else, indent, true).trimStart();
                return stmt.then.kind === 'block' ? `${head} else ${elseIf}` : `${head}\n${indent}else ${elseIf}`;
            }
            if (stmt.else.kind === 'block') {
                const body = stmt.else.stmts.map((s) => printStmt(s, indent + '    ')).join('\n');
                return stmt.then.kind === 'block'
                    ? `${head} else {\n${body}\n${indent}}`
                    : `${head}\n${indent}else {\n${body}\n${indent}}`;
            }
            return `${head}\n${indent}else\n${printStmt(stmt.else, indent + '    ')}`;
        }
        case 'for': {
            const init = stmt.init === null
                ? ''
                : stmt.init.kind === 'var_stmt' ? printVarDecl(stmt.init, false) : printExpr(stmt.init);
            const cond = stmt.cond ? printExpr(stmt.cond) : '';
            const upd = stmt.update ? printExpr(stmt.update) : '';
            if (stmt.body.kind === 'block') {
                const parts: string[] = [];
                stmt.body.stmts.forEach((s, idx) => {
                    const note = loopComments?.get(idx);
                    if (note) {
                        if (parts.length > 0) parts.push('');
                        parts.push(`${indent}    ${note}`);
                    }
                    parts.push(printStmt(s, indent + '    '));
                });
                return `${indent}for (${init}; ${cond}; ${upd}) {\n${parts.join('\n')}\n${indent}}`;
            }
            return `${indent}for (${init}; ${cond}; ${upd})\n${printStmt(stmt.body, indent + '    ')}`;
        }
        case 'while': {
            const cond = printExpr(stmt.cond);
            if (stmt.body.kind === 'block') {
                const body = stmt.body.stmts.map((s) => printStmt(s, indent + '    ')).join('\n');
                return `${indent}while (${cond}) {\n${body}\n${indent}}`;
            }
            return `${indent}while (${cond})\n${printStmt(stmt.body, indent + '    ')}`;
        }
        case 'do_while': {
            const cond = printExpr(stmt.cond);
            if (stmt.body.kind === 'block') {
                const body = stmt.body.stmts.map((s) => printStmt(s, indent + '    ')).join('\n');
                return `${indent}do {\n${body}\n${indent}} while (${cond});`;
            }
            return `${indent}do\n${printStmt(stmt.body, indent + '    ')}\n${indent}while (${cond});`;
        }
        case 'switch': {
            const out = [`${indent}switch (${printExpr(stmt.expr)}) {`];
            for (const c of stmt.cases) {
                out.push(c.test ? `${indent}    case ${printExpr(c.test)}:` : `${indent}    default:`);
                for (const s of c.stmts) out.push(printStmt(s, indent + '        '));
            }
            out.push(`${indent}}`);
            return out.join('\n');
        }
    }
}

export function printTopLevel(item: TopLevel): string {
    switch (item.kind) {
        case 'directive':
            return item.raw;
        case 'precision':
            return `precision ${item.precision} ${item.type};`;
        case 'struct': {
            const fields = item.fields.map((f) => {
                const q = f.qualifiers.length > 0 ? `${f.qualifiers.join(' ')} ` : '';
                const arr = f.arraySize ? `[${printExpr(f.arraySize)}]` : '';
                return `    ${q}${f.type} ${f.name}${arr};`;
            }).join('\n');
            return `struct ${item.name} {\n${fields}\n};`;
        }
        case 'var': {
            const lay = item.layout ? `${item.layout} ` : '';
            const q = item.qualifiers.length > 0 ? `${item.qualifiers.join(' ')} ` : '';
            const arr = item.typeArraySize ? `[${printExpr(item.typeArraySize)}]` : '';
            const decls = item.declarators.map(printDeclarator).join(', ');
            return `${lay}${q}${item.type}${arr} ${decls};`;
        }
        case 'fn_proto': {
            const arr = item.returnArraySize ? `[${printExpr(item.returnArraySize)}]` : '';
            return `${item.returnType}${arr} ${item.name}(${item.params.map(printParam).join(', ')});`;
        }
        case 'fn_def': {
            const arr = item.returnArraySize ? `[${printExpr(item.returnArraySize)}]` : '';
            const header = `${item.returnType}${arr} ${item.name}(${item.params.map(printParam).join(', ')})`;
            if (item.body.length === 0) return `${header} {}`;
            const loopNotes = item.name === 'transport_trace' ? transportLoopComments(item) : undefined;
            let attachedLoopNotes = false;
            const body = item.body.map((s) => {
                if (loopNotes && !attachedLoopNotes && s.kind === 'for') {
                    attachedLoopNotes = true;
                    return printStmt(s, '    ', false, loopNotes);
                }
                return printStmt(s, '    ');
            }).join('\n');
            return `${header} {\n${body}\n}`;
        }
    }
}

function sectionForOrigin(origin: string, item: TopLevel): string | null {
    if (item.kind === 'directive' && item.defineName === undefined) return null;
    if (item.kind === 'precision') return null;
    if (origin === 'generated:header' || origin === 'generated:uniforms' || origin === 'generated:defines') return 'Uniforms & Constants';
    if (
        origin === 'glsl/core/types.glsl'
        || origin === 'glsl/core/structs.glsl'
        || origin === 'glsl/core/structs_media.glsl'
        || origin === 'glsl/core/interaction.glsl'
        || origin.endsWith('color/rgb/types.glsl')
        || origin.endsWith('color/spectral/types.glsl')
        || (item.kind === 'struct' && (origin === 'generated:material-properties' || origin === 'generated:medium-properties'))
    ) return 'Types';
    if (
        origin.includes('sampler/')
        || origin.includes('color/')
        || origin.includes('sensor/')
        || origin.includes('glsl/core/math')
        || origin.includes('ambient/')
        || origin.includes('glsl/core/ray')
        || origin.includes('glsl/core/microfacet')
    ) return 'RNG & Math';
    if (
        origin.includes('geometry/')
        || origin.includes('intersection/')
        || origin.includes('accel/bvh')
        || origin.includes('accel/cwbvh')
        || origin.includes('glsl/core/placement')
        || origin.includes('glsl/core/march')
        || origin.includes('data_texture')
        || origin.includes('primitive')
        || origin.includes('scene-intersect')
        || origin.includes('scene-region-at')
        || origin.includes('sdf-')
        || origin.includes('named-shapes')
        || origin.includes('spawn-eps')
        || origin.includes('mesh-dispatch')
        || origin.includes('instance-dispatch')
        || origin.includes('material-of')
        || origin.includes('ior-of')
        || origin.includes('surface-dispersion')
        || origin.includes('scene-table')
    ) return 'Geometry & Intersection';
    if (
        origin.includes('materials/')
        || origin.includes('material-lookup')
        || origin.includes('material-dispatch')
        || origin.includes('material-emission')
        || origin === 'generated:media-tables'
    ) return 'Materials';
    if (
        origin.includes('transport/volume/')
        || origin.includes('volume_scattering/')
        || origin.includes('medium-properties')
        || origin.includes('medium-emission')
        || origin.includes('medium-dispatch')
        || origin.includes('medium-sample')
        || origin.includes('medium-survival')
        || origin.includes('medium-transmittance')
        || origin === 'generated:ior-at'
    ) return 'Media';
    if (origin.includes('shading/') || origin.endsWith('-probe') || origin.includes('/oneShot/') || origin === 'generated:one-shot') return 'Illustration';
    if (
        origin.includes('transport/shadow/')
        || origin.startsWith('generated:shadow-')
        || origin.includes('lights/')
        || origin.includes('light_tree')
        || origin.startsWith('generated:light-')
        || origin.startsWith('generated:lighting')
    ) return 'Direct Lighting';
    if (
        origin.includes('camera/')
        || origin.includes('environment/')
        || origin.includes('env/')
        || origin === 'generated:env-rotate'
        || origin.includes('pixel/')
    ) return 'Camera & Environment';
    if (origin.includes('transport/') || origin.includes('aov/')) return 'Transport';
    if (origin.includes('accumulation') || origin.includes('previous') || origin === 'generated:main') return 'Main';
    return null;
}

/** Print program back to ShaderBlock[] grouped by consecutive origin, preserving provenance
 *  and inserting short human-readable section headers and 1-line comments. */
export function printBlocks(program: GlslProgram, doc?: ShaderDocContext): ShaderBlock[] {
    const blocks: ShaderBlock[] = [];
    let currentSection: string | null = null;
    let emittedHeader = false;
    const seenFamilies = new Set<string>();

    for (const item of program.items) {
        const rawText = printTopLevel(item);
        const section = sectionForOrigin(item.origin, item);
        const sec = doc?.shading && section === 'RNG & Math' ? 'Math' : section;
        const note = commentForTopLevel(item, seenFamilies, doc);
        const text = note ? `${note}\n${rawText}` : rawText;

        let headerPrefix = '';
        if (doc && !emittedHeader && item.kind !== 'directive' && item.kind !== 'precision') {
            headerPrefix = `${formatShaderHeader(doc)}\n\n`;
            emittedHeader = true;
        }
        const banner = sec !== null && sec !== currentSection ? `// ── ${sec} ──\n` : '';
        if (sec !== null) currentSection = sec;

        const prev = blocks[blocks.length - 1];
        const wantsBlank = item.kind === 'fn_def' || item.kind === 'struct';
        if (prev && prev.origin === item.origin && banner === '' && headerPrefix === '') {
            prev.source += (wantsBlank ? '\n\n' : '\n') + text;
        } else {
            const leadBlank = blocks.length > 0 && (banner !== '' || headerPrefix !== '' || wantsBlank) ? '\n' : '';
            blocks.push({ origin: item.origin, source: leadBlank + headerPrefix + banner + text });
        }
    }
    return blocks;
}

/** Print program to a single GLSL string (for unit tests). */
export function printGlsl(program: GlslProgram, doc?: ShaderDocContext): string {
    return printBlocks(program, doc).map((b) => b.source).join('\n');
}
