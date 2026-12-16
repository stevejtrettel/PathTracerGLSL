# Optimal GLSL Compiler Plan

For the current three-scene experiment, see the [hand-written shaders and comparison runner](../reference/north-star/README.md).
These are fresh targets for today's witnesses. The v2 numbers below belong to the original study.

**Goal:** For any `(SceneDescription, RenderStrategy)`, emit GLSL ES 3.00 that is as concise,
readable, and fast as hand-written scene-specialized code — without deleting or weakening
any capability in `src/components/` or `src/glsl/`.

## Core Design Principles

1. **Optimize what the GPU driver cannot discover.**
   Semantic/algorithmic specializations (containment regimes, uniform-ambient shadows,
   emitter termination, precomputed spectral polynomials, scalar homogeneous free-flight,
   pre-shadow NEE cull, blocker-first shadows), register-shrinking struct narrowing, and
   hot-loop micro-ops (PCG32, Duff ONB) give real GPU speedups.
2. **Keep mathematical concepts clear where the GPU compiler inlines for free.**
   Named domain helpers (`lambert_eval/sample/pdf`, `dielectric_sample`, `quad_light_sample`,
   `hg_sample/pdf`, `power_heuristic`, `ray_spawn`) and narrowed domain structs remain clean
   and readable.
3. **Never delete unused library capabilities.**
   Curved spaces, spectral transport, media, GRIN, instancing, CWBVH, etc. stay intact in the
   component library. Specialization prunes *per compiled shader output*.
4. **Architecture (Option A, built incrementally):**
   - Clean, general GLSL authored in components.
   - Semantic specializations in `Analyze → Plan → Generate` (Phases 1–3).
   - A real GLSL AST lowering pass (`src/compiler/lower/`, Phases 4–5) for dead-code
     tree-shaking, trivial wrapper inlining, constant folding, and dead struct-field /
     parameter narrowing.
5. **Measure after every phase.**
   Every phase is gated on:
   - `tsc --noEmit` + unit/contract/snapshot tests,
   - real WebGL2 ANGLE Metal compile + link across all 828 witness/demo shaders,
   - 1024-spp numeric witness verification (0 NaN, unbiased convergence),
   - 6-trial M5 GPU benchmark (640×480, alternating order, 1×1 `readPixels` fence) against
     both the pre-Phase-1 **Baseline** and the hand-written **v2 North Star** targets.

---

## Measured Progress (Apple M5, WebGL2 ANGLE Metal, 640×480)

| Scene (spp) | Metric | Baseline (pre-P1) | After P3 | After P4 | After P5 | **Final (P6 + Polish)** | North Star v2 |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **`analytic-minimal`** (512 spp) | Lines / Speedup | 990L / 1.00× | 962L / 0.98× | 430L / 0.97× | 361L / 1.01× | **318L (283 code, −68%) / 1.17×** | 217L / 1.21× |
| **`cornell-area-mis`** (256 spp) | Lines / Speedup | 1,307L / 1.00× | 1,233L / 1.07× | 641L / 1.04× | 570L / 1.26× | **494L (453 code, −62%) / 1.23×** | 326L / 1.45× |
| **`fog-area-mis`** (128 spp) | Lines / Speedup | 1,672L / 1.00× | 1,566L / 2.02× | 819L / 2.09× | 714L / 2.27× | **615L (561 code, −63%) / 2.22×** | 386L / 2.63× |
| **All 828 shaders** | WebGL2 compile+link | 828/828 (43.9s) | 828/828 (36.6s) | 828/828 (36.5s) | 828/828 (0 fail) | **828/828 (0 fail)** | — |
| **1024-spp accuracy** | Max rel Δ vs baseline / NaNs | — | ≤ 0.037% / 0 NaN | ≤ 0.037% / 0 NaN | ≤ 0.19% / 0 NaN | **≤ 0.18% / 0 NaN** | ≤ 0.039% / 0 NaN |

*(Note: absolute ms vary with GPU boost clock; speedups are measured within the same 6-trial alternating run against Baseline.)*

**Summary after Phases 1–6 (+ Final Polish):**
- Emitted GLSL line counts dropped **62–68%** across all benchmark scenes (`analytic-minimal`
  990→318 / 283 code lines, `cornell-area-mis` 1,307→494 / 453 code lines, `fog-area-mis`
  1,672→615 / 561 code lines) with crisp human-readable section headers and every core math
  helper (`lambert_*`, `quad_light_*`, `hg_*`, `power_heuristic`, `ray_spawn`, `roulette`,
  `light_sample_direct`, `transport_trace`) clean and intact.
- Final polish pass also decoupled surface emission from `MaterialProperties` (unboxing
  `cornell-area` and `fog-area` `MaterialProperties` to `Spectrum` and running emitter/bounce
  breaks before `scene_material_properties`), folded constant uniform ambient media directly
  (`medium_sample_analytic_gray(..., random())`, `0.6` phase_g, direct `exp(-σ_t * dist)`),
  eliminated dead `s.eta_scale` when Russian roulette is disabled, and folded `SPECTRUM_ONE * L`
  to `L`.
- Measured Apple M5 speedups reached **1.17×** on `analytic-minimal` (within 3.6% of hand-written
  v2), **1.23×** on `cornell-area-mis`, and **2.22×** on `fog-area-mis`, with **828/828**
  shaders compiling & linking in WebGL2 ANGLE Metal and **0 NaN** across all 1024-spp checks.

---

## Phase 1 (Done) — Scene & Planner Semantics

- Split `plane` (`thin: true`, analytic-only) and `halfspace` (`sdf` + `analytic`, `marchBound: 'unbounded'`).
- Fixed `Analyzer.hasNullInterfaces` to inspect only object-referenced materials.
- Added first-class `emitter` material model (`capabilities.terminatesOnHit: true`, desugar target
  for hittable area lights, `material_terminates(mat)` early break before NEE & continuation).
- Added Planner containment regimes (`none` / `disjoint` / `nested`) in
  [containment.ts](../src/compiler/plan/containment.ts) eliminating `scene_region_at` from
  `scene_intersect` for `none` and `disjoint` scenes and restricting `scene_region_at` strictly
  to volume-claiming regions.

## Phase 2 (Done) — Hot-Path Geometry, Shading, RNG & NEE

- Added stateful `pcg32` sampler (`src/components/sampler/pcg32/pcg32.glsl`) as default while
  retaining `pcg4d` in `SAMPLERS`.
- Switched `ambient_frame` (`euclidean.glsl`) and `build_basis` (`math.glsl`) to Duff et al. 2017
  branchless ONBs.
- Moved `cos_i` and `interaction_surface_eval` before `shadow_transmittance` in `light.glsl` to
  cull back-face, zero-BSDF, and TIR shadow rays.
- Added hoisted `inv_dir`, axis-aligned plane fast path, `box_intersect_inv`, deferred hit
  shading, and blocker-first `primitive_intersect_any`.
- Deferred mesh smooth-normal & UV interpolation to the winning triangle, omitted unused
  `u_data_normals`/`u_data_uvs`, and pruned empty `scene_table_leaf` branches.

---

## Phase 3 (Done) — Volume & Spectral Specializations + Deferred Threshold Fix

### 3.0 Deferred Hit-Shading Threshold (from P1+P2 ablation)
- **Files:** `src/compiler/generate/features/intersection.ts`, `tests/compiler/phase2Optimizations.test.ts`
- **Change:** Only use the `best_idx` post-loop switch when `deferredObjs.length >= 4` (e.g.
  Cornell box). For 1–3 objects (e.g. `analytic-minimal`), keep direct hit-fill with
  axis-aligned planes + `box_intersect_inv` so tiny scenes pay zero extra register/branch cost.
  Also only hoist `vec3 inv_dir = 1.0 / ray.direction` when a `box` is present or ≥ 2
  axis-aligned planes exist (1 axis-aligned plane uses scalar `/ ray.direction.<axis>`).

### 3.1 Uniform-Ambient Media Shadow Collapse (`fog-area`, `haze`, `furnace-scatter`)
- **Files:** `src/compiler/plan/types.ts`, `src/compiler/plan/Planner.ts`,
  `src/compiler/generate/features/lighting.ts`, `src/compiler/generate/features/materials.ts`,
  `src/components/transport/shadow/ambient/ambient.glsl` (new static occupant, or generated in `lighting.ts`)
- **Planner decision (`program.media.uniformAmbientShadow: boolean`):**
  True iff `media.shadowWalker && intersection.containment === 'none' && !media.nullInterfaces && !media.deflecting && scenePlan.ambientMedium >= 0`.
  - When true:
    - `intersection.anyQuery = true` (shadow ray uses fast blocker-first `scene_intersect_any`
      instead of full `scene_intersect`!).
    - `intersection.sceneRegionAt` drops to `false` (no `scene_region_at` emitted at all for
      `fog-area + pt-mis`!).
    - `is_null_interface` is no longer needed (`wantsNullTable = media.nullInterfaces || (media.shadowWalker && !media.uniformAmbientShadow)`).
    - `lighting.ts` emits a 6-line `shadow_transmittance` calling `scene_intersect_any(shadow_ray, dist)`
      and `medium_transmittance(AMBIENT_MED_ID, shadow_ray, dist)` directly (one Beer–Lambert `exp`).
- **Edge cases:**
  - `dist <= 0.0` (e.g. medium scatter vertex within `SHADOW_BACKOFF` of the light) → returns
    `SPECTRUM_ONE` (exact same NaN/amplification guard as `media.glsl:43`).
  - Heterogeneous `ambientMedium` (expression σ): `medium_transmittance` routes to
    `medium_transmittance_ratio`, which works identically!

### 3.2 Grayscale Homogeneous Scalar Free-Flight (`fog-area`, `haze`, `furnace-scatter`, `fogcube`)
- **Files:** `src/components/transport/volume/analytic/analytic.glsl`,
  `src/compiler/generate/features/materials.ts`
- **Predicate (`isGrayscaleConstantMedium(med)`):**
  `sigma_a` and `sigma_s` are constant `Vec3`s (not expressions, not `{param}`), and
  `sigma_a[0] === sigma_a[1] && sigma_a[1] === sigma_a[2]` and
  `sigma_s[0] === sigma_s[1] && sigma_s[1] === sigma_s[2]` (and RGB mode, or uniform spectral
  coefficients — in spectral mode constant exact-grey lifts to uniform `Spectrum(v)` too!).
- **Change:**
  - Add `medium_sample_analytic_gray(float sigma_t, float albedo, Ray ray, float t_max, float xi)`
    in `analytic.glsl`:
    - `float t = sigma_t == 0.0 ? t_max : -log(1.0 - xi) / sigma_t;`
    - If `t < t_max`: `ms.scattered = true; ms.t = t; ms.weight = Spectrum(albedo);` (0 `exp()` calls!).
    - Else: `ms.scattered = false; ms.t = t_max; ms.weight = SPECTRUM_ONE;` (0 `exp()` calls!).
  - In `generateMediumSample`, route grayscale constant homogeneous scattering arms to
    `medium_sample_analytic_gray(sigma_t, albedo, ray, t_max, xi.y)` (same `xi.y` draw, exact
    mathematical identity — zero `spectrum_sample_channel`, zero `exp()`, zero `spectrum_average`).
  - In `generateMediumTransmittance`, for a grayscale constant medium emit
    `Spectrum(exp(-sigma_t_scalar * len))` (1 scalar `exp` instead of 3 or 4!).
  - **Check:** Verify `medium_survival` (interior RR) still returns `Spectrum(albedo)` cleanly.

### 3.3 Spectral Specializations (`spectral-*`, `spectral-dispersion-prism`)
- **Files:** `src/components/color/spectral/lookup.glsl`, `src/components/color/spectral/lookup.ts`,
  `src/compiler/generate/color.ts`, `src/compiler/generate/features/core.ts`,
  `src/compiler/generate/features/materials.ts`, `src/compiler/plan/Planner.ts`
- **3.3a CPU-precomputed Jakob–Hanika polynomials & exact-grey folding:**
  - Add `spectral_eval_poly(vec3 c, Wavelengths wl)` to `lookup.glsl` (evaluates
    `clamp(0.5 + 0.5 * p / sqrt(1.0 + p * p), 0.0, 1.0)` directly from `vec3 c` with **0 `texelFetch`es**).
  - At compile time in `emitSpectrum` (`src/compiler/generate/color.ts`), when `site.color === 'spectral'`
    and the value is a constant RGB `Vec3` (`[r, g, b]`):
    - **Reflectance:**
      - If exact grey (`r === g && g === b`): emit `Spectrum(${formatFloat(r)})` (0 fetches, 0 `sqrt`).
      - Else: compute `c = spectralCoefficients([r, g, b], atlas)` on CPU once at compile time
        and emit `spectral_eval_poly(${formatVec3(c)}, ${wl})` (**0 fetches instead of 16 per bounce**).
    - **Coefficient:**
      - If `scale === 0`: `SPECTRUM_ZERO`.
      - If exact grey: `Spectrum(${formatFloat(r)})`.
      - Else: precompute `scale = 2 * max(r,g,b)` and `c = spectralCoefficients(rgb/scale, atlas)`
        and emit `(${formatFloat(scale)} * spectral_eval_poly(${formatVec3(c)}, ${wl}))`.
    - **Emission:**
      - Same CPU-precomputed scale/poly (or grey scalar) × hoisted D65 `spectral_d65(wl)`.
  - **Drop `u_spectralCoefficients` texture when unused:** Track whether any spectral RGB lift in
    the program is dynamic (`{param}`, GLSL expression, per-instance attribute, or packed light
    table reading runtime RGB). When all RGB lifts are compile-time constants, omit
    `u_spectralCoefficients` from the shader's texture list (and `spectral_node`/`spectral_coefficients`
    become dead for Phase 4 tree-shaking).
- **3.3b Hoist per-ray `spectral_d65` / `curves[4]` & constant dispersive IOR:**
  - Since `wl.lambda` is fixed for the entire pixel ray (and `collapse_wavelengths` never changes
    `wl.lambda.x`), cache `vec4 d65` once when spectral emission uses D65 (or evaluate via a
    pixel-level `vec4 g_d65` initialized once right after `wavelengths_sample()` in `main()`,
    eliminating 8 `texelFetch`es per emission evaluation!).
  - Check Cauchy/Sellmeier dispersive `ior_of`: hero wavelength `wl.lambda.x` never changes along a
    path, so constant dispersive indices can evaluate cleanly without redundant lookups.
- **Verification Gate for Phase 3:**
  - All 828 shaders compile & link in WebGL2 ANGLE Metal.
  - Spectral witnesses (`spectral-direct`, `spectral-furnace`, `spectral-colored-furnace`,
    `spectral-dispersion-prism`, `spectral-eta`) match CPU/baseline values to < 0.1% (and CPU
    `spectralCoefficients` matches GPU `spectral_coefficients` bit-for-bit because `lookup.ts`
    uses the exact same float32 atlas and tie-breaking rule!).
  - Re-run `bench-phases.mjs` (plus a spectral benchmark case for `spectral-dispersion-prism`!)
    and record Phase 3 numbers in the table above.

---

## Phase 4 (Done) — GLSL AST Lowering Pass, Part 1 (`src/compiler/lower/`)

### Architecture
- **Location:** `src/compiler/lower/` — runs as a clean post-assembly pass on the assembled
  GLSL ES 3.00 fragment shader (between `ShaderBuilder.build()` and `CompilationResult`),
  behind a compiler option (`lower?: boolean`, default `true`, so tests can compare lowered vs
  unlowered output directly!).
- **Parser & Printer:** Evaluate a lightweight, zero-dependency or small GLSL ES 3.00 AST
  parser + pretty-printer (supporting `#version`, `#define`, `precision`, `uniform`, `in`/`out`,
  `struct`, function prototypes/definitions, expressions, control flow — everything our
  compiler emits; fail-safe: if any unparsed construct appears, leave the shader untouched and
  surface a diagnostic in tests).
  - Preprocessor directives (`#define`, `#version`) stay anchored at the top cleanly; `#define`
    constants (`SPECTRUM_ZERO`, `SPECTRUM_ONE`, `Point`, `Direction`, `Spectrum`, `Radiance`)
    are preserved or normalized cleanly for readability.

### Passes in Phase 4
1. **Call-Graph Reachability Tree-Shaking (from `main()`):**
   - Build symbol reference graph over top-level declarations (functions, prototypes, globals,
     structs, `const`s, uniforms).
   - Drop every unreachable function, forward declaration, `const`, and unused struct.
   - Removes wholesale-included unused helpers (`sphere_sdf`, `box_sdf`, `plane_intersect` when
     all planes are axis-aligned, `emitter_eval/sample/pdf`, `concentric_disk`, `schlick_fresnel`,
     `dielectric_fresnel`, `spectral_coefficients`, `mesh_inside_bvh`, `mesh_closest_bvh`, etc.)
     **without ever deleting them from `src/components/`**.
2. **Trivial Wrapper Inlining (Readability-Preserving!):**
   - Inline ONLY single-statement `return <expr>;` wrappers that add pure ABI indirection and
     no mathematical concept:
     - `color_lift_reflectance/coefficient/emission` in RGB mode (`return rgb;`),
     - Euclidean `ambient_dot` → `dot`, `ambient_geodesic` → `o + d * t`,
       `ambient_parallel_transport` → `v`, `ambient_direction_to` → `normalize(to - from)`,
     - Constant-returning guards (`material_has_nondelta_lobes` → `true`,
       `material_is_emissive` → `false`, `combiner_w_*` → `1.0`),
     - Single-arm passthrough dispatches (`interaction_surface_eval` → `lambert_eval`,
       `scene_intersect_any` → `primitive_intersect_any`, `spectrum_exp` → `exp`, etc.).
   - **Explicitly DO NOT inline** mathematically meaningful functions (`lambert_eval/sample/pdf`,
     `dielectric_sample`, `rough_dielectric_*`, `quad_light_sample/pdf`, `hg_sample/pdf`,
     `power_heuristic`, `ray_spawn`, `ambient_frame`, `build_basis`, `scene_intersect`,
     `transport_trace`) so the emitted shader reads like hand-written math!
3. **Constant Folding & Dead-Branch Pruning:**
   - Fold `if (true)`, `if (false)`, `x * 1.0`, `1.0 * x`, `x * 0.0`, `x + 0.0`,
     `!false`, `!true`, and unreachable statements after `return`/`break`/`continue`.
   - Eliminates `kernel_score_emitter_hit` completely when `material_is_emissive` folds to `false`
     (e.g. `analytic-minimal`) and removes `combiner_w == 1.0` multiplies!

### Verification Gate for Phase 4
- AST round-trip idempotence & round-trip compile test across all 828 shaders.
- Every single one of the 828 shaders compiles & links in WebGL2 ANGLE Metal.
- Lowered vs unlowered pixel-identical (within FP ulp) check on numeric witnesses.
- Re-run `bench-phases.mjs` and record Phase 4 line counts & GPU timings.

---

## Phase 5 (Done) — GLSL AST Lowering Pass, Part 2 (Struct & Parameter Narrowing)

This is where the big remaining GPU register-occupancy speedup on `analytic-minimal` (→ ~1.30×)
and `cornell-area-mis` (→ ~1.45×) comes from.

### Passes in Phase 5
1. **Dead Struct-Field Elimination:**
   - Analyze every field of `struct Hit`, `struct Frame`, `struct Ray`, `struct PathState`,
     `struct MaterialProperties`, `struct MediumProperties`, `struct LightSample`,
     `struct LightQuery`, `struct InteractionSample`, `struct MediumSample`, `struct Wavelengths`.
   - A field is **dead** if it is never read anywhere in the lowered shader (only written/copied).
   - Remove dead fields from struct definitions, constructor calls, and dead assignments:
     - RGB scenes: `wl` (`Wavelengths`), `camera_sample.pdf` vanish from `Ray`, `Hit`,
       `MaterialProperties`, `MediumProperties`, `LightSample`, and function parameters!
     - Non-UV scenes: `hit.uv` vanishes from `Hit`!
     - Non-instanced scenes: `hit.element` vanishes from `Hit`!
     - `containment === 'none'` non-emissive scenes (`analytic-minimal`): `hit.region_from` and
       `hit.region_to` vanish from `Hit`!
     - Euclidean scenes: `frame.p` vanishes from `Frame` (duplicate of `hit.p`), and for
       primitive-only scenes without smooth meshes, `hit.ng` equals `hit.frame.n` (eliminates
       3 redundant registers).
2. **Deferred Tangent Frame (Lazy ONB in Euclidean non-anisotropic scenes):**
   - Today `Hit` carries `Frame(t, b, n)` = 9–12 floats across `scene_intersect`,
     `kernel_score_emitter_hit`, `light_sample_direct`, and `kernel_sample_continuation`, even
     though ONLY `lambert_sample` / `ggx_sample` / `rough_dielectric_sample` read `t` and `b`!
   - When `Frame` is Euclidean and `t`/`b` are only read in the BSDF sampler, store only `vec3 n`
     in `Hit` (cutting `Hit` from ~26 registers down to ~8–10 registers!) and call
     `build_basis(n, t, b)` locally inside the sampler — matching our verified v2 North Star!
3. **Dead Parameter Elimination (and unused RNG draw elision):**
   - Remove function parameters that are never read in the function body (e.g. `Wavelengths wl`
     in RGB mode, `float uc` in `lambert_sample`, `vec2 uv` / `int element` / `vec3 p` in
     `scene_material_properties`, `int crossings_left` in `shadow_transmittance` when no nulls).
   - When an unused parameter's call-site argument is a pure expression (or an unused `random()`
     draw like `uc` in Lambert-only `kernel_sample_continuation`), drop the argument too (saving
     1 RNG call per bounce on Lambert scenes!).

### Verification Gate for Phase 5
- All 828 shaders compile & link cleanly in WebGL2 ANGLE Metal.
- Full numeric witness verification + `bench-phases.mjs` comparing **Baseline → P1+P2 → P3 → P4 → P5 → North Star v2 Target**!
- Goal: real compiler output matches (or beats!) our hand-written v2 North Star targets in both
  readability/line count and Apple M5 GPU speed.

---

## Phase 6 (Done) — North Star Parity: Hot-Path Tightening, Seam Collapse & Section Comments

Closes the remaining ~14–17% GPU speed gap and ~40% line-count gap between Phase 5 and our
hand-written North Star v2 targets without touching any component library capabilities.

### 6A. GPU Hot-Path Fixes (Directly from M5 Bisection vs. v2)
1. **Inline flat wall normals + single-backend `scene_intersect` merge (`intersection.ts`):**
   - In deferred `primitive_intersect` (4+ constant primitives), record `vec3 best_n` directly for
     constant-normal primitives (planes, halfspaces, axis-aligned quads) and branch on `best_idx`
     ONLY for non-constant-normal shapes (box, sphere, cylinder, SDF).
   - When primitives are the sole geometry backend (no meshes, batches, or scene table), merge
     `primitive_intersect` directly into `scene_intersect` and `primitive_intersect_any` into
     `scene_intersect_any` (eliminating wrapper indirection and double-init of `hit.t`/`found`).
2. **Eliminate redundant `normalize(n)` in lazy `ambient_frame` (`narrow.ts`):**
   - Pass 5A already guarantees `hit.n` is unit-length at every write site, so when `ambient_frame`
     only receives `hit.n` (or unit vectors), drop the redundant `normalize(n)` inside `ambient_frame`.
3. **Emitter-hit & bounce-budget fast path (`pt.ts`, `kernel.glsl`):**
   - In `walk()`, when there are no AOVs:
     - On non-emissive scenes (`!f.emissive`), check `if (bounce == N) break;` *before* calling
       `scene_material_properties(mat)`.
     - On `terminatesOnHit` scenes where `containment !== 'nested'`, `mat_emit == mat` whenever
       emissive, so omit the duplicate `if (mat_emit != mat) eprops = scene_material_properties(mat_emit, ...)`
       branch in `kernel_score_emitter_hit`, and evaluate shading `props` only for continuing hits
       (or once per hit without duplication).
4. **Fused shadow-ray distance + single-sided NEE `cos_i` cull (`light.glsl` / `passes.ts`):**
   - When `!twoSided`, `dot(wo, hit.n) >= 0` holds at every surface hit (§4.1), so NEE culls
     `cos_i = dot(ls.wi, hit.n) <= 0.0` before calling BSDF eval or shadow trace.
   - Fuse `shadow_ray.direction = normalize(light_p - shadow_ray.origin)` + `length(light_p - shadow_ray.origin)`
     into a single `vec3 sd = light_p - shadow_ray.origin; float sdist = length(sd); shadow_ray.direction = sd / sdist;`
     when opaque or uniform-ambient shadows inline into `light_sample_direct`.

### 6B. Redundant Plumbing Seam Collapse & 1-Field Struct Unboxing (`src/compiler/lower/`)
1. **`SPECTRUM_ZERO` / `SPECTRUM_ONE` algebraic folding (`passes.ts`):**
   - Fold `x * SPECTRUM_ZERO` / `SPECTRUM_ZERO * x` → `SPECTRUM_ZERO` (pure `x`).
   - Drop `lhs += SPECTRUM_ZERO;` statements (eliminates `kernel_score_miss` in closed rooms!).
   - Fold `SPECTRUM_ONE * x` / `x * SPECTRUM_ONE` → `x` when `typeOf(x)` is `Spectrum`/`Radiance`/`vec3`/`vec4`
     (collapses RGB `color_to_pixel(L)` to `return L;` → inlines to `L`!).
2. **Collapse single-purpose plumbing wrappers (`passes.ts`):**
   - Convert constructor-shaped multi-stmt builders like `make_ray(o, d)` (`Ray r; r.origin = o; r.direction = d; return r;`)
     to `return Ray(o, d);` so they inline cleanly to `Ray(o, d)`.
   - Inline tiny single-return / single-light / single-use plumbing wrappers:
     `pixel_sample`, `scene_intersect_any`, `material_terminates`, `material_is_emissive`,
     `emitter_emission`, `light_get_0` (single-light), `lighting_sample` (single-light),
     `lighting_pdf` (single-light), `light_of` (single-light), `environment_radiance` (when constant),
     and identity `material_of` (`region == i ? i` when every call passes `hit.region_owner >= 0`).
   - Inline thin single-call-site transport-walk seam wrappers (`path_state_init`, `kernel_record`,
     `kernel_score_miss`, `kernel_score_emitter_hit`, `kernel_sample_continuation`) directly into
     `transport_trace` while keeping every mathematical domain helper (`lambert_*`, `dielectric_*`,
     `ggx_*`, `quad_light_*`, `point_light_*`, `hg_*`, `power_heuristic`, `ray_spawn`, `roulette`,
     `ambient_frame`, `light_sample_direct`, `scene_intersect`, `scene_intersect_any`) readable.
3. **Unbox 1-field structs (`narrow.ts`):**
   - Whenever a struct `S` has exactly 1 remaining field `{ T f; }` (non-array, non-interface),
     replace `S` with `T`, `S(arg)` with `arg`, and `expr.f` with `expr`
     (`LightQuery` → `Point`, `MaterialProperties` → `Spectrum`, `MediumProperties` → `float`).
4. **Short human-readable section comments (`printer.ts`):**
   - Emit crisp banners (`// ── Uniforms & Constants ──`, `// ── Types ──`, `// ── RNG & Math ──`,
     `// ── Geometry ──`, `// ── Materials ──`, `// ── Media ──`, `// ── Direct Lighting ──`,
     `// ── Transport ──`, `// ── Main ──`) while keeping `BlockMapping` source maps contiguous.

### 6C. Final Polish & Complex-Scene Pass (Done)
1. **Type-aware `SPECTRUM_ONE * x` → `x` folding (`narrow.ts`):** eliminates `vec3 color = SPECTRUM_ONE * L;` in RGB `main()`.
2. **Gate `s.eta_scale` on Russian roulette (`flags.ts`, `pt.ts`, `materials.ts`):** skips dead `eta_scale` state & IOR-ratio updates on transmission scenes when Russian roulette is off (e.g. `spectral-dispersion-prism`); `materials.ts` honestly declares `requires.push('ior_of')` for transmissive BSDFs.
3. **Constant uniform ambient medium folding (`materials.ts`, `passes.ts`):** emits direct single-arm `medium_sample` / `medium_survival` / `medium_transmittance` / `scene_medium_properties` when `uniformAmbientOnly`, folds `random2().x/y` → `random()`, and merges `T x = <pure>; x = expr;` so `fog-area` calls `medium_sample_analytic_gray(..., random())` and `hg_sample(wo_med, 0.6, random2())` directly with zero medium-dispatch tables.
4. **Decouple emitter emission from `MaterialProperties` (`materials.ts`, `kernel.glsl`, `kernel.ts`, `pt.ts`):** `interaction_surface_emission(mat, wo, hit)` evaluates emission directly without building a shading `MaterialProperties` struct, allowing `MaterialProperties` on `cornell-area` and `fog-area` to unbox to `Spectrum` and running emitter scoring + termination + bounce-budget break *before* `scene_material_properties(mat)` (when no AOVs).
5. **Complex-scene audit fixes (`materials.ts`, `Planner.ts`, `lighting.ts`, `passes.ts`, `narrow.ts`, `printer.ts`):**
   - Constant spectral medium coefficients (homogeneous & GRIN) emit precomputed `spectral_eval_cell(...)` / exact-grey `Spectrum(v)` instead of runtime `color_lift_coefficient`, and `hoistLoopInvariantPureCalls` lifts loop-invariant `scene_medium_properties(med, ray.wl)` out of the GRIN ODE loop (`spectral-grin-mis`: 838 → 788 lines, 1 atlas fetch per ray instead of 100+).
   - `SPECTRUM_ZERO / x` folds to `SPECTRUM_ZERO`, dropping `ms.radiance += ...` in delta/ratio tracking and automatically pruning `MediumSample.radiance` on non-emissive heterogeneous media (`guides`: 841 → 814 lines).
   - Bounded media without null interfaces (`instance-glass-mesh`, `porcelain`, `sss-lab`, `marble`) collapse `shadow_transmittance` to a 6-line single-segment blocker-first `scene_intersect_any` form and omit `is_null_interface`.
   - `propagateConstantStructFields` eliminates always-`false` `LightQuery.two_sided` across opaque light-BVH scenes (`accel-triple`, `hundred-spheres`, `bazaar`).
   - Tightened `sectionForOrigin` so complex shaders emit strictly monotonic, non-repeating section banners top-to-bottom.

### 6D. Emitted Comments, Formatting & Modular Lowering Cleanup (Done)
- **Modularized `src/compiler/lower/`** ([README.md](../src/compiler/lower/README.md)):
  split monolithic `passes.ts` (1,945 L) and `narrow.ts` (2,338 L) into clean acyclic modules
  (`analysis.ts`, `fold.ts`, `inline.ts`, `frames.ts`, `structs.ts`, `comments.ts`, `printer.ts`)
  with unified `exprEquals` / `collectFnOutParams` helpers and zero behavior change.
- **Post-lowering human-style comments (`comments.ts`, `printer.ts`, `Generator.ts`):**
  emits a compact 2-line scene/strategy summary header, concise 1-line comments above key
  function families (naming scene materials/media/geometry), and numbered phase dividers inside
  `transport_trace` (`// 1. Intersect scene`, `// 2. Score emitter hit & check bounce budget`,
  `// 3. Direct lighting (NEE)`, `// 4. Sample BSDF & advance ray`).
- **Printer polish (`printer.ts`):** consistent spacing between functions/structs, aligned
  `if`/`else if` chains, and strictly monotonic non-repeating section banners across all
  **414 / 414** main shaders.

### Verification Gate for Phase 6
- `tsc --noEmit` clean + all unit tests + `phase6SeamCollapse.test.ts` + 47/47 snapshots.
- All **828/828** shaders compile & link cleanly in WebGL2 ANGLE Metal.
- 1024-spp numeric witnesses (`verify_numeric_phase2.mjs`) + `bench-phases.mjs` M5 GPU benchmark.
