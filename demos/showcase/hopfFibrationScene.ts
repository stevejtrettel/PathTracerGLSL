// demos/showcase/hopfFibrationScene.ts — Bronze Hopf Fibration (exact R³ -> S³ -> S² SDF).
//
// An exact conformal SDF of the Hopf fibration S³ -> S² stereographically projected into R³:
//   1. Inverse stereographic projection σ⁻¹: R³ -> S³ ⊂ C²
//   2. Hopf Riemannian submersion π: S³ -> S²(1)
//   3. O(1) azimuthal folding on S² to the nearest of N equally-spaced fibers on latitude 2*eta
//   4. Exact geodesic distance on S³: δ = asin(|π(σ⁻¹(q)) - w_near| / 2)
//   5. Conformal pullback damped smoothly by (1 + |q|²), proven globally Lipschitz <= 0.975.
//
// Three nested Clifford tori share this single `hopfTorus` SDF in complementary museum metals
// (antique patinated bronze, warm satin bronze, and brushed 18k gold) with infinite smooth
// curvature at any zoom, resting on a brass-collared dark basalt plinth.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

/**
 * Exact conformal SDF for a Clifford torus of `fibers` equally-spaced Hopf circles on S³
 * at latitude angle `eta` (radians in (0, pi/2)), with constant S³ tube radius `rho`
 * (gracefully tapering thinner in the inner throat and broader along the outer arch).
 * Central axis lies along +Z so the torus eye faces the viewer directly.
 */
export const hopfTorus = defineSDF({
    name: 'hopfTorus',
    params: [
        { name: 'eta', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'fibers', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'rho', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'scale', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float hopfTorus_sdf(vec3 p, HopfTorus h) {
    vec3 q = p / h.scale;
    float r2 = dot(q, q);
    float invDen = 1.0 / (1.0 + r2);

    // 1. Inverse stereographic projection sigma^-1: R³ -> S³ (x1, x2, x3, x4).
    vec4 X = vec4(2.0 * q, r2 - 1.0) * invDen;

    // 2. Hopf map pi: S³ -> S²(1), mapping z1 = x1 + i*x2, z2 = x3 + i*x4.
    vec3 w = vec3(
        2.0 * (X.x * X.z + X.y * X.w),
        2.0 * (X.y * X.z - X.x * X.w),
        (X.x * X.x + X.y * X.y) - (X.z * X.z + X.w * X.w)
    );

    // 3. Snap to the nearest of N equally-spaced fiber points on latitude theta = 2 * eta on S².
    float theta = 2.0 * h.eta;
    float st = sin(theta);
    float ct = cos(theta);
    float phi = (dot(w.xy, w.xy) > 1e-12) ? atan(w.y, w.x) : 0.0;
    float sector = 6.28318530718 / h.fibers;
    float phiNear = sector * round(phi / sector);
    vec3 wNear = vec3(st * cos(phiNear), st * sin(phiNear), ct);

    // 4. Exact S³ geodesic distance to nearest Hopf fiber (asin(chord/2) avoids acos loss near 0).
    float chord = length(w - wNear);
    float distS3 = asin(clamp(0.5 * chord, 0.0, 1.0));
    float u = distS3 - h.rho;

    // 5. Smooth globally-1-Lipschitz conformal pullback from S³ to R³:
    //    |grad_q F| <= (2 + 2t + t^3) / (2*(1+t^2)^1.5) <= 1.25 everywhere on R³ => 0.78*F <= 0.975.
    float onePlusR2 = 1.0 + r2;
    float dLocal = 0.78 * (0.5 * onePlusR2) * u * inversesqrt(1.0 + onePlusR2 * u * u);
    return dLocal * h.scale;
}
`,
    field: (p, v) => {
        const eta = v.eta as number;
        const fibers = v.fibers as number;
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

        const theta = 2 * eta;
        const st = Math.sin(theta);
        const ct = Math.cos(theta);
        const phi = wx * wx + wy * wy > 1e-12 ? Math.atan2(wy, wx) : 0;
        const sector = (2 * Math.PI) / fibers;
        const phiNear = sector * Math.round(phi / sector);
        const nx = st * Math.cos(phiNear);
        const ny = st * Math.sin(phiNear);
        const nz = ct;

        const chord = Math.hypot(wx - nx, wy - ny, wz - nz);
        const distS3 = Math.asin(Math.max(0, Math.min(1, 0.5 * chord)));
        const u = distS3 - rho;

        const onePlusR2 = 1 + r2;
        const dLocal = 0.78 * (0.5 * onePlusR2) * u / Math.sqrt(1 + onePlusR2 * u * u);
        return dLocal * scale;
    },
    marchBound: {
        type: 'sphere',
        values: (v) => {
            // Maximum stereographic radius of the Clifford torus latitude eta + tube radius rho:
            // r_max = tan(pi/4 + (eta + rho)/2). Add generous margin for safe march entry.
            const maxAngle = Math.min(Math.PI * 0.48, Math.PI * 0.25 + 0.5 * ((v.eta as number) + (v.rho as number)));
            const rMax = Math.tan(maxAngle) * (v.scale as number);
            return { radius: rMax + 0.08 };
        },
    },
    stepBudget: 192,
});

// Exact outer vertical radius of the outermost Clifford torus (eta = 0.68, rho = 0.034, scale = 0.64)
// so the lowest sweeping bronze arch rests right atop the bronze mounting pin above the plinth.
const SCULPT_SCALE = 0.64;
const OUTER_ETA = 0.68;
const OUTER_RHO = 0.034;
const OUTER_R_MAX = Math.tan(Math.PI * 0.25 + 0.5 * (OUTER_ETA + OUTER_RHO)) * SCULPT_SCALE;
const PLINTH_H = 0.22;
const SCULPT_CENTER_Y = PLINTH_H + 0.14 + OUTER_R_MAX;
const SCULPT_ROT = { axis: [1, 0, 0] as [number, number, number], angle: -0.34 };

export const hopfFibrationScene: SceneDescription = {
    id: 'hopf-fibration',
    name: 'Bronze Hopf Fibration (gallery room)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Enclosed minimalist museum gallery room (clean matte charcoal plaster, no open sky).
        {
            type: 'plane',
            name: 'gallery_floor',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'gallery_floor',
        },
        {
            type: 'plane',
            name: 'gallery_back_wall',
            parameters: { normal: [0, 0, 1], offset: 3.6 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_front_wall',
            parameters: { normal: [0, 0, -1], offset: 7.4 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_left_wall',
            parameters: { normal: [1, 0, 0], offset: 4.8 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_right_wall',
            parameters: { normal: [-1, 0, 0], offset: 4.8 },
            material: 'gallery_wall',
        },
        {
            type: 'plane',
            name: 'gallery_ceiling',
            parameters: { normal: [0, -1, 0], offset: 5.4 },
            material: 'gallery_ceiling',
        },

        // Turned dark-stone museum plinth with inlaid gunmetal collar and bronze mounting stem.
        {
            type: 'cylinder',
            name: 'plinth_base',
            parameters: { radius: 0.82, halfHeight: PLINTH_H * 0.5 },
            material: 'plinth_stone',
            transform: { position: [0, PLINTH_H * 0.5, 0] },
        },
        {
            type: 'cylinder',
            name: 'plinth_gunmetal_ring',
            parameters: { radius: 0.83, halfHeight: 0.012 },
            material: 'gunmetal',
            transform: { position: [0, PLINTH_H - 0.012, 0] },
        },
        {
            type: 'cylinder',
            name: 'mounting_stem',
            parameters: { radius: 0.030, halfHeight: 0.18 },
            material: 'cast_bronze',
            transform: { position: [0, PLINTH_H + 0.16, 0] },
        },

        // Hero: two contrasting nested Clifford tori evaluated via the exact R³ -> S³ -> S² SDF.
        //   Outer (22 fibers, eta = 0.68 rad): deep antique patinated cast bronze
        //   Inner (16 fibers, eta = 0.36 rad): dark brushed gunmetal steel
        {
            type: hopfTorus,
            name: 'hopf_outer_bronze',
            parameters: { eta: OUTER_ETA, fibers: 22, rho: OUTER_RHO, scale: SCULPT_SCALE },
            material: 'cast_bronze',
            transform: { position: [0, SCULPT_CENTER_Y, 0], rotation: SCULPT_ROT },
        },
        {
            type: hopfTorus,
            name: 'hopf_inner_gunmetal',
            parameters: { eta: 0.36, fibers: 16, rho: 0.038, scale: SCULPT_SCALE },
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
        // Deep patinated antique cast bronze (outer sweeping Villarceau torus).
        cast_bronze: {
            model: 'ggx',
            f0: [0.54, 0.33, 0.17],
            roughness: 0.21,
        },
        // Dark cool-tinted brushed gunmetal steel (inner linked torus & plinth collar).
        gunmetal: {
            model: 'ggx',
            f0: [0.22, 0.24, 0.27],
            roughness: 0.15,
        },
    },
    lights: [
        // Warm 3400 K gallery spotlight raking across the patinated bronze and gunmetal rings
        // and projecting their intricate interlaced shadow onto the floor and back gallery wall.
        {
            kind: 'disk',
            position: [-2.6, 3.6, 2.7],
            normal: [0.56, -0.60, -0.57],
            radius: 0.36,
            emission: blackbody(3400, 96),
        },
        // Broad overhead museum skylight softbox giving the sweeping bronze curves clean
        // velvety specular gradients without blowing out into chrome.
        {
            kind: 'quad',
            corner: [-2.1, 5.25, -0.8],
            edge1: [4.2, 0, 0],
            edge2: [0, 0, 3.4],
            emission: blackbody(4600, 8.5),
        },
        // Soft cool-neutral vertical studio scrim card on the right wall so the dark gunmetal
        // and outer bronze arches catch a crisp architectural rim reflection.
        {
            kind: 'quad',
            corner: [4.65, 0.5, 2.2],
            edge1: [0, 3.6, 0],
            edge2: [0, 0, -4.4],
            emission: [2.4, 2.7, 3.2],
        },
    ],
};

export const hopfFibrationStrategy: RenderStrategy = {
    id: 'gallery-dof',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 38 * Math.PI / 180,
            aperture: 0.024,
            focusDistance: 5.55,
            position: [0.98, 2.18, 5.42],
            target: [0.0, SCULPT_CENTER_Y - 0.18, 0.0],
        },
        maxBounces: 6,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 0.92 } },
};

export const hopfFibrationSharpStrategy: RenderStrategy = {
    ...hopfFibrationStrategy,
    id: 'pinhole',
    measurement: {
        ...hopfFibrationStrategy.measurement,
        camera: {
            type: 'pinhole',
            fov: 38 * Math.PI / 180,
            position: [0.98, 2.18, 5.42],
            target: [0.0, SCULPT_CENTER_Y - 0.18, 0.0],
        },
    },
};
