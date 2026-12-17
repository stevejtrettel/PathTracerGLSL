// compiler/lower/parser.ts
// Zero-dependency GLSL ES 3.00 lexer and recursive-descent parser.
// Preserves per-block `origin` provenance across ShaderBlock[] inputs.

import type { ShaderBlock } from '../generate/ShaderIR.js';
import type {
    Expr,
    FnParam,
    GlslProgram,
    Stmt,
    StructField,
    SwitchCase,
    TopLevel,
    VarDeclarator,
    VarDeclStmt,
} from './ast.js';

type TokKind = 'directive' | 'ident' | 'num' | 'punct' | 'eof';

interface Token {
    kind: TokKind;
    value: string;
    origin: string;
    line: number;
}

const BUILTIN_TYPES = new Set([
    'void', 'bool', 'int', 'uint', 'float',
    'vec2', 'vec3', 'vec4',
    'ivec2', 'ivec3', 'ivec4',
    'uvec2', 'uvec3', 'uvec4',
    'bvec2', 'bvec3', 'bvec4',
    'mat2', 'mat3', 'mat4',
    'mat2x2', 'mat2x3', 'mat2x4',
    'mat3x2', 'mat3x3', 'mat3x4',
    'mat4x2', 'mat4x3', 'mat4x4',
    'sampler2D', 'sampler3D', 'samplerCube',
    'isampler2D', 'usampler2D', 'isampler3D', 'usampler3D',
    'sampler2DShadow', 'samplerCubeShadow', 'sampler2DArray',
    'isampler2DArray', 'usampler2DArray', 'sampler2DArrayShadow',
]);

const QUALIFIERS = new Set([
    'const', 'uniform', 'in', 'out', 'inout',
    'centroid', 'flat', 'smooth',
    'highp', 'mediump', 'lowp', 'invariant',
]);

const MULTI_PUNCT = [
    '<<=', '>>=',
    '++', '--', '<=', '>=', '==', '!=', '&&', '||', '^^',
    '<<', '>>', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=',
];

function isIdentStart(c: string): boolean {
    const code = c.charCodeAt(0);
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95;
}

function isIdentPart(c: string): boolean {
    const code = c.charCodeAt(0);
    return isIdentStart(c) || (code >= 48 && code <= 57);
}

function isDigit(c: string): boolean {
    const code = c.charCodeAt(0);
    return code >= 48 && code <= 57;
}

function tokenizeBlock(source: string, origin: string, out: Token[]): void {
    const n = source.length;
    let i = 0;
    let line = 1;
    let lineStart = true;

    while (i < n) {
        const ch = source[i];

        // Whitespace
        if (ch === ' ' || ch === '\t' || ch === '\r') {
            i++;
            continue;
        }
        if (ch === '\n') {
            i++;
            line++;
            lineStart = true;
            continue;
        }

        // Line comment
        if (ch === '/' && source[i + 1] === '/') {
            i += 2;
            while (i < n && source[i] !== '\n') i++;
            continue;
        }

        // Block comment
        if (ch === '/' && source[i + 1] === '*') {
            i += 2;
            while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
                if (source[i] === '\n') line++;
                i++;
            }
            i += 2;
            continue;
        }

        // Preprocessor directive
        if (ch === '#' && lineStart) {
            const startLine = line;
            let raw = '';
            while (i < n) {
                if (source[i] === '/' && source[i + 1] === '/') {
                    // Strip trailing comment on directive line so macro body is clean
                    while (i < n && source[i] !== '\n') i++;
                    break;
                }
                if (source[i] === '\\' && source[i + 1] === '\n') {
                    raw += ' ';
                    i += 2;
                    line++;
                    continue;
                }
                if (source[i] === '\\' && source[i + 1] === '\r' && source[i + 2] === '\n') {
                    raw += ' ';
                    i += 3;
                    line++;
                    continue;
                }
                if (source[i] === '\n') break;
                raw += source[i++];
            }
            out.push({ kind: 'directive', value: raw.trimEnd(), origin, line: startLine });
            continue;
        }

        lineStart = false;

        // Identifier / keyword
        if (isIdentStart(ch)) {
            const start = i;
            i++;
            while (i < n && isIdentPart(source[i])) i++;
            out.push({ kind: 'ident', value: source.slice(start, i), origin, line });
            continue;
        }

        // Numeric literal (hex, float, int, uint)
        if (isDigit(ch) || (ch === '.' && i + 1 < n && isDigit(source[i + 1]))) {
            const start = i;
            if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
                i += 2;
                while (i < n && /[0-9a-fA-F]/.test(source[i])) i++;
                if (source[i] === 'u' || source[i] === 'U') i++;
            } else {
                while (i < n && isDigit(source[i])) i++;
                if (source[i] === '.') {
                    i++;
                    while (i < n && isDigit(source[i])) i++;
                }
                if (source[i] === 'e' || source[i] === 'E') {
                    i++;
                    if (source[i] === '+' || source[i] === '-') i++;
                    while (i < n && isDigit(source[i])) i++;
                }
                if (source[i] === 'u' || source[i] === 'U' || source[i] === 'f' || source[i] === 'F') i++;
            }
            out.push({ kind: 'num', value: source.slice(start, i), origin, line });
            continue;
        }

        // Multi-char punctuators
        let matched = false;
        for (const p of MULTI_PUNCT) {
            if (source.startsWith(p, i)) {
                out.push({ kind: 'punct', value: p, origin, line });
                i += p.length;
                matched = true;
                break;
            }
        }
        if (matched) continue;

        // Single-char punctuator
        out.push({ kind: 'punct', value: ch, origin, line });
        i++;
    }
}

// Inspect expression inputs with the same lexer as the shader. A comment,
// a longer name or a member access does not reference the input variable.
export function readsIdentifier(source: string, name: string): boolean {
    const tokens: Token[] = [];
    tokenizeBlock(source, 'expression', tokens);
    return tokens.some((t, i) => t.kind === 'ident' && t.value === name && tokens[i - 1]?.value !== '.');
}

class Parser {
    private pos = 0;
    private readonly types = new Set<string>(BUILTIN_TYPES);
    private readonly tokens: Token[];

    constructor(tokens: Token[], visibleTypes: readonly string[]) {
        this.tokens = tokens;
        for (const name of visibleTypes) this.types.add(name);
    }

    private peek(offset = 0): Token {
        return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
    }

    private next(): Token {
        const t = this.tokens[this.pos];
        if (this.pos < this.tokens.length - 1) this.pos++;
        return t;
    }

    private is(kind: TokKind, value?: string): boolean {
        const t = this.peek();
        return t.kind === kind && (value === undefined || t.value === value);
    }

    private match(kind: TokKind, value?: string): boolean {
        if (!this.is(kind, value)) return false;
        this.next();
        return true;
    }

    private expect(kind: TokKind, value?: string): Token {
        const t = this.peek();
        if (t.kind !== kind || (value !== undefined && t.value !== value)) {
            throw new Error(
                `GLSL parse error (${t.origin}:${t.line}): expected ${value ?? kind}, got ${t.kind} '${t.value}'`,
            );
        }
        return this.next();
    }

    parseProgram(): GlslProgram {
        const items: TopLevel[] = [];
        while (!this.is('eof')) {
            items.push(this.parseTopLevel());
        }
        return { items };
    }

    private parseTopLevel(): TopLevel {
        const t = this.peek();
        const origin = t.origin;

        // Preprocessor directive
        if (t.kind === 'directive') {
            this.next();
            const m = /^#\s*define\s+([A-Za-z_]\w*)(?:\s+(.*))?$/.exec(t.value);
            if (m) {
                const defineName = m[1];
                const defineBody = (m[2] ?? '').trim();
                // Track type aliases (#define Spectrum vec3, #define Radiance Spectrum, etc.)
                if (this.types.has(defineBody)) {
                    this.types.add(defineName);
                }
                return { kind: 'directive', origin, raw: t.value, defineName, defineBody };
            }
            return { kind: 'directive', origin, raw: t.value };
        }

        // Precision statement: `precision highp float;`
        if (this.is('ident', 'precision')) {
            this.next();
            const precision = this.expect('ident').value;
            const type = this.expect('ident').value;
            this.expect('punct', ';');
            return { kind: 'precision', origin, precision, type };
        }

        // Struct declaration: `struct Foo { ... };`
        if (this.is('ident', 'struct')) {
            return this.parseStructDecl(origin);
        }

        // Optional `layout(...)`
        let layout: string | undefined;
        if (this.is('ident', 'layout')) {
            layout = this.parseLayoutQualifier();
        }

        // Qualifiers (`uniform`, `const`, `out`, `highp`, ...)
        const qualifiers = this.parseQualifiers();

        // Type name + optional C/GLSL array suffix
        const type = this.expect('ident').value;
        const typeArraySize = this.parseOptionalArraySize();
        const name = this.expect('ident').value;

        // Function prototype or definition
        if (this.is('punct', '(')) {
            const params = this.parseParamList();
            if (this.match('punct', ';')) {
                return { kind: 'fn_proto', origin, returnType: type, returnArraySize: typeArraySize, name, params };
            }
            const body = this.parseBlockBody();
            return { kind: 'fn_def', origin, returnType: type, returnArraySize: typeArraySize, name, params, body };
        }

        // Top-level variable declaration
        const declarators: VarDeclarator[] = [];
        declarators.push(this.parseDeclaratorTail(name));
        while (this.match('punct', ',')) {
            const nextName = this.expect('ident').value;
            declarators.push(this.parseDeclaratorTail(nextName));
        }
        this.expect('punct', ';');
        return { kind: 'var', origin, layout, qualifiers, type, typeArraySize, declarators };
    }

    private parseLayoutQualifier(): string {
        this.expect('ident', 'layout');
        this.expect('punct', '(');
        let depth = 1;
        const parts: string[] = [];
        while (depth > 0 && !this.is('eof')) {
            const tok = this.next();
            if (tok.kind === 'punct' && tok.value === '(') depth++;
            else if (tok.kind === 'punct' && tok.value === ')') {
                depth--;
                if (depth === 0) break;
            }
            parts.push(tok.value);
        }
        return `layout(${parts.join(' ').replace(/\s*=\s*/g, ' = ').replace(/\s*,\s*/g, ', ')})`;
    }

    private parseQualifiers(): string[] {
        const q: string[] = [];
        while (this.peek().kind === 'ident' && QUALIFIERS.has(this.peek().value)) {
            q.push(this.next().value);
        }
        return q;
    }

    private parseOptionalArraySize(): Expr | undefined {
        if (!this.match('punct', '[')) return undefined;
        const size = this.parseExpr();
        this.expect('punct', ']');
        return size;
    }

    private parseStructDecl(origin: string): TopLevel {
        this.expect('ident', 'struct');
        const name = this.expect('ident').value;
        this.types.add(name);
        this.expect('punct', '{');
        const fields: StructField[] = [];
        while (!this.match('punct', '}')) {
            const qualifiers = this.parseQualifiers();
            const type = this.expect('ident').value;
            // Support multiple fields on one line: `float a, b;`
            do {
                const fname = this.expect('ident').value;
                const arraySize = this.parseOptionalArraySize();
                fields.push({ qualifiers, type, name: fname, arraySize });
            } while (this.match('punct', ','));
            this.expect('punct', ';');
        }
        this.expect('punct', ';');
        return { kind: 'struct', origin, name, fields };
    }

    private parseParamList(): FnParam[] {
        this.expect('punct', '(');
        const params: FnParam[] = [];
        if (this.match('punct', ')')) return params;
        if (this.is('ident', 'void') && this.peek(1).kind === 'punct' && this.peek(1).value === ')') {
            this.next();
            this.next();
            return params;
        }
        do {
            const qualifiers = this.parseQualifiers();
            const type = this.expect('ident').value;
            let arraySize = this.parseOptionalArraySize();
            let name: string | undefined;
            if (this.peek().kind === 'ident') {
                name = this.next().value;
                if (arraySize === undefined) arraySize = this.parseOptionalArraySize();
            }
            params.push({ qualifiers, type, name, arraySize });
        } while (this.match('punct', ','));
        this.expect('punct', ')');
        return params;
    }

    private parseDeclaratorTail(name: string): VarDeclarator {
        const arraySize = this.parseOptionalArraySize();
        let init: Expr | undefined;
        if (this.match('punct', '=')) {
            init = this.parseAssignExpr();
        }
        return { name, arraySize, init };
    }

    private parseBlockBody(): Stmt[] {
        this.expect('punct', '{');
        const stmts: Stmt[] = [];
        while (!this.match('punct', '}')) {
            stmts.push(this.parseStmt());
        }
        return stmts;
    }

    private looksLikeVarDecl(): boolean {
        let k = 0;
        while (this.peek(k).kind === 'ident' && QUALIFIERS.has(this.peek(k).value)) k++;
        const typeTok = this.peek(k);
        if (typeTok.kind !== 'ident' || !this.types.has(typeTok.value)) return false;
        k++;
        // Optional type array suffix: `float[4] a`
        if (this.peek(k).kind === 'punct' && this.peek(k).value === '[') {
            k++;
            let depth = 1;
            while (depth > 0 && this.peek(k).kind !== 'eof') {
                if (this.peek(k).kind === 'punct' && this.peek(k).value === '[') depth++;
                else if (this.peek(k).kind === 'punct' && this.peek(k).value === ']') depth--;
                k++;
            }
        }
        const nameTok = this.peek(k);
        return nameTok.kind === 'ident';
    }

    private parseVarDeclStmt(consumeSemi: boolean): VarDeclStmt {
        const qualifiers = this.parseQualifiers();
        const type = this.expect('ident').value;
        const typeArraySize = this.parseOptionalArraySize();
        const declarators: VarDeclarator[] = [];
        do {
            const name = this.expect('ident').value;
            declarators.push(this.parseDeclaratorTail(name));
        } while (this.match('punct', ','));
        if (consumeSemi) this.expect('punct', ';');
        return { kind: 'var_stmt', qualifiers, type, typeArraySize, declarators };
    }

    private parseStmt(): Stmt {
        if (this.is('punct', '{')) {
            return { kind: 'block', stmts: this.parseBlockBody() };
        }
        if (this.match('punct', ';')) {
            return { kind: 'expr_stmt', expr: null };
        }
        if (this.is('ident', 'if')) {
            this.next();
            this.expect('punct', '(');
            const cond = this.parseExpr();
            this.expect('punct', ')');
            const thenStmt = this.parseStmt();
            const elseStmt = this.match('ident', 'else') ? this.parseStmt() : undefined;
            return { kind: 'if', cond, then: thenStmt, else: elseStmt };
        }
        if (this.is('ident', 'for')) {
            this.next();
            this.expect('punct', '(');
            let init: VarDeclStmt | Expr | null = null;
            if (!this.match('punct', ';')) {
                if (this.looksLikeVarDecl()) {
                    init = this.parseVarDeclStmt(true);
                } else {
                    init = this.parseExpr();
                    this.expect('punct', ';');
                }
            }
            const cond = this.is('punct', ';') ? null : this.parseExpr();
            this.expect('punct', ';');
            const update = this.is('punct', ')') ? null : this.parseExpr();
            this.expect('punct', ')');
            const body = this.parseStmt();
            return { kind: 'for', init, cond, update, body };
        }
        if (this.is('ident', 'while')) {
            this.next();
            this.expect('punct', '(');
            const cond = this.parseExpr();
            this.expect('punct', ')');
            const body = this.parseStmt();
            return { kind: 'while', cond, body };
        }
        if (this.is('ident', 'do')) {
            this.next();
            const body = this.parseStmt();
            this.expect('ident', 'while');
            this.expect('punct', '(');
            const cond = this.parseExpr();
            this.expect('punct', ')');
            this.expect('punct', ';');
            return { kind: 'do_while', body, cond };
        }
        if (this.is('ident', 'switch')) {
            this.next();
            this.expect('punct', '(');
            const expr = this.parseExpr();
            this.expect('punct', ')');
            this.expect('punct', '{');
            const cases: SwitchCase[] = [];
            while (!this.match('punct', '}')) {
                let test: Expr | null = null;
                if (this.match('ident', 'case')) {
                    test = this.parseExpr();
                    this.expect('punct', ':');
                } else {
                    this.expect('ident', 'default');
                    this.expect('punct', ':');
                }
                const stmts: Stmt[] = [];
                while (!this.is('punct', '}') && !this.is('ident', 'case') && !this.is('ident', 'default')) {
                    stmts.push(this.parseStmt());
                }
                cases.push({ test, stmts });
            }
            return { kind: 'switch', expr, cases };
        }
        if (this.is('ident', 'return')) {
            this.next();
            if (this.match('punct', ';')) return { kind: 'return', value: null };
            const value = this.parseExpr();
            this.expect('punct', ';');
            return { kind: 'return', value };
        }
        if (this.is('ident', 'break') || this.is('ident', 'continue') || this.is('ident', 'discard')) {
            const kw = this.next().value as 'break' | 'continue' | 'discard';
            this.expect('punct', ';');
            return { kind: kw };
        }
        if (this.looksLikeVarDecl()) {
            return this.parseVarDeclStmt(true);
        }
        const expr = this.parseExpr();
        this.expect('punct', ';');
        return { kind: 'expr_stmt', expr };
    }

    // ============================================================================
    // Expressions (standard GLSL ES 3.00 precedence)
    // ============================================================================

    private parseExpr(): Expr {
        const first = this.parseAssignExpr();
        if (!this.is('punct', ',')) return first;
        const exprs: Expr[] = [first];
        while (this.match('punct', ',')) {
            exprs.push(this.parseAssignExpr());
        }
        return { kind: 'seq', exprs };
    }

    private parseAssignExpr(): Expr {
        const left = this.parseTernary();
        const t = this.peek();
        if (t.kind === 'punct' && (
            t.value === '=' || t.value === '+=' || t.value === '-=' || t.value === '*='
            || t.value === '/=' || t.value === '%=' || t.value === '&=' || t.value === '|='
            || t.value === '^=' || t.value === '<<=' || t.value === '>>='
        )) {
            this.next();
            const right = this.parseAssignExpr();
            return { kind: 'assign', op: t.value, left, right };
        }
        return left;
    }

    private parseTernary(): Expr {
        const cond = this.parseBinary(0);
        if (!this.match('punct', '?')) return cond;
        const thenExpr = this.parseExpr();
        this.expect('punct', ':');
        const elseExpr = this.parseAssignExpr();
        return { kind: 'ternary', cond, then: thenExpr, else: elseExpr };
    }

    private static readonly BIN_LEVELS: readonly (readonly string[])[] = [
        ['||'],
        ['^^'],
        ['&&'],
        ['|'],
        ['^'],
        ['&'],
        ['==', '!='],
        ['<', '<=', '>', '>='],
        ['<<', '>>'],
        ['+', '-'],
        ['*', '/', '%'],
    ];

    private parseBinary(level: number): Expr {
        if (level >= Parser.BIN_LEVELS.length) return this.parseUnary();
        let left = this.parseBinary(level + 1);
        const ops = Parser.BIN_LEVELS[level];
        while (this.peek().kind === 'punct' && ops.includes(this.peek().value)) {
            const op = this.next().value;
            const right = this.parseBinary(level + 1);
            left = { kind: 'binary', op, left, right };
        }
        return left;
    }

    private parseUnary(): Expr {
        const t = this.peek();
        if (t.kind === 'punct' && (t.value === '+' || t.value === '-' || t.value === '!' || t.value === '~' || t.value === '++' || t.value === '--')) {
            this.next();
            return { kind: 'unary', op: t.value, operand: this.parseUnary(), prefix: true };
        }
        return this.parsePostfix();
    }

    private parsePostfix(): Expr {
        let expr = this.parsePrimary();
        for (;;) {
            if (this.match('punct', '.')) {
                const property = this.expect('ident').value;
                // Method call like `arr.length()` in GLSL ES 3.00
                if (this.match('punct', '(')) {
                    const args = this.parseCallArgs();
                    expr = { kind: 'call', receiver: expr, callee: property, args };
                } else {
                    expr = { kind: 'member', object: expr, property };
                }
            } else if (this.match('punct', '[')) {
                const index = this.parseExpr();
                this.expect('punct', ']');
                expr = { kind: 'index', object: expr, index };
            } else if (this.is('punct', '++') || this.is('punct', '--')) {
                const op = this.next().value;
                expr = { kind: 'unary', op, operand: expr, prefix: false };
            } else {
                break;
            }
        }
        return expr;
    }

    private parseCallArgs(): Expr[] {
        const args: Expr[] = [];
        if (this.match('punct', ')')) return args;
        do {
            args.push(this.parseAssignExpr());
        } while (this.match('punct', ','));
        this.expect('punct', ')');
        return args;
    }

    private parsePrimary(): Expr {
        const t = this.peek();
        if (t.kind === 'num') {
            this.next();
            const raw = t.value;
            const isHex = /^0[xX]/.test(raw);
            const litKind = /[uU]$/.test(raw)
                ? 'uint'
                : (!isHex && (raw.includes('.') || /[eE]/.test(raw) || /[fF]$/.test(raw))) ? 'float' : 'int';
            return { kind: 'literal', litKind, raw };
        }
        if (t.kind === 'ident') {
            this.next();
            if (t.value === 'true' || t.value === 'false') {
                return { kind: 'literal', litKind: 'bool', raw: t.value };
            }
            // Array constructor: `float[4](...)` or `float[](...)`
            if (this.types.has(t.value) && this.is('punct', '[')) {
                const saved = this.pos;
                this.next(); // '['
                let size: Expr | 'unsized' = 'unsized';
                if (!this.is('punct', ']')) {
                    size = this.parseExpr();
                }
                if (this.match('punct', ']') && this.match('punct', '(')) {
                    const args = this.parseCallArgs();
                    return { kind: 'call', callee: t.value, calleeArraySize: size, args };
                }
                this.pos = saved;
            }
            if (this.match('punct', '(')) {
                const args = this.parseCallArgs();
                return { kind: 'call', callee: t.value, args };
            }
            return { kind: 'ident', name: t.value };
        }
        if (this.match('punct', '(')) {
            const inner = this.parseExpr();
            this.expect('punct', ')');
            return { kind: 'paren', expr: inner };
        }
        throw new Error(`GLSL parse error (${t.origin}:${t.line}): unexpected token ${t.kind} '${t.value}'`);
    }
}

/** Parse assembled ShaderBlock[] into a single GlslProgram preserving per-node origin. */
export function parseBlocks(blocks: ReadonlyArray<ShaderBlock>, visibleTypes: readonly string[] = []): GlslProgram {
    const tokens: Token[] = [];
    for (const b of blocks) {
        tokenizeBlock(b.source, b.origin, tokens);
    }
    const lastOrigin = blocks.length > 0 ? blocks[blocks.length - 1].origin : '';
    tokens.push({ kind: 'eof', value: '', origin: lastOrigin, line: 0 });
    return new Parser(tokens, visibleTypes).parseProgram();
}

/** Standalone source may refer to types declared in an enclosing program. */
export function parseGlsl(source: string, origin = 'input', visibleTypes: readonly string[] = []): GlslProgram {
    return parseBlocks([{ origin, source }], visibleTypes);
}
