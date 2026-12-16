// demos/showcase/starlightHammamScene.ts — Starlight Hammam (Moorish bathhouse).
//
// An Andalusian / Alhambra-inspired vaulted limestone bathhouse centered around a sunken
// turquoise reflecting pool (clear refracting water with aquamarine Beer-Lambert absorption
// over a geometric Zellige mosaic floor). Horseshoe arch niches lined with warm 2100 K brass
// lanterns frame the chamber, while a hemispherical plaster dome pierced by thirteen 8-pointed
// Islamic star oculi lets thin golden shafts of Andalusian afternoon sun slice diagonally
// through the steamy interior air onto the still water.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

const HALL_HALF = 2.85;
const POOL_HALF = 1.92;
const DOME_SPRING_Y = 2.65;
const DOME_R = 2.82;
const DOME_THICK = 0.42;

/**
 * Hemispherical Moorish plaster dome pierced by 13 crisp 8-pointed star (octagram) oculi:
 *   - 1 central zenith star (r = 0.30)
 *   - 4 diagonal mid-tier stars (elev = 56 deg, r = 0.22)
 *   - 8 outer-tier stars (elev = 36 deg, r = 0.18)
 * Local origin at dome sphere center (0, DOME_SPRING_Y, 0). Exact Lipschitz <= 1 via
 * octagram tangent-plane cutouts projected cleanly around each star axis.
 */
export const hammamDome = defineSDF({
    name: 'hammamDome',
    params: [
        { name: 'innerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'thick', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
// 2D 8-pointed Islamic star (octagram = union of two 45-degree rotated squares), exact 1-Lipschitz.
float hammam_star2d(vec2 q, float hs) {
    vec2 a = abs(q) - hs;
    float d1 = length(max(a, 0.0)) + min(max(a.x, a.y), 0.0);
    // Rotate by 45 degrees: c = s = 0.70710678.
    vec2 r = vec2(q.x + q.y, q.y - q.x) * 0.70710678;
    vec2 b = abs(r) - hs;
    float d2 = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0);
    return min(d1, d2);
}

// Star-shaped cylindrical cutout along unit axis 'dir' (half-space active for dot(p, dir) > 0).
float hammam_star_hole(vec3 p, vec3 dir, float hs) {
    float proj = dot(p, dir);
    // Construct orthonormal tangent frame (u, v) perpendicular to dir.
    vec3 ref = (abs(dir.y) < 0.95) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 u = normalize(cross(ref, dir));
    vec3 v = cross(dir, u);
    vec2 q = vec2(dot(p, u), dot(p, v));
    return max(hammam_star2d(q, hs), -proj);
}

float hammamDome_sdf(vec3 p, HammamDome dm) {
    float r = length(p);
    // Dome shell: r in [innerR, innerR + thick], upper hemisphere y >= -0.05.
    float shell = max(max(dm.innerR - r, r - (dm.innerR + dm.thick)), -p.y - 0.05);

    // 1. Zenith star oculus directly overhead.
    float hole = hammam_star_hole(p, vec3(0.0, 1.0, 0.0), 0.25);

    // 2. Four mid-tier diagonal stars (symmetry fold into positive quadrant |x|, |z|!).
    vec3 q4 = vec3(abs(p.x), p.y, abs(p.z));
    hole = min(hole, hammam_star_hole(q4, normalize(vec3(0.56, 0.83, 0.56)), 0.19));

    // 3. Eight lower-tier stars (4 cardinal + 4 diagonal via octant fold |x| >= |z|!).
    vec3 q8 = vec3(max(abs(p.x), abs(p.z)), p.y, min(abs(p.x), abs(p.z)));
    hole = min(hole, hammam_star_hole(q8, normalize(vec3(0.81, 0.59, 0.0)), 0.155));
    hole = min(hole, hammam_star_hole(q4, normalize(vec3(0.57, 0.59, 0.57)), 0.155));

    // Subtract all 13 star holes from the dome shell.
    float d = max(shell, -hole);

    // Subtle horizontal plastered springing cornice ring around the dome base.
    float rho = length(p.xz);
    vec2 cq = vec2(max((dm.innerR - 0.14) - rho, rho - (dm.innerR + 0.18)), abs(p.y - 0.02) - 0.08);
    float cornice = length(max(cq, 0.0)) + min(max(cq.x, cq.y), 0.0) - 0.015;
    return min(d, cornice);
}
`,
    field: (p, v) => {
        const ir = v.innerR as number;
        const th = v.thick as number;
        const star2d = (qx: number, qy: number, hs: number) => {
            const ax = Math.abs(qx) - hs, ay = Math.abs(qy) - hs;
            const d1 = Math.hypot(Math.max(ax, 0), Math.max(ay, 0)) + Math.min(Math.max(ax, ay), 0);
            const rx = (qx + qy) * Math.SQRT1_2, ry = (qy - qx) * Math.SQRT1_2;
            const bx = Math.abs(rx) - hs, by = Math.abs(ry) - hs;
            const d2 = Math.hypot(Math.max(bx, 0), Math.max(by, 0)) + Math.min(Math.max(bx, by), 0);
            return Math.min(d1, d2);
        };
        const starHole = (px: number, py: number, pz: number, dx: number, dy: number, dz: number, hs: number) => {
            const inv = 1 / Math.hypot(dx, dy, dz);
            dx *= inv; dy *= inv; dz *= inv;
            const proj = px * dx + py * dy + pz * dz;
            const refX = Math.abs(dy) < 0.95 ? 0 : 1;
            const refY = Math.abs(dy) < 0.95 ? 1 : 0;
            // u = normalize(cross(ref, dir))
            let ux = refY * dz;
            let uy = -refX * dz;
            let uz = refX * dy - refY * dx;
            const uInv = 1 / Math.hypot(ux, uy, uz);
            ux *= uInv; uy *= uInv; uz *= uInv;
            // v = cross(dir, u)
            const vx = dy * uz - dz * uy;
            const vy = dz * ux - dx * uz;
            const vz = dx * uy - dy * ux;
            return Math.max(star2d(px * ux + py * uy + pz * uz, px * vx + py * vy + pz * vz, hs), -proj);
        };

        const r = Math.hypot(p[0], p[1], p[2]);
        const shell = Math.max(ir - r, r - (ir + th), -p[1] - 0.05);

        let hole = starHole(p[0], p[1], p[2], 0, 1, 0, 0.25);
        const ax = Math.abs(p[0]), az = Math.abs(p[2]);
        hole = Math.min(hole, starHole(ax, p[1], az, 0.56, 0.83, 0.56, 0.19));
        hole = Math.min(hole, starHole(Math.max(ax, az), p[1], Math.min(ax, az), 0.81, 0.59, 0.0, 0.155));
        hole = Math.min(hole, starHole(ax, p[1], az, 0.57, 0.59, 0.57, 0.155));

        const d = Math.max(shell, -hole);
        const rho = Math.hypot(p[0], p[2]);
        const cqx = Math.max((ir - 0.14) - rho, rho - (ir + 0.18));
        const cqy = Math.abs(p[1] - 0.02) - 0.08;
        const cornice = Math.hypot(Math.max(cqx, 0), Math.max(cqy, 0)) + Math.min(Math.max(cqx, cqy), 0) - 0.015;
        return Math.min(d, cornice);
    },
    marchBound: {
        type: 'box',
        values: (v) => {
            const outer = (v.innerR as number) + (v.thick as number) + 0.15;
            return { halfSize: [outer, outer, outer] };
        },
    },
    stepBudget: 192,
});

/**
 * Square Moorish chamber walls (y in [-0.42, DOME_SPRING_Y + 0.35]) with carved horseshoe
 * arch niches on each wall face, stepped perimeter stone walkway, and sunken central pool basin.
 */
export const hammamChamber = defineSDF({
    name: 'hammamChamber',
    params: [
        { name: 'hallHalf', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'poolHalf', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'springY', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
// 2D Moorish horseshoe arch cutout: circular crown centered above a narrower rectangular opening.
float hammam_horseshoe(vec2 q, float r, float w, float cy) {
    float circ = length(vec2(q.x, q.y - cy)) - r;
    float rect = max(abs(q.x) - w, q.y - cy);
    return min(circ, rect);
}

float hammamChamber_sdf(vec3 p, HammamChamber hc) {
    float H = hc.springY + 0.45;
    // Outer solid enclosing masonry block from y = -0.45 up to H (stops cleanly where dome takes over).
    vec3 bo = abs(p - vec3(0.0, 0.5 * (H - 0.45), 0.0)) - vec3(hc.hallHalf + 0.55, 0.5 * (H + 0.45), hc.hallHalf + 0.55);
    float outerBlock = length(max(bo, 0.0)) + min(max(bo.x, max(bo.y, bo.z)), 0.0);

    // Main square upper room cavity stops cleanly at y = springY (solid masonry spandrel
    // corners sealing the square-to-circle transition with zero corner light leaks).
    float roomCav = max(max(abs(p.x) - hc.hallHalf, abs(p.z) - hc.hallHalf), max(0.16 - p.y, p.y - hc.springY));
    // Sunken central pool basin cavity (from walkway y = 0.16 down to pool bed y = -0.36).
    float poolCav = max(max(abs(p.x) - hc.poolHalf, abs(p.z) - hc.poolHalf), max(-0.36 - p.y, p.y - 0.30));
    // Circular opening at top connecting seamlessly into the inscribed hemispherical star dome.
    float domeOpening = max(length(p.xz) - 2.80, hc.springY - 0.15 - p.y);
    float cav = min(min(roomCav, poolCav), domeOpening);

    // Symmetry-folded Moorish horseshoe arch niches carved into all 4 walls (central large arch
    // on back wall + paired arched alcoves on left/right walls).
    // Fold X/Z into the canonical face along +X: lx = max(|x|, |z|), ly = min(|x|, |z|).
    float lx = max(abs(p.x), abs(p.z));
    float ly = min(abs(p.x), abs(p.z));
    // Central grand horseshoe arch on each wall (width 1.48, spring y = 1.62, depth 0.42).
    float archMain = hammam_horseshoe(vec2(ly, p.y), 0.78, 0.62, 1.68);
    float nicheMain = max(max(archMain, (hc.hallHalf - 0.08) - lx), max(lx - (hc.hallHalf + 0.42), 0.24 - p.y));

    // Side smaller horseshoe alcoves flanking the central arch (at ly = 1.78).
    float archSide = hammam_horseshoe(vec2(ly - 1.78, p.y), 0.44, 0.35, 1.46);
    float nicheSide = max(max(archSide, (hc.hallHalf - 0.08) - lx), max(lx - (hc.hallHalf + 0.38), 0.42 - p.y));

    cav = min(cav, min(nicheMain, nicheSide));
    return max(outerBlock, -cav);
}
`,
    field: (p, v) => {
        const hh = v.hallHalf as number;
        const ph = v.poolHalf as number;
        const sy = v.springY as number;
        const H = sy + 0.45;
        const box3 = (x: number, y: number, z: number, hx: number, hy: number, hz: number) => {
            const dx = Math.abs(x) - hx, dy = Math.abs(y) - hy, dz = Math.abs(z) - hz;
            return Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dy, dz), 0);
        };
        const horseshoe = (qx: number, qy: number, r: number, w: number, cy: number) =>
            Math.min(Math.hypot(qx, qy - cy) - r, Math.max(Math.abs(qx) - w, qy - cy));

        const outerBlock = box3(p[0], p[1] - 0.5 * (H - 0.45), p[2], hh + 0.55, 0.5 * (H + 0.45), hh + 0.55);
        const roomCav = Math.max(Math.abs(p[0]) - hh, Math.abs(p[2]) - hh, 0.16 - p[1], p[1] - sy);
        const poolCav = Math.max(Math.abs(p[0]) - ph, Math.abs(p[2]) - ph, -0.36 - p[1], p[1] - 0.30);
        const domeOpening = Math.max(Math.hypot(p[0], p[2]) - 2.80, sy - 0.15 - p[1]);
        let cav = Math.min(roomCav, poolCav, domeOpening);

        const lx = Math.max(Math.abs(p[0]), Math.abs(p[2]));
        const ly = Math.min(Math.abs(p[0]), Math.abs(p[2]));
        const archMain = horseshoe(ly, p[1], 0.78, 0.62, 1.68);
        const nicheMain = Math.max(archMain, (hh - 0.08) - lx, lx - (hh + 0.42), 0.24 - p[1]);
        const archSide = horseshoe(ly - 1.78, p[1], 0.44, 0.35, 1.46);
        const nicheSide = Math.max(archSide, (hh - 0.08) - lx, lx - (hh + 0.38), 0.42 - p[1]);
        cav = Math.min(cav, nicheMain, nicheSide);
        return Math.max(outerBlock, -cav);
    },
    marchBound: {
        type: 'box',
        values: (v) => ({
            halfSize: [(v.hallHalf as number) + 0.65, (v.springY as number) + 1.0, (v.hallHalf as number) + 0.65],
        }),
    },
    stepBudget: 192,
});

// Warm Moroccan tadelakt lime-plaster walls & dome + glazed turquoise Zellige mosaic pool bed.
const HAMMAM_STONE_GLSL = `(worldP.y < -0.20)
? mix(
    vec3(0.10, 0.34, 0.38),
    mix(vec3(0.22, 0.62, 0.64), vec3(0.76, 0.64, 0.40),
        step(0.5, mod(floor(worldP.x * 4.0) + floor(worldP.z * 4.0), 2.0))),
    smoothstep(0.03, 0.07, min(
        min(fract(worldP.x * 4.0), 1.0 - fract(worldP.x * 4.0)),
        min(fract(worldP.z * 4.0), 1.0 - fract(worldP.z * 4.0))
    ))
)
: mix(
    vec3(0.26, 0.21, 0.17),
    vec3(0.45, 0.37, 0.28),
    clamp(
        0.50
        + 0.18 * sin(dot(worldP.xz, vec2(1.4, 1.1)) + 0.8 * sin(dot(worldP.xy, vec2(-1.6, 1.9))))
        + 0.11 * sin(dot(worldP.yz, vec2(-3.4, 2.8)) + 0.6 * cos(dot(worldP.xz, vec2(4.1, -3.2))))
        - 0.09 * smoothstep(2.6, 5.4, worldP.y),
        0.0, 1.0
    )
)`;

export const starlightHammamScene: SceneDescription = {
    id: 'starlight-hammam',
    name: 'Starlight Hammam (Moorish bathhouse)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Square Moorish chamber with horseshoe arch niches, perimeter walkway, and sunken pool basin.
        {
            type: hammamChamber,
            name: 'hammam_chamber',
            parameters: { hallHalf: HALL_HALF, poolHalf: POOL_HALF, springY: DOME_SPRING_Y },
            material: 'tadelakt_stone',
        },
        // Hemispherical Moorish dome pierced by 13 crisp 8-pointed Islamic star oculi.
        {
            type: hammamDome,
            name: 'star_dome',
            parameters: { innerR: DOME_R, thick: DOME_THICK },
            material: 'tadelakt_stone',
            transform: { position: [0, DOME_SPRING_Y, 0] },
        },

        // Crystal-clear sunken turquoise bath pool (y in [-0.355, +0.06]), strictly disjoint
        // from the steam haze above (y >= 0.08) so containment stays fast & exact.
        {
            type: 'box',
            name: 'turquoise_pool',
            parameters: { center: [0, -0.1475, 0], halfSize: [POOL_HALF - 0.005, 0.2075, POOL_HALF - 0.005] },
            material: 'hammam_water',
        },

        // Two slender dark brass chains holding the warm hanging lanterns in the side alcoves.
        {
            type: 'cylinder',
            name: 'lantern_chain_L',
            parameters: { radius: 0.009, halfHeight: 0.55 },
            material: 'aged_brass',
            transform: { position: [-2.58, 2.12, -1.78] },
        },
        {
            type: 'cylinder',
            name: 'lantern_chain_R',
            parameters: { radius: 0.009, halfHeight: 0.55 },
            material: 'aged_brass',
            transform: { position: [2.58, 2.12, -1.78] },
        },

        // Bounded interior bathhouse steam/mist volume (y in [0.08, 5.38], strictly above the
        // water surface) catching the constellation of 13 star-shaped golden sunbeams.
        {
            type: 'box',
            name: 'hammam_steam',
            parameters: { center: [0, 2.73, 0], halfSize: [HALL_HALF - 0.02, 2.65, HALL_HALF - 0.02] },
            material: 'bathhouse_steam',
        },
    ],
    materials: {
        tadelakt_stone: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: HAMMAM_STONE_GLSL },
        },
        aged_brass: {
            model: 'ggx',
            f0: [0.88, 0.68, 0.32],
            roughness: 0.24,
        },
        // Still, crystal-clear refracting bath water with luminous aquamarine Beer-Lambert tint.
        hammam_water: {
            model: 'dielectric',
            ior: 1.333,
            medium: {
                sigma_a: [1.10, 0.20, 0.18],
            },
        },
        // Warm bathhouse steam with forward Mie scattering (g = 0.72) carving 13 delicate
        // golden starlight shafts down into the turquoise pool.
        bathhouse_steam: {
            model: 'none',
            medium: {
                sigma_a: [0.003, 0.004, 0.006],
                sigma_s: [0.048, 0.050, 0.056],
                phase_g: 0.72,
            },
        },
    },
    lights: [
        // Golden Andalusian afternoon sun raking diagonally through all 13 star oculi.
        {
            kind: 'directional',
            direction: [-0.36, -0.87, 0.34],
            emission: blackbody(3900, 155),
        },
        // Two warm 2050 K candlelit brass lanterns suspended inside the side horseshoe alcoves.
        {
            kind: 'sphere',
            position: [-2.58, 1.48, -1.78],
            radius: 0.105,
            emission: blackbody(2050, 18),
        },
        {
            kind: 'sphere',
            position: [2.58, 1.48, -1.78],
            radius: 0.105,
            emission: blackbody(2050, 18),
        },
    ],
    // Crisp deep sapphire-blue Mediterranean sky sparkling through the 13 star apertures
    // (sampleAsLight: false keeps NEE focused on the directional sun + warm alcove lanterns).
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source: 'mix(vec3(0.32, 0.56, 0.90), vec3(0.08, 0.24, 0.68), smoothstep(0.15, 0.92, max(dir.y, 0.0)))',
        },
        intensity: 2.8,
        sampleAsLight: false,
    },
};

export const starlightHammamStrategy: RenderStrategy = {
    id: 'starlight-steam',
    measurement: {
        camera: {
            type: 'pinhole',
            fov: 68 * Math.PI / 180,
            position: [0.18, 1.44, 2.66],
            target: [-0.06, 2.02, -2.80],
        },
        maxBounces: 10,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 0.96 } },
};

/** Key 2: scattering ignored — clears the bathhouse steam so the crisp starlight reflections dominate. */
export const starlightHammamClearStrategy: RenderStrategy = {
    ...starlightHammamStrategy,
    id: 'clear-air',
    measurement: {
        ...starlightHammamStrategy.measurement,
        scattering: 'ignored',
    },
};
