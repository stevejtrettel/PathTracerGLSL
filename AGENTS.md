# Working on PathTracerGLSL

This is a research tracer and a compiler. Correct mathematics, understandable
modules and readable generated GLSL are all project goals.

## Before proposing a design or writing code

1. Read [project guidance](CLAUDE.md), especially **Design authority**,
   **Invariants** and **Verifying changes**. Check the working tree for work
   already in progress.
2. Find the plans for the **specific subsystem**. Start with the
   [docs index](docs/README.md), then search `docs/`, component READMEs and
   [the changelog](CHANGELOG.md) for the feature, its implementation names
   and any later decisions. Follow references to the governing contracts,
   approved designs and implementation plans. The index is incomplete.
   Read the relevant sections themselves before suggesting options to the owner.
3. Trace an existing example through the implementation, tests and generated
   shader. Check what is implemented, what was explicitly deferred and what
   remains undecided. If a document and the code disagree, flag the discrepancy.
   Never present a new proposal as an existing project decision.
4. For architectural work, briefly explain the existing plan and link the
   relevant sources. Identify the specific gap before recommending a change.
   Discuss changes to loop structure, interfaces or contracts with the owner
   before implementing them. Explain the mathematical and practical consequences
   in terms of a concrete scene. Avoid asking the owner to rediscover decisions
   already recorded in the repository.

For example, acceleration work requires the [acceleration contract](src/components/accel/README.md),
[object tables](docs/fable-object-tables.md), [mesh BVH](docs/impl-plan-mesh-bvh.md),
[SDF acceleration design](docs/fable-sdf-accel.md) and [build record](docs/impl-plan-sdf-accel.md).
Follow the amendments in [per-object marching](docs/impl-plan-sdf-as-shape.md)
and the [current SDF contract](docs/fable-sdf-contract.md).
Check the current planner and validation gates for the space in question.

## Implementation and verification

- Preserve a single owner for each decision. Keep curvature-dependent mathematics
  in the ambient geometry or the relevant geometry-specific implementation.
  Reuse scene construction and the existing planner before adding runtime work.
- Optimize a clear implementation. Keep both the source and generated code
  explainable. Avoid hidden special cases, duplicated rules and unexplained
  thresholds. Keep unrelated refactors separate.
- Establish a baseline before optimizing. Compare the same scenes and strategies,
  check generated GLSL for unrelated changes and measure the actual cost being
  targeted. Distinguish code size, compilation time and rendering time.
- Typecheck and run relevant tests. For transport, sampling and intersection
  changes, verify numerical results on WebGL and compare across affected spaces.
  Review snapshot changes before accepting them. Report limitations and identify
  anything left unverified.
- Update the relevant contracts and add a dated changelog entry after a batch.
