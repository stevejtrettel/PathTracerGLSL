# Compiler review after the GLSL specialization refactor

This review covers the working tree based on `ede15af`, including the overload and call-argument purity fixes. The experiments below used the public compiler, the intermediate plans and the emitted main fragments. They do not measure driver time or rendered image quality.

## What to keep

The strongest part of the design is [planRenderers](../src/compiler/plan/Planner.ts). It distinguishes three kinds of facts with different lifetimes.

| Question | Owner | Example |
| --- | --- | --- |
| What exists in the world? | ScenePlan | Objects, material identities, emitters, placements |
| What will this renderer compute? | ProgramDescription | Wavelength sampling, shadow algorithm, volume estimator, dispatch |
| What has to be resident for the selected renderers together? | PlacedScene | Shared addresses for the union of their data reads |

Keep the plan per strategy and the data layout per scene. Taking the union of the *algorithms* would reintroduce the very dead code the compiler removes. Laying out each strategy independently would lose the ability to switch between them against the same uploaded data.

[Feature collection](../src/compiler/generate/features/index.ts) turns each plan into ordered code blocks, interface declarations, parameters and bindings. [ShaderBuilder](../src/compiler/generate/ShaderBuilder.ts) lowers only the main fragment. The display fragment and vertex shader take separate assembly paths. A block's origin survives printing, which makes shader errors attributable to components. Keep this boundary and the engine contract intact.

### A concrete trace

The minimal witness uses a pinhole camera, two Lambert surfaces, a point light and a constant sky. Its two primitives explicitly request marching. The general [camera sample](../src/compiler/generate/features/accumulation.ts) draws pixel jitter, lens and wavelength samples and calls the film conversion. The lowered RGB shader keeps one 2D draw, passes only the film position to the camera, and assigns radiance directly to colour. Its transport loop calls `lambert_sample` directly. The shadow test remains a boolean any-hit query. This is the right level of abstraction for a human reading generated code.

The spectral prism keeps the wavelength-dependent machinery. The lantern pond changes its lighting algorithm and resource needs when switching strategies. These make good permanent examples alongside the minimal scene.

## Measurements

I instrumented a temporary copy of the ordered pass loop at the input of `lowerShaderBlocks` and compared its printed source to the normal lowering result on every pair. All matched. The 289 synchronous registry entries produced 535 main fragments. Seven async entries were excluded. Counts include repeated strategies. Characters are JavaScript string lengths of blocks joined with a newline, including comments. Function counts count AST definitions, excluding prototypes.

| Scene and strategy | Functions before → after | Characters before → after | Rounds |
| --- | ---: | ---: | ---: |
| Minimal, pathtracer | 77 → 30 | 52,272 → 13,343 | 4 |
| Analytic minimal, pathtracer | 72 → 24 | 47,931 → 9,839 | 4 |
| Cornell glass, pathtracer | 83 → 33 | 57,420 → 15,725 | 4 |
| GRIN, pt-nee | 105 → 47 | 94,508 → 20,421 | 4 |
| Flint prism, spectral | 136 → 88 | 118,766 → 57,681 | 3 |
| Lantern pond, mis-bvh | 134 → 81 | 114,291 → 41,945 | 4 |
| Lantern pond, pt-no-bvh | 111 → 52 | 88,716 → 25,543 | 4 |
| 128 SDFs, unrolled | 87 → 34 | 323,452 → 247,648 | 4 |
| 128 SDFs, table | 103 → 45 | 74,998 → 22,025 | 4 |

Across all pairs, 48,945 function definitions became 22,048. The total text fell by 70.5%, including changes to comments and formatting. Seven programs took three rounds, 482 took four, and 46 took five, counting the final round where every pass returned false. No program reached the limit of twelve. Keep the limit and make reaching it observable. The 128-object example shows why strategy selection matters more than chasing the last helper function. The table program has *more* functions and roughly one eleventh the source length. GPU performance still requires measurement.

## Priority 1 — protect mathematical meaning (implemented)

The reproductions below describe the original failures. After the fixes all 289 baseline scene digests were identical, including the computed uniform values and source maps. The new `eta-nested` witness adds a case that the original scenes missed.

### Equivalent transforms produce different optics

**Reproduced through the public API.** Put a water sphere of radius 1 and index 1.33 at (−2, 0, 0). Place a single instanced glass sphere of radius 0.3 and index 1.5 inside it. Use either of these representations.

| Prototype centre | Placement | Packed centre | Planner | Exterior on glass entry |
| --- | --- | --- | --- | --- |
| (−2, 0, 0) | Identity | (−2, 0, 0) | nested | Region probe |
| (2, 0, 0) | Quaternion [0, 1, 0, 0] | (−2, 0, 0) | disjoint | Ambient |

[The packer](../src/components/intersection/instancing/instancing.ts) applies the similarity sRc + t. [The sphere fast path](../src/compiler/plan/containment.ts) uses sc + t. [The disjoint intersection code](../src/compiler/generate/features/intersection.ts) consequently sets the incident region to −1 and omits the probe. At the inner interface, the incident index becomes 1 instead of 1.33. At normal incidence the Fresnel reflectance changes from about 0.36% to 4%. This is a prediction from the emitted formulas, not a pixel measurement.

**Verified fix.** Planning now applies the same similarity transform as packing and computes containment once across strategies. [Equivalent-scene tests](../tests/compiler/containmentAndEmitter.test.ts) cover the two representations, a disjoint control and a rotated surface inside a scattering medium. The new [air → water → glass witness](../tests/witnesses/scenes/dielectricWitness.ts) checks two Fresnel transmissions and the accumulated radiance scaling. Run `npm run witness -- eta-nested` to compare against the predicted linear mean of 0.43396.

### Shadow fusion can overwrite component mathematics

**Reproduced with a mutation of an actual shader input.** In the minimal scene's assembled [opaque shadow function](../src/components/transport/shadow/opaque/opaque.glsl), I changed only the far bound from `length(...) - SHADOW_BACKOFF` to `length(...) - 2.0 * SHADOW_BACKOFF`. The two lowered shaders were identical. Both subtracted one backoff.

[inlineTransportSeams](../src/compiler/lower/inline.ts) recognizes a two-statement body, checks parts of the return expression and reconstructs the bound. It does not establish that the source computed that bound. The stock component agrees today. A researcher changing the component could run an experiment whose independent variable silently disappears.

**Verified fix.** Shadow fusion reuses the authored backoff and requires matching visibility and occlusion logic. Unrecognized cases keep the helper. Spectrum reductions only specialize the recognized loop and normalization together. [Component mutation tests](../tests/compiler/loweringMath.test.ts) change the backoff, occlusion query, black predicate, ambient cutoff and both spectrum reductions.

### Safe to erase, safe to duplicate and safe to move are different questions

**Reproduced using small GLSL programs through the full lowerer.** These are extension risks. I did not establish that the stock scenes trigger them.

| Probe | Observed output | Needed guard |
| --- | --- | --- |
| A helper returns twice a mutable global. A three-iteration loop reads it and increments the global from 1 to 4. | The call moves before the loop. The sum becomes 6 instead of 12. | Track transitive mutable reads, or conservatively forbid motion when a callee reads mutable globals. |
| A loop declares `float temp = squared(x)`. A later sibling statement declares `float temp = 1.0`. | Both declarations land in the same scope. | Reserve all destination names before moving code. Account for shadowing and earlier uses too. |
| A helper executes `discard` for negative input. Its return value is assigned to an unused local. | The entire call disappears, including the conditional discard. | Propagate fragment termination through calls as an observable effect. |

**Verified fix.** [Effect analysis](../src/compiler/lower/analysis.ts) propagates discard and combines dependencies across overloads. [Loop motion](../src/compiler/lower/fold.ts) reserves destination names and checks reads against writes through the call graph, including output arguments. [Regression tests](../tests/compiler/loweringPurity.test.ts) also show that a lookup can move when only an unrelated sampler variable changes. The distinction matters in spectral media where moving a read of a per-path colour table is safe even if the loop advances the RNG.

## Priority 2 — specialize the reachable scene (implemented)

One material can serve several roles. Consider a GGX material named `air` with a fog interior. Naming it as the ambient medium activates its fog. Assigning it to a sphere also activates its surface. Giving the fog a scattering coefficient can activate its phase function. These decisions belong at different stages.

| Question | Where the compiler answers it |
| --- | --- |
| Is the definition legal? | [Validation](../src/compiler/analyze/Validator.ts) checks every authored definition, including reserved names. |
| Which roles can the scene use? | [Analysis](../src/compiler/analyze/Analyzer.ts) collects boundary names from objects and instance prototypes, including null interfaces. A medium can belong to a boundary, the exterior, or both. These roles constrain estimator compatibility. |
| Which ID identifies a material? | [Planning](../src/compiler/plan/Planner.ts) keeps a dense table with the original IDs, then appends synthesized area emitters. Boundary and medium lists refer back to that table, including after per-instance attributes are placed. |
| Which medium can produce a scattering event? | The program for each strategy records the IDs in `media.scatteringMedia`. Two regions can use the same phase model while only one needs its angular parameter. |
| Which controls appear? | [Generation](../src/compiler/generate/features/materials.ts) follows the fields used by the renderer. [Shared paths](../src/compiler/generate/parameters.ts) require equal types and defaults, including across features. The first active reader supplies UI hints. |

Reachability is structural. Moving the camera or adjusting a slider cannot invalidate it. A driven σₛ with a zero default can become nonzero. When the renderer ignores scattering, homogeneous fog drops that control. Heterogeneous fog keeps it because the density ceiling rescales absorption and emission using σₐ + σₛ.

### Material reachability measurements

Across 293 synchronous scenes, 34 changed executable GLSL and nine more changed comments alone. Packed data and data reads were identical throughout. The only change to the controls was the removal of `marble.smoke` in `pt-noscatter-marble`. The main fragment for `mesh-glass-box` fell from 25,264 to 18,037 characters (28.6%). Seven async scenes were outside this comparison. These figures measure generated source and layout. See the [regression cases](../tests/compiler/materialReachability.test.ts) and the [blackbody sharing tests](../tests/compiler/spectralBlackbody.test.ts).

**Reproducing a sample sequence.** Five programs used to draw a random number to choose a dielectric lobe solely because their scene declared unused glass. With only Lambertian scattering left, the [existing argument elimination rule](../tests/compiler/phase5Narrowing.test.ts) drops that draw. A fixed seed now selects different samples in `instance-fog`, `mesh-fog`, their two reference variants and `perf-instance-opaque`. Adding or removing the spare glass no longer changes which random draws the renderer uses.

In a local WebGL2 comparison of all 54 changed programs (48 × 36, 16 samples per pixel, reset salt 1234), 42 matched the previous pixels exactly on Apple M5. Seven differed by at most 1.2 × 10⁻⁷ per channel. The remaining five changed sample sequences. For a controlled replay, I inserted one `random();` immediately before the Lambertian sample in those five test fragments only. All 12 comparisons then matched exactly on SwiftShader. This checks the specific renders tested here. The compiler makes no cross-driver promise of bitwise equality.

At 512 samples per pixel on the M5, the mean over all linear RGB values changed by +0.0017% for `instance-fog`, −0.0047% for `mesh-fog` and −0.0153% for `perf-instance-opaque`. These compare the shipping shaders using their own sample sequences. In the separate replay with matched draws, the opaque batch retained a relative RMS difference of 0.0109% on the M5. The precise cause of that remaining hardware difference is unresolved.

### Original motivating experiment

The earlier census counted every declared medium. Planning and material generation also consumed the full list. Once a dynamic material dispatch contains those branches, ordinary call-graph pruning cannot prove them unreachable.

| Addition to the minimal scene, referenced by no object | Functions in final shader | Final characters |
| --- | ---: | ---: |
| None | 30 | 13,343 |
| Lambert | 30 | 13,422 |
| Smooth dielectric | 35 | 15,817 |
| Fog with σₛ = 0.2 and σₐ = 0.1 | 43 | 18,074 |

An unused emissive scattering medium with σₛ = 0.1 and emission = 0.1 even caused rejection of the default analytic volume estimator. Appending these spare definitions now leaves the minimal renderer unchanged. Referencing the emissive medium activates the estimator check.

### The domain of each operation matters

The [one-sided emission convention](fable-compiler-contracts.md) provided a counterexample to filtering on a single list of materials. Shading uses the owner of a boundary. [Hit emission](../src/components/transport/techniques/kernel/kernel.glsl) queries the region ahead of the ray. That region can be the exterior, even when every material emits.

**Reproduced and fixed.** In a black environment put a camera inside a unit sphere with unit emission and no reflection. Move it outside for the control, keeping the sphere large enough to fill the frame. The original code reduced “all materials emit” to an unconditional true. Headless WebGL2 measured 1 from both sides. The [generator](../src/compiler/generate/features/materials.ts) now requires a nonnegative destination region when all materials emit or when the ambient medium shares an emitting material's ID. In the usual mixed case the material comparison already excludes the exterior. The [numerical witness](../tests/witnesses/index.ts) now measures 0 inside and 1 outside. Run `npm run witness -- emitter-side`.

Two regressions explain why the distinction matters. Prepend a spare declaration to `instance-lights` and the lamp has ID 2. Filtering the array would put it at index 1, while [packing](../src/compiler/sceneData.ts) and [lighting](../src/compiler/generate/features/lighting.ts) still read index 2. Conversely, feeding all declarations to the uniform collector let a spare black Lambert set the default colour for a live red sphere that shared its parameter path. Keeping the full identity table and collecting controls from active roles solves both problems.

## Priority 3 — make diagnostics describe the correct stage

- **Linkage, resolved.** In the original census, 243 of 289 scenes reported an unused `light_query_medium`. [The GRIN handoff](../src/components/transport/integrators/pt/pt.ts) now declares its call. The explicit requirements determine both provision and emission. [Tests](../tests/compiler/mediumQuery.test.ts) cover vacuum, scattering, pure GRIN and their combination before inlining. No scene in the new 293-scene synchronous digest reports this warning. The general linkage diagnostic remains active.
- **Resources, implemented.** The [resource pass](#resource-reachability) links declarations to their CPU bindings and texture providers after lowering.
- **Composition, implemented.** [Component composition](#component-composition) covers symbol ownership, shader scope and deterministic field ordering.
- **Maintenance.** Keep the compiler's public surface small. `generate` uses the original scene and strategy only for their IDs. The census field `geometry.hasMeshes` has no compiler consumer. These are inexpensive cleanups after the semantic fixes.

## Resource reachability

The planner knows which algorithms a renderer will use. Some dependencies become clear only after simplifying those algorithms for the scene. The compiler can safely remove a resource when it knows every route by which that resource can affect a picture.

| Stage | Decision | Example |
| --- | --- | --- |
| [Planning](../src/compiler/plan/dataTenants.ts) | Reserve shared addresses before generating programs. | A ray may hit an emitting mesh. Only a renderer that samples its area requires a second set of world-space vertices and a triangle CDF. |
| [GLSL lowering](../src/compiler/lower/inline.ts) | Follow symbols from the entry point, including surviving helpers, macros and array references. | A spectral program that never evaluates the RGB lift can drop the coefficient sampler. Only declarations explicitly managed by the compiler are eligible. |
| [Binding](../src/compiler/generate/Generator.ts) | Keep the surviving uniforms and textures. Follow the inputs of every remaining CPU calculation to find live controls. | A GGX surface can drop its raw roughness uniform while its slider continues to drive α. Another reader of the same path can revive the raw uniform. |
| [Scene packing](../src/compiler/sceneData.ts) | Drop independent mesh attribute channels when no renderer reads them. | A UV-dependent illustration and a path tracer can share the same vertex addresses while using different attributes. |
| [App](../src/app/sceneResources.ts) | Load the union of installed pass inputs and release obsolete app-owned textures. | A reflected sky can need an HDR image alone. A sampled sky needs the tables for its requested chart and compensation mode. Direct evaluation of a procedural formula needs no bake. |

**An important dependency runs through the CPU.** A renderer can sample an octahedral or compensated sky and still use the original image's luminance mass to select between the sky and finite lights. [The weight calculation](../src/components/env/importance.ts) shares the default sampler's arithmetic and can skip both CDF arrays. A table for a different proposal could give a different mass.

### Measurements after material specialization

The baseline covered 293 synchronous scenes with 548 renderers. Seven asynchronous data scenes were excluded. Comparing the generated programs before and after found exactly 36 removed uniform declarations across 20 scenes. All other lines were identical. The source audit found no remaining declaration-only uniforms. This audit is a check on the corpus. The optimization uses the GLSL syntax tree.

| Removed declarations | Count | Effect |
| --- | ---: | --- |
| Spectral coefficient sampler | 17 | 13 scenes can skip a 12 MiB atlas entirely. The 4 KiB observer curves remain available. |
| Roughness | 15 | CPU-derived α still responds to the slider. |
| Camera aspect | 2 | Cylindrical and equirectangular cameras drop an unused calculation. |
| Mesh UV sampler | 2 | Both `lantern-pond` strategies drop the UV input. |

All 6,737 retained uniform bindings agreed at the defaults and at the digest's second parameter setting. All 2,209 parameter metadata entries agreed. `DataReads.meshLights` is a new boolean in every compile result. The other read flags were unchanged. The [packing test](../tests/app/sceneData.test.ts) now checks every uploaded data channel against the union of actual pass inputs. Across the suite, 26 UV textures, 19 normal textures and one records texture disappeared, saving 3,200 KiB of padded RGBA32F uploads summed across separate scene loads. These counts do not measure frame time.

On an Apple M5, all 1,096 generated shader programs compiled and linked. The 36 changed main fragments matched the old fragments pixel for pixel at 48 × 36 and 16 samples per pixel. A separate comparison of the two production builds covered 14 mesh and sky renderers in SwiftShader at 32 × 24 and 16 samples per pixel. Those pixels also matched. The three [handwritten reference scenes](../reference/north-star/README.md) matched the previous compiler output at 1,024 samples per pixel.

See [compiler regression cases](../tests/compiler/resourceReachability.test.ts), [resource lifetime tests](../tests/app/sceneResources.test.ts) and [spectral context restoration](../tools/witness-spectral-lifecycle.mjs). The last check runs with `npm run witness:spectral-lifecycle` against the local dev server.

## Component composition

**Where does a name have to be unique?** A cartoon shader belongs to a strategy. A packed shape code belongs to a scene. A field definition lives for the lifetime of its registering module or session. Those scopes support different kinds of reuse.

### A renderer owns its shader names

The [one-shot example](../demos/illustrationScene.ts) passes `shaders: { duotone }` directly to `oneShot`. The planner follows the named entry and any first-hit probe, using the [same source lookup](../src/components/shading/index.ts) as the generator. Two renderers can supply different implementations of `paint_shade` on the same scene. Within one renderer, a selected name cannot silently replace a library shader. [Tests](../tests/compiler/illustration.test.ts) cover both strategy orders, serialization, unused files, colliding helper names and probe cycles.

The [feature linker](../src/compiler/generate/features/merge.ts) checks the names declared by participating features before lowering. For example, a slider named `spectralCoefficients` is legal in RGB. In a spectral strategy its uniform collides with the coefficient texture. A slider named `previous` collides with the history sampler in a running average. The diagnostics identify the symbol and both features.

| Declaration | Agreement needed to share a name |
| --- | --- |
| Macro | Exact replacement text, including an empty flag |
| Texture | Same source, sampler type and effective precision |
| Uniform | Same type, array length, path, ordered inputs, default and computation |
| Framebuffer sampler or provided function | Exactly one owner |

Matching a computed default cannot establish that two updates agree. At x = 1, both x² and x³ give 1. A shared calculation binds an explicit operation and arguments. The [linker tests](../tests/compiler/mergeContributions.test.ts) require the same operation and matching arguments, or the same callback by identity. This lets lights share a temperature calculation while preserving different RGB brightnesses.

### A scene owns its record codes

The [import-order regression](../tests/compiler/geometryOrder.test.ts) loads the jade medallion and gold ring in opposite orders with identical scene objects. Both the packed headers and the two dispatch programs previously changed. [Ordered primitive types](../src/components/geometry/index.ts) keep built-ins in library order and visit custom types in order of first use. The table planner uses that rule for its eligible records. The generator uses it for included primitives.

[Custom SDF definitions](../src/components/geometry/README.md#defining-a-field-in-a-scene-module) remain visible across scenes. Repeating a definition requires agreement on the entire contract, including callback identity. A second bound closure capturing a smaller radius previously replaced an earlier scene's bound even with the same GLSL. [Registration tests](../tests/compiler/customFields.test.ts) cover that case, edits to the original rows, and explicit disposal on hot reload.

### Checks

Of the 548 previous renderers, 541 had identical shader text. Seven in four scenes reordered existing lines and changed source maps. All previous closure samples, layouts, packed data and warnings agreed. The [two-tone view](../demos/duotone.glsl) adds a 549th renderer. The digest covered 293 synchronous scenes and excluded seven asynchronous data scenes.

All 1,098 programs linked on Apple M5. Linear pixels agreed exactly for the seven changed renderers at 48 × 36, 16 samples per pixel, reset salt 1234. A second comparison forced table dispatch on those renderers so that the kind codes changed too. Those pixels also agreed exactly. For the new 1024 × 1024 illustration, evaluating the two thresholds from the normal and flat-colour passes reproduced every pixel to within 10⁻⁹ per channel.

## Remaining work

Investigate whether any shared record texture contains unused regions. Removing a whole independent texture preserves every other address. Removing an interior region requires a placement decision before code generation.

For each step, separate structural checks, real shader compilation, numerical witnesses and timing. A reduction in source size establishes none of the other three on its own.
