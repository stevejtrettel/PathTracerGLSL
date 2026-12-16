// demos/showcase/sunlitCloisterScene.ts — Sunlit Cloister (volumetric god-rays).
//
// A vaulted Romanesque limestone cloister corridor pierced along its right flank by four
// carved semicircular arches. Late-afternoon sunlight (4100 K directional) rakes diagonally
// through the openings into a dusty interior haze (forward Mie Henyey-Greenstein scattering,
// g = 0.72), carving crisp golden shafts of light across the worn flagstone floor and a
// bronze-and-stone basin while cool sky bounces softly into the vaulted shadows.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

// Cloister architectural dimensions (metres).
const CORRIDOR_HALF_W = 1.68;     // inner wall-to-wall width = 3.36 m
const WALL_HALF_THICK = 0.26;     // arcade wall thickness = 0.52 m
const WALL_X = CORRIDOR_HALF_W + WALL_HALF_THICK;
const WALL_H = 4.65;
const ARCH_BAY = 2.25;            // center-to-center bay spacing
const ARCH_Z0 = 1.35;             // frontmost arch z (4 bays: +1.35, -0.90, -3.15, -5.40)
const ARCH_SPRING_Y = 1.88;
const ARCH_R = 0.60;              // clear semicircular arch opening radius (width 1.20 m)
const VAULT_SPRING_Y = 2.85;      // barrel vault springs seamlessly from walls

/**
 * Right colonnade wall pierced by 4 Romanesque semicircular arches with stepped inner/outer
 * archivolt moldings, carved impost ledges, and a continuous stone cornice.
 * Local origin at (WALL_X, 0, -2.025) so the 4 bays sit symmetrically in z ∈ [-4.5, +4.5].
 * Exact 1-Lipschitz CSG (clamped cell repetition stays strictly inside each bay).
 */
export const cloisterArcade = defineSDF({
    name: 'cloisterArcade',
    params: [
        { name: 'halfThick', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'height', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfLen', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'bay', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'archR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'springY', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float cloister_arch_2d(vec2 q, float r, float springY) {
    float dy = max(q.y - springY, 0.0);
    if (q.y > springY) {
        return length(vec2(q.x, dy)) - r;
    }
    return abs(q.x) - r;
}

float cloisterArcade_sdf(vec3 p, CloisterArcade a) {
    // Base wall slab covering y in [0, height], z in [-halfLen, halfLen], bevel 0.015.
    float bv = 0.015;
    vec3 bw = abs(p - vec3(0.0, 0.5 * a.height, 0.0)) - vec3(a.halfThick - bv, 0.5 * a.height - bv, a.halfLen - bv);
    float wall = length(max(bw, 0.0)) + min(max(bw.x, max(bw.y, bw.z)), 0.0) - bv;

    // Clamped 4-bay repetition centered on (-1.5, -0.5, +0.5, +1.5) * bay.
    float cell = clamp(floor(p.z / a.bay) + 0.5, -1.5, 1.5);
    float cz = p.z - cell * a.bay;

    // Inner full-depth arch cutout (clean through-opening down to floor).
    float archCore = cloister_arch_2d(vec2(cz, p.y), a.archR, a.springY);
    float d = max(wall, -archCore);

    // Stepped outer/inner archivolt recess (carved Romanesque double-order reveal).
    float archOuter = cloister_arch_2d(vec2(cz, p.y), a.archR + 0.11, a.springY);
    float recessDepth = a.halfThick - 0.14;
    float reveal = max(archOuter, recessDepth - abs(p.x));
    d = max(d, -reveal);

    // Subtle protruding cornice ledge near the vault springing line.
    vec3 bc = abs(p - vec3(0.0, 2.86, 0.0)) - vec3(a.halfThick + 0.05, 0.065, a.halfLen - 0.01);
    float cornice = length(max(bc, 0.0)) + min(max(bc.x, max(bc.y, bc.z)), 0.0) - 0.01;
    d = min(d, cornice);

    // Pier impost moldings at arch springing height (between arches, at pier centers).
    float pierCell = clamp(round(p.z / a.bay), -2.0, 2.0);
    float pz = p.z - pierCell * a.bay;
    vec3 bi = abs(vec3(p.x, p.y - a.springY, pz)) - vec3(a.halfThick + 0.035, 0.05, 0.44);
    float impost = length(max(bi, 0.0)) + min(max(bi.x, max(bi.y, bi.z)), 0.0) - 0.012;
    d = min(d, impost);

    return d;
}
`,
    field: (p, v) => {
        const ht = v.halfThick as number;
        const h = v.height as number;
        const hl = v.halfLen as number;
        const bay = v.bay as number;
        const r = v.archR as number;
        const sy = v.springY as number;

        const arch2d = (qx: number, qy: number, ar: number) =>
            qy > sy ? Math.hypot(qx, qy - sy) - ar : Math.abs(qx) - ar;

        const box3 = (x: number, y: number, z: number, hx: number, hy: number, hz: number, bv: number) => {
            const dx = Math.abs(x) - hx;
            const dy = Math.abs(y) - hy;
            const dz = Math.abs(z) - hz;
            return Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0))
                + Math.min(Math.max(dx, dy, dz), 0) - bv;
        };

        const bv = 0.015;
        let d = box3(p[0], p[1] - 0.5 * h, p[2], ht - bv, 0.5 * h - bv, hl - bv, bv);

        const cell = Math.max(-1.5, Math.min(1.5, Math.floor(p[2] / bay) + 0.5));
        const cz = p[2] - cell * bay;

        const archCore = arch2d(cz, p[1], r);
        d = Math.max(d, -archCore);

        const archOuter = arch2d(cz, p[1], r + 0.11);
        const reveal = Math.max(archOuter, (ht - 0.14) - Math.abs(p[0]));
        d = Math.max(d, -reveal);

        const cornice = box3(p[0], p[1] - 2.86, p[2], ht + 0.05, 0.065, hl - 0.01, 0.01);
        d = Math.min(d, cornice);

        const pierCell = Math.max(-2, Math.min(2, Math.round(p[2] / bay)));
        const pz = p[2] - pierCell * bay;
        const impost = box3(p[0], p[1] - sy, pz, ht + 0.035, 0.05, 0.44, 0.012);
        d = Math.min(d, impost);

        return d;
    },
    marchBound: {
        type: 'box',
        values: (v) => ({
            halfSize: [
                (v.halfThick as number) + 0.12,
                (v.height as number) + 0.15,
                (v.halfLen as number) + 0.12,
            ],
        }),
    },
    stepBudget: 192,
});

/**
 * Overhead Romanesque barrel vault with protruding transverse stone ribs aligned to the
 * arcade piers. Local origin sits at the vault center axis (0, VAULT_SPRING_Y, -2.025).
 */
export const cloisterVault = defineSDF({
    name: 'cloisterVault',
    params: [
        { name: 'innerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'thick', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'halfLen', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'bay', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float cloisterVault_sdf(vec3 p, CloisterVault v) {
    float r = length(p.xy);
    // Upper semicircular stone barrel shell: r in [innerR, innerR + thick], y >= -0.02.
    float shellR = max(v.innerR - r, r - (v.innerR + v.thick));
    float shell = max(max(shellR, -p.y - 0.02), abs(p.z) - v.halfLen);

    // Transverse stone arch ribs aligned with every arcade pier.
    float pierCell = clamp(round(p.z / v.bay), -2.0, 2.0);
    float pz = p.z - pierCell * v.bay;
    float ribR = max((v.innerR - 0.15) - r, r - (v.innerR + 0.08));
    vec2 rq = vec2(ribR, abs(pz) - 0.11);
    float rib = length(max(rq, 0.0)) + min(max(rq.x, rq.y), 0.0) - 0.015;
    rib = max(rib, -p.y - 0.02);

    return min(shell, rib);
}
`,
    field: (p, v) => {
        const ir = v.innerR as number;
        const th = v.thick as number;
        const hl = v.halfLen as number;
        const bay = v.bay as number;
        const r = Math.hypot(p[0], p[1]);

        const shell = Math.max(Math.max(ir - r, r - (ir + th)), -p[1] - 0.02, Math.abs(p[2]) - hl);

        const pierCell = Math.max(-2, Math.min(2, Math.round(p[2] / bay)));
        const pz = p[2] - pierCell * bay;
        const ribR = Math.max((ir - 0.15) - r, r - (ir + 0.08));
        const rqx = ribR;
        const rqy = Math.abs(pz) - 0.11;
        let rib = Math.hypot(Math.max(rqx, 0), Math.max(rqy, 0)) + Math.min(Math.max(rqx, rqy), 0) - 0.015;
        rib = Math.max(rib, -p[1] - 0.02);

        return Math.min(shell, rib);
    },
    marchBound: {
        type: 'box',
        values: (v) => {
            const outerR = (v.innerR as number) + (v.thick as number) + 0.08;
            return { halfSize: [outerR, outerR, (v.halfLen as number) + 0.15] };
        },
    },
    stepBudget: 160,
});

/**
 * Carved stone pedestal & shallow weathered basin catching one of the sunbeams on the floor.
 */
export const cloisterBasin = defineSDF({
    name: 'cloisterBasin',
    params: [
        { name: 'radius', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float cloisterBasin_sdf(vec3 p, CloisterBasin b) {
    float rho = length(p.xz);
    // Stepped octagonal-feel circular plinth base (y in [0, 0.14]).
    vec2 q0 = vec2(rho - 0.34, abs(p.y - 0.07) - 0.055);
    float base = length(max(q0, 0.0)) + min(max(q0.x, q0.y), 0.0) - 0.015;

    // Tapered column stem (y in [0.12, 0.62]).
    float stemR = mix(0.19, 0.14, clamp((p.y - 0.12) / 0.50, 0.0, 1.0));
    vec2 q1 = vec2(rho - stemR, abs(p.y - 0.37) - 0.25);
    float stem = (length(max(q1, 0.0)) + min(max(q1.x, q1.y), 0.0) - 0.015) * 0.92;

    // Wide shallow carved stone bowl (y in [0.58, 0.86]).
    float bowlOuter = length(p - vec3(0.0, 1.02, 0.0)) - b.radius;
    float bowlCutTop = p.y - 0.84;
    float bowlCutBot = 0.56 - p.y;
    float bowlSolid = max(bowlOuter, max(bowlCutTop, bowlCutBot)) - 0.015;
    float cavity = length(p - vec3(0.0, 1.12, 0.0)) - (b.radius - 0.06);
    float bowl = max(bowlSolid, -cavity);

    return min(min(base, stem), bowl);
}
`,
    field: (p, v) => {
        const br = v.radius as number;
        const rho = Math.hypot(p[0], p[2]);
        const q0x = rho - 0.34;
        const q0y = Math.abs(p[1] - 0.07) - 0.055;
        const base = Math.hypot(Math.max(q0x, 0), Math.max(q0y, 0)) + Math.min(Math.max(q0x, q0y), 0) - 0.015;

        const t = Math.max(0, Math.min(1, (p[1] - 0.12) / 0.50));
        const stemR = 0.19 + (0.14 - 0.19) * t;
        const q1x = rho - stemR;
        const q1y = Math.abs(p[1] - 0.37) - 0.25;
        const stem = (Math.hypot(Math.max(q1x, 0), Math.max(q1y, 0)) + Math.min(Math.max(q1x, q1y), 0) - 0.015) * 0.92;

        const bowlOuter = Math.hypot(p[0], p[1] - 1.02, p[2]) - br;
        const bowlSolid = Math.max(bowlOuter, p[1] - 0.84, 0.56 - p[1]) - 0.015;
        const cavity = Math.hypot(p[0], p[1] - 1.12, p[2]) - (br - 0.06);
        const bowl = Math.max(bowlSolid, -cavity);

        return Math.min(base, stem, bowl);
    },
    marchBound: {
        type: 'sphere',
        values: (v) => ({ radius: Math.max((v.radius as number) + 0.55, 1.05) }),
    },
    stepBudget: 160,
});

// Deep aged Romanesque limestone ashlar: rich shadowed warm-gray tone so golden sunbeams
// carve dramatic chiaroscuro across the corridor and vaulted ribs.
const LIMESTONE_ALBEDO_GLSL = `mix(
    vec3(0.16, 0.145, 0.13),
    vec3(0.30, 0.27, 0.23),
    clamp(
        0.50
        + 0.19 * sin(dot(worldP.zy, vec2(1.43, 0.91)) + 0.8 * sin(dot(worldP.xy, vec2(-1.17, 1.63))))
        + 0.13 * sin(dot(worldP.xz, vec2(-3.1, 2.7)) + 0.7 * cos(dot(worldP.yz, vec2(3.9, -2.8))))
        + 0.08 * sin(dot(worldP.zy, vec2(9.4, -7.3)))
        - 0.10 * smoothstep(2.2, 4.3, worldP.y)
        + 0.06 * (fract(sin(dot(floor(vec2(worldP.z * 1.4 + 0.5 * floor(worldP.y * 2.6), worldP.y * 2.6)), vec2(127.1, 311.7))) * 43758.5453) - 0.5),
        0.0, 1.0
    )
) * mix(0.80, 1.0, smoothstep(0.0, 0.030, min(fract(worldP.y * 2.6), 1.0 - fract(worldP.y * 2.6))))`;

// Worn dark-gray stone flagstones with organic mineral variation and weathered seams.
const FLAGSTONE_ALBEDO_GLSL = `mix(
    vec3(0.045, 0.043, 0.042),
    mix(
        vec3(0.10, 0.095, 0.090),
        vec3(0.20, 0.185, 0.165),
        clamp(
            0.48
            + 0.24 * (fract(sin(dot(floor(vec2(worldP.x * 1.15, worldP.z * 0.85 + 0.45 * floor(worldP.x * 1.15))), vec2(127.1, 311.7))) * 43758.5453) - 0.5)
            + 0.20 * sin(dot(worldP.xz, vec2(1.61, 1.13)) + 0.85 * sin(dot(worldP.xz, vec2(-1.37, 2.09))))
            + 0.12 * sin(dot(worldP.xz, vec2(-4.3, 3.1)) + 0.65 * cos(dot(worldP.xz, vec2(5.1, -4.7)))),
            0.0, 1.0
        )
    ),
    smoothstep(0.008, 0.036, min(
        min(fract(worldP.x * 1.15), 1.0 - fract(worldP.x * 1.15)),
        min(fract(worldP.z * 0.85 + 0.45 * floor(worldP.x * 1.15)), 1.0 - fract(worldP.z * 0.85 + 0.45 * floor(worldP.x * 1.15)))
    ))
)`;

const ARCH_CENTER_Z = ARCH_Z0 - 1.5 * ARCH_BAY; // -2.025
const HALL_HALF_LEN = 5.4;

export const sunlitCloisterScene: SceneDescription = {
    id: 'sunlit-cloister',
    name: 'Sunlit Cloister (volumetric god-rays)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Worn limestone flagstone floor (continues outside into the sunlit courtyard).
        {
            type: 'plane',
            name: 'flagstone_floor',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'flagstone',
        },
        // Finite architectural walls (boxes, not infinite planes) so the exterior courtyard
        // past x > WALL_X stays completely open to the distant directional sun and sky.
        {
            type: 'box',
            name: 'left_wall',
            parameters: { center: [-(CORRIDOR_HALF_W + 0.25), 2.5, -1.5], halfSize: [0.25, 2.5, 6.2] },
            material: 'limestone',
        },
        {
            type: 'box',
            name: 'far_wall',
            parameters: { center: [0.15, 2.5, -7.2], halfSize: [2.10, 2.5, 0.25] },
            material: 'limestone',
        },
        {
            type: 'box',
            name: 'near_wall',
            parameters: { center: [0.15, 2.5, 4.45], halfSize: [2.10, 2.5, 0.25] },
            material: 'limestone',
        },

        // Right colonnade wall with 4 carved semicircular arches + moldings.
        {
            type: cloisterArcade,
            name: 'cloister_arcade',
            parameters: {
                halfThick: WALL_HALF_THICK,
                height: WALL_H,
                halfLen: HALL_HALF_LEN,
                bay: ARCH_BAY,
                archR: ARCH_R,
                springY: ARCH_SPRING_Y,
            },
            material: 'limestone',
            transform: { position: [WALL_X, 0, ARCH_CENTER_Z] },
        },

        // Overhead semicircular barrel vault with transverse stone arch ribs.
        {
            type: cloisterVault,
            name: 'cloister_vault',
            parameters: {
                innerR: CORRIDOR_HALF_W,
                thick: 0.42,
                halfLen: HALL_HALF_LEN + 0.6,
                bay: ARCH_BAY,
            },
            material: 'limestone',
            transform: { position: [0, VAULT_SPRING_Y, ARCH_CENTER_Z] },
        },

        // Distant courtyard enclosure wall outside the arches (well below the 36° sun ray so
        // golden beams pass cleanly overhead while closing off the flat horizon line).
        {
            type: 'box',
            name: 'courtyard_wall',
            parameters: { center: [8.6, 1.28, -2.0], halfSize: [0.35, 1.28, 12.0] },
            material: 'limestone',
        },

        // Carved dark-basalt basin standing where the second golden sunbeam rakes its rim.
        {
            type: cloisterBasin,
            name: 'stone_basin',
            parameters: { radius: 0.46 },
            material: 'carved_stone',
            transform: { position: [-0.20, 0, -1.50] },
        },
        // Still dark mirror water disk resting inside the carved stone basin.
        {
            type: 'disk',
            name: 'basin_water',
            parameters: { center: [-0.20, 0.77, -1.50], normal: [0, 1, 0], radius: 0.25 },
            material: 'still_water',
        },

        // Bounded interior dust-haze volume filling the cloister corridor & arch reveals.
        // Kept bounded so shadow rays to the distant directional sun only traverse the
        // interior corridor rather than attenuating to zero at infinity.
        {
            type: 'box',
            name: 'cloister_haze',
            parameters: {
                center: [0.15, 2.28, -1.35],
                halfSize: [1.80, 2.25, 5.55],
            },
            material: 'dust_haze',
        },
    ],
    materials: {
        flagstone: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: FLAGSTONE_ALBEDO_GLSL },
        },
        limestone: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: LIMESTONE_ALBEDO_GLSL },
        },
        carved_stone: {
            model: 'lambert',
            albedo: [0.16, 0.15, 0.14],
        },
        still_water: {
            model: 'ggx',
            f0: [0.05, 0.055, 0.06],
            roughness: 0.012,
        },
        // Forward-peaked Mie scattering dust haze (g = 0.72): luminous golden sun shafts
        // cutting through the shadowed corridor without washing out the unlit bays.
        dust_haze: {
            model: 'none',
            medium: {
                sigma_a: [0.005, 0.006, 0.009],
                sigma_s: [0.068, 0.072, 0.080],
                phase_g: 0.72,
            },
        },
    },
    lights: [
        // Low late-afternoon golden sun (3600 K) raking diagonally through all four arches
        // slightly toward the camera (+z) so the dust haze catches the bright Mie forward lobe.
        {
            kind: 'directional',
            direction: [-0.74, -0.58, 0.34],
            emission: blackbody(3600, 62),
        },
    ],
    // Deep cool cobalt-slate twilight sky outside the arches (sampleAsLight: false so 100%
    // of NEE samples target the directional sun, yielding fast, clean volumetric god-rays
    // and rich warm-gold vs cool-blue chiaroscuro).
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source: 'mix(vec3(0.22, 0.34, 0.58), vec3(0.05, 0.12, 0.34), smoothstep(0.0, 0.55, max(dir.y, 0.0)))',
        },
        intensity: 0.95,
        sampleAsLight: false,
    },
};

export const sunlitCloisterGodraysStrategy: RenderStrategy = {
    id: 'godrays',
    measurement: {
        camera: {
            type: 'pinhole',
            fov: 48 * Math.PI / 180,
            position: [-1.05, 1.50, 3.80],
            target: [0.18, 1.32, -2.55],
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

/** Key 2: scattering ignored — turns off the dust haze so the shafts vanish cleanly. */
export const sunlitCloisterClearStrategy: RenderStrategy = {
    ...sunlitCloisterGodraysStrategy,
    id: 'clear-air',
    measurement: {
        ...sunlitCloisterGodraysStrategy.measurement,
        scattering: 'ignored',
    },
};
