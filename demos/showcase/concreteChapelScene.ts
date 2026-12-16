// demos/showcase/concreteChapelScene.ts — Church of the Light (board-formed concrete chapel).
//
// Inspired by Tadao Ando's Church of the Light: a serene, dark cast-in-place board-formed
// concrete sanctuary (complete with architectural formwork panel seams and circular tie-rod
// cone dimples) lined with minimalist charred-cedar pews. The entire end wall is split by a
// towering cruciform aperture; low morning sun (4000 K directional) pours straight through
// the cross into forward-scattering sanctuary haze (HG g = 0.78), suspending a luminous 3D
// cross of light down the concrete hall. Pure analytic geometry for crisp, fast traversal.

import type { SceneDescription, RenderStrategy, BlackbodyValue, ObjectDescription } from '../../src/compiler/types.js';

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

// Sanctuary dimensions (metres): austere rectangular concrete volume.
const HALF_W = 2.65;
const CEIL_Y = 4.35;
const CROSS_WALL_Z = -4.20;
const WALL_THICK = 0.56;
const CROSS_V_HALF = 0.16;     // vertical slit width = 0.32 m
const CROSS_H_HALF = 0.14;     // horizontal crossbar height = 0.28 m
const CROSS_H_Y = 2.68;        // crossbar elevation

// Tadao Ando architectural board-formed concrete: 1.8m x 0.9m formwork panels, subtle
// panel seams, characteristic 6-per-panel circular tie-rod cone dimples, and soft troweled grain.
const ANDO_CONCRETE_GLSL = `mix(
    vec3(0.085, 0.088, 0.092),
    mix(
        vec3(0.18, 0.184, 0.190),
        vec3(0.28, 0.284, 0.288),
        clamp(
            0.50
            + 0.16 * sin(dot(worldP.xy + worldP.zy, vec2(1.17, 0.89)) + 0.7 * sin(dot(worldP.xz, vec2(-1.43, 1.91))))
            + 0.11 * sin(dot(worldP.yz, vec2(-3.7, 2.9)) + 0.5 * cos(dot(worldP.xy, vec2(4.3, -3.1))))
            + 0.07 * (fract(sin(dot(floor(vec2((worldP.x + worldP.z) * 0.62, worldP.y * 1.12)), vec2(127.1, 311.7))) * 43758.5453) - 0.5),
            0.0, 1.0
        )
    ),
    min(
        // Subtle recessed horizontal and vertical formwork panel joints.
        smoothstep(0.004, 0.015, min(
            min(fract((worldP.x + worldP.z) * 0.62), 1.0 - fract((worldP.x + worldP.z) * 0.62)),
            min(fract(worldP.y * 1.12), 1.0 - fract(worldP.y * 1.12))
        )),
        // Signature circular formwork tie-rod cone dimples (worldP-cones) in neat rows.
        smoothstep(0.020, 0.042, length(vec2(
            fract((worldP.x + worldP.z) * 1.86) - 0.5,
            fract(worldP.y * 2.24) - 0.5
        ) * vec2(0.54, 0.45)))
    )
)`;

// Dark charred cedar (shou sugi ban) floor planks running along the sanctuary axis (Z).
const CEDAR_FLOOR_GLSL = `mix(
    vec3(0.032, 0.026, 0.022),
    mix(
        vec3(0.072, 0.056, 0.044),
        vec3(0.125, 0.098, 0.076),
        clamp(
            0.48
            + 0.22 * (fract(sin(dot(floor(vec2(worldP.x * 4.5, worldP.z * 0.35 + 0.5 * floor(worldP.x * 4.5))), vec2(127.1, 311.7))) * 43758.5453) - 0.5)
            + 0.18 * sin(worldP.x * 26.0 + 1.4 * sin(worldP.z * 1.9 + worldP.x * 3.1))
            + 0.10 * sin(dot(worldP.xz, vec2(-2.3, 1.7))),
            0.0, 1.0
        )
    ),
    smoothstep(0.008, 0.030, min(fract(worldP.x * 4.5), 1.0 - fract(worldP.x * 4.5)))
)`;

// Minimalist dark cedar pew rows flanking the quiet central aisle.
const pews: ObjectDescription[] = [];
const PEW_Z = [1.85, 0.70, -0.45, -1.60];
for (let i = 0; i < PEW_Z.length; i++) {
    const z = PEW_Z[i];
    for (const side of [-1, 1] as const) {
        const cx = side * 1.48;
        const tag = `${side < 0 ? 'L' : 'R'}${i}`;
        // Bench seat plank
        pews.push({
            type: 'box',
            name: `pew_seat_${tag}`,
            parameters: { center: [cx, 0.44, z], halfSize: [0.84, 0.032, 0.20] },
            material: 'charred_cedar',
        });
        // Minimalist slanted-feel solid backrest
        pews.push({
            type: 'box',
            name: `pew_back_${tag}`,
            parameters: { center: [cx, 0.72, z + 0.19], halfSize: [0.84, 0.15, 0.028] },
            material: 'charred_cedar',
        });
        // Outer and inner vertical end-slab legs
        pews.push({
            type: 'box',
            name: `pew_leg_a_${tag}`,
            parameters: { center: [cx - 0.72, 0.22, z], halfSize: [0.032, 0.22, 0.18] },
            material: 'charred_cedar',
        });
        pews.push({
            type: 'box',
            name: `pew_leg_b_${tag}`,
            parameters: { center: [cx + 0.72, 0.22, z], halfSize: [0.032, 0.22, 0.18] },
            material: 'charred_cedar',
        });
    }
}

// Four monolithic concrete wall quadrants framing the exact floor-to-ceiling cruciform slit.
const quadHalfW = (HALF_W + 0.25 - CROSS_V_HALF) * 0.5;
const quadCenterX = CROSS_V_HALF + quadHalfW;
const botHalfH = (CROSS_H_Y - CROSS_H_HALF) * 0.5;
const topBotY = CROSS_H_Y + CROSS_H_HALF;
const topHalfH = (CEIL_Y + 0.25 - topBotY) * 0.5;
const topCenterY = topBotY + topHalfH;

export const concreteChapelScene: SceneDescription = {
    id: 'concrete-chapel',
    name: 'Church of the Light (concrete chapel)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Dark charred-cedar plank floor.
        {
            type: 'plane',
            name: 'cedar_floor',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'cedar_floor',
        },

        // Sanctuary concrete enclosure (finite boxes so exterior behind z < -4.5 stays open to sun & sky).
        {
            type: 'box',
            name: 'left_wall',
            parameters: { center: [-(HALF_W + 0.25), CEIL_Y * 0.5, 0.2], halfSize: [0.25, CEIL_Y * 0.5 + 0.25, 4.95] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'right_wall',
            parameters: { center: [HALF_W + 0.25, CEIL_Y * 0.5, 0.2], halfSize: [0.25, CEIL_Y * 0.5 + 0.25, 4.95] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'ceiling_slab',
            parameters: { center: [0, CEIL_Y + 0.25, 0.2], halfSize: [HALF_W + 0.5, 0.25, 4.95] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'rear_wall',
            parameters: { center: [0, CEIL_Y * 0.5, 5.10], halfSize: [HALF_W + 0.5, CEIL_Y * 0.5 + 0.25, 0.25] },
            material: 'ando_concrete',
        },

        // The iconic cruciform end wall: four thick board-formed concrete monoliths separated
        // by a clean floor-to-ceiling vertical slit and wall-to-wall horizontal crossbar slit.
        {
            type: 'box',
            name: 'cross_wall_BL',
            parameters: { center: [-quadCenterX, botHalfH, CROSS_WALL_Z], halfSize: [quadHalfW, botHalfH, WALL_THICK * 0.5] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'cross_wall_BR',
            parameters: { center: [quadCenterX, botHalfH, CROSS_WALL_Z], halfSize: [quadHalfW, botHalfH, WALL_THICK * 0.5] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'cross_wall_TL',
            parameters: { center: [-quadCenterX, topCenterY, CROSS_WALL_Z], halfSize: [quadHalfW, topHalfH, WALL_THICK * 0.5] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'cross_wall_TR',
            parameters: { center: [quadCenterX, topCenterY, CROSS_WALL_Z], halfSize: [quadHalfW, topHalfH, WALL_THICK * 0.5] },
            material: 'ando_concrete',
        },

        // Low sanctuary chancel step & austere board-formed concrete lectern plinth.
        {
            type: 'box',
            name: 'chancel_step',
            parameters: { center: [0, 0.08, -3.28], halfSize: [HALF_W - 0.02, 0.08, 0.64] },
            material: 'ando_concrete',
        },
        {
            type: 'box',
            name: 'altar_plinth',
            parameters: { center: [0.72, 0.54, -3.12], halfSize: [0.22, 0.38, 0.20] },
            material: 'ando_concrete',
        },

        // Minimalist charred cedar pews flanking the central aisle.
        ...pews,

        // Bounded interior sanctuary haze volume stopping right at the outer face of the
        // cross wall so directional sun shadow rays exit cleanly into vacuum.
        {
            type: 'box',
            name: 'sanctuary_haze',
            parameters: {
                center: [0, CEIL_Y * 0.5, 0.15],
                halfSize: [HALF_W - 0.02, CEIL_Y * 0.5 - 0.02, 4.62],
            },
            material: 'chapel_haze',
        },
    ],
    materials: {
        ando_concrete: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: ANDO_CONCRETE_GLSL },
        },
        cedar_floor: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: CEDAR_FLOOR_GLSL },
        },
        charred_cedar: {
            model: 'lambert',
            albedo: [0.068, 0.052, 0.042],
        },
        // Whisper-thin dusty chapel air with strong forward Mie scattering (g = 0.78):
        // keeps the dark board-formed concrete monoliths razor-crisp while suspending a
        // luminous 3D cross of morning light down the sanctuary.
        chapel_haze: {
            model: 'none',
            medium: {
                sigma_a: [0.002, 0.003, 0.004],
                sigma_s: [0.026, 0.028, 0.032],
                phase_g: 0.78,
            },
        },
    },
    lights: [
        // Low golden-white morning sun shining straight through the cruciform slit slightly
        // downward and gently off-axis (-x) so the volumetric cross sweeps across the aisle,
        // pews, and left board-formed concrete wall.
        {
            kind: 'directional',
            direction: [-0.21, -0.25, 0.94],
            emission: blackbody(4100, 68),
        },
    ],
    // Crisp cool-blue dawn sky visible through the cruciform cutout (sampleAsLight: false so
    // 100% of volumetric NEE rays target the directional sun for super-clean light shafts).
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source: 'mix(vec3(0.95, 0.86, 0.72), vec3(0.28, 0.44, 0.74), smoothstep(0.0, 0.45, max(dir.y, 0.0)))',
        },
        intensity: 1.8,
        sampleAsLight: false,
    },
};

export const concreteChapelStrategy: RenderStrategy = {
    id: 'light-cross',
    measurement: {
        camera: {
            type: 'pinhole',
            fov: 50 * Math.PI / 180,
            position: [0.32, 1.48, 4.15],
            target: [-0.08, 1.92, -4.20],
        },
        maxBounces: 8,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 0.92 } },
};

/** Key 2: scattering ignored — clears the air so only the razor-sharp concrete architecture remains. */
export const concreteChapelClearStrategy: RenderStrategy = {
    ...concreteChapelStrategy,
    id: 'clear-air',
    measurement: {
        ...concreteChapelStrategy.measurement,
        scattering: 'ignored',
    },
};
