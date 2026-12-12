// demos/showcase/blackholePaperweightScene.ts — Singularity Paperweight (GRIN black hole).
//
// A collector's optical-crystal sphere paperweight resting in a turned brushed-brass desk
// cradle atop a honed dark-slate astronomer's desk inlaid with fine brass celestial meridian
// rings. Inside the crystal lives a Majumdar-Papapetrou extremal black hole whose curved
// null geodesics follow the gradient-index field n(r) = (1 + M/r)² (live `bh.mass` slider),
// surrounded by a tilted, spiraling multi-temperature accretion disk (`medium.emission`).
// Light grazing the photon sphere bends the disk over and under the jet-black event horizon
// shadow while warping the inlaid brass desk grid behind it into an Einstein ring.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

const ORB_R = 0.88;
const ORB_C: [number, number, number] = [0.0, 0.895, 0.0];
const CX = ORB_C[0].toFixed(3);
const CY = ORB_C[1].toFixed(3);
const CZ = ORB_C[2].toFixed(3);

// Majumdar-Papapetrou conformal index field n(p) = (1 + M / r)², smooth everywhere outside
// the singularity so the GRIN walker's gradient stencil stays smooth across the glass wall.
// Live `bh.mass` slider lets you dial gravity from 0 (plain glass sphere) to strong lensing.
const MP_IOR_GLSL = `pow(1.0 + u_bh_mass / max(length(p - vec3(${CX}, ${CY}, ${CZ})), 0.0001), 2.0)`;

// Tilted, spiraling multi-temperature accretion disk (volume emission ε(p), vec3):
//   - Rotated 20 deg around X and -14 deg around Z so the disk arches dramatically over & under
//     the event horizon shadow via relativistic gravitational lensing.
//   - Hot incandescent gold-white inner edge near r = 0.36 cooling to molten orange-amber at r = 0.68.
//   - Spiral Keplerian shear filaments modulate the plasma density smoothly in azimuth.
const ACCRETION_EMISSION_GLSL = `(
    mix(vec3(1.0, 0.42, 0.07), vec3(1.0, 0.90, 0.68),
        smoothstep(0.66, 0.34, length(vec2(
            (p.x - ${CX}) * 0.970 + (p.y - ${CY}) * 0.242,
            (-(p.x - ${CX}) * 0.242 + (p.y - ${CY}) * 0.970) * 0.342 + (p.z - ${CZ}) * 0.940
        )))
    )
    * 14.0
    * exp(-pow((length(vec2(
        (p.x - ${CX}) * 0.970 + (p.y - ${CY}) * 0.242,
        (-(p.x - ${CX}) * 0.242 + (p.y - ${CY}) * 0.970) * 0.342 + (p.z - ${CZ}) * 0.940
    )) - 0.46) / 0.14, 2.0))
    * exp(-pow(((-(p.x - ${CX}) * 0.242 + (p.y - ${CY}) * 0.970) * 0.940 - (p.z - ${CZ}) * 0.342) / 0.026, 2.0))
    * (0.64 + 0.36 * sin(
        3.0 * atan(
            (-(p.x - ${CX}) * 0.242 + (p.y - ${CY}) * 0.970) * 0.342 + (p.z - ${CZ}) * 0.940,
            (p.x - ${CX}) * 0.970 + (p.y - ${CY}) * 0.242
        )
        - 10.0 * length(vec2(
            (p.x - ${CX}) * 0.970 + (p.y - ${CY}) * 0.242,
            (-(p.x - ${CX}) * 0.242 + (p.y - ${CY}) * 0.970) * 0.342 + (p.z - ${CZ}) * 0.940
        ))
    ))
)`;

// Honed dark-slate astronomer's desk inlaid with crisp hairline brass celestial coordinate
// circles & meridian rulings so spacetime lensing visibly bends the grid into Einstein rings.
const ASTRONOMER_DESK_GLSL = `mix(
    mix(
        vec3(0.050, 0.053, 0.060),
        vec3(0.095, 0.098, 0.108),
        clamp(
            0.50
            + 0.20 * sin(dot(p.xz, vec2(1.7, 1.2)) + 0.8 * sin(dot(p.xz, vec2(-1.4, 2.1))))
            + 0.12 * sin(dot(p.xz, vec2(-4.2, 3.1)) + 0.6 * cos(dot(p.xz, vec2(4.7, -3.5)))),
            0.0, 1.0
        )
    ),
    vec3(0.68, 0.54, 0.26),
    max(
        // Concentric brass astrolabe rings around the paperweight.
        smoothstep(0.016, 0.005, abs(fract(length(p.xz) * 2.2) - 0.5) / 2.2),
        // Fine orthogonal brass celestial coordinate grid lines.
        0.55 * smoothstep(0.012, 0.004, min(
            abs(fract(p.x * 2.0 + 0.5) - 0.5) / 2.0,
            abs(fract(p.z * 2.0 + 0.5) - 0.5) / 2.0
        ))
    )
)`;

export const blackholePaperweightScene: SceneDescription = {
    id: 'blackhole-paperweight',
    name: 'Singularity Paperweight (GRIN black hole)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Honed dark-slate astronomer's desk with inlaid brass celestial grid.
        {
            type: 'plane',
            name: 'astronomer_desk',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'celestial_desk',
        },

        // Turned brushed-brass collector's ring cradle seating the crystal sphere flush on the desk
        // (exact torus tangency: hypot(0.44, 0.895 - 0.058) - 0.058 = 0.888 vs ORB_R = 0.880).
        {
            type: 'torus',
            name: 'brass_cradle_ring',
            parameters: { ringRadius: 0.44, tubeRadius: 0.058 },
            material: 'brushed_brass',
            transform: { position: [0, 0.058, 0] },
        },

        // Hero: optical crystal sphere containing the Majumdar-Papapetrou black hole & accretion disk.
        {
            type: 'sphere',
            name: 'singularity_orb',
            parameters: { center: ORB_C, radius: ORB_R },
            material: 'singularity_crystal',
        },

        // Companion desk brass astrolabe compass ring & dark-slate bookend weight in background
        // so the GRIN sphere has rich real-world parallax to distort into Einstein rings.
        {
            type: 'cylinder',
            name: 'brass_weight',
            parameters: { radius: 0.24, halfHeight: 0.14 },
            material: 'brushed_brass',
            transform: { position: [-1.45, 0.14, -1.15] },
        },
        {
            type: 'box',
            name: 'slate_journal',
            parameters: { center: [1.55, 0.075, -1.25], halfSize: [0.58, 0.075, 0.42] },
            material: 'dark_leather',
            transform: { rotation: { axis: [0, 1, 0], angle: -0.32 } },
        },
    ],
    materials: {
        celestial_desk: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: ASTRONOMER_DESK_GLSL },
        },
        brushed_brass: {
            model: 'ggx',
            f0: [0.95, 0.75, 0.34],
            roughness: 0.18,
        },
        dark_leather: {
            model: 'lambert',
            albedo: [0.09, 0.065, 0.052],
        },
        // Dielectric crystal dome driven by the live Majumdar-Papapetrou GRIN index field,
        // tilted glowing plasma accretion disk, and subtle warm-amber optical absorption.
        singularity_crystal: {
            model: 'dielectric',
            medium: {
                ior: {
                    kind: 'glsl',
                    source: MP_IOR_GLSL,
                    params: [{ param: 'bh.mass', default: 0.125, min: 0.0, max: 0.24 }],
                },
                emission: { kind: 'glsl', source: ACCRETION_EMISSION_GLSL },
                sigma_a: [0.025, 0.095, 0.26],
            },
        },
    },
    lights: [
        // Warm brass study desk lamp from upper-left catching a crisp specular highlight on
        // the crystal dome and illuminating the inlaid celestial meridian lines on the desk.
        {
            kind: 'disk',
            position: [-2.4, 2.35, 1.45],
            normal: [0.68, -0.62, -0.39],
            radius: 0.42,
            emission: blackbody(3200, 22),
        },
        // Soft cool twilight study window bounce from upper-right.
        {
            kind: 'quad',
            corner: [1.6, 2.4, 0.6],
            edge1: [0, 1.2, 0],
            edge2: [-0.8, 0, -1.8],
            emission: [1.4, 1.7, 2.3],
        },
    ],
    // Dim warm evening study ambiance via autumn-field HDRI so the crystal dome reflects
    // subtle natural highlights while the accretion disk and Einstein ring stay dramatic.
    environment: {
        type: 'image',
        url: '/hdri/autumn_field_1k.hdr',
        intensity: 0.28,
        rotation: 2.1,
    },
};

export const blackholePaperweightStrategy: RenderStrategy = {
    id: 'paperweight-dof',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 36 * Math.PI / 180,
            aperture: 0.018,
            focusDistance: 3.15,
            position: [0.32, 1.48, 3.05],
            target: [0.0, 0.84, 0.0],
        },
        maxBounces: 20,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 4 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 1.0 } },
};

/** Key 2: sharp pinhole view for inspecting the photon-sphere lensing & Einstein ring. */
export const blackholePaperweightPinholeStrategy: RenderStrategy = {
    ...blackholePaperweightStrategy,
    id: 'pinhole',
    measurement: {
        ...blackholePaperweightStrategy.measurement,
        camera: {
            type: 'pinhole',
            fov: 36 * Math.PI / 180,
            position: [0.32, 1.48, 3.05],
            target: [0.0, 0.84, 0.0],
        },
    },
};
