# GLSL AST Lowering (`src/compiler/lower/`)

Post-assembly GLSL ES 3.00 AST optimization and formatting pipeline.

The compiler authors clean, general GLSL in `src/components/` and emits per-scene
specializations in `src/compiler/generate/`. After feature blocks are merged,
`lowerShaderBlocks()` parses the assembled `ShaderBlock[]` into an exact GLSL ES 3.00
AST, tree-shakes unreachable component code first, iterates passes until no pass reports
a change or twelve rounds have run, and returns the printed blocks, surviving uniform
declarations, AST-collected sampler uniforms, and whether the fixpoint converged. The
blocks preserve source provenance for `BlockMapping`.

## Module Layout

The dependency graph is strictly acyclic:

```
ast.ts
 ├── parser.ts       — Lexer + recursive-descent GLSL ES 3.00 parser (ShaderBlock[] -> GlslProgram)
 ├── analysis.ts     — Shared AST helpers (visit/map/filterMap scoped walkers, cloning, structural
 │    │                equality, pure-fn analysis, TypeEnv, AnalysisCache)
 │    ├── fold.ts    — Constant folding, SPECTRUM_ZERO/ONE identities, dead-branch/local pruning,
 │    │                decl/assign merging, pure-var sinking, loop-invariant pure-call hoisting
 │    ├── inline.ts  — Trivial wrapper inlining, builder collapse, fused shadow-ray length,
 │    │                thin transport-seam inlining, call-graph tree-shaking from main()
 │    ├── frames.ts  — Lazy Euclidean tangent frame (Hit.frame -> Hit.n) & Hit.ng alias elimination
 │    └── structs.ts — Constant-bool struct-field propagation, dead struct-field & phantom-struct
 │                     elimination, dead parameter / unused RNG arg elision, 1-field struct unboxing
 ├── comments.ts     — Post-lowering concise header, function-family, and transport-loop comments
 ├── printer.ts      — Pretty-printer with monotonic section banners and contiguous BlockMapping output
 └── index.ts        — Fixpoint driver (`lowerShaderBlocks`) with `AnalysisCache` invalidation,
                       AST sampler collector, & public exports
```

## Design Invariants

1. **Optimize what the GPU driver cannot discover; preserve readable domain math.**
   ABI wrappers (`interaction_surface_*`, `combiner_*`, `make_ray`, `path_state_init`)
   inline away, while mathematical helpers (`lambert_*`, `dielectric_*`, `ggx_*`,
   `quad_light_*`, `hg_*`, `power_heuristic`, `ray_spawn`, `roulette`) remain named.
2. **A uniform declaration and its binding live together.**
   Only the uniforms and samplers explicitly managed by the main shader builder can
   be pruned. Framebuffer inputs and other interfaces remain roots. The generator
   links the surviving declarations to CPU bindings and texture inputs, then
   follows every binding's parameter paths to retain derived controls.
3. **Post-lowering comments only.**
   Comments are generated from `RenderPlan` metadata (`ShaderDocContext`) and the final
   lowered AST so every note matches the exact code that ships.
4. **Idempotent pretty-printing.**
   `printBlocks(parseGlsl(printBlocks(ast)))` is a fixed point, and `sectionForOrigin`
   produces a single monotonic top-to-bottom section sequence.

## When a rewrite is safe

- A helper name identifies a candidate. Check the expressions the rewrite will
  replace. Shadow fusion shares the length calculation and preserves the source
  backoff. A change to a guard or query can disable fusion. Spectrum reductions
  match the complete original loop and return expression.
- Removing an unused call requires preserving observable effects, including
  `discard`, global writes and output arguments. Hoisting also requires checking
  the inputs, including globals read indirectly, against the loop's writes.
  Calls hidden behind overloads contribute all their possible effects.
- Unused PCG draws have a separate elision policy. Omitting one changes the
  subsequent stream. This permission applies only to unused draws and does
  not license moving draws out of a loop.

For both positive and negative examples see [loweringMath](../../../tests/compiler/loweringMath.test.ts)
and [loweringPurity](../../../tests/compiler/loweringPurity.test.ts).

## Adding a Pass

1. Put the pass in the appropriate module (`fold.ts`, `inline.ts`, `frames.ts`, or `structs.ts`),
   reusing `analysis.ts` (`AnalysisCache`, `visitScopedStmt`, `mapScopedStmt`,
   `filterMapScopedStmt`, `inferExprType`, `exprEquals`) rather than hand-rolling AST switches.
2. Accept an optional `cache?: AnalysisCache` parameter (reading `cache?.typeEnv(program)` and
   `cache?.pureFunctions(program)`) and return `true` iff the AST changed so `index.ts`
   invalidates the cache and re-runs dependent passes.
3. Add targeted invariants in `tests/compiler/` and verify WebGL2 compile+link across all
   witness and demo scenes.
