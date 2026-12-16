// demos/showcase/algebraicMarbleScene.ts — Algebraic Surface in a Crystal Marble (HDRI).
//
// A crystal-clear SCHOTT N-BK7 glass marble resting on honed dark basalt, enclosing a
// sculpted Goursat/Tangle quartic algebraic surface (`x⁴+y⁴+z⁴ - 5(x²+y²+z²) + 11.8 = 0`)
// cast in satin-brushed warm gold. Lit by a realistic outdoor HDRI environment
// (octahedral importance-sampled) with shallow thin-lens depth of field.

import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';
import { N_BK7 } from '../../src/authoring/opticalGlass.js';

const defineSDF = sdfModule(import.meta.hot);

/** Smooth Goursat quartic algebraic surface (`x⁴ + y⁴ + z⁴ - 5|p|² + c = 0`), scaled into
 *  a sphere of radius `radius` so it floats cleanly inside the glass marble.
 *  Uses the exact value/|∇f| distance estimate with conservative scale factor and hard
 *  sphere clipping so the declared sphere bound is exact by construction. */
export const goursatCore = defineSDF({
    name: 'goursatCore',
    params: [
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'shape', kind: 'scalar', shape: 'number', required: false, default: 11.8 },
    ],
    glsl: `
float goursatCore_sdf(vec3 p, GoursatCore g) {
    // Max radius of x^4+y^4+z^4 - 5|q|^2 + 11.8 = 0 is ~3.31 at the 8 corners;
    // scaling by 3.55/radius keeps all 8 rounded lobes strictly inside |p| < g.radius.
    float s = 3.55 / g.radius;
    vec3 q = p * s;
    vec3 q2 = q * q;
    float f = dot(q2, q2) - 5.0 * dot(q, q) + g.shape;
    float grad = length(4.0 * q2 * q - 10.0 * q);
    // 2nd-order curvature-safe envelope: Hessian norm <= 12*3.55^2 = 151.2 on |q| <= 3.55.
    float H = 160.0;
    float d = ((sqrt(grad * grad + 2.0 * H * abs(f)) - grad) / H) * sign(f);
    return max(d / s, length(p) - g.radius);
}
`,
    field: (p, v) => {
        const rad = v.radius as number;
        const c = v.shape as number;
        const s = 3.55 / rad;
        const qx = p[0] * s, qy = p[1] * s, qz = p[2] * s;
        const qx2 = qx * qx, qy2 = qy * qy, qz2 = qz * qz;
        const f = qx2 * qx2 + qy2 * qy2 + qz2 * qz2 - 5 * (qx2 + qy2 + qz2) + c;
        const gx = 4 * qx2 * qx - 10 * qx;
        const gy = 4 * qy2 * qy - 10 * qy;
        const gz = 4 * qz2 * qz - 10 * qz;
        const grad = Math.hypot(gx, gy, gz);
        const H = 160.0;
        const d = ((Math.sqrt(grad * grad + 2 * H * Math.abs(f)) - grad) / H) * Math.sign(f);
        return Math.max(d / s, Math.hypot(p[0], p[1], p[2]) - rad);
    },
    marchBound: { type: 'sphere', values: (v) => ({ radius: (v.radius as number) + 0.02 }) },
    refine: 4,
    stepBudget: 256,
});

// Realistic honed dark-basalt stone surface: multi-octave rotated domain-warped mottling
// + fine mineral grain + rare hairline pale calcite veins (no periodic sine striping).
const SLATE_ALBEDO_GLSL = `mix(
    mix(
        vec3(0.046, 0.050, 0.058),
        vec3(0.105, 0.110, 0.120),
        clamp(
            0.48
            + 0.22 * sin(dot(p.xz, vec2(1.61, 1.27)) + 0.85 * sin(dot(p.xz, vec2(-1.43, 1.97))))
            + 0.15 * sin(dot(p.xz, vec2(-3.67, 2.53)) + 0.65 * cos(dot(p.xz, vec2(4.21, 3.11))))
            + 0.09 * sin(dot(p.xz, vec2(8.9, -6.1)) + 0.55 * sin(dot(p.xz, vec2(6.7, 9.7))))
            + 0.06 * sin(dot(p.xz, vec2(-18.7, -14.3)) + 0.45 * cos(dot(p.xz, vec2(20.9, -16.7))))
            + 0.04 * (fract(sin(dot(floor(p.xz * 42.0), vec2(127.1, 311.7))) * 43758.5453) - 0.5),
            0.0, 1.0
        )
    ),
    vec3(0.22, 0.225, 0.235),
    0.22 * pow(
        max(0.0, 1.0 - abs(sin(
            dot(p.xz, vec2(1.37, -0.89))
            + 0.60 * sin(dot(p.xz, vec2(2.1, 1.75)))
            + 0.26 * sin(dot(p.xz, vec2(-5.1, 3.9)))
        ))),
        24.0
    )
)`;

const MARBLE_R = 0.88;

export const algebraicMarbleScene: SceneDescription = {
    id: 'algebraic-marble',
    name: 'Algebraic Surface in Crystal Marble (HDRI)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Honed dark basalt stone surface.
        {
            type: 'plane',
            name: 'stone_table',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'slate',
        },
        // Outer crystal marble (SCHOTT N-BK7 optical glass; nested containment encloses the core).
        {
            type: 'sphere',
            name: 'crystal_marble',
            parameters: { center: [0, MARBLE_R, 0], radius: MARBLE_R },
            material: 'crystal',
        },
        // Suspended Goursat quartic algebraic surface inside the glass sphere.
        {
            type: goursatCore,
            name: 'goursat_surface',
            parameters: { radius: 0.64, shape: 11.8 },
            material: 'satin_gold',
            transform: {
                position: [0, MARBLE_R, 0],
                rotation: { axis: [0.42, 0.84, 0.34], angle: 0.58 },
            },
        },
    ],
    materials: {
        slate: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: SLATE_ALBEDO_GLSL },
        },
        // Clear SCHOTT N-BK7 glass with ultra-faint cool optical tint over path length.
        crystal: {
            model: 'dielectric',
            ior: N_BK7,
            medium: { sigma_a: [0.025, 0.012, 0.015] },
        },
        // Warm satin-brushed gold sculpture inside the glass so it catches refracted sky & sun.
        satin_gold: {
            model: 'ggx',
            f0: [0.97, 0.75, 0.34],
            roughness: 0.14,
        },
    },
    lights: [],
    // Golden-hour outdoor HDRI: gives realistic crisp glass highlights, warm sunlit reflections,
    // and natural sky-colored refractions around the algebraic cage.
    environment: {
        type: 'image',
        url: '/hdri/autumn_field_1k.hdr',
        intensity: 1.15,
        rotation: 2.3,
        sampleAsLight: true,
    },
};

function makeStrategy(color: 'spectral' | 'rgb'): RenderStrategy {
    return {
        id: color,
        measurement: {
            color,
            camera: {
                type: 'thinlens',
                fov: 34 * Math.PI / 180,
                aperture: 0.032,
                focusDistance: 3.65,
                position: [1.55, 1.65, 3.28],
                target: [0, MARBLE_R - 0.05, 0],
            },
            maxBounces: 12,
        },
        estimator: {
            directLighting: 'mis',
            ...(color === 'spectral' ? { wavelengths: 'visible' as const } : {}),
            russianRoulette: { startDepth: 5 },
            accumulation: { type: 'average' },
        },
        view: { tonemap: { type: 'agx', exposure: 1.05 } },
    };
}

/** Key 1: Spectral (N-BK7 dispersion + HDRI). Key 2: Fast RGB preview. */
export const algebraicMarbleStrategies: RenderStrategy[] = [makeStrategy('spectral'), makeStrategy('rgb')];
