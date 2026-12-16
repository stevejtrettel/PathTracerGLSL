// demos/showcase/hopfInfinityScene.ts — Hopf Loxodrome Through Infinity (twilight spiral).
//
// Exact O(1) conformal SDF of discrete Hopf circles tracing a spherical loxodrome
// psi = m * (theta - phase) on S² where the South Pole (w_z = -1) maps stereographically
// to the straight line through infinity and the North Pole (w_z = +1) maps to the unit
// circle. Viewed obliquely with the infinite axis tilted diagonally across the left of
// the frame, the largest circles sweep out past the left and lower-left margins in a
// dense pleated fan while successive turns coil cleanly into the central vortex.
//
// In Mercator coordinates (phi, psi) = (atan2(w_y, w_x), atanh(w_z)), the loxodrome is a
// periodic straight line psi = m * (phi + 2*pi*k), so the entire family evaluates in O(1)
// with zero loops over fibers. An analytic polar-cap pullback (psi >= psiMin) keeps the
// infinite axis hollow without a zero-radius singularity, and the local conformal factor
// scale = 0.25 * (1 + r²) * |w_xy| stays strictly 1-Lipschitz globally on R³.
//
// Neutral matte off-white ceramic lets the warm sunset-apricot to dusty-teal twilight sky
// and low golden directional sun paint cool petrol-teal shadows on the sweeping outer wing
// and warm amber multi-bounce glow deep inside the coiled spiral eye.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

// Anchor the outermost sweeping lobe (psi = PSI_MIN) at world azimuth phi_end = 1.85 rad
// (left-and-slightly-back) so the giant outer circles fan massively across the left &
// lower-left while staying cleanly in front of the camera and leaving the entire right
// twilight sky unobstructed.
const LOX_SLOPE = 0.50;
const LOX_PSI_MIN = -2.35;
const LOX_PHI_END = 1.85;
const LOX_PHASE = LOX_PHI_END - LOX_PSI_MIN / LOX_SLOPE;

// Tilt the infinite axis (+Y) 27 deg CCW around +Z so it runs from upper-left to lower-center.
const AXIS_ANGLE = 0.47;
const CA = Math.cos(AXIS_ANGLE);
const SA = Math.sin(AXIS_ANGLE);
const rotZ = (p: [number, number, number]): [number, number, number] => [
    p[0] * CA - p[1] * SA,
    p[0] * SA + p[1] * CA,
    p[2],
];

const CAM_POS = rotZ([2.85, 1.15, 11.60]);
const CAM_TARGET = rotZ([0.95, -0.05, 0.0]);
const FOCUS_DIST = Math.hypot(
    CAM_POS[0] - CAM_TARGET[0],
    CAM_POS[1] - CAM_TARGET[1],
    CAM_POS[2] - CAM_TARGET[2],
);

/**
 * Exact O(1) Hopf loxodrome SDF in Mercator coordinates (phi, psi) on S².
 * Local +Y maps to the South Pole Hopf fiber through infinity; the unit circle in the
 * local XZ plane maps to the North Pole. Bounded by `boundR` for finite marchBound enclosure.
 */
export const hopfInfinity = defineSDF({
    name: 'hopfInfinity',
    params: [
        { name: 'slope', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'perTurn', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'ribR', kind: 'scalar', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'phase', kind: 'scalar', shape: 'number', required: false, default: 0.0 },
        { name: 'psiMin', kind: 'scalar', shape: 'number', required: true },
        { name: 'boundR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float hopfInfinity_sdf(vec3 p, HopfInfinity h) {
    // Map local (x, y, z) -> stereographic (x, z, y) so local +Y is the straight axis through infinity.
    vec3 q = vec3(p.x, p.z, p.y);
    float r2 = dot(q, q);
    float invDen = 1.0 / (1.0 + r2);

    // 1. Inverse stereographic projection sigma^-1: R³ -> S³.
    vec4 X = vec4(2.0 * q, r2 - 1.0) * invDen;

    // 2. Hopf Riemannian submersion pi: S³ -> S²(1).
    vec3 w = vec3(
        2.0 * (X.x * X.z + X.y * X.w),
        2.0 * (X.y * X.z - X.x * X.w),
        (X.x * X.x + X.y * X.y) - (X.z * X.z + X.w * X.w)
    );

    float wxy = length(w.xy);
    float scale = 0.25 * (1.0 + r2) * wxy;
    float m = h.slope;
    float normM = sqrt(1.0 + m * m);
    float invNorm = 1.0 / normM;
    float du = (6.28318530718 * normM) / h.perTurn;

    float wzClamped = clamp(w.z, -0.999998, 0.999998);
    float psi = 0.5 * log((1.0 + wzClamped) / (1.0 - wzClamped));

    float dm;
    if (wxy < 1e-6) {
        dm = 3.14159265359 * m * invNorm - h.ribR;
    } else {
        float phi = atan(w.y, w.x) - h.phase;
        float k0 = round((psi / m - phi) / 6.28318530718);
        float uMin = (h.psiMin / m + m * h.psiMin) * invNorm;

        float best = 1e9;
        for (int dk = -1; dk <= 1; dk++) {
            float th = phi + 6.28318530718 * (k0 + float(dk));
            float uAlong = (th + m * psi) * invNorm;
            float uAcross = (-m * th + psi) * invNorm;
            float uSnap = max(du * round(uAlong / du), uMin);
            best = min(best, length(vec2(uAlong - uSnap, uAcross)));
        }
        // Smoothly widen ribs along the sweeping outer wing (psi < -0.55) into a cohesive
        // pleated wall while keeping all coiled inner turns crisp and open.
        float tWall = clamp((-psi - 0.55) / 1.15, 0.0, 1.0);
        tWall = tWall * tWall * (3.0 - 2.0 * tWall);
        float rad = mix(h.ribR, 0.48 * du, tWall);
        dm = best - rad;
    }

    // Globally 1-Lipschitz conformal pullback from Mercator coordinates to R³.
    float dmSafe = dm * inversesqrt(1.0 + 2.5 * dm * dm);
    float dHopf = 0.74 * scale * dmSafe;

    // Analytic polar-cap pullback (psi >= psiMin) keeps the infinite axis strictly hollow.
    if (psi < h.psiMin) {
        float angGap = 2.0 * (atan(exp(h.psiMin)) - atan(exp(psi)));
        float onePlusR2 = 1.0 + r2;
        float dCap = 0.70 * 0.25 * onePlusR2 * angGap * inversesqrt(1.0 + 0.5 * onePlusR2 * angGap * angGap);
        dHopf = max(dHopf, dCap);
    }

    return max(dHopf, length(p) - h.boundR);
}
`,
    field: (p, v) => {
        const m = v.slope as number;
        const perTurn = v.perTurn as number;
        const ribR = v.ribR as number;
        const phase = v.phase as number;
        const psiMin = v.psiMin as number;
        const boundR = v.boundR as number;

        const qx = p[0], qy = p[2], qz = p[1];
        const r2 = qx * qx + qy * qy + qz * qz;
        const invDen = 1 / (1 + r2);
        const x1 = 2 * qx * invDen;
        const x2 = 2 * qy * invDen;
        const x3 = 2 * qz * invDen;
        const x4 = (r2 - 1) * invDen;

        const wx = 2 * (x1 * x3 + x2 * x4);
        const wy = 2 * (x2 * x3 - x1 * x4);
        const wz = (x1 * x1 + x2 * x2) - (x3 * x3 + x4 * x4);

        const wxy = Math.hypot(wx, wy);
        const scale = 0.25 * (1 + r2) * wxy;
        const normM = Math.sqrt(1 + m * m);
        const invNorm = 1 / normM;
        const du = (2 * Math.PI * normM) / perTurn;

        const wzc = Math.max(-0.999998, Math.min(0.999998, wz));
        const psi = 0.5 * Math.log((1 + wzc) / (1 - wzc));

        let dm: number;
        if (wxy < 1e-6) {
            dm = Math.PI * m * invNorm - ribR;
        } else {
            const phi = Math.atan2(wy, wx) - phase;
            const k0 = Math.round((psi / m - phi) / (2 * Math.PI));
            const uMin = (psiMin / m + m * psiMin) * invNorm;
            let best = 1e9;
            for (let dk = -1; dk <= 1; dk++) {
                const th = phi + 2 * Math.PI * (k0 + dk);
                const uAlong = (th + m * psi) * invNorm;
                const uAcross = (-m * th + psi) * invNorm;
                const uSnap = Math.max(du * Math.round(uAlong / du), uMin);
                const dist = Math.hypot(uAlong - uSnap, uAcross);
                if (dist < best) best = dist;
            }
            let tWall = Math.max(0, Math.min(1, (-psi - 0.55) / 1.15));
            tWall = tWall * tWall * (3 - 2 * tWall);
            const rad = ribR + (0.48 * du - ribR) * tWall;
            dm = best - rad;
        }

        const dmSafe = dm / Math.sqrt(1 + 2.5 * dm * dm);
        let dHopf = 0.74 * scale * dmSafe;
        if (psi < psiMin) {
            const angGap = 2 * (Math.atan(Math.exp(psiMin)) - Math.atan(Math.exp(psi)));
            const onePlusR2 = 1 + r2;
            const dCap = 0.70 * 0.25 * onePlusR2 * angGap / Math.sqrt(1 + 0.5 * onePlusR2 * angGap * angGap);
            dHopf = Math.max(dHopf, dCap);
        }
        return Math.max(dHopf, Math.hypot(p[0], p[1], p[2]) - boundR);
    },
    marchBound: {
        type: 'sphere',
        values: (v) => ({ radius: (v.boundR as number) + 0.2 }),
    },
    stepBudget: 256,
});

export const hopfInfinityScene: SceneDescription = {
    id: 'hopf-infinity',
    name: 'Hopf Loxodrome Through Infinity (twilight spiral)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        {
            type: hopfInfinity,
            name: 'hopf_infinity_spiral',
            parameters: {
                slope: LOX_SLOPE,
                perTurn: 84,
                ribR: 0.012,
                phase: LOX_PHASE,
                psiMin: LOX_PSI_MIN,
                boundR: 28.0,
            },
            material: 'matte_ceramic',
            transform: { rotation: { axis: [0, 0, 1], angle: AXIS_ANGLE } },
        },
    ],
    materials: {
        // Pure neutral matte ceramic so the deep petrol-teal outer shadows and warm golden
        // core glow emerge naturally from multi-bounce twilight light transport.
        matte_ceramic: {
            model: 'lambert',
            albedo: [0.80, 0.83, 0.86],
        },
    },
    lights: [
        // Warm low 2150 K sunset sun shining from back-right-lower through the open coiled
        // ribs into the inner spiral eye, while leaving the front-facing giant left pleated
        // wing in deep velvety petrol-teal twilight shadow.
        {
            kind: 'directional',
            direction: [-0.46, 0.22, 0.86],
            emission: blackbody(2150, 14.0),
        },
    ],
    // Physically asymmetric twilight sky dome:
    //  - Facing the sunset (dir.z < 0): glowing apricot-amber horizon transitioning to deep
    //    dusty petrol-teal in the upper-right sky.
    //  - Behind the camera (dir.z > 0, Earth's shadow): deep velvety petrol-teal keeping the
    //    front-left pleated wing moody while softly rim-lighting the upper coiled ribs.
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source: `mix(
                vec3(1.42, 0.55, 0.15),
                mix(vec3(0.03, 0.14, 0.20), vec3(0.14, 0.31, 0.38), smoothstep(-0.05, 0.78, dir.y)),
                smoothstep(-0.20, 0.46, dir.y * 0.70 + dir.x * 0.64 + 1.25 * max(0.0, dir.z))
            )`,
        },
        intensity: 1.05,
        sampleAsLight: true,
    },
};

export const hopfInfinityStrategy: RenderStrategy = {
    id: 'twilight',
    measurement: {
        camera: {
            type: 'pinhole',
            fov: 43 * Math.PI / 180,
            position: CAM_POS,
            target: CAM_TARGET,
        },
        maxBounces: 8,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'khronos', exposure: 1.0 } },
};

/** Key 2: subtle thin-lens depth of field softening the sweeping foreground & distant ribs. */
export const hopfInfinityDofStrategy: RenderStrategy = {
    ...hopfInfinityStrategy,
    id: 'twilight-dof',
    measurement: {
        ...hopfInfinityStrategy.measurement,
        camera: {
            type: 'thinlens',
            fov: 43 * Math.PI / 180,
            aperture: 0.055,
            focusDistance: FOCUS_DIST,
            position: CAM_POS,
            target: CAM_TARGET,
        },
    },
};
