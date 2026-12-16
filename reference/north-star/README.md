# Hand-written GLSL targets

These three fragment shaders give us something concrete to read next to the compiler's output. They were written afresh for the current witnesses in December 2026. The [earlier compiler study](../../docs/optimal-glsl-compiler-plan.md) records measurements for v2. Its standalone sources were unavailable, so treat the numbers here as a new series.

The targets live outside the compiler. [index.ts](index.ts) joins the files in a fixed order. Every shader starts with [common.glsl](common.glsl) and ends with [film.glsl](film.glsl). In between are the following scene-specific parts.

| Witness | Strategy | GLSL | What to inspect |
| --- | --- | --- | --- |
| `analytic-minimal` | `pathtracer` | [Plane and sphere](analytic-minimal.glsl) | A point source, diffuse continuation and an environment miss |
| `cornell-area` | `pt-mis` | [Room](room.glsl) and [surface walk](cornell-area.glsl) | Area sampling, one-sided emission and power-heuristic MIS |
| `fog-area` | `pt-mis` | [Room](room.glsl) and [medium walk](fog-area.glsl) | Free flight, Henyey–Greenstein scattering and interior roulette |

## Compare a change

With the project dependencies and Playwright Chromium installed, run the first command before editing the compiler. Use a new directory for each baseline you want to keep.

```sh
npm run north-star -- --dump .digest/before
npm run north-star -- --baseline .digest/before --dump .digest/after --spp 1024
npm run north-star -- --hardware --baseline .digest/before --spp 1024
npm run north-star -- --bench --baseline .digest/before --spp 128
```

Each dump contains complete `<scene>.compiled.frag` and `<scene>.target.frag` files. A baseline reads only the saved compiler fragments. The current witness supplies the same vertex shader, parameter values, image size and uniform bindings to all variants. Use the comparison for changes that preserve that interface. If a witness changes, review its target and make a new baseline.

[The runner](../../scripts/north-star.ts) checks linear RGB in floating-point framebuffers, before display conversion. It uses the same camera, PCG seed, draw order, bounce budget, roulette probabilities and running average. The default is 96 × 72 at 16 samples per pixel on SwiftShader. `--hardware` requests GPU acceleration and selects Metal on macOS. Check the renderer reported by Chromium.

- The runner rejects shader or draw errors, non-finite values and a black result. It reports the number of unequal RGB components, the maximum absolute error and the ratio of the error norm to the compiled image norm.
- Against the hand-written target the relative error limit is 0.001. For a saved baseline every RGB component must agree exactly. These checks cover fixed paths and parameters. Keep the independent [statistical witnesses](../../tests/witnesses/README.md) for estimator changes.
- `--bench` requests hardware and uses 640 × 480 at 32 samples per pixel by default. After the image check it times six trials per shader, balancing the order across trials. A one-pixel readback waits for each batch. Timings include submission and synchronization. Read the individual trials alongside the median.

## First comparison on Apple M5

The baseline is the compiler immediately before the region lookup and emission changes. Line counts include comments and blank lines, with trailing whitespace removed. The last three columns give median milliseconds per sample at 640 × 480 and 128 samples per pixel on WebGL2 through ANGLE Metal.

| Scene | Lines before | Lines after | Target lines | Before (ms) | After (ms) | Target (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Analytic | 350 | 345 | 176 | 0.106 | 0.103 | 0.097 |
| Cornell | 532 | 527 | 277 | 1.000 | 0.988 | 0.780 |
| Fog | 657 | 652 | 320 | 2.395 | 2.210 | 1.799 |

All three sets of before and after timings overlap. A single six-trial run gives no reliable estimate of the speedup. At 96 × 72 and 1,024 samples per pixel, the compiler matched its saved baseline exactly on both Metal and SwiftShader. The targets matched exactly on SwiftShader. On Metal their relative errors were 3.06 × 10⁻⁸, 1.10 × 10⁻⁸ and 7.68 × 10⁻⁸ respectively.

## What the compiler can prove

[Region lookup](../../src/compiler/plan/regionMaterials.ts) is a finite function from the planned owners and exterior region −1 to material IDs. Objects, meshes, instance batches and generated light regions share this domain. The packed table and the baked form read the same assignment.

- In the analytic scene the map fixes −1, 0 and 1. The existing identity inliner can therefore replace `material_of(hit.region_owner)` with `hit.region_owner`. Reordering the materials or assigning the ambient medium can invalidate this proof.
- In both rooms five rows share white. Two bounds comparisons preserve the exterior fallback. The compiler uses white as the default for the remaining rows because it saves comparisons. In fog the exterior still resolves to material 4.
- [Emission](../../src/compiler/generate/features/materials.ts) depends on the destination region. When a single emitting material belongs to exactly one baked region, the membership test becomes `hit.region_to == 8` in these rooms. The boundary owner still determines whether the path ends. This distinction keeps the back of the lamp dark.
- The [path tracer](../../src/components/transport/integrators/pt/pt.ts) declares the medium light query for scattering and for the exit of a gradient-index ray. Its explicit requirements drive both the definition and its public declaration.

## Where the geometry proof stops

The lamp is inset in a convex room. A segment connecting two interior points stays inside, so only the box and ball can block it. But rendering starts the shadow ray at a computed point that can fall outside the room.

In a temporary copy of each compiled room shader, skipping all six planes in `primitive_intersect_any` changed 12 RGB components in Cornell and 6 in fog at 640 × 480 and 128 samples per pixel on Metal. Skipping the lamp alone changed zero. The differences came from the side walls. An explicit check for an exterior shadow origin restored exact agreement in that experiment.

The hand-written [room](room.glsl) now tests the actual origin against the room bounds. The compiler retains the general intersection tests. A reusable shortcut would require establishing the endpoint conditions for each shadow query, including medium events, offsets and any driven geometry.
