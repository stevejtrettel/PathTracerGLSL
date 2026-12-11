# GLSL AST Lowering (`src/compiler/lower/`)

Post-assembly GLSL ES 3.00 AST optimization and formatting pipeline.

The compiler authors clean, general GLSL in `src/components/` and emits per-scene
specializations in `src/compiler/generate/`. After feature blocks are merged,
`lowerShaderBlocks()` parses the assembled `ShaderBlock[]` into an exact GLSL ES 3.00
AST, iterates optimization passes to fixed point, and pretty-prints back to
`ShaderBlock[]` so `BlockMapping` source maps remain contiguous and accurate.

## Module Layout

The dependency graph is strictly acyclic:

```
ast.ts
 ├── parser.ts       — Lexer + recursive-descent GLSL ES 3.00 parser (ShaderBlock[] -> GlslProgram)
 ├── analysis.ts     — Shared AST helpers (cloning, structural equality, pure-fn analysis, TypeEnv)
 │    ├── fold.ts    — Constant folding, SPECTRUM_ZERO/ONE identities, dead-branch/local pruning,
 │    │                decl/assign merging, pure-var sinking, loop-invariant pure-call hoisting
 │    ├── inline.ts  — Trivial wrapper inlining, builder collapse, fused shadow-ray length,
 │    │                thin transport-seam inlining, call-graph tree-shaking from main()
 │    ├── frames.ts  — Lazy Euclidean tangent frame (Hit.frame -> Hit.n) & Hit.ng alias elimination
 │    └── structs.ts — Constant-bool struct-field propagation, dead struct-field & phantom-struct
 │                     elimination, dead parameter / unused RNG arg elision, 1-field struct unboxing
 ├── comments.ts     — Post-lowering concise header, function-family, and transport-loop comments
 ├── printer.ts      — Pretty-printer with monotonic section banners and contiguous BlockMapping output
 └── index.ts        — Fixpoint driver (`lowerShaderBlocks`) & public exports
```

## Design Invariants

1. **Optimize what the GPU driver cannot discover; preserve readable domain math.**
   ABI wrappers (`interaction_surface_*`, `combiner_*`, `make_ray`, `path_state_init`)
   inline away, while mathematical helpers (`lambert_*`, `dielectric_*`, `ggx_*`,
   `quad_light_*`, `hg_*`, `power_heuristic`, `ray_spawn`, `roulette`) remain named.
2. **Never drop `uniform` declarations or modify component source files.**
   The Compiler↔Engine uniform contract stays intact; pruning happens per compiled shader.
3. **Post-lowering comments only.**
   Comments are generated from `RenderPlan` metadata (`ShaderDocContext`) and the final
   lowered AST so every note matches the exact code that ships.
4. **Idempotent pretty-printing.**
   `printBlocks(parseGlsl(printBlocks(ast)))` is a fixed point, and `sectionForOrigin`
   produces a single monotonic top-to-bottom section sequence.

## Adding a Pass

1. Put the pass in the appropriate module (`fold.ts`, `inline.ts`, `frames.ts`, or `structs.ts`),
   reusing `analysis.ts` (`computePureFunctions`, `buildTypeEnv`, `inferExprType`, `exprEquals`).
2. Return `true` iff the AST changed so the fixpoint loop in `index.ts` re-runs dependent passes.
3. Add targeted invariants in `tests/compiler/` and verify WebGL2 compile+link across all
   witness and demo scenes.
