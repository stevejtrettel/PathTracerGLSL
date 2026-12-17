// compiler/lower/ast.ts
// Minimal, exact GLSL ES 3.00 AST for post-assembly lowering (Phases 4 & 5).
// Every top-level declaration carries its source-block `origin` so lowered output
// preserves accurate BlockMapping provenance.

export interface GlslProgram {
    items: TopLevel[];
}

export type TopLevel =
    | DirectiveNode
    | PrecisionNode
    | StructDeclNode
    | VarDeclNode
    | FnProtoNode
    | FnDefNode;

export interface DirectiveNode {
    kind: 'directive';
    origin: string;
    raw: string;
    /** For `#define NAME ...`, parsed macro name (else undefined). */
    defineName?: string;
    /** For `#define NAME BODY`, trimmed body text (empty string for flag defines). */
    defineBody?: string;
}

export interface PrecisionNode {
    kind: 'precision';
    origin: string;
    precision: string;
    type: string;
}

export interface StructField {
    qualifiers: string[];
    type: string;
    name: string;
    arraySize?: Expr;
}

export interface StructDeclNode {
    kind: 'struct';
    origin: string;
    name: string;
    fields: StructField[];
}

export interface VarDeclarator {
    name: string;
    arraySize?: Expr;
    init?: Expr;
}

export interface VarDeclNode {
    kind: 'var';
    origin: string;
    layout?: string;
    qualifiers: string[];
    type: string;
    typeArraySize?: Expr;
    declarators: VarDeclarator[];
}

export interface FnParam {
    qualifiers: string[];
    type: string;
    name?: string;
    arraySize?: Expr;
}

export interface FnProtoNode {
    kind: 'fn_proto';
    origin: string;
    returnType: string;
    returnArraySize?: Expr;
    name: string;
    params: FnParam[];
}

export interface FnDefNode {
    kind: 'fn_def';
    origin: string;
    returnType: string;
    returnArraySize?: Expr;
    name: string;
    params: FnParam[];
    body: Stmt[];
}

// ============================================================================
// Statements
// ============================================================================

export type Stmt =
    | BlockStmt
    | VarDeclStmt
    | ExprStmt
    | IfStmt
    | ForStmt
    | WhileStmt
    | DoWhileStmt
    | SwitchStmt
    | ReturnStmt
    | JumpStmt;

export interface BlockStmt {
    kind: 'block';
    stmts: Stmt[];
}

export interface VarDeclStmt {
    kind: 'var_stmt';
    qualifiers: string[];
    type: string;
    typeArraySize?: Expr;
    declarators: VarDeclarator[];
}

export interface ExprStmt {
    kind: 'expr_stmt';
    expr: Expr | null;
}

export interface IfStmt {
    kind: 'if';
    cond: Expr;
    then: Stmt;
    else?: Stmt;
}

export interface ForStmt {
    kind: 'for';
    init: VarDeclStmt | Expr | null;
    cond: Expr | null;
    update: Expr | null;
    body: Stmt;
}

export interface WhileStmt {
    kind: 'while';
    cond: Expr;
    body: Stmt;
}

export interface DoWhileStmt {
    kind: 'do_while';
    body: Stmt;
    cond: Expr;
}

export interface SwitchCase {
    test: Expr | null;   // null = default:
    stmts: Stmt[];
}

export interface SwitchStmt {
    kind: 'switch';
    expr: Expr;
    cases: SwitchCase[];
}

export interface ReturnStmt {
    kind: 'return';
    value: Expr | null;
}

export interface JumpStmt {
    kind: 'break' | 'continue' | 'discard';
}

// ============================================================================
// Expressions
// ============================================================================

export type Expr =
    | IdentExpr
    | LiteralExpr
    | UnaryExpr
    | BinaryExpr
    | AssignExpr
    | TernaryExpr
    | CallExpr
    | MemberExpr
    | IndexExpr
    | ParenExpr
    | SeqExpr;

export interface IdentExpr {
    kind: 'ident';
    name: string;
}

export interface LiteralExpr {
    kind: 'literal';
    litKind: 'int' | 'uint' | 'float' | 'bool';
    raw: string;
}

export interface UnaryExpr {
    kind: 'unary';
    op: string;
    operand: Expr;
    prefix: boolean;
}

export interface BinaryExpr {
    kind: 'binary';
    op: string;
    left: Expr;
    right: Expr;
}

export interface AssignExpr {
    kind: 'assign';
    op: string;
    left: Expr;
    right: Expr;
}

export interface TernaryExpr {
    kind: 'ternary';
    cond: Expr;
    then: Expr;
    else: Expr;
}

export interface CallExpr {
    kind: 'call';
    /** Receiver expression for GLSL ES 3.00 method calls like `arr.length()`. */
    receiver?: Expr;
    callee: string;
    calleeArraySize?: Expr | 'unsized';
    args: Expr[];
}

export interface MemberExpr {
    kind: 'member';
    object: Expr;
    property: string;
}

export interface IndexExpr {
    kind: 'index';
    object: Expr;
    index: Expr;
}

export interface ParenExpr {
    kind: 'paren';
    expr: Expr;
}

export interface SeqExpr {
    kind: 'seq';
    exprs: Expr[];
}
