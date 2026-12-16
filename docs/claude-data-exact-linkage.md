# Exact linkage for scene data

Stages 1 and 2 shipped on September 25, 2026. The December resource pass extends the rule
to mesh-light tables, mesh attribute channels and environment sampling tables. The app
loads renderers before baking a procedural sky so the linked pass inputs determine which
tables to build.

## Decisions (Sep 25 2026)

- **Build up front.** When a scene loads, every renderer on its keys is compiled and linked,
  and all the data those renderers read is built — and nothing else. A scene usually has one or
  two renderers; if it has more, they are there for a reason. (Building lazily on first key
  press was considered and rejected.)
- **Renderers are chosen by key.** Roles such as an automatic fast-while-moving /
  slow-when-still switch are not wanted now; maybe later.
- **Several outputs per renderer (debug images) is a wanted capability, designed later.**
  They are extra render targets written by the same program in the same pass (the variance
  accumulator already works this way). Pictures of the scene (normal, albedo, depth) belong
  in `measurement`; pictures of the algorithm (NEE vs BSDF share, bounce counts, NaNs) belong
  in `estimator`. WebGL2 guarantees only 4 simultaneous outputs. This design does not depend
  on that pass: an output that reads a data structure simply adds it to its renderer's reads.

## The rule

A data region exists only if some program reads it — the data counterpart of the existing
rule for code (a generated function exists only if something calls it).

## The problem it solves

The compiler compiles one strategy at a time, but all of a scene's strategies share one set
of data textures. To guarantee that every program's baked texture offsets match the uploaded
bytes without knowing its sibling strategies, `dataTenantsOf` lays out every structure ANY
strategy could read, and the App re-derives the same layout to pack the bytes. So the App
builds, for example, a CWBVH for every eligible instance cloud even though no default
strategy reads it (measured: +0.8 s at 200k instances, +2.6 s at 724k, +5.3 s at 1.4M, on top
of the binary TLAS that is actually used), and likewise the light tree under `power`
selection and the object table under `unrolled` dispatch.

## Requirements

1. Build a structure only if some renderer reads it.
2. Offsets baked into each shader match the uploaded bytes, decided in one place.
3. A scene's strategies share one upload (no per-strategy duplication of large clouds).
4. Heavy builds (BVHs over 10⁶ items) stay off the main thread; the compiler stays synchronous.

## Design

1. `compileScene(scene, strategies)` compiles a scene's strategies together.
   `compile(scene, strategy)` remains as the one-strategy case.
2. The scene is planned once, and each strategy's decisions against it (`planScene`,
   `planProgram` — docs/claude-scene-once-plan.md). A small function maps a
   `ProgramDescription` to the set of data it reads — the decisions are already there: `instanceAccel: 'cwbvh'` (CWBVH),
   `lightSelection: 'bvh'` (light tree), `objectDispatch: 'table'` (object table + region
   materials), `meshTraversal` (BLAS nodes, also needed by containment), `instanceAccel`
   `'tlas'` vs `'linear'` (TLAS nodes), NEE with mesh emitters (mesh-light tables),
   env chart/compensation (environment CDF variants).
   The current `DataReads` covers the CWBVH, light tree, object table with region→material
   ids, and mesh-light tables. Mesh BLAS and instance TLAS nodes remain allocated.
3. The union over the scene's strategies is what gets built. `dataTenantsOf` takes that set
   and lays out only those regions — still the one layout function, called once, when the
   scene is placed (`placeScene`).
4. Every program is generated against that one layout. After lowering, the compiler uses
   the union of actual sampler inputs to drop entire normal and UV channels. Both share
   the vertex index space, so this leaves all addresses in the other channels intact.
5. The result is the renderers plus a data plan: which structures to build and where they go
   (bases and sizes). *As built,* stage 2 also puts the packing inputs in the plan — folded
   records, light-table rows, region→material ids — so the plan does carry some bytes.
6. The App compiles FIRST, then runs the plan (builds in workers) and uploads. It decides
   nothing itself.

Consequences: no unneeded builds; a bad scene fails at compile time with diagnostics before any
packing; `recompile` produces a new plan and the App re-uploads when it changed. (Before stage
1, packing ran first, and a recompile with a new scene kept the old scene's data.) The App's
separate derivation of environment-table variants was meant to become part of the plan; it has
not (status line above).

Cost: a program's baked offsets depend on which sibling strategies share its scene (adding a
`cwbvh` strategy can shift later regions). Images are unaffected. Keep the effect small by
placing optional structures after the always-needed ones in each channel.

## Staging

- **Stage 1:** `compileScene` + the reads-set; the layout takes the union; the App compiles
  before packing and skips structures not in the plan. Delivers the load-time win and fixes
  the pack-before-validate and stale-recompile bugs.
- **Stage 2:** the plan carries the packing inputs (folded records, light roster values,
  region→material ids), so the App stops re-deriving scene facts and the drift assertions
  (`light roster drift`, `region-material drift`) can be removed.
