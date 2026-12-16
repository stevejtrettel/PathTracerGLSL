// demos/showcase/flintPrismScene.ts — Flint Prism Optical Bench (spectral dispersion).
//
// A precision beveled equilateral prism of SCHOTT N-SF11 dense flint glass (n_d = 1.785,
// Abbe number V_d = 25.68) mounted on a dark anodized-aluminum and brass rotary stage in a
// dimly lit optics lab. A machined vertical-slit collimator projects a narrow 5800 K ribbon
// of daylight into the prism's left face (theta_1 = 58°), dispersing a pure, luminous red-
// through-violet spectrum across an angled matte porcelain viewing screen and reflecting
// softly across the satin black optical breadboard.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { N_SF11 } from '../../src/authoring/opticalGlass.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

/**
 * Beveled equilateral triangular prism standing vertically along Y, centered at the origin.
 * In XZ: apex points toward -Z (away from camera), base faces +Z (toward camera), side length = 2*halfSide.
 * Exact 1-Lipschitz SDF via equilateral triangle + vertical extrusion + edge bevel.
 */
export const flintPrism = defineSDF({
    name: 'flintPrism',
    params: [
        { name: 'halfSide', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfHeight', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'bevel', kind: 'length', shape: 'number', required: false, default: 0.014, constraint: { kind: 'positive' } },
    ],
    glsl: `
float flintPrism_sdf(vec3 p, FlintPrism pr) {
    const float k = 1.732050808;
    float r = pr.halfSide - pr.bevel;
    // Map XZ so base sits at +Z and apex points toward -Z.
    vec2 q = vec2(abs(p.x) - r, -p.z + r / k);
    if (q.x + k * q.y > 0.0) {
        q = vec2(q.x - k * q.y, -k * q.x - q.y) * 0.5;
    }
    q.x -= clamp(q.x, -2.0 * r, 0.0);
    float dTri = -length(q) * sign(q.y);
    vec2 w = vec2(dTri, abs(p.y) - (pr.halfHeight - pr.bevel));
    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - pr.bevel;
}
`,
    field: (p, v) => {
        const hs = v.halfSide as number;
        const hh = v.halfHeight as number;
        const bv = v.bevel as number;
        const k = Math.sqrt(3);
        const r = hs - bv;
        let qx = Math.abs(p[0]) - r;
        let qy = -p[2] + r / k;
        if (qx + k * qy > 0) {
            const nx = (qx - k * qy) * 0.5;
            const ny = (-k * qx - qy) * 0.5;
            qx = nx;
            qy = ny;
        }
        qx -= Math.max(-2 * r, Math.min(0, qx));
        const dTri = -Math.hypot(qx, qy) * (qy >= 0 ? 1 : -1);
        const wx = dTri;
        const wy = Math.abs(p[1]) - (hh - bv);
        return Math.min(Math.max(wx, wy), 0) + Math.hypot(Math.max(wx, 0), Math.max(wy, 0)) - bv;
    },
    marchBound: {
        type: 'sphere',
        values: (v) => {
            const circumR = (2 / Math.sqrt(3)) * (v.halfSide as number) + 0.02;
            const hh = (v.halfHeight as number) + 0.02;
            return { radius: Math.hypot(circumR, hh) + 0.02 };
        },
    },
    stepBudget: 192,
});

// Optical layout computed from Snell's law for SCHOTT N-SF11 near maximum dispersion:
//   Left face normal:  n_L = (-sqrt(3)/2, 0, -1/2)
//   Incident axis:     d_in = (+cos 26.8°, 0, -sin 26.8°) => theta_1 = 56.8°
//   Internal ray:      theta_1' = 27.3°..28.1°, theta_2' = 31.9°..32.7° (clear of violet TIR 33.1°)
//   Exiting spectrum:  fans 9.6° from +39.9° (656 nm red) to +49.5° (445 nm violet) toward +X, +Z.
const STAGE_H = 0.14;
const PRISM_HALF_SIDE = 0.54;
const PRISM_HALF_H = 0.50;
const PRISM_Y = STAGE_H + PRISM_HALF_H + 0.002;

const IN_ANGLE = 26.8 * Math.PI / 180;
const BEAM_DIR: [number, number, number] = [Math.cos(IN_ANGLE), 0, -Math.sin(IN_ANGLE)];
// Horizontal tangent perpendicular to BEAM_DIR: cross((0,1,0), U_SLIT) = +BEAM_DIR.
const U_SLIT: [number, number, number] = [-BEAM_DIR[2], 0, BEAM_DIR[0]];

const FACE_L_X = -PRISM_HALF_SIDE * 0.5;
const FACE_L_Z = -PRISM_HALF_SIDE / (2 * Math.sqrt(3));
// Deep laboratory slit collimator tunnel (length 0.56, width 0.036, height 0.90):
//   Horizontal angular spread = +-atan(0.036 / 0.56) = +-3.6 deg (pure red/green/blue/violet separation)
//   Vertical angular spread   = +-39 deg (high vertical throughput for smooth convergence).
const TUNNEL_LEN = 0.56;
const EXIT_GAP = 0.16;
const SLIT_DIST = EXIT_GAP + TUNNEL_LEN;
const SLIT_W = 0.036;
const SLIT_H = 0.90;
const SLIT_CENTER: [number, number, number] = [
    FACE_L_X - SLIT_DIST * BEAM_DIR[0],
    PRISM_Y,
    FACE_L_Z - SLIT_DIST * BEAM_DIR[2],
];

// Vertical slit quad emitter at the rear of the collimator tunnel:
// cross(edge1, edge2) = +BEAM_DIR, shining cleanly down the black baffle tunnel into the prism.
const SLIT_CORNER: [number, number, number] = [
    SLIT_CENTER[0] - 0.5 * SLIT_W * U_SLIT[0],
    SLIT_CENTER[1] - 0.5 * SLIT_H,
    SLIT_CENTER[2] - 0.5 * SLIT_W * U_SLIT[2],
];
const SLIT_EDGE1: [number, number, number] = [0, SLIT_H, 0];
const SLIT_EDGE2: [number, number, number] = [SLIT_W * U_SLIT[0], 0, SLIT_W * U_SLIT[2]];

// Collimator tunnel geometry: rotated around Y by IN_ANGLE so local +X = BEAM_DIR, local +Z = U_SLIT.
const HOUSING_ROT = { axis: [0, 1, 0] as [number, number, number], angle: IN_ANGLE };
const TUNNEL_MID_DIST = 0.5 * TUNNEL_LEN;
const HOUSING_BACK_POS: [number, number, number] = [
    SLIT_CENTER[0] - 0.06 * BEAM_DIR[0],
    PRISM_Y,
    SLIT_CENTER[2] - 0.06 * BEAM_DIR[2],
];
const JAW_THICK = 0.075;
const JAW_OFFSET = 0.5 * SLIT_W + JAW_THICK;
const JAW_LEFT_POS: [number, number, number] = [
    SLIT_CENTER[0] + TUNNEL_MID_DIST * BEAM_DIR[0] - JAW_OFFSET * U_SLIT[0],
    PRISM_Y,
    SLIT_CENTER[2] + TUNNEL_MID_DIST * BEAM_DIR[2] - JAW_OFFSET * U_SLIT[2],
];
const JAW_RIGHT_POS: [number, number, number] = [
    SLIT_CENTER[0] + TUNNEL_MID_DIST * BEAM_DIR[0] + JAW_OFFSET * U_SLIT[0],
    PRISM_Y,
    SLIT_CENTER[2] + TUNNEL_MID_DIST * BEAM_DIR[2] + JAW_OFFSET * U_SLIT[2],
];
const JAW_TOP_POS: [number, number, number] = [
    SLIT_CENTER[0] + TUNNEL_MID_DIST * BEAM_DIR[0],
    PRISM_Y + 0.5 * SLIT_H + 0.035,
    SLIT_CENTER[2] + TUNNEL_MID_DIST * BEAM_DIR[2],
];
const JAW_BOT_POS: [number, number, number] = [
    SLIT_CENTER[0] + TUNNEL_MID_DIST * BEAM_DIR[0],
    PRISM_Y - 0.5 * SLIT_H - 0.035,
    SLIT_CENTER[2] + TUNNEL_MID_DIST * BEAM_DIR[2],
];
const BRASS_NOZZLE_POS: [number, number, number] = [
    SLIT_CENTER[0] + (TUNNEL_LEN - 0.015) * BEAM_DIR[0],
    PRISM_Y + 0.5 * SLIT_H + 0.042,
    SLIT_CENTER[2] + (TUNNEL_LEN - 0.015) * BEAM_DIR[2],
];
const STAND_POS: [number, number, number] = [
    SLIT_CENTER[0] + 0.55 * TUNNEL_LEN * BEAM_DIR[0],
    0.08,
    SLIT_CENTER[2] + 0.55 * TUNNEL_LEN * BEAM_DIR[2],
];

// Viewing screen positioned right in the exiting spectrum (+44.0° from +X toward +Z),
// rotated +22° around Y so its white face normal (-0.927, 0, +0.375) opens toward the
// camera while grazing the dispersed ribbon at ~64° to stretch the rainbow wide and pure.
const SCREEN_CENTER: [number, number, number] = [1.05, PRISM_Y, 0.62];
const SCREEN_ROT = { axis: [0, 1, 0] as [number, number, number], angle: 22 * Math.PI / 180 };

// Satin dark anodized optical breadboard bench with subtle machined M6 hole grid.
const OPTICAL_BENCH_F0_GLSL = `mix(
    vec3(0.13, 0.135, 0.148),
    vec3(0.036, 0.040, 0.046),
    smoothstep(0.046, 0.026, length(fract(p.xz * 2.5) - 0.5))
)`;

export const flintPrismScene: SceneDescription = {
    id: 'flint-prism',
    name: 'Flint Prism Optical Bench (N-SF11 dispersion)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Satin black anodized optical breadboard table (y = 0) catching the rainbow reflection.
        {
            type: 'plane',
            name: 'optical_bench',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'bench_anodized',
        },
        // Enclosed darkroom optics-lab walls so stray light never washes out the spectrum.
        {
            type: 'plane',
            name: 'lab_back_wall',
            parameters: { normal: [0, 0, 1], offset: 3.6 },
            material: 'lab_wall',
        },
        {
            type: 'plane',
            name: 'lab_right_wall',
            parameters: { normal: [-1, 0, 0], offset: 4.2 },
            material: 'lab_wall',
        },
        {
            type: 'plane',
            name: 'lab_left_wall',
            parameters: { normal: [1, 0, 0], offset: 4.5 },
            material: 'lab_wall',
        },
        {
            type: 'plane',
            name: 'lab_ceiling',
            parameters: { normal: [0, -1, 0], offset: 3.8 },
            material: 'lab_wall',
        },

        // Hero: precision beveled equilateral prism of SCHOTT N-SF11 dense flint glass.
        {
            type: flintPrism,
            name: 'nsf11_prism',
            parameters: {
                halfSide: PRISM_HALF_SIDE,
                halfHeight: PRISM_HALF_H,
                bevel: 0.015,
            },
            material: 'flint_glass',
            transform: { position: [0, PRISM_Y, 0] },
        },

        // Machined rotary prism stage: dark anodized base + satin brass vernier collar.
        {
            type: 'cylinder',
            name: 'prism_stage_base',
            parameters: { radius: 0.72, halfHeight: 0.048 },
            material: 'black_metal',
            transform: { position: [0, 0.048, 0.04] },
        },
        {
            type: 'cylinder',
            name: 'prism_stage_brass',
            parameters: { radius: 0.66, halfHeight: 0.016 },
            material: 'satin_brass',
            transform: { position: [0, 0.112, 0.04] },
        },
        {
            type: 'cylinder',
            name: 'prism_stage_top',
            parameters: { radius: 0.64, halfHeight: 0.012 },
            material: 'black_metal',
            transform: { position: [0, 0.128, 0.04] },
        },

        // Deep vertical-slit collimator tunnel on the left: matte-black interior absorbs off-axis
        // rays so only a razor-clean +-2.8° horizontal ribbon exits toward the prism's left face.
        {
            type: 'box',
            name: 'slit_housing_back',
            parameters: { center: [0, 0, 0], halfSize: [0.055, 0.50, 0.17] },
            material: 'baffle_black',
            transform: { position: HOUSING_BACK_POS, rotation: HOUSING_ROT },
        },
        {
            type: 'box',
            name: 'slit_jaw_left',
            parameters: { center: [0, 0, 0], halfSize: [0.5 * TUNNEL_LEN, 0.43, JAW_THICK] },
            material: 'baffle_black',
            transform: { position: JAW_LEFT_POS, rotation: HOUSING_ROT },
        },
        {
            type: 'box',
            name: 'slit_jaw_right',
            parameters: { center: [0, 0, 0], halfSize: [0.5 * TUNNEL_LEN, 0.43, JAW_THICK] },
            material: 'baffle_black',
            transform: { position: JAW_RIGHT_POS, rotation: HOUSING_ROT },
        },
        {
            type: 'box',
            name: 'slit_cap_top',
            parameters: { center: [0, 0, 0], halfSize: [0.5 * TUNNEL_LEN + 0.03, 0.035, 0.175] },
            material: 'black_metal',
            transform: { position: JAW_TOP_POS, rotation: HOUSING_ROT },
        },
        {
            type: 'box',
            name: 'slit_cap_bot',
            parameters: { center: [0, 0, 0], halfSize: [0.5 * TUNNEL_LEN + 0.03, 0.035, 0.175] },
            material: 'black_metal',
            transform: { position: JAW_BOT_POS, rotation: HOUSING_ROT },
        },
        {
            type: 'box',
            name: 'slit_brass_trim',
            parameters: { center: [0, 0, 0], halfSize: [0.028, 0.036, 0.195] },
            material: 'satin_brass',
            transform: { position: BRASS_NOZZLE_POS, rotation: HOUSING_ROT },
        },
        // Satin outer metal side-jacket on the camera-facing side of the slit housing so the
        // collimator catches studio highlights while the inner baffle stays matte black.
        {
            type: 'box',
            name: 'slit_outer_jacket',
            parameters: { center: [0, 0, JAW_THICK + 0.008], halfSize: [0.5 * TUNNEL_LEN, 0.43, 0.008] },
            material: 'black_metal',
            transform: { position: JAW_RIGHT_POS, rotation: HOUSING_ROT },
        },
        {
            type: 'cylinder',
            name: 'slit_stand_foot',
            parameters: { radius: 0.22, halfHeight: 0.08 },
            material: 'black_metal',
            transform: { position: STAND_POS },
        },
        // Out-of-frame black studio flag well above the camera frustum shielding the viewing
        // screen from the overhead softbox so the prism gleams while the rainbow stays pure.
        {
            type: 'box',
            name: 'studio_flag',
            parameters: { center: [0.58, 2.18, 0.55], halfSize: [0.02, 0.48, 1.45] },
            material: 'baffle_black',
        },

        // Matte white porcelain viewing screen inside a shallow black anodized optical hood
        // (top visor shades the white face from overhead lab light so the rainbow glows with
        // full darkroom saturation while the prism and brass stage stay crisply lit).
        {
            type: 'box',
            name: 'target_screen',
            parameters: { center: [0, 0, 0], halfSize: [0.024, 0.52, 0.68] },
            material: 'white_screen',
            transform: { position: SCREEN_CENTER, rotation: SCREEN_ROT },
        },
        {
            type: 'box',
            name: 'target_screen_frame',
            parameters: { center: [0.042, 0, 0], halfSize: [0.016, 0.56, 0.72] },
            material: 'black_metal',
            transform: { position: SCREEN_CENTER, rotation: SCREEN_ROT },
        },
        {
            type: 'box',
            name: 'target_screen_hood',
            parameters: { center: [-0.14, 0.545, 0], halfSize: [0.19, 0.018, 0.72] },
            material: 'baffle_black',
            transform: { position: SCREEN_CENTER, rotation: SCREEN_ROT },
        },
        {
            type: 'box',
            name: 'target_screen_foot',
            parameters: { center: [0.03, -0.57, 0], halfSize: [0.16, 0.03, 0.74] },
            material: 'black_metal',
            transform: { position: SCREEN_CENTER, rotation: SCREEN_ROT },
        },
    ],
    materials: {
        flint_glass: {
            model: 'dielectric',
            ior: N_SF11,
        },
        bench_anodized: {
            model: 'ggx',
            f0: { kind: 'glsl', source: OPTICAL_BENCH_F0_GLSL },
            roughness: 0.24,
        },
        lab_wall: {
            model: 'lambert',
            albedo: [0.048, 0.052, 0.060],
        },
        black_metal: {
            model: 'ggx',
            f0: [0.14, 0.15, 0.165],
            roughness: 0.24,
        },
        baffle_black: {
            model: 'lambert',
            albedo: [0.004, 0.004, 0.005],
        },
        satin_brass: {
            model: 'ggx',
            f0: [0.94, 0.74, 0.35],
            roughness: 0.18,
        },
        white_screen: {
            model: 'lambert',
            albedo: [0.92, 0.92, 0.92],
        },
    },
    lights: [
        // Tall, razor-narrow 5800 K vertical spectroscope slit at the back of the matte-black
        // collimator tunnel: emits a pure +-3.6° horizontal ribbon that fans cleanly into red,
        // orange, yellow, green, cyan, blue, and violet across the shaded detector screen.
        {
            kind: 'quad',
            corner: SLIT_CORNER,
            edge1: SLIT_EDGE1,
            edge2: SLIT_EDGE2,
            emission: blackbody(5800, 2800),
        },
        // Cool studio overhead softbox left of the studio flag: illuminates the crystal prism,
        // brass vernier collar, collimator jacket, and drilled anodized bench without washing
        // out the dispersed spectrum on the viewing screen.
        {
            kind: 'quad',
            corner: [-2.8, 2.55, -0.5],
            edge1: [2.2, 0, 0],
            edge2: [0, 0, 2.1],
            emission: [2.3, 2.55, 3.05],
        },
        // Tight warm museum spotlight aimed squarely at the prism & brass rotary stage only
        // (cone radius ~0.72 on the bench — zero spill onto the viewing screen).
        {
            kind: 'spot',
            position: [-0.65, 2.55, 0.95],
            direction: [0.22, -0.91, -0.35],
            angle: 0.30,
            falloffStart: 0.18,
            emission: blackbody(3800, 68),
        },
    ],
};

function makeStrategy(color: 'spectral' | 'rgb'): RenderStrategy {
    return {
        id: color,
        measurement: {
            color,
            maxBounces: 10,
            camera: {
                type: 'thinlens',
                fov: 38 * Math.PI / 180,
                aperture: 0.014,
                focusDistance: 3.70,
                position: [-0.24, 1.54, 3.74],
                target: [-0.04, 0.56, 0.22],
            },
        },
        estimator: {
            directLighting: 'mis',
            ...(color === 'spectral' ? { wavelengths: 'visible' as const } : {}),
            russianRoulette: { startDepth: 4 },
            accumulation: { type: 'average' },
        },
        // ACES preserves vivid spectral chromaticity through high-energy rainbow highlights.
        view: { tonemap: { type: 'aces', exposure: 1.05 } },
    };
}

/** Key 1: 4-wavelength spectral dispersion (full rainbow). Key 2: RGB preview (white beam, no dispersion). */
export const flintPrismStrategies: RenderStrategy[] = [
    makeStrategy('spectral'),
    makeStrategy('rgb'),
];
