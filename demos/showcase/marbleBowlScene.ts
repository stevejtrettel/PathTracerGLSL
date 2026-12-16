// demos/showcase/marbleBowlScene.ts — Bowl of Hand-Blown Glass & Mineral Marbles (HDRI).
//
// A hand-turned shallow dark-slate dish holding ~34 settled marbles across six physical
// material families: clear SCHOTT N-BK7 optical crystal (spectral dispersion!), honey-amber,
// cobalt-sapphire, and cranberry-ruby blown glass, milky celadon jade & cream porcelain
// (random-walk SSS), and gleaming 18k gold accent spheres — plus three escaped marbles
// resting on the honed dark-slate tabletop outside the rim for macro foreground depth.
//
// All marble positions are computed by a deterministic CPU settling pass against the
// dish's exact spherical cavity and pairwise hard-sphere constraints, so every marble
// rests flush on the stone and its neighbors with zero floating or overlap.

import type { SceneDescription, RenderStrategy, Transform, Vec3 } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';
import { instance } from '../../src/authoring/instance.js';
import { N_BK7 } from '../../src/authoring/opticalGlass.js';
import { subsurfaceMedium } from '../../src/authoring/subsurface.js';

const defineSDF = sdfModule(import.meta.hot);

// Exact dish cavity geometry shared between the SDF and the CPU marble settler.
const CAVITY_CY = 2.94;
const CAVITY_R = 2.80;   // inner cavity bottom sits at y = 2.94 - 2.80 = 0.14
const OUTER_R = 2.94;    // outer base rests flush on y = 0.0
const RIM_Y = 0.48;      // inner rim radius ≈ sqrt(2.80^2 - 2.46^2) ≈ 1.34

/** Shallow hand-turned dark-slate dish with an exact spherical inner cavity, flat seated
 *  foot at y = 0, and smoothly rounded stone rim. Global Lipschitz bound <= 1 everywhere. */
export const slateDish = defineSDF({
    name: 'slateDish',
    params: [
        { name: 'cavityCy', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'cavityR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'outerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'rimY', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float slateDish_sdf(vec3 p, SlateDish d) {
    vec3 c = vec3(0.0, d.cavityCy, 0.0);
    float distC = length(p - c);
    float d_outer = distC - d.outerR;
    float d_cav = d.cavityR - distC;
    float d_top = p.y - d.rimY;
    float d_bot = -p.y;
    // Flat seated base with subtle bevel (smax k = 0.025):
    float kb = 0.025;
    float hb = max(kb - abs(d_outer - d_bot), 0.0) / kb;
    float shell = max(d_outer, d_bot) + hb * hb * kb * 0.25;
    // Rounded rim lip cutting the top plane (smax k = 0.032):
    float kt = 0.032;
    float ht = max(kt - abs(shell - d_top), 0.0) / kt;
    float body = max(shell, d_top) + ht * ht * kt * 0.25;
    // Smoothly carve the spherical inner cavity (smax k = 0.028):
    float kc = 0.028;
    float hc = max(kc - abs(body - d_cav), 0.0) / kc;
    return max(body, d_cav) + hc * hc * kc * 0.25;
}
`,
    field: (p, v) => {
        const cy = v.cavityCy as number;
        const rCav = v.cavityR as number;
        const rOut = v.outerR as number;
        const rimY = v.rimY as number;
        const distC = Math.hypot(p[0], p[1] - cy, p[2]);
        const dOuter = distC - rOut;
        const dCav = rCav - distC;
        const dTop = p[1] - rimY;
        const dBot = -p[1];
        const kb = 0.025;
        const hb = Math.max(kb - Math.abs(dOuter - dBot), 0) / kb;
        const shell = Math.max(dOuter, dBot) + hb * hb * kb * 0.25;
        const kt = 0.032;
        const ht = Math.max(kt - Math.abs(shell - dTop), 0) / kt;
        const body = Math.max(shell, dTop) + ht * ht * kt * 0.25;
        const kc = 0.028;
        const hc = Math.max(kc - Math.abs(body - dCav), 0) / kc;
        return Math.max(body, dCav) + hc * hc * kc * 0.25;
    },
    marchBound: {
        type: 'box',
        values: (v) => {
            const rOut = v.outerR as number;
            const cy = v.cavityCy as number;
            const rimY = v.rimY as number;
            const maxR = Math.sqrt(Math.max(0.1, rOut * rOut - (cy - rimY) * (cy - rimY))) + 0.08;
            return { halfSize: [maxR, rimY + 0.08, maxR] };
        },
    },
    stepBudget: 192,
});

// Deterministic PRNG for reproducible marble sizes, layout, and material assignment.
function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

type MarbleMat = 'crystal' | 'amber' | 'cobalt' | 'ruby' | 'jade' | 'porcelain' | 'gold';

interface SettledMarble {
    pos: Vec3;
    r: number;
    mat: MarbleMat;
}

/** Generate ~34 non-overlapping marbles settled physically inside the dish cavity,
 *  plus 4 escaped marbles resting flush on the slate tabletop outside the front rim. */
function buildSettledMarbles(): Record<MarbleMat, Transform[]> {
    const rng = mulberry32(4219);
    const palette: MarbleMat[] = [
        'crystal', 'crystal', 'crystal', 'crystal', 'crystal', 'crystal', 'crystal', 'crystal',
        'amber', 'amber', 'amber', 'amber', 'amber', 'amber',
        'cobalt', 'cobalt', 'cobalt', 'cobalt', 'cobalt',
        'ruby', 'ruby', 'ruby', 'ruby',
        'jade', 'jade', 'jade', 'jade',
        'porcelain', 'porcelain', 'porcelain', 'porcelain',
        'gold', 'gold', 'gold',
    ];
    // Deterministic Fisher-Yates shuffle for organic color distribution.
    for (let i = palette.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [palette[i], palette[j]] = [palette[j], palette[i]];
    }

    const bowl: SettledMarble[] = [];
    // Place marbles in two soft concentric layers before relaxing under gravity.
    for (let i = 0; i < palette.length; i++) {
        const isHero = i < 4;
        const r = isHero ? (0.20 + rng() * 0.03) : (0.145 + rng() * 0.045);
        const ang = i * 2.39996323 + (rng() - 0.5) * 0.3;
        const rad = Math.sqrt((i + 0.5) / palette.length) * 1.02;
        const x = rad * Math.cos(ang);
        const z = rad * Math.sin(ang);
        const layerY = i >= 21 ? 0.58 : 0.34;
        bowl.push({ pos: [x, layerY + rng() * 0.08, z], r, mat: palette[i] });
    }

    // 260-step deterministic relaxation: gravity + exact spherical bowl floor + strict pairwise
    // non-overlapping projection so every marble rests flush with >= GAP clearance everywhere.
    const GAP = 0.004;
    const projectBowl = (): void => {
        for (const m of bowl) {
            const dx = m.pos[0];
            const dy = m.pos[1] - CAVITY_CY;
            const dz = m.pos[2];
            const d = Math.hypot(dx, dy, dz);
            const maxD = CAVITY_R - m.r - GAP;
            if (d > maxD && d > 1e-6) {
                const s = maxD / d;
                m.pos[0] = dx * s;
                m.pos[1] = CAVITY_CY + dy * s;
                m.pos[2] = dz * s;
            }
            const hr = Math.hypot(m.pos[0], m.pos[2]);
            const maxHr = 1.24 - m.r;
            if (hr > maxHr && hr > 1e-6) {
                const s = maxHr / hr;
                m.pos[0] *= s;
                m.pos[2] *= s;
            }
        }
    };
    const projectPairs = (): void => {
        for (let i = 0; i < bowl.length; i++) {
            for (let j = i + 1; j < bowl.length; j++) {
                const a = bowl[i], b = bowl[j];
                const dx = b.pos[0] - a.pos[0];
                const dy = b.pos[1] - a.pos[1];
                const dz = b.pos[2] - a.pos[2];
                const dist = Math.hypot(dx, dy, dz);
                const minDist = a.r + b.r + GAP;
                if (dist < minDist) {
                    const inv = dist > 1e-6 ? 1 / dist : 0;
                    const push = 0.52 * (minDist - dist);
                    const nx = dist > 1e-6 ? dx * inv : 1;
                    const ny = dist > 1e-6 ? dy * inv : 0;
                    const nz = dist > 1e-6 ? dz * inv : 0;
                    a.pos[0] -= nx * push; a.pos[1] -= ny * push; a.pos[2] -= nz * push;
                    b.pos[0] += nx * push; b.pos[1] += ny * push; b.pos[2] += nz * push;
                }
            }
        }
    };
    for (let step = 0; step < 260; step++) {
        for (const m of bowl) m.pos[1] -= 0.010;
        for (let k = 0; k < 4; k++) {
            projectPairs();
            projectBowl();
        }
    }
    // Zero-gravity polish: eliminate any tiny residual overlap strictly.
    for (let k = 0; k < 60; k++) {
        projectPairs();
        projectBowl();
    }

    // Four escaped marbles resting flush on the honed dark-slate tabletop outside the rim
    // for natural composition and shallow-DoF foreground bokeh.
    const tableMarbles: SettledMarble[] = [
        { pos: [1.46, 0.194, 1.18], r: 0.19, mat: 'crystal' },
        { pos: [1.82, 0.164, 0.88], r: 0.16, mat: 'amber' },
        { pos: [-1.42, 0.174, 1.32], r: 0.17, mat: 'cobalt' },
        { pos: [-1.06, 0.154, 1.62], r: 0.15, mat: 'jade' },
    ];

    const grouped: Record<MarbleMat, Transform[]> = {
        crystal: [], amber: [], cobalt: [], ruby: [], jade: [], porcelain: [], gold: [],
    };
    for (const m of [...bowl, ...tableMarbles]) {
        grouped[m.mat].push({ position: m.pos, scale: m.r });
    }
    return grouped;
}

const marbleGroups = buildSettledMarbles();

// Honed dark charcoal slate tabletop (non-periodic rotated multi-octave FBM + fine mineral veins).
const SLATE_TABLE_ALBEDO_GLSL = `mix(
    mix(
        vec3(0.048, 0.052, 0.058),
        vec3(0.112, 0.116, 0.124),
        clamp(
            0.48
            + 0.22 * sin(dot(p.xz, vec2(1.67, 1.23)) + 0.85 * sin(dot(p.xz, vec2(-1.39, 2.01))))
            + 0.15 * sin(dot(p.xz, vec2(-3.73, 2.51)) + 0.65 * cos(dot(p.xz, vec2(4.19, 3.13))))
            + 0.09 * sin(dot(p.xz, vec2(8.6, -6.4)) + 0.55 * sin(dot(p.xz, vec2(6.8, 9.5))))
            + 0.06 * sin(dot(p.xz, vec2(-18.9, -14.5)) + 0.45 * cos(dot(p.xz, vec2(21.1, -16.9))))
            + 0.04 * (fract(sin(dot(floor(p.xz * 44.0), vec2(127.1, 311.7))) * 43758.5453) - 0.5),
            0.0, 1.0
        )
    ),
    vec3(0.23, 0.235, 0.245),
    0.22 * pow(
        max(0.0, 1.0 - abs(sin(
            dot(p.xz, vec2(1.31, -0.93))
            + 0.62 * sin(dot(p.xz, vec2(2.15, 1.79)))
            + 0.25 * sin(dot(p.xz, vec2(-5.2, 4.0)))
        ))),
        24.0
    )
)`;

// Slightly darker carved basalt for the turned stone dish so its rim separates cleanly from the table.
const DISH_STONE_ALBEDO_GLSL = `mix(
    vec3(0.028, 0.030, 0.035),
    vec3(0.062, 0.066, 0.072),
    clamp(
        0.5
        + 0.25 * sin(dot(p.xz, vec2(3.1, -2.7)) + 0.6 * cos(dot(p.xy, vec2(4.3, 3.8))))
        + 0.18 * sin(dot(p.yz, vec2(-7.9, 6.2))),
        0.0, 1.0
    )
)`;

const unitSphere = (material: MarbleMat) => ({
    type: 'sphere' as const,
    parameters: { radius: 1.0 },
    material,
});

export const marbleBowlScene: SceneDescription = {
    id: 'marble-bowl',
    name: 'Bowl of Hand-Blown Marbles (HDRI + instancing)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Honed dark slate tabletop.
        {
            type: 'plane',
            name: 'slate_table',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'slate',
        },
        // Hand-turned shallow dark-basalt dish.
        {
            type: slateDish,
            name: 'stone_dish',
            parameters: {
                cavityCy: CAVITY_CY,
                cavityR: CAVITY_R,
                outerR: OUTER_R,
                rimY: RIM_Y,
            },
            material: 'dish_stone',
        },
        // Instanced marble batches (params-tier spheres in TLAS).
        instance(unitSphere('crystal'), marbleGroups.crystal, 'marbles_crystal'),
        instance(unitSphere('amber'), marbleGroups.amber, 'marbles_amber'),
        instance(unitSphere('cobalt'), marbleGroups.cobalt, 'marbles_cobalt'),
        instance(unitSphere('ruby'), marbleGroups.ruby, 'marbles_ruby'),
        instance(unitSphere('jade'), marbleGroups.jade, 'marbles_jade'),
        instance(unitSphere('porcelain'), marbleGroups.porcelain, 'marbles_porcelain'),
        instance(unitSphere('gold'), marbleGroups.gold, 'marbles_gold'),
    ],
    materials: {
        slate: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: SLATE_TABLE_ALBEDO_GLSL },
        },
        dish_stone: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: DISH_STONE_ALBEDO_GLSL },
        },
        // Clear SCHOTT N-BK7 optical crystal (real spectral dispersion in spectral mode!).
        crystal: {
            model: 'dielectric',
            ior: N_BK7,
            medium: { sigma_a: [0.06, 0.02, 0.03] },
        },
        // Hand-blown warm honey-amber glass (Beer-Lambert absorption over sphere thickness).
        amber: {
            model: 'dielectric',
            ior: 1.52,
            medium: { sigma_a: [0.22, 1.75, 7.6] },
        },
        // Deep cobalt-sapphire blown glass.
        cobalt: {
            model: 'dielectric',
            ior: 1.52,
            medium: { sigma_a: [6.2, 2.2, 0.22] },
        },
        // Rich cranberry-ruby glass.
        ruby: {
            model: 'dielectric',
            ior: 1.52,
            medium: { sigma_a: [0.18, 5.2, 4.4] },
        },
        // Milky celadon jade mineral marbles (dense low-MFP near-isotropic SSS).
        jade: {
            model: 'rough_dielectric',
            ior: 1.61,
            roughness: 0.09,
            medium: subsurfaceMedium({
                color: [0.50, 0.72, 0.54],
                radius: [0.020, 0.036, 0.022],
                anisotropy: 0.05,
            }),
        },
        // Warm cream porcelain / milky agate marbles.
        porcelain: {
            model: 'rough_dielectric',
            ior: 1.50,
            roughness: 0.08,
            medium: subsurfaceMedium({
                color: [0.92, 0.87, 0.78],
                radius: [0.028, 0.026, 0.022],
                anisotropy: 0.0,
            }),
        },
        // Gleaming 18k gold accent spheres reflecting the colorful glass around them.
        gold: {
            model: 'ggx',
            f0: [0.99, 0.79, 0.35],
            roughness: 0.05,
        },
    },
    lights: [],
    // Golden-hour outdoor HDRI: raking warm sunlight + crisp sky reflections across every marble.
    environment: {
        type: 'image',
        url: '/hdri/autumn_field_1k.hdr',
        intensity: 1.25,
        rotation: 2.55,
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
                fov: 35 * Math.PI / 180,
                aperture: 0.036,
                focusDistance: 4.15,
                position: [1.55, 2.42, 3.68],
                target: [0.05, 0.30, 0.16],
            },
            maxBounces: 18,
        },
        estimator: {
            directLighting: 'mis',
            ...(color === 'spectral' ? { wavelengths: 'visible' as const } : {}),
            russianRoulette: { startDepth: 6 },
            accumulation: { type: 'average' },
        },
        view: { tonemap: { type: 'agx', exposure: 1.05 } },
    };
}

/** Key 1: Spectral (N-BK7 dispersion + HDRI). Key 2: Fast RGB preview. */
export const marbleBowlStrategies: RenderStrategy[] = [makeStrategy('spectral'), makeStrategy('rgb')];
