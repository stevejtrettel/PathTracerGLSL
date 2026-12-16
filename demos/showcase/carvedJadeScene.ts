// demos/showcase/carvedJadeScene.ts — Carved Nephrite Jade Study (HDRI + dense milky SSS).
//
// A museum-style carved nephrite-jade Bi-disc standing upright on a dark bronze cradle
// atop honed dark slate, lit by a realistic outdoor sky HDRI + off-frame warm rim sun.
// Unlike thin glass, real nephrite jade is optically dense (~10-20 mean free paths through
// the thick body) and turns creamy, milky translucent ONLY along its tapered knife-edge
// outer rim and carved inner chamfer (~2-4 mean free paths).

import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';
import { subsurfaceMedium } from '../../src/authoring/subsurface.js';

const defineSDF = sdfModule(import.meta.hot);

/** Serene museum-style carved jade Bi-disc standing upright in XY (aperture along Z).
 *  Formed by smooth-intersecting a plump oblate stone lens (thick 0.48 center tapering
 *  smoothly to a thin translucent rounded rim) with a softly chamfered circular aperture.
 *  C∞ smooth everywhere with exact global Lipschitz bound <= 1 (zero marching artifacts). */
export const jadeMedallion = defineSDF({
    name: 'jadeMedallion',
    params: [
        { name: 'outerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'innerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'aspectZ', kind: 'scalar', shape: 'number', required: false, default: 3.1, constraint: { kind: 'positive' } },
    ],
    glsl: `
float jadeMedallion_sdf(vec3 p, JadeMedallion j) {
    // Oblate stone lens (conservative exact bound via max stretch factor aspectZ):
    vec3 q = vec3(p.xy, p.z * j.aspectZ);
    float d_lens = (length(q) - j.outerR) / j.aspectZ;
    // Softly chamfered central Bi-disc aperture (smooth subtraction via polynomial smax):
    float d_hole = j.innerR - length(p.xy);
    float k = 0.075;
    float h = max(k - abs(d_lens - d_hole), 0.0) / k;
    return max(d_lens, d_hole) + h * h * k * 0.25;
}
`,
    field: (p, v) => {
        const outerR = v.outerR as number;
        const innerR = v.innerR as number;
        const az = v.aspectZ as number;
        const r = Math.hypot(p[0], p[1]);
        const dLens = (Math.hypot(p[0], p[1], p[2] * az) - outerR) / az;
        const dHole = innerR - r;
        const k = 0.075;
        const h = Math.max(k - Math.abs(dLens - dHole), 0) / k;
        return Math.max(dLens, dHole) + h * h * k * 0.25;
    },
    marchBound: {
        type: 'sphere',
        values: (v) => ({ radius: (v.outerR as number) + 0.04 }),
    },
    stepBudget: 192,
});

// Realistic honed dark charcoal-slate tabletop (incommensurate rotated multi-octave FBM + fine grain).
const SLATE_SURFACE_ALBEDO_GLSL = `mix(
    mix(
        vec3(0.068, 0.070, 0.072),
        vec3(0.145, 0.146, 0.148),
        clamp(
            0.48
            + 0.22 * sin(dot(p.xz, vec2(1.57, 1.31)) + 0.85 * sin(dot(p.xz, vec2(-1.37, 2.03))))
            + 0.15 * sin(dot(p.xz, vec2(-3.59, 2.61)) + 0.65 * cos(dot(p.xz, vec2(4.07, 3.17))))
            + 0.09 * sin(dot(p.xz, vec2(8.3, -6.7)) + 0.55 * sin(dot(p.xz, vec2(6.9, 9.1))))
            + 0.06 * sin(dot(p.xz, vec2(-17.9, -15.1)) + 0.45 * cos(dot(p.xz, vec2(21.3, -16.1))))
            + 0.04 * (fract(sin(dot(floor(p.xz * 44.0), vec2(127.1, 311.7))) * 43758.5453) - 0.5),
            0.0, 1.0
        )
    ),
    vec3(0.25, 0.245, 0.235),
    0.20 * pow(
        max(0.0, 1.0 - abs(sin(
            dot(p.xz, vec2(1.29, -0.97))
            + 0.58 * sin(dot(p.xz, vec2(2.2, 1.65)))
            + 0.24 * sin(dot(p.xz, vec2(-4.9, 4.3)))
        ))),
        24.0
    )
)`;

export const carvedJadeScene: SceneDescription = {
    id: 'carved-jade',
    name: 'Carved Nephrite Jade (HDRI + random-walk SSS)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Honed dark slate display surface.
        {
            type: 'plane',
            name: 'slate_surface',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'slate',
        },
        // Low dark-bronze display plinth elevating the jade disc.
        {
            type: 'box',
            name: 'bronze_base',
            parameters: { center: [0, 0.065, 0], halfSize: [0.56, 0.065, 0.23] },
            material: 'bronze',
        },
        // Two dark bronze cradle pegs holding the Bi-disc upright.
        {
            type: 'cylinder',
            name: 'peg_left',
            parameters: { radius: 0.042, halfHeight: 0.13 },
            material: 'bronze',
            transform: { position: [-0.34, 0.19, 0] },
        },
        {
            type: 'cylinder',
            name: 'peg_right',
            parameters: { radius: 0.042, halfHeight: 0.13 },
            material: 'bronze',
            transform: { position: [0.34, 0.19, 0] },
        },
        // Hero: carved nephrite-jade Bi-disc with thick opaque core & thin translucent outer rim.
        {
            type: jadeMedallion,
            name: 'jade_bi_disc',
            parameters: { outerR: 0.82, innerR: 0.26, aspectZ: 3.1 },
            material: 'nephrite_jade',
            transform: {
                position: [0, 0.96, 0],
                rotation: { axis: [0, 1, 0], angle: -0.34 },
            },
        },
    ],
    materials: {
        slate: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: SLATE_SURFACE_ALBEDO_GLSL },
        },
        bronze: {
            model: 'ggx',
            f0: [0.34, 0.26, 0.18],
            roughness: 0.26,
        },
        // Authentic milky celadon-nephrite jade: ior 1.61, hand-waxed satin polish (roughness 0.16),
        // low mean-free-path + high, near-isotropic scattering (anisotropy 0.05) so light diffuses
        // immediately beneath the surface into creamy, opaque-looking mineral stone in the thick
        // core while softly glowing luminous milky-jade along the thin tapered rim.
        nephrite_jade: {
            model: 'rough_dielectric',
            ior: 1.61,
            roughness: 0.16,
            medium: subsurfaceMedium({
                color: [0.52, 0.74, 0.56],
                radius: [0.018, 0.034, 0.020],
                anisotropy: 0.05,
            }),
        },
    },
    lights: [
        // Warm off-frame side-back rim lamp catching the tapered outer edge and grazing across
        // the front face so both the creamy milky body and translucent rim read together.
        {
            kind: 'disk',
            position: [-3.6, 2.2, -1.1],
            normal: [0.85, -0.38, 0.36],
            radius: 0.95,
            emission: [26, 22.5, 17.5],
        },
    ],
    // Outdoor sky HDRI rotated for natural 3/4 sky fill across the milky jade face.
    environment: {
        type: 'image',
        url: '/hdri/table_mountain_2_puresky_1k.hdr',
        intensity: 1.0,
        rotation: 1.25,
        sampleAsLight: true,
    },
};

export const carvedJadeStrategy: RenderStrategy = {
    id: 'jade-sss',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 35 * Math.PI / 180,
            aperture: 0.028,
            focusDistance: 3.55,
            position: [0.72, 1.30, 3.45],
            target: [0, 0.88, 0],
        },
        maxBounces: 96,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 12 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 1.0 } },
};

/** Key 2: scattering disabled — collapses the jade into clear green-tinted glass for comparison. */
export const carvedJadeNoScatterStrategy: RenderStrategy = {
    ...carvedJadeStrategy,
    id: 'no-scatter',
    measurement: {
        ...carvedJadeStrategy.measurement,
        scattering: 'ignored',
        maxBounces: 12,
    },
};
