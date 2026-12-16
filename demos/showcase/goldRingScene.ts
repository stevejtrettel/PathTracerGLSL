// demos/showcase/goldRingScene.ts — Gold Ring Caustic (enclosed studio room).
//
// A beveled 18k gold band resting flat on a honed dark-slate tabletop inside a fully
// enclosed warm-plaster studio nook (no open sky). A small low-angle 3200 K tungsten lamp
// shines across the ring; light reflecting off the curved inner gold wall focuses onto
// the dark slate as a blazing heart-shaped cardioid caustic.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

/** Beveled hollow metal band lying flat in XZ, centered at y = 0.
 *  Exact distance to a rectangular cross-section revolved around Y, rounded by `bevel`. */
export const goldBand = defineSDF({
    name: 'goldBand',
    params: [
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfThick', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfHeight', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'bevel', kind: 'length', shape: 'number', required: false, default: 0.025, constraint: { kind: 'positive' } },
    ],
    glsl: `
float goldBand_sdf(vec3 p, GoldBand b) {
    vec2 q = vec2(abs(length(p.xz) - b.radius) - b.halfThick, abs(p.y) - b.halfHeight);
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - b.bevel;
}
`,
    field: (p, v) => {
        const r = v.radius as number;
        const ht = v.halfThick as number;
        const hh = v.halfHeight as number;
        const bv = v.bevel as number;
        const qx = Math.abs(Math.hypot(p[0], p[2]) - r) - ht;
        const qy = Math.abs(p[1]) - hh;
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - bv;
    },
    marchBound: {
        type: 'sphere',
        values: (v) => {
            const outerR = (v.radius as number) + (v.halfThick as number) + (v.bevel as number);
            const outerH = (v.halfHeight as number) + (v.bevel as number);
            return { radius: Math.hypot(outerR, outerH) + 0.02 };
        },
    },
    stepBudget: 192,
});

// Ring dimensions: classic wedding-band proportions sitting flush on y = 0.
const RING_R = 0.64;
const RING_HALF_THICK = 0.040;
const RING_HALF_HEIGHT = 0.19;
const RING_BEVEL = 0.020;
const RING_CENTER_Y = RING_HALF_HEIGHT + RING_BEVEL;

// Realistic honed dark charcoal slate: incommensurate rotated multi-octave domain-warped
// mineral mottling + fine micro-grain + subtle hairline quartz-calcite veining (zero grid/sine look).
const SLATE_TABLE_ALBEDO_GLSL = `mix(
    mix(
        vec3(0.052, 0.055, 0.060),
        vec3(0.115, 0.118, 0.124),
        clamp(
            0.48
            + 0.22 * sin(dot(p.xz, vec2(1.73, 1.19)) + 0.9 * sin(dot(p.xz, vec2(-1.31, 2.07))))
            + 0.15 * sin(dot(p.xz, vec2(-3.81, 2.47)) + 0.7 * cos(dot(p.xz, vec2(4.13, 3.29))))
            + 0.09 * sin(dot(p.xz, vec2(8.7, -6.3)) + 0.6 * sin(dot(p.xz, vec2(7.1, 9.4))))
            + 0.06 * sin(dot(p.xz, vec2(-19.3, -14.7)) + 0.5 * cos(dot(p.xz, vec2(21.1, -17.9))))
            + 0.04 * (fract(sin(dot(floor(p.xz * 48.0), vec2(127.1, 311.7))) * 43758.5453) - 0.5),
            0.0, 1.0
        )
    ),
    vec3(0.24, 0.235, 0.225),
    0.26 * pow(
        max(0.0, 1.0 - abs(sin(
            dot(p.xz, vec2(1.42, -0.95))
            + 0.65 * sin(dot(p.xz, vec2(2.3, 1.85)))
            + 0.28 * sin(dot(p.xz, vec2(-5.4, 4.1)))
        ))),
        22.0
    )
)`;

// Subtle warm charcoal-plaster studio walls so the enclosed room has soft, realistic bounce light.
const PLASTER_ALBEDO_GLSL = `mix(
    vec3(0.16, 0.15, 0.14),
    vec3(0.22, 0.205, 0.19),
    clamp(
        0.5 + 0.3 * sin(dot(p.xy, vec2(1.7, 1.1)) + 0.6 * cos(dot(p.yz, vec2(1.9, -1.4))))
            + 0.2 * sin(dot(p.xz, vec2(-3.7, 2.9))),
        0.0, 1.0
    )
)`;

export const goldRingScene: SceneDescription = {
    id: 'gold-ring',
    name: 'Gold Ring Caustic (enclosed studio)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Enclosed studio room: honed dark slate tabletop + 4 matte plaster walls + dark ceiling.
        { type: 'plane', name: 'slate_table', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'slate' },
        { type: 'plane', name: 'back_wall', parameters: { normal: [0, 0, 1], offset: 3.4 }, material: 'plaster' },
        { type: 'plane', name: 'front_wall', parameters: { normal: [0, 0, -1], offset: 5.5 }, material: 'plaster' },
        { type: 'plane', name: 'left_wall', parameters: { normal: [1, 0, 0], offset: 4.5 }, material: 'plaster' },
        { type: 'plane', name: 'right_wall', parameters: { normal: [-1, 0, 0], offset: 4.5 }, material: 'plaster' },
        { type: 'plane', name: 'ceiling', parameters: { normal: [0, -1, 0], offset: 4.2 }, material: 'ceiling' },

        // Hero: beveled 18k gold band resting flat on the dark honed slate.
        {
            type: goldBand,
            name: 'gold_ring',
            parameters: {
                radius: RING_R,
                halfThick: RING_HALF_THICK,
                halfHeight: RING_HALF_HEIGHT,
                bevel: RING_BEVEL,
            },
            material: 'gold',
            transform: { position: [0, RING_CENTER_Y, 0] },
        },
    ],
    materials: {
        slate: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: SLATE_TABLE_ALBEDO_GLSL },
        },
        plaster: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: PLASTER_ALBEDO_GLSL },
        },
        ceiling: {
            model: 'lambert',
            albedo: [0.11, 0.115, 0.125],
        },
        // Mirror-polished 18k gold: low roughness yields crisp metallic reflections and a
        // bright, clean golden cardioid caustic across the dark honed slate.
        gold: {
            model: 'ggx',
            f0: [0.99, 0.80, 0.36],
            roughness: 0.022,
        },
    },
    lights: [
        // Low-angle warm 3200 K tungsten key disk aimed directly across the ring interior to
        // focus a bright, crisp heart-shaped cardioid caustic on the dark slate.
        {
            kind: 'disk',
            position: [-1.75, 0.94, -1.28],
            normal: [0.74, -0.37, 0.56],
            radius: 0.19,
            emission: blackbody(3200, 260),
        },
        // Broad warm-ivory studio scrim card giving the outer gold band a rich metallic gradient.
        {
            kind: 'quad',
            corner: [-3.2, 0.25, 0.8],
            edge1: [0, 1.8, 0],
            edge2: [1.6, 0, 2.2],
            emission: [2.2, 2.05, 1.85],
        },
        // Soft cool-neutral overhead fill softbox so the dark slate texture and bevel gleam read.
        {
            kind: 'quad',
            corner: [0.5, 3.6, 0.3],
            edge1: [2.4, 0, 0],
            edge2: [0, 0, 2.4],
            emission: [1.8, 1.95, 2.15],
        },
    ],
};

export const goldRingStudioStrategy: RenderStrategy = {
    id: 'studio-dof',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 35 * Math.PI / 180,
            aperture: 0.022,
            focusDistance: 2.75,
            position: [0.64, 1.68, 2.28],
            target: [-0.02, 0.14, 0.02],
        },
        maxBounces: 8,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 4 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 1.15 } },
};

export const goldRingSharpStrategy: RenderStrategy = {
    ...goldRingStudioStrategy,
    id: 'pinhole',
    measurement: {
        ...goldRingStudioStrategy.measurement,
        camera: {
            type: 'pinhole',
            fov: 35 * Math.PI / 180,
            position: [0.64, 1.68, 2.28],
            target: [-0.02, 0.14, 0.02],
        },
    },
};
