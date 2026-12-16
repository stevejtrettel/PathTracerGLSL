# PathTracerGLSL

A WebGL2 unidirectional path tracer that compiles a scene and a rendering strategy into specialized GLSL ES 3.00. Keep the mathematics in reusable [components](src/components/README.md) and inspect the shader that actually runs.

## How specialization works

1. [Analyze and validate](src/compiler/Compiler.ts) the scene and each requested strategy. A strategy specifies the measurement, estimator and view.
2. [Plan](src/compiler/plan/Planner.ts) the rendering algorithms for each strategy and the shared data layout for the scene. For example, [containment analysis](src/compiler/plan/containment.ts) determines when a ray needs a general region query.
3. [Generate](src/compiler/generate/ShaderBuilder.ts) the renderer from component GLSL and scene-specific code. The [lowering passes](src/compiler/lower/README.md) then inline wrappers, remove unreachable functions and narrow structs and parameters. Source maps retain the origin of the emitted code.

In a path tracer, a pinhole camera uses pixel jitter but no lens sample. With the ideal RGB sensor, the traced radiance is already the film colour. Switch the same scene to spectral rendering and the camera and film conversion share a wavelength sample. See the [executable comparison](tests/components/colorContract.test.ts).

For a deterministic illustration the compiler follows calls in the [shading GLSL](src/components/shading/README.md). A normal plot needs only geometry. Ink adds albedo, hard shadows and a reflected colour. Both use the same intersection code as the path tracer.

You can keep a library of materials in a scene. The compiler checks every definition and preserves its ID. It selects [which operations to generate](docs/compiler-review.md#priority-2--specialize-the-reachable-scene-implemented) from the objects, instance prototypes and ambient medium. For example, a GGX material used only as ambient fog contributes its medium without adding a glossy surface or a roughness slider.

Each renderer exposes controls for the operations it uses. Readers of a shared parameter path must agree on type and default. The first active declaration supplies the UI hints. A scattering slider remains adjustable even if its initial value is zero.

The [resource pass](docs/compiler-review.md#resource-reachability) follows the final GLSL back to the data it needs. A roughness slider can drive a CPU calculation of α = max(0.001, roughness²) and send just α to the GPU. A spectral renderer can use the observer curves without loading the 12 MiB RGB coefficient atlas. When you compile several strategies together, their shared textures cover the union of their inputs.

The Euclidean renderer includes surface and volume transport, heterogeneous media via delta tracking, spectral dispersion, next-event estimation and multiple importance sampling. [Hyperbolic space](src/components/ambient/README.md) supports intrinsic pinhole views of geodesic spheres, exact intersections, signed distance marching, one-shot illustration and surface path tracing. The [numeric witnesses](tests/witnesses/README.md) check rendered values against analytic predictions and compare strategies.

See [docs/README.md](docs/README.md) for the documentation map and [CLAUDE.md](CLAUDE.md) for agent onboarding.

## Quick Start

```bash
npm install
npm run dev      # Dev server on port 3000 — the scene-suite gallery
npm run witness  # Numeric GPU test suite, headless (minutes; scene filters: npm run witness -- furnace eta)
npx vitest run   # Structure tests + glslang static compile of every registry pair
npm run build    # Production build
```

Open [four Hopf fibres](http://localhost:3000/lab.html?scene=hopf-ink) and press 1–4 for ink, flat colour, oriented normals and path tracing. Press **5** for a [six-line shader](demos/duotone.glsl) supplied directly by [the scene module](demos/illustrationScene.ts). See [how to write your own shader](src/components/shading/README.md).

Positions use [exponential coordinates](src/components/ambient/README.md#scene-coordinates) in all three spaces. Change only `ambientSpace.type` to compare a scene using shared features. For older H³ scenes, convert raw hyperboloid positions with `fromHyperboloid`.

[Compare the Cornell box side by side](http://localhost:3000/compare.html). The [shared room](demos/cornellComparison.ts) uses the same five planes, sphere centres, lamp, materials and camera in H³, E³ and S³. Move the eye or change the field of view across all three panels. Each heading opens an individual lab. Run `npm run dump:shaders -- cornell-` to inspect the generated programs.

Try the [disk light comparison](http://localhost:3000/compare.html?scene=disk) in H³, E³ and S³. The ceiling disks have identical intrinsic radius and radiance. Switch between MIS, NEE and BSDF to compare how the estimates converge. See how [H³ samples area](src/components/ambient/README.md#hyperbolic-disk-lights) and [S³ samples directions](src/components/ambient/README.md#spherical-disk-lights).

In the [amber glass comparison](http://localhost:3000/compare.html?scene=tinted) the same disk-lit room gains one material property, `glass.medium.sigma_a`. Transmission falls exponentially with distance traveled inside the right sphere. See the [numerical checks](tests/witnesses/README.md#absorption-in-three-geometries).

Compare the [disk in fog](http://localhost:3000/compare.html?scene=fog) with the [soft beam in fog](http://localhost:3000/compare.html?scene=beam). Only the lamp changes between the rooms. Across each row only the ambient space changes.

The [point light](http://localhost:3000/compare.html?scene=point) casts hard shadows in the amber room. The [spotlight](http://localhost:3000/compare.html?scene=spot) lights a cone of fog. In each row the camera, room and lamp stay fixed across H³, E³ and S³. See [how the sampler chooses one path](src/components/lights/README.md#point-and-spot-sources).

Compare two painted spheres in [E³](http://localhost:3000/lab.html?scene=e3-balls), [H³](http://localhost:3000/lab.html?scene=h3-balls) and [S³](http://localhost:3000/lab.html?scene=s3-balls). [One scene](demos/texturedPairScene.ts) fixes the camera, intrinsic distances, radii, UV patterns and lamp. Compare the apparent size of the farther checkered sphere. Run `npm run dump:shaders -- 3-balls` to regenerate all three shaders.

In S³, the [mirror experiment](http://localhost:3000/lab.html?scene=s3-return) adds repeated reflections of twelve lamps in one mirror. The [room of great spheres](http://localhost:3000/lab.html?scene=s3-room) uses six great 2-spheres as walls. Compare BSDF sampling (**1**), MIS (**4**) and direct lamp sampling (**5**) in the room. See [the scenes](demos/sphericalScene.ts) and [coordinate conventions](src/components/ambient/README.md#spherical-coordinates-and-rays).

Open the [hyperbolic Cornell box](http://localhost:3000/lab.html?scene=h3-cornell) to compare **1** MIS, **2** direct lamp sampling, **3** BSDF-only paths and **4** local normals. The [scene](demos/hyperbolicCornellScene.ts) places silver and glass spheres tangent to a geodesic floor.

Open [seven triangles at a vertex](http://localhost:3000/lab.html?scene=h3-seven) for an intrinsic view of a {3,7} tessellation in H³. Press **1** for ink, **2** for path tracing and **3** for local normals. The [scene](demos/hyperbolicScene.ts) constructs the two rings with Lorentz boosts. A [one-sphere example](src/components/ambient/README.md#start-with-one-sphere) shows how to convert Poincaré data and assemble both renderers.

```ts
import { oneShot, pathTrace } from './src/compiler/index.js';
import duotone from './demos/duotone.glsl?raw';

const camera = { type: 'pinhole', fov: 0.8 };
const strategies = [
    oneShot({ camera, shading: 'duotone', shaders: { duotone } }),
    pathTrace({ camera }),
];
```

## Architecture

```
┌──────────────────────────────────────────────────────┐
│                      APP LAYER                        │
│  App (thin facade)                                    │
│  ├── RendererManager     — compilation & switching    │
│  ├── ProductionOrchestrator — production lifecycle    │
│  ├── RenderCoordinator   — render loop & modes        │
│  ├── ParameterStore      — centralized state          │
│  ├── EventBus + events.ts — typed pub/sub             │
│  └── Extensions          — modular UI & controls      │
└──────────────────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────┐
│                    ENGINE LAYER                        │
│  Engine, ResourceManager, RenderExecutor,             │
│  ParameterManager, GPUProfiler, TextureRegistry       │
└──────────────────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────┐
│                   COMPILER LAYER                      │
│  Compiler: Analyze → Validate → Plan → Generate       │
│  SceneDescription + RenderStrategy → CompiledRenderer │
└──────────────────────────────────────────────────────┘
                         │
                         ▼
┌──────────────────────────────────────────────────────┐
│                 COMPONENTS LAYER (leaf)               │
│  src/components/ — the swappable research library:    │
│  materials, lights, phase, geometry, transport, env,  │
│  sampler, camera, film — GLSL occupants + registries  │
└──────────────────────────────────────────────────────┘
```

`App` coordinates renderer selection, interactive rendering and production jobs through internal managers. The engine is completely decoupled from scenes and rendering algorithms — it only executes `CompiledRenderer` objects, self-contained specifications of shaders, framebuffers, render passes, and uniform bindings.

## Example

```typescript
import { App } from './src/app/index.js';
import { cornellBox, cornellStrategy } from './tests/witnesses/scenes/cornellBox.js';
import { OrbitControls, StatsPanel, AppShortcutsExtension } from './src/app/extensions/index.js';

const app = App.create(document.body, { layout: 'fullscreen' });

await app.initialize({
    scene: cornellBox,               // full SceneDescription: objects, materials, lights, ambientSpace
    strategies: [cornellStrategy],   // full RenderStrategy: transport, camera, accumulation, display
    initialParameters: {
        'camera.position': [0, 1, 4],
        'camera.target': [0, 1, 0],
    },
});

app.use(new OrbitControls());
app.use(new StatsPanel());
app.use(new AppShortcutsExtension());
app.start();
```

(This is the pattern [pages/scene-lab.ts](pages/scene-lab.ts) uses for every suite entry; the fixture imported here lives in [tests/witnesses/scenes/cornellBox.ts](tests/witnesses/scenes/cornellBox.ts).)

## Keyboard Controls

| Key | Action |
|-----|--------|
| 1–9 | Switch between renderers |
| r | Reset accumulation |
| Space | Toggle rendering |
| Tab | Toggle parameter panel |
| i | Toggle stats |
| x / Shift+X | Export PNG / HDR |

## Features

- **Multiple Strategies** — Switch instantly between debug, direct lighting, and full path tracing
- **Progressive Rendering** — Interactive mode with live preview, production mode for high-quality output
- **Live Parameters** — Real-time controls with automatic accumulation reset
- **MRT / AOVs** — Multiple render targets for albedo, normals, depth output
- **Tiled Rendering** — Render high-resolution images in tiles
- **Extensions** — Modular features via clean plugin interface
- **Session Management** — Save/restore complete render state
- **GPU Profiling** — Per-pass timing

## Documentation

| File | Description |
|------|-------------|
| [CLAUDE.md](CLAUDE.md) | Agent onboarding — current state, conventions, gotchas, doc map |
| [docs/README.md](docs/README.md) | Full documentation index |
| [docs/fable-compiler-contracts.md](docs/fable-compiler-contracts.md) | GLSL contracts governing all compiler work (+ migration roadmap) |
| [docs/compiler-engine-contract.md](docs/compiler-engine-contract.md) | Locked compiler-engine contract |
| [Hand-written GLSL targets](reference/north-star/README.md) | Compare the generated path tracer with three scene-specific shaders in WebGL2 |
| [tests/witnesses/README.md](tests/witnesses/README.md) | The GPU witness system — gate policy, adding a witness |

## Tech Stack

- WebGL2 / GLSL 300 es
- TypeScript (strict)
- Vite
- No frameworks — pure WebGL2, no three.js
