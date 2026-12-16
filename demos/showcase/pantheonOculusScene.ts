// demos/showcase/pantheonOculusScene.ts — Pantheon Oculus (coffered dome + zenith sun shaft).
//
// A monumental Roman rotunda (1:1 cylinder-and-hemisphere proportion) crowned by a
// five-tier recessed coffered concrete dome pierced at the zenith by an open circular
// oculus. Late-afternoon sunlight (3900 K directional) pours diagonally through the oculus
// into faint golden temple haze (HG g = 0.76), painting a blazing sun oval across the
// opus-sectile marble floor and illuminating the recessed coffers through warm indirect
// bounce light against cool cerulean skylight.

import type { SceneDescription, RenderStrategy, BlackbodyValue } from '../../src/compiler/types.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const blackbody = (kelvin: number, scale: number): BlackbodyValue => ({ blackbody: { kelvin, scale } });

const ROTUNDA_R = 4.20;
const DRUM_H = 4.00;
const OCULUS_R = 1.08;

/**
 * Hemispherical coffered Roman concrete dome with 5 concentric tiers of 2-step sunken
 * coffers (24 radial ribs), a molded circular zenith oculus, and solid exterior shell.
 * Local origin sits at the dome sphere center (0, DRUM_H, 0).
 * Conservative Lipschitz <= 1 via smooth elevation masking well clear of the pole.
 */
export const pantheonDome = defineSDF({
    name: 'pantheonDome',
    params: [
        { name: 'innerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'thick', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'oculusR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float pantheonDome_sdf(vec3 p, PantheonDome dm) {
    float r = length(p);
    float rho = length(p.xz);
    float elev = asin(clamp(p.y / max(r, 1e-4), -1.0, 1.0));

    // Five concentric coffer tiers (elev in [0.14, 1.04], well outside the oculus pole)
    // and 24 radial ribs around the dome.
    float bandMask = smoothstep(0.10, 0.16, elev) * smoothstep(1.08, 1.02, elev);
    float depth = 0.0;
    if (bandMask > 0.0) {
        float phi = atan(p.z, p.x);
        float u = fract(phi * (24.0 / 6.2831853)) - 0.5;
        float v = fract((elev - 0.14) / 0.18) - 0.5;
        float m = max(abs(u), abs(v));
        float step1 = smoothstep(0.42, 0.28, m);
        float step2 = smoothstep(0.26, 0.14, m);
        depth = (0.14 * step1 + 0.11 * step2) * bandMask;
    }

    // Inner spherical dome surface pushed outward by coffer recess depth.
    // max(innerR - r - 0.30, dRaw * 0.34) stays C0 continuous and Lipschitz <= 1 while
    // taking full-length steps across the empty central air of the rotunda.
    float dRaw = (dm.innerR + depth) - r;
    float innerWall = max(dm.innerR - r - 0.30, dRaw * 0.34);
    float outerWall = r - (dm.innerR + dm.thick);
    float shell = max(max(innerWall, outerWall), -p.y - 0.05);

    // Circular zenith oculus cutout piercing straight through the dome crown.
    float oculusCut = dm.oculusR - rho;
    float dome = max(shell, oculusCut);

    // Subtle raised bronze/stone ring molding framing the oculus lip.
    float oculusY = sqrt(max(dm.innerR * dm.innerR - dm.oculusR * dm.oculusR, 0.0));
    float ring = length(vec2(rho - (dm.oculusR + 0.04), p.y - (oculusY + 0.05))) - 0.11;
    return min(dome, ring);
}
`,
    field: (p, v) => {
        const ir = v.innerR as number;
        const th = v.thick as number;
        const oc = v.oculusR as number;
        const r = Math.hypot(p[0], p[1], p[2]);
        const rho = Math.hypot(p[0], p[2]);
        const elev = Math.asin(Math.max(-1, Math.min(1, p[1] / Math.max(r, 1e-4))));
        const ss = (e0: number, e1: number, x: number) => {
            const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
            return t * t * (3 - 2 * t);
        };
        const bandMask = ss(0.10, 0.16, elev) * ss(1.08, 1.02, elev);
        let depth = 0;
        if (bandMask > 0) {
            const phi = Math.atan2(p[2], p[0]);
            const fract = (x: number) => x - Math.floor(x);
            const u = fract(phi * (24 / (2 * Math.PI))) - 0.5;
            const vv = fract((elev - 0.14) / 0.18) - 0.5;
            const m = Math.max(Math.abs(u), Math.abs(vv));
            depth = (0.14 * ss(0.42, 0.28, m) + 0.11 * ss(0.26, 0.14, m)) * bandMask;
        }
        const dRaw = (ir + depth) - r;
        const innerWall = Math.max(ir - r - 0.30, dRaw * 0.34);
        const outerWall = r - (ir + th);
        const shell = Math.max(innerWall, outerWall, -p[1] - 0.05);
        const dome = Math.max(shell, oc - rho);
        const oculusY = Math.sqrt(Math.max(ir * ir - oc * oc, 0));
        const ring = Math.hypot(rho - (oc + 0.04), p[1] - (oculusY + 0.05)) - 0.11;
        return Math.min(dome, ring);
    },
    marchBound: {
        type: 'box',
        values: (v) => {
            const outer = (v.innerR as number) + (v.thick as number) + 0.15;
            return { halfSize: [outer, outer, outer] };
        },
    },
    stepBudget: 224,
});

/**
 * Lower cylindrical rotunda drum (y in [0, DRUM_H]) featuring 8 recessed classical arched
 * wall niches, stepped attic & springing entablature cornices, and a molded floor plinth.
 */
export const pantheonDrum = defineSDF({
    name: 'pantheonDrum',
    params: [
        { name: 'innerR', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'thick', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'height', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
    ],
    glsl: `
float pantheonDrum_sdf(vec3 p, PantheonDrum dr) {
    float rho = length(p.xz);
    float wall = max(max(dr.innerR - rho, rho - (dr.innerR + dr.thick)), max(-p.y, p.y - dr.height));

    // Eight classical recessed arched wall niches symmetrically placed around the drum.
    float sector = 6.2831853 / 8.0;
    float phi = atan(p.z, p.x);
    float a = mod(phi + 0.5 * sector, sector) - 0.5 * sector;
    // Rotate point into local niche frame centered on +X at r = dr.innerR.
    vec2 lp = rho * vec2(cos(a), sin(a));
    // Semicircular arched niche cutout (width 1.36, spring y = 1.62, radius 0.68, depth 0.52).
    float arch2d = (p.y > 1.62) ? (length(vec2(lp.y, p.y - 1.62)) - 0.68) : (abs(lp.y) - 0.68);
    float niche = max(max(arch2d, (dr.innerR - 0.15) - lp.x), max(lp.x - (dr.innerR + 0.52), 0.18 - p.y));
    float d = max(wall, -niche);

    // Lower entablature cornice above the niches (y = 2.68) and upper springing cornice (y = 3.92).
    vec2 c1 = vec2(max((dr.innerR - 0.18) - rho, rho - (dr.innerR + 0.12)), abs(p.y - 2.68) - 0.09);
    float cornice1 = length(max(c1, 0.0)) + min(max(c1.x, c1.y), 0.0) - 0.015;
    vec2 c2 = vec2(max((dr.innerR - 0.22) - rho, rho - (dr.innerR + 0.15)), abs(p.y - (dr.height - 0.08)) - 0.11);
    float cornice2 = length(max(c2, 0.0)) + min(max(c2.x, c2.y), 0.0) - 0.018;

    // Molded base plinth ring at floor junction.
    vec2 bp = vec2(max((dr.innerR - 0.10) - rho, rho - (dr.innerR + 0.10)), abs(p.y - 0.09) - 0.09);
    float plinth = length(max(bp, 0.0)) + min(max(bp.x, bp.y), 0.0) - 0.012;

    return min(min(d, cornice1), min(cornice2, plinth));
}
`,
    field: (p, v) => {
        const ir = v.innerR as number;
        const th = v.thick as number;
        const h = v.height as number;
        const rho = Math.hypot(p[0], p[2]);
        const wall = Math.max(ir - rho, rho - (ir + th), -p[1], p[1] - h);

        const sector = (2 * Math.PI) / 8;
        const phi = Math.atan2(p[2], p[0]);
        const mod = (x: number, y: number) => x - y * Math.floor(x / y);
        const a = mod(phi + 0.5 * sector, sector) - 0.5 * sector;
        const lpx = rho * Math.cos(a);
        const lpy = rho * Math.sin(a);
        const arch2d = p[1] > 1.62 ? Math.hypot(lpy, p[1] - 1.62) - 0.68 : Math.abs(lpy) - 0.68;
        const niche = Math.max(arch2d, (ir - 0.15) - lpx, lpx - (ir + 0.52), 0.18 - p[1]);
        const d = Math.max(wall, -niche);

        const rbox = (rx: number, ry: number, bv: number) =>
            Math.hypot(Math.max(rx, 0), Math.max(ry, 0)) + Math.min(Math.max(rx, ry), 0) - bv;
        const cornice1 = rbox(Math.max((ir - 0.18) - rho, rho - (ir + 0.12)), Math.abs(p[1] - 2.68) - 0.09, 0.015);
        const cornice2 = rbox(Math.max((ir - 0.22) - rho, rho - (ir + 0.15)), Math.abs(p[1] - (h - 0.08)) - 0.11, 0.018);
        const plinth = rbox(Math.max((ir - 0.10) - rho, rho - (ir + 0.10)), Math.abs(p[1] - 0.09) - 0.09, 0.012);
        return Math.min(d, cornice1, cornice2, plinth);
    },
    marchBound: {
        type: 'box',
        values: (v) => {
            const outer = (v.innerR as number) + (v.thick as number) + 0.15;
            return { halfSize: [outer, (v.height as number) + 0.15, outer] };
        },
    },
    stepBudget: 192,
});

// Warm Roman pozzolana concrete & travertine plaster for the coffered dome and drum.
const ROMAN_PLASTER_GLSL = `mix(
    vec3(0.32, 0.28, 0.23),
    vec3(0.52, 0.46, 0.38),
    clamp(
        0.50
        + 0.18 * sin(dot(worldP.xz, vec2(1.13, 0.87)) + 0.7 * sin(dot(worldP.xy, vec2(-1.41, 1.29))))
        + 0.12 * sin(dot(worldP.yz, vec2(-2.9, 2.3)) + 0.6 * cos(dot(worldP.xz, vec2(3.4, -2.7))))
        - 0.08 * smoothstep(3.5, 8.0, worldP.y),
        0.0, 1.0
    )
)`;

// Classic Pantheon opus-sectile polychrome marble floor: alternating cream giallo-antico
// squares with inlaid red-porphyry disks and cool gray granite squares with warm cream inlays.
const OPUS_SECTILE_GLSL = `mix(
    vec3(0.11, 0.10, 0.095),
    mix(
        mix(
            vec3(0.44, 0.37, 0.27),
            vec3(0.24, 0.12, 0.12),
            smoothstep(0.32, 0.30, length(fract(worldP.xz * 0.72) - 0.5))
        ),
        mix(
            vec3(0.20, 0.21, 0.22),
            vec3(0.42, 0.36, 0.28),
            smoothstep(0.30, 0.28, max(abs(fract(worldP.xz.x * 0.72) - 0.5), abs(fract(worldP.xz.y * 0.72) - 0.5)))
        ),
        mod(floor(worldP.x * 0.72) + floor(worldP.z * 0.72), 2.0)
    ),
    smoothstep(0.008, 0.024, min(
        min(fract(worldP.x * 0.72), 1.0 - fract(worldP.x * 0.72)),
        min(fract(worldP.z * 0.72), 1.0 - fract(worldP.z * 0.72))
    ))
) * (0.90 + 0.10 * sin(dot(worldP.xz, vec2(2.7, -1.9)) + 0.8 * sin(dot(worldP.xz, vec2(4.1, 3.3)))))`;

export const pantheonOculusScene: SceneDescription = {
    id: 'pantheon-oculus',
    name: 'Pantheon Oculus (coffered dome)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Opus-sectile polychrome Roman marble floor.
        {
            type: 'plane',
            name: 'marble_floor',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'opus_sectile',
        },
        // Shallow central rainwater reflection film right beneath the oculus reflecting
        // the soaring coffered dome and deep Roman sky.
        {
            type: 'disk',
            name: 'oculus_rain_pool',
            parameters: { center: [0, 0.004, 0], normal: [0, 1, 0], radius: 1.18 },
            material: 'rain_mirror',
        },

        // Lower cylindrical rotunda drum with 8 recessed arched niches and cornices.
        {
            type: pantheonDrum,
            name: 'rotunda_drum',
            parameters: { innerR: ROTUNDA_R, thick: 0.72, height: DRUM_H + 0.05 },
            material: 'roman_plaster',
        },
        // Hemispherical five-tier coffered dome pierced by the circular zenith oculus.
        {
            type: pantheonDome,
            name: 'coffered_dome',
            parameters: { innerR: ROTUNDA_R, thick: 0.72, oculusR: OCULUS_R },
            material: 'roman_plaster',
            transform: { position: [0, DRUM_H, 0] },
        },

        // Bounded interior temple-incense haze cylinder stopping cleanly below the oculus
        // rim so directional sun shadow rays only cross the rotunda interior.
        {
            type: 'cylinder',
            name: 'rotunda_haze',
            parameters: { radius: ROTUNDA_R - 0.05, halfHeight: (DRUM_H + ROTUNDA_R - 0.25) * 0.5 },
            material: 'temple_haze',
            transform: { position: [0, (DRUM_H + ROTUNDA_R - 0.25) * 0.5 + 0.02, 0] },
        },
    ],
    materials: {
        roman_plaster: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: ROMAN_PLASTER_GLSL },
        },
        opus_sectile: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: OPUS_SECTILE_GLSL },
        },
        rain_mirror: {
            model: 'ggx',
            f0: [0.055, 0.060, 0.068],
            roughness: 0.022,
        },
        // Golden incense/dust haze with strong forward Mie scattering (g = 0.76) so the
        // single diagonal oculus sunbeam glows vividly without fogging the shadowed coffers.
        temple_haze: {
            model: 'none',
            medium: {
                sigma_a: [0.002, 0.003, 0.005],
                sigma_s: [0.036, 0.038, 0.044],
                phase_g: 0.76,
            },
        },
    },
    lights: [
        // Late-afternoon Roman sun pouring steeply from the zenith oculus down-right
        // across the rotunda so the glowing shaft lands squarely on the marble floor in frame.
        {
            kind: 'directional',
            direction: [0.34, -0.90, 0.27],
            emission: blackbody(3900, 96),
        },
    ],
    // Deep cerulean Roman zenith sky pouring cool skylight through the oculus (sampleAsLight:
    // false keeps 100% of volumetric NEE rays focused on the directional sun shaft).
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source: 'mix(vec3(0.45, 0.62, 0.92), vec3(0.10, 0.28, 0.74), smoothstep(0.15, 0.92, max(dir.y, 0.0)))',
        },
        intensity: 2.4,
        sampleAsLight: false,
    },
};

export const pantheonOculusStrategy: RenderStrategy = {
    id: 'oculus-shaft',
    measurement: {
        camera: {
            type: 'pinhole',
            fov: 78 * Math.PI / 180,
            position: [-0.25, 1.48, 3.85],
            target: [0.18, 3.65, -1.65],
        },
        maxBounces: 8,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 0.95 } },
};

/** Key 2: scattering ignored — clears the temple mist so only the crisp sunlit oval & GI remain. */
export const pantheonOculusClearStrategy: RenderStrategy = {
    ...pantheonOculusStrategy,
    id: 'clear-air',
    measurement: {
        ...pantheonOculusStrategy.measurement,
        scattering: 'ignored',
    },
};
