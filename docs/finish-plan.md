# Finishing the unidirectional tracer

The design test is whether a researcher can write a model once, explain its estimator, and see why the compiler emitted each part of the resulting shader. Use the same scene with two strategies wherever possible. That separates the cost of a choice from the complexity of the scene.

## Week 1 — trust the generated program

| Review | Concrete experiment | Evidence to keep |
| --- | --- | --- |
| Lowering | Run the same input through [the pass loop](../src/compiler/lower/index.ts) with a diagnostic trace. Record which passes changed the AST each iteration and whether the 12-iteration limit was reached. Compare a minimal pinhole scene, Cornell glass, a scattering medium and a spectral scene. | A test that distinguishes convergence from hitting the limit and a short before/after GLSL diff for each significant rewrite. Keep tracing off the normal compilation path. |
| Sampling and effects | Follow one sample from pixel jitter to film. Test a helper that reads mutable state across loop iterations, an unused lens sample, and a used wavelength draw. | State precisely which rewrites preserve the sequence and which preserve only the distribution. Check the sampler contract before eliding draws. A function can be safe to discard yet unsafe to move. |
| Scene and strategy planning | Compile two strategies alone, together and in reverse order. Follow one requirement, such as a shadow query, through validation, planning, generated functions and data textures. | A single owner for each decision. Show why any shared resource survives and why a renderer that never uses the feature pays no per-ray cost. |
| Geometry and extensibility | Compare analytic and marched spheres, then disjoint and nested glass. Keep bounds checks active for both constant and driven placements. | The [module order experiment](compiler-review.md#component-composition) now covers both dispatch methods and record packing. [Field names](../src/components/geometry/README.md#defining-a-field-in-a-scene-module) stay shared across scenes. [Shader names](../src/components/shading/README.md) can be local to a strategy. |

Start with the pass trace. The [lowering guide](../src/compiler/lower/README.md) describes convergence, but the driver currently stops after at most twelve iterations without reporting which exit it took. That is an observability gap. We have no evidence yet that a production shader needs a thirteenth iteration.

## Week 2 — verify the mathematics and the user experience

| Review | Concrete experiment | Evidence to keep |
| --- | --- | --- |
| Materials, lighting and transport | Trace the density, measure and weight used for the same light path under BSDF sampling, next-event estimation and MIS. Include a delta event, a rough interface and a volume boundary. | Compare supported strategy means against the [numeric witnesses](../tests/witnesses/README.md). Record uncertainty, sample count and non-finite values. Check variance separately. |
| Authoring and runtime | Change a live parameter, switch strategies, reset accumulation and save a tiled render with auxiliary outputs. | Check which changes recompile, which upload data and which only redraw. Verify tile seams, export metadata and resource disposal. |
| Performance and release | Run a small fixed scene set on the target browser and GPU. Measure scene compilation, driver compile/link and steady-state sample time separately. | Pair timings with generated code and image error at a fixed sample count. Run the production build, static checks and full numerical sweep. Record failures and unsupported combinations explicitly. |
| WebGPU handoff | Walk through one scene from authoring to film with the final code open. | Carry over the scene semantics, estimator contracts and reference images. Identify WebGL-specific constraints such as texture packing and ping-pong accumulation separately. |

## How to review a change

- For a structural refactor, compare `npm run digest -- before.json` and the corresponding after file with `npm run digest -- --compare before.json after.json`. Inspect unexpected differences before accepting snapshots.
- For an intentional shader change, test both sides of the optimization. Show an operation disappearing when redundant and surviving when needed. Use `npm run dump:shaders` to inspect the result.
- For unchanged sample sequences, use `npm run frames -- record <dir>` before and after and `npm run frames -- compare <before> <after>`. For changed sequences, use numerical witnesses with stated tolerances.
- Type-check with `npx tsc --noEmit` and run `npx vitest run`. On Apple silicon without Rosetta, set `GLSLANG_VALIDATOR` to a native validator executable. Static GLSL validation and browser rendering exercise different failure modes.
