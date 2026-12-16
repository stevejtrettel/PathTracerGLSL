// demos/showcase/hopfLoxodromeScene.ts — Hopf Loxodrome (linked circles tracing rhumb lines on S²).
//
// An exact conformal R³ -> S³ -> S² SDF of discrete Hopf fibers whose basepoints on S²
// trace two antipodal spherical loxodromes (rhumb lines crossing every meridian at a
// constant compass angle). Because exact spherical arc length along a loxodrome is
// proportional to latitude λ = asin(w_z), spacing fibers uniformly in λ yields exact
// equal geodesic spacing on S² and S³ — spiraling seamlessly from sweeping outer arches
// down into a tight central vortex without polar bunching.
//
// Two intertwined antipodal loxodromes (phase 0 in deep antique patinated bronze, phase π
// in dark brushed gunmetal) rest on a dark-stone plinth inside an enclosed gallery room.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

const FIBERS_PER_SPIRAL = 28;
const SCULPT_SCALE = 0.56;
const LAM_MIN = -0.14;
const LAM_MAX = 1.36;
const LOX_SLOPE = 0.24;
const LOX_RHO = 0.036;

// Precompute the 28 exact arc-length-uniform unit basepoints on S² for phase = 0
// (uniform latitude lambda => exact uniform geodesic arc length along psi = m*theta).
// Arbitrary phase simply rotates w.xy once by -phase before the loop, removing all
// sin/cos/log calls from the inner raymarch step.
const LOX_BASEPOINTS: Array<[number, number, number]> = Array.from({ length: FIBERS_PER_SPIRAL }, (_, j) => {
    const t = j / (FIBERS_PER_SPIRAL - 1);
    const lam = LAM_MIN + (LAM_MAX - LAM_MIN) * t;
    const fz = Math.sin(lam);
    const r = Math.cos(lam);
    const psi = 0.5 * Math.log((1 + fz) / (1 - fz));
    const th = psi / LOX_SLOPE;
    return [r * Math.cos(th), r * Math.sin(th), fz];
});

const LOX_GLSL_ARRAY = LOX_BASEPOINTS
    .map(([x, y, z]) => `vec3(${x.toFixed(6)}, ${y.toFixed(6)}, ${z.toFixed(6)})`)
    .join(',\n    ');

/**
 * Exact conformal SDF for 28 equally-spaced Hopf circles tracing a spherical loxodrome
 * psi = LOX_SLOPE * (theta - phase) on S² across latitude lambda in [LAM_MIN, LAM_MAX].
 * Uses the exact same globally-1-Lipschitz (1 + |q|²)-damped conformal pullback as hopfTorus.
 */
export const hopfLoxodrome = defineSDF({
    name: 'hopfLoxodrome',
    params: [
        { name: 'phase', kind: 'scalar', shape: 'number', required: true },
        { name: 'rho', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'scale', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
const vec3 LOX_PTS[${FIBERS_PER_SPIRAL}] = vec3[${FIBERS_PER_SPIRAL}](
    ${LOX_GLSL_ARRAY}
);

float hopfLoxodrome_sdf(vec3 p, HopfLoxodrome lx) {
    vec3 q = p / lx.scale;
    float r2 = dot(q, q);
    float invDen = 1.0 / (1.0 + r2);

    // 1. Inverse stereographic projection sigma^-1: R³ -> S³ (x1, x2, x3, x4).
    vec4 X = vec4(2.0 * q, r2 - 1.0) * invDen;

    // 2. Hopf Riemannian submersion pi: S³ -> S²(1).
    vec3 w = vec3(
        2.0 * (X.x * X.z + X.y * X.w),
        2.0 * (X.y * X.z - X.x * X.w),
        (X.x * X.x + X.y * X.y) - (X.z * X.z + X.w * X.w)
    );

    // 3. Rotate w.xy once by -phase and find exact minimum chord distance across all 28
    //    precomputed S² loxodrome basepoints (zero transcendentals inside the loop).
    float cp = cos(lx.phase);
    float sp = sin(lx.phase);
    vec3 wr = vec3(w.x * cp + w.y * sp, -w.x * sp + w.y * cp, w.z);
    float minChord2 = 4.0;
    for (int j = 0; j < ${FIBERS_PER_SPIRAL}; j++) {
        vec3 dw = wr - LOX_PTS[j];
        minChord2 = min(minChord2, dot(dw, dw));
    }

    // 4. Exact S³ geodesic distance and globally-1-Lipschitz conformal pullback to R³.
    float distS3 = asin(clamp(0.5 * sqrt(minChord2), 0.0, 1.0));
    float u = distS3 - lx.rho;
    float onePlusR2 = 1.0 + r2;
    float dLocal = 0.78 * (0.5 * onePlusR2) * u * inversesqrt(1.0 + onePlusR2 * u * u);
    return dLocal * lx.scale;
}
`,
    field: (p, v) => {
        const phase = v.phase as number;
        const rho = v.rho as number;
        const scale = v.scale as number;

        const qx = p[0] / scale, qy = p[1] / scale, qz = p[2] / scale;
        const r2 = qx * qx + qy * qy + qz * qz;
        const invDen = 1 / (1 + r2);
        const x1 = 2 * qx * invDen;
        const x2 = 2 * qy * invDen;
        const x3 = 2 * qz * invDen;
        const x4 = (r2 - 1) * invDen;

        const wx = 2 * (x1 * x3 + x2 * x4);
        const wy = 2 * (x2 * x3 - x1 * x4);
        const wz = (x1 * x1 + x2 * x2) - (x3 * x3 + x4 * x4);

        const cp = Math.cos(phase);
        const sp = Math.sin(phase);
        const wrx = wx * cp + wy * sp;
        const wry = -wx * sp + wy * cp;

        let minChord2 = 4.0;
        for (let j = 0; j < FIBERS_PER_SPIRAL; j++) {
            const [fx, fy, fz] = LOX_BASEPOINTS[j];
            const dx = wrx - fx;
            const dy = wry - fy;
            const dz = wz - fz;
            const c2 = dx * dx + dy * dy + dz * dz;
            if (c2 < minChord2) minChord2 = c2;
        }

        const distS3 = Math.asin(Math.max(0, Math.min(1, 0.5 * Math.sqrt(minChord2))));
        const u = distS3 - rho;
        const onePlusR2 = 1 + r2;
        const dLocal = 0.78 * (0.5 * onePlusR2) * u / Math.sqrt(1 + onePlusR2 * u * u);
        return dLocal * scale;
    },
    marchBound: {
        type: 'sphere',
        values: (v) => {
            // Maximum stereographic radius occurs at minimum latitude LAM_MIN (closest to south pole):
            // cos(2*eta) = sin(LAM_MIN) => eta_max = (pi/2 - LAM_MIN) / 2.
            const etaMax = 0.5 * (Math.PI * 0.5 - LAM_MIN);
            const maxAngle = Math.min(Math.PI * 0.48, Math.PI * 0.25 + 0.5 * (etaMax + (v.rho as number)));
            const rMax = Math.tan(maxAngle) * (v.scale as number);
            return { radius: rMax + 0.10 };
        },
    },
    stepBudget: 192,
});

const ETA_MAX = 0.5 * (Math.PI * 0.5 - LAM_MIN);
const OUTER_R_MAX = Math.tan(Math.PI * 0.25 + 0.5 * (ETA_MAX + LOX_RHO)) * SCULPT_SCALE;
const PLINTH_H = 0.22;
const SCULPT_CENTER_Y = PLINTH_H + 0.12 + OUTER_R_MAX * 0.94;
const SCULPT_ROT = { axis: [1, 0, 0] as [number, number, number], angle: -0.32 };

export const hopfLoxodromeScene: SceneDescription = {
    id: 'hopf-loxodrome',
    name: 'Hopf Loxodrome (bronze & gunmetal spiral)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Enclosed minimalist museum gallery room (matching companion space to hopf-fibration).
        {
            type: 'plane',
            name: 'gallery_floor',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'gallery_floor',
        },
        {
            type: 'plane',
            name: 'gallery_back_wall',
            parameters: { normal: [0, 0, 1], offset: 3.8 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_front_wall',
            parameters: { normal: [0, 0, -1], offset: 7.8 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_left_wall',
            parameters: { normal: [1, 0, 0], offset: 5.0 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_right_wall',
            parameters: { normal: [-1, 0, 0], offset: 5.0 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_ceiling',
            parameters: { normal: [0, -1, 0], offset: 5.8 },
            material: 'gallery_ceiling',
        },

        // Turned dark-stone museum plinth with inlaid gunmetal collar and bronze mounting stem.
        {
            type: 'cylinder',
            name: 'plinth_base',
            parameters: { radius: 0.84, halfHeight: PLINTH_H * 0.5 },
            material: 'plinth_stone',
            transform: { position: [0, PLINTH_H * 0.5, 0] },
        },
        {
            type: 'cylinder',
            name: 'plinth_gunmetal_ring',
            parameters: { radius: 0.85, halfHeight: 0.012 },
            material: 'gunmetal',
            transform: { position: [0, PLINTH_H - 0.012, 0] },
        },
        {
            type: 'cylinder',
            name: 'mounting_stem',
            parameters: { radius: 0.030, halfHeight: 0.22 },
            material: 'cast_bronze',
            transform: { position: [0, PLINTH_H + 0.20, 0] },
        },

        // Hero: twin antipodal loxodrome Hopf spirals (56 linked Villarceau circles total):
        //   Spiral A (phase 0):  28 fibers in deep antique patinated cast bronze
        //   Spiral B (phase pi): 28 fibers in dark brushed gunmetal steel
        {
            type: hopfLoxodrome,
            name: 'loxodrome_bronze',
            parameters: { phase: 0.0, rho: LOX_RHO, scale: SCULPT_SCALE },
            material: 'cast_bronze',
            transform: { position: [0, SCULPT_CENTER_Y, 0], rotation: SCULPT_ROT },
        },
        {
            type: hopfLoxodrome,
            name: 'loxodrome_gunmetal',
            parameters: { phase: Math.PI, rho: LOX_RHO, scale: SCULPT_SCALE },
            material: 'gunmetal',
            transform: { position: [0, SCULPT_CENTER_Y, 0], rotation: SCULPT_ROT },
        },
    ],
    materials: {
        gallery_floor: {
            model: 'lambert',
            albedo: [0.085, 0.087, 0.092],
        },
        gallery_wall: {
            model: 'lambert',
            albedo: [0.16, 0.155, 0.15],
        },
        gallery_ceiling: {
            model: 'lambert',
            albedo: [0.11, 0.11, 0.115],
        },
        plinth_stone: {
            model: 'lambert',
            albedo: [0.065, 0.068, 0.074],
        },
        cast_bronze: {
            model: 'ggx',
            f0: [0.54, 0.33, 0.17],
            roughness: 0.20,
        },
        gunmetal: {
            model: 'ggx',
            f0: [0.22, 0.24, 0.27],
            roughness: 0.15,
        },
    },
    lights: [
        // Warm 3400 K gallery key disk casting intricate spiral shadows across the gallery floor & wall.
        {
            kind: 'disk',
            position: [-2.8, 3.8, 2.8],
            normal: [0.56, -0.60, -0.57],
            radius: 0.38,
            emission: blackbody(3400, 102),
        },
        // Broad overhead museum skylight softbox for smooth metallic rolloff along the spiral arches.
        {
            kind: 'quad',
            corner: [-2.2, 5.65, -0.8],
            edge1: [4.4, 0, 0],
            edge2: [0, 0, 3.6],
            emission: blackbody(4600, 8.8),
        },
        // Cool-neutral right studio scrim card catching crisp rim highlights on the dark gunmetal.
        {
            kind: 'quad',
            corner: [4.85, 0.5, 2.2],
            edge1: [0, 3.8, 0],
            edge2: [0, 0, -4.4],
            emission: [2.5, 2.8, 3.3],
        },
    ],
};

export const hopfLoxodromeStrategy: RenderStrategy = {
    id: 'gallery-dof',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 38 * Math.PI / 180,
            aperture: 0.024,
            focusDistance: 5.95,
            position: [1.05, 2.28, 5.82],
            target: [0.0, SCULPT_CENTER_Y - 0.16, 0.0],
        },
        maxBounces: 6,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 0.94 } },
};

export const hopfLoxodromeSharpStrategy: RenderStrategy = {
    ...hopfLoxodromeStrategy,
    id: 'pinhole',
    measurement: {
        ...hopfLoxodromeStrategy.measurement,
        camera: {
            type: 'pinhole',
            fov: 38 * Math.PI / 180,
            position: [1.05, 2.28, 5.82],
            target: [0.0, SCULPT_CENTER_Y - 0.16, 0.0],
        },
    },
};
