# Surface shading for mathematical illustrations

**Measurement, pick one per hit.** A shader returns the RGB colour to put in the picture. The camera walk decides which surface is visible, the shader decides what to do there, and the strategy supplies implementations of the operations it calls.

Try [four Hopf fibres](../../../demos/illustrationScene.ts) in the scene lab at `/lab.html?scene=hopf-ink`. Keys 1–4 select ink, flat colour, oriented normals and path tracing. Key 5 selects the example below.

## Write a shader

For a two-tone drawing, put this in [duotone.glsl](../../../demos/duotone.glsl) next to your scene.

```glsl
vec3 duotone_shade(Hit hit, Direction view) {
    float facing = ambient_dot(view, hit.frame.n, hit.p);
    if (facing < 0.15) return vec3(0.03);
    vec3 pigment = surface_color(hit);
    return facing > 0.6 ? pigment : 0.5 * pigment;
}
```

The unit tangent `view` points back along the arriving ray. The shading normal `hit.frame.n` faces the arriving side. Use `hit.ng` for the geometric normal, which can differ on a smooth mesh. The full ambient point, surface coordinates and sub-element index are `hit.p`, `hit.uv` and `hit.element`. Use `hit.localP` for the local log vector and `ambient_log(hit.p)` for its world counterpart. See [surface coordinates](../../../docs/claude-surface-coordinates.md) for the instance frame requirement.

The key `duotone` determines the entry point `duotone_shade`. Pass the source as a string, either directly or through Vite's `?raw` import.

## Assemble a renderer

In the scene module, use the same camera with both strategies. Both helpers return plain serializable `RenderStrategy` objects. Here `app` is an existing App and `scene` is a SceneDescription.

```ts
import { oneShot, pathTrace } from './src/compiler/index.js';
import duotone from './duotone.glsl?raw';

const camera = { type: 'pinhole', fov: 0.8 };
await app.initialize({
    scene,
    strategies: [
        oneShot({ camera, shading: 'duotone', shaders: { duotone } }),
        pathTrace({ camera, maxBounces: 12, estimator: { directLighting: 'mis' } }),
    ],
});
app.start();
```

The `shaders` map belongs to this strategy. Two strategies can give the same name different meanings. The primary shader and a first-hit reflection can each use either a local source or a [library shader](index.ts). Only files reached from the primary shader enter the program. A selected local name that conflicts with a library definition is an error. Use a distinct name to keep both. To install a reusable shader for every strategy, import it in [index.ts](index.ts) and add its key to `SHADING_MODELS`.

The illustration evaluates one ray at the pixel centre and the lens centre. It writes the `illustration` picture directly with an identity display curve by default. There is no pixel jitter, lens blur, random stream or frame history. Repeating the render cannot smooth its edges. For path tracing the default is eight bounces, next-event estimation, roulette starting at depth three, running averages and a Reinhard display curve. Its main picture is `radiance`.

## Request operations by calling them

The [ink shader](ink/ink.glsl) uses all three operations. For example, it asks for a reflected colour only near the silhouette. Try changing the shader while keeping the strategy fixed.

| Call | Binding | Result |
|---|---|---|
| `surface_color(hit)` | `surfaceColor: 'albedo'` by default | The same clamped colour as the albedo guide, including checker patterns, formulas and instance attributes. A pure emitter has zero albedo. |
| `shadow_probe(hit)` | `probes.shadow: { type: 'hard', light: 0 }` | True for a light below the geometric surface or an opaque blocker on the shortest segment to the indexed point light. Glass blocks these rays. This deterministic probe uses only the position. In S³ choose a non-antipodal target. |
| `reflection_probe(hit, view)` | `probes.reflection: { type: 'firstHit', shading: 'flat' }` | A single mirror ray. The selected shader runs at the first surface, including glass. A miss returns the background. The second shader may ask for a shadow. |
| `reflection_probe(hit, view)` | `probes.reflection: { type: 'environment' }` | The scene sky in the mirror direction, with no second intersection. |

A glass policy applies to the camera ray. Without it, the shader sees the first surface, including glass.

```ts
const drawing = oneShot({
    camera, shading: 'ink', background: [1, 1, 1],
    probes: {
        shadow: { type: 'hard', light: 0 },
        reflection: { type: 'firstHit', shading: 'flat' },
    },
    interfaces: {
        dielectric: { type: 'refract', totalInternalReflection: 'reflect', maxCrossings: 8 },
    },
});
```

The walk treats transmissive materials as smooth, clear boundaries. It reads the indices of the regions on both sides, follows Snell refraction whenever possible and reflects at total internal reflection. Each event consumes one crossing. At the limit the ray can still shade an opaque surface. A further glass hit returns the background, as does a miss. This convention omits Fresnel splitting, tint and roughness.

In every [ambient space](../ambient/README.md), `view` lives at `hit.p` and points back along the arriving geodesic. Use `ambient_dot(view, hit.frame.n, hit.p)` for facing, `ambient_distance(p, q)` for lengths and `ambient_direction_to(p, q)` for the short direction.

For length, spreading and tangent together use [`Aim a = ambient_aim(p, q)`](../ambient/README.md#aiming-between-two-points). Evaluate the tangent at q with `ambient_ray_tangent(a.direction, p, q)`. S³ also provides `ambient_other_aim(a)`. The planner rejects that operation in spaces with only one connection. For volume transport use the path tracer.

## Inspect the compiler's decisions

```ts
import { explainShading } from './src/compiler/index.js';

console.table(explainShading(drawing.measurement.illustration!));
// flat   flat_shade   surface_color
// ink    ink_shade    surface_color, shadow_probe, reflection_probe
```

The [planner](../../compiler/plan/illustration.ts) parses the GLSL and follows calls starting at the entry point. A call inside a branch counts even if few pixels will take it. Comments and uncalled functions do not count. Removing the shadow call removes the need for a point light and an any-hit query. Removing the reflection call removes the second shader. An unused probe binding costs no shader code.

Each file contains functions only. Give local helpers the same prefix as the entry point, define helpers before callers, and use unique names. The supported vocabulary includes the compiler's pure GLSL built-ins, ambient geometry functions and the operations above. The planner diagnoses missing bindings, invalid entry signatures, wrong operation arity, unknown calls and recursive chains. GLSL compilation checks expression types. Macros, global declarations and overloaded helpers are outside this contract.

Run `npm run dump:shaders -- hopf-ink` to read the emitted programs. Run `npm run witness -- illustration-rays` for the [six geometric checks](../../../tests/witnesses/scenes/illustration.ts).
