// demos/showcase/porcelainTeaScene.ts — Porcelain Teapot & Amber Tea (ceramics + liquid optics).
//
// A tranquil tea still life on a beveled honed dark-slate tray atop a warm matte limestone
// tabletop, lit by late-morning window light (autumn_field_1k.hdr). On the left sits a
// hand-thrown cream porcelain teapot (glossy rough_dielectric glaze over high-albedo warm
// subsurface scattering) crowned with a brushed 18k gold finial; beside it stands a thin
// hand-blown crystal glass teacup filled with clear, deeply absorbing golden-amber oolong
// tea (Beer-Lambert absorption + concave capillary meniscus) casting a warm honey caustic
// onto the dark slate tray.

import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { subsurfaceMedium } from '../../src/authoring/subsurface.js';
import { sdfModule } from '../../src/components/geometry/custom.js';

const defineSDF = sdfModule(import.meta.hot);

const TRAY_TOP_Y = 0.056;

/**
 * Hand-thrown sculptural cream porcelain teapot resting flush at local y = 0.
 * Composed of exact 1-Lipschitz primitives blended with smooth polynomial min/max:
 * oblate wheel-thrown belly, flattened resting foot, recessed lid groove, domed lid,
 * gracefully arched swan-neck spout (+X), and curved D-handle (-X).
 */
export const porcelainTeapot = defineSDF({
    name: 'porcelainTeapot',
    params: [
        { name: 'scale', kind: 'length', shape: 'number', required: false, default: 1.0, constraint: { kind: 'positive' } },
    ],
    glsl: `
float tea_smin(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / k;
    return min(a, b) - h * h * k * 0.25;
}

float tea_smax(float a, float b, float k) {
    return -tea_smin(-a, -b, k);
}

float tea_capsule(vec3 p, vec3 a, vec3 b, float r1, float r2) {
    vec3 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - mix(r1, r2, h);
}

float porcelainTeapot_sdf(vec3 p, PorcelainTeapot tp) {
    float s = tp.scale;
    vec3 q = p / s;
    float rho = length(q.xz);

    // Wheel-thrown oblate belly centered at y = 0.34 (width ~1.04, height ~0.68).
    // Conservative ellipsoid distance scaled by min semi-axis ratio so |grad d| <= 1.
    vec3 eb = (q - vec3(0.0, 0.34, 0.0)) / vec3(0.52, 0.34, 0.52);
    float body = (length(eb) - 1.0) * 0.34;
    // Flatten underside cleanly onto local y = 0 with a soft ceramic foot bevel.
    body = tea_smax(body, -q.y, 0.055);
    // Subtle raised foot ring at base.
    vec2 fq = vec2(rho - 0.30, abs(q.y - 0.025) - 0.025);
    float foot = length(max(fq, 0.0)) + min(max(fq.x, fq.y), 0.0) - 0.012;
    body = tea_smin(body, foot, 0.04);

    // Subtle recessed lid gallery groove around y = 0.635, r = 0.27.
    float lidGroove = length(vec2(rho - 0.255, q.y - 0.642)) - 0.020;
    body = tea_smax(body, -lidGroove, 0.012);

    // Gently domed fitted porcelain lid crowning the gallery.
    vec3 el = (q - vec3(0.0, 0.63, 0.0)) / vec3(0.255, 0.095, 0.255);
    float lid = (length(el) - 1.0) * 0.095;
    lid = max(lid, 0.625 - q.y);
    body = tea_smin(body, lid, 0.015);

    // Swan-neck spout curving upward on +X from lower belly to a slender pouring lip.
    float sp1 = tea_capsule(q, vec3(0.36, 0.26, 0.0), vec3(0.68, 0.43, 0.0), 0.115, 0.068);
    float sp2 = tea_capsule(q, vec3(0.68, 0.43, 0.0), vec3(0.82, 0.66, 0.0), 0.068, 0.046);
    float spout = tea_smin(sp1, sp2, 0.075);
    // Crisp horizontal bevel cut at pouring tip + shallow recessed spout bore.
    spout = tea_smax(spout, q.y - 0.675, 0.012);
    float bore = tea_capsule(q, vec3(0.76, 0.56, 0.0), vec3(0.86, 0.72, 0.0), 0.022, 0.026);
    spout = tea_smax(spout, -bore, 0.008);

    // Arched porcelain D-handle on -X (circular torus arc blended smoothly into body).
    vec3 hp = q - vec3(-0.46, 0.37, 0.0);
    float handleLoop = length(vec2(length(hp.xy) - 0.245, hp.z)) - 0.042;
    // Clip handle cleanly to the -X side so it terminates inside the teapot wall.
    float handle = max(handleLoop, hp.x - 0.06);

    float d = tea_smin(body, spout, 0.065);
    d = tea_smin(d, handle, 0.048);
    return d * s;
}
`,
    field: (p, v) => {
        const s = v.scale as number;
        const qx = p[0] / s, qy = p[1] / s, qz = p[2] / s;
        const smin = (a: number, b: number, k: number) => {
            const h = Math.max(k - Math.abs(a - b), 0) / k;
            return Math.min(a, b) - h * h * k * 0.25;
        };
        const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);
        const cap = (
            ax: number, ay: number, az: number,
            bx: number, by: number, bz: number,
            r1: number, r2: number,
        ) => {
            const pax = qx - ax, pay = qy - ay, paz = qz - az;
            const bax = bx - ax, bay = by - ay, baz = bz - az;
            const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz)));
            return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (r1 + (r2 - r1) * h);
        };

        const rho = Math.hypot(qx, qz);
        let body = (Math.hypot(qx / 0.52, (qy - 0.34) / 0.34, qz / 0.52) - 1) * 0.34;
        body = smax(body, -qy, 0.055);

        const fqx = rho - 0.30, fqy = Math.abs(qy - 0.025) - 0.025;
        const foot = Math.hypot(Math.max(fqx, 0), Math.max(fqy, 0)) + Math.min(Math.max(fqx, fqy), 0) - 0.012;
        body = smin(body, foot, 0.04);

        const lidGroove = Math.hypot(rho - 0.255, qy - 0.642) - 0.020;
        body = smax(body, -lidGroove, 0.012);

        let lid = (Math.hypot(qx / 0.255, (qy - 0.63) / 0.095, qz / 0.255) - 1) * 0.095;
        lid = Math.max(lid, 0.625 - qy);
        body = smin(body, lid, 0.015);

        const sp1 = cap(0.36, 0.26, 0, 0.68, 0.43, 0, 0.115, 0.068);
        const sp2 = cap(0.68, 0.43, 0, 0.82, 0.66, 0, 0.068, 0.046);
        let spout = smin(sp1, sp2, 0.075);
        spout = smax(spout, qy - 0.675, 0.012);
        const bore = cap(0.76, 0.56, 0, 0.86, 0.72, 0, 0.022, 0.026);
        spout = smax(spout, -bore, 0.008);

        const hpx = qx + 0.46, hpy = qy - 0.37, hpz = qz;
        const handleLoop = Math.hypot(Math.hypot(hpx, hpy) - 0.245, hpz) - 0.042;
        const handle = Math.max(handleLoop, hpx - 0.06);

        let d = smin(body, spout, 0.065);
        d = smin(d, handle, 0.048);
        return d * s;
    },
    marchBound: {
        type: 'sphere',
        values: (v) => ({ radius: 1.08 * (v.scale as number) }),
    },
    stepBudget: 192,
});

/**
 * Hand-blown thin crystal glass teacup (yunomi) resting flush at local y = 0.
 * Thick rounded crystal base (0.056), gently flaring walls (r = 0.215..0.295, wall = 0.024),
 * smooth fire-polished lip at y = 0.38. Exact conservative Lipschitz <= 1 SDF.
 */
export const glassTeacup = defineSDF({
    name: 'glassTeacup',
    params: [
        { name: 'height', kind: 'length', shape: 'number', required: false, default: 0.38, constraint: { kind: 'positive' } },
    ],
    glsl: `
float cup_smax(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / k;
    return max(a, b) + h * h * k * 0.25;
}

float glassTeacup_sdf(vec3 p, GlassTeacup c) {
    float rho = length(p.xz);
    float H = c.height;
    float t = clamp(p.y / H, 0.0, 1.0);
    // Gently flaring glass bowl profile (r_out from 0.215 at base to 0.295 at lip).
    float rOut = mix(0.215, 0.295, smoothstep(0.0, 1.0, t));
    // Scale radial distance by cos(flareAngle) ~ 0.96 so |grad d| <= 1 everywhere.
    float outerWall = (rho - rOut) * 0.95;
    float outerSolid = cup_smax(outerWall, -p.y, 0.055);
    outerSolid = cup_smax(outerSolid, p.y - H, 0.012);

    // Smooth inner cavity starting at y = 0.056 (thick optical crystal base) with 0.024 wall.
    float rIn = rOut - 0.024;
    float innerWall = (rho - rIn) * 0.95;
    float cavity = cup_smax(innerWall, 0.056 - p.y, 0.045);

    // Fire-polished rounded rim where outer solid meets inner cavity.
    return cup_smax(outerSolid, -cavity, 0.008);
}
`,
    field: (p, v) => {
        const H = v.height as number;
        const smax = (a: number, b: number, k: number) => {
            const h = Math.max(k - Math.abs(a - b), 0) / k;
            return Math.max(a, b) + h * h * k * 0.25;
        };
        const rho = Math.hypot(p[0], p[2]);
        const t = Math.max(0, Math.min(1, p[1] / H));
        const st = t * t * (3 - 2 * t);
        const rOut = 0.215 + (0.295 - 0.215) * st;
        let outerSolid = smax((rho - rOut) * 0.95, -p[1], 0.055);
        outerSolid = smax(outerSolid, p[1] - H, 0.012);
        const rIn = rOut - 0.024;
        const cavity = smax((rho - rIn) * 0.95, 0.056 - p[1], 0.045);
        return smax(outerSolid, -cavity, 0.008);
    },
    marchBound: {
        type: 'sphere',
        values: (v) => ({ radius: Math.hypot(0.32, (v.height as number) + 0.05) }),
    },
    stepBudget: 160,
});

/**
 * Clear golden-amber steeped oolong tea filling the glass teacup up to `fillY`,
 * with a subtle upward concave capillary meniscus hugging the inner glass wall.
 * Kept 0.003 inside the glass inner wall so glass and tea boundaries never coincide.
 */
export const amberTea = defineSDF({
    name: 'amberTea',
    params: [
        { name: 'fillY', kind: 'length', shape: 'number', required: false, default: 0.305, constraint: { kind: 'positive' } },
        { name: 'cupH', kind: 'length', shape: 'number', required: false, default: 0.38, constraint: { kind: 'positive' } },
    ],
    glsl: `
float tea_liq_smax(float a, float b, float k) {
    float h = max(k - abs(a - b), 0.0) / k;
    return max(a, b) + h * h * k * 0.25;
}

float amberTea_sdf(vec3 p, AmberTea lt) {
    float rho = length(p.xz);
    float t = clamp(p.y / lt.cupH, 0.0, 1.0);
    float rOut = mix(0.215, 0.295, smoothstep(0.0, 1.0, t));
    float rTea = rOut - 0.027;
    float side = (rho - rTea) * 0.95;
    float bottom = 0.059 - p.y;
    // Concave capillary meniscus rising ~0.012 gently near the glass rim.
    float rimFrac = clamp(rho / max(rTea, 0.01), 0.0, 1.0);
    float meniscus = 0.012 * rimFrac * rimFrac * rimFrac;
    float top = (p.y - (lt.fillY + meniscus)) * 0.95;

    float d = tea_liq_smax(side, bottom, 0.042);
    return tea_liq_smax(d, top, 0.008);
}
`,
    field: (p, v) => {
        const fillY = v.fillY as number;
        const cupH = v.cupH as number;
        const smax = (a: number, b: number, k: number) => {
            const h = Math.max(k - Math.abs(a - b), 0) / k;
            return Math.max(a, b) + h * h * k * 0.25;
        };
        const rho = Math.hypot(p[0], p[2]);
        const t = Math.max(0, Math.min(1, p[1] / cupH));
        const st = t * t * (3 - 2 * t);
        const rOut = 0.215 + (0.295 - 0.215) * st;
        const rTea = rOut - 0.027;
        const side = (rho - rTea) * 0.95;
        const bottom = 0.059 - p[1];
        const rimFrac = Math.max(0, Math.min(1, rho / Math.max(rTea, 0.01)));
        const meniscus = 0.012 * rimFrac * rimFrac * rimFrac;
        const top = (p[1] - (fillY + meniscus)) * 0.95;
        return smax(smax(side, bottom, 0.042), top, 0.008);
    },
    marchBound: {
        type: 'sphere',
        values: (v) => ({ radius: Math.hypot(0.30, (v.fillY as number) + 0.06) }),
    },
    stepBudget: 160,
});

/**
 * Low beveled honed dark-slate rectangular tea tray resting flush on y = 0.
 */
export const slateTeaTray = defineSDF({
    name: 'slateTeaTray',
    params: [
        { name: 'hx', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'hy', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'hz', kind: 'length', shape: 'number', required: true, constraint: { kind: 'positive' } },
        { name: 'bevel', kind: 'length', shape: 'number', required: false, default: 0.014, constraint: { kind: 'positive' } },
    ],
    glsl: `
float slateTeaTray_sdf(vec3 p, SlateTeaTray tr) {
    vec3 q = abs(p) - vec3(tr.hx - tr.bevel, tr.hy - tr.bevel, tr.hz - tr.bevel);
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - tr.bevel;
}
`,
    field: (p, v) => {
        const bv = v.bevel as number;
        const qx = Math.abs(p[0]) - ((v.hx as number) - bv);
        const qy = Math.abs(p[1]) - ((v.hy as number) - bv);
        const qz = Math.abs(p[2]) - ((v.hz as number) - bv);
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0))
            + Math.min(Math.max(qx, qy, qz), 0) - bv;
    },
    marchBound: {
        type: 'box',
        values: (v) => ({
            halfSize: [(v.hx as number) + 0.02, (v.hy as number) + 0.02, (v.hz as number) + 0.02],
        }),
    },
    stepBudget: 128,
});

// Honed dark charcoal slate for the tea tray (non-periodic mineral mottling + hairline quartz vein).
const DARK_SLATE_GLSL = `mix(
    mix(
        vec3(0.055, 0.058, 0.062),
        vec3(0.115, 0.118, 0.125),
        clamp(
            0.48
            + 0.22 * sin(dot(p.xz, vec2(2.1, 1.4)) + 0.85 * sin(dot(p.xz, vec2(-1.6, 2.3))))
            + 0.14 * sin(dot(p.xz, vec2(-4.7, 3.1)) + 0.65 * cos(dot(p.xz, vec2(5.2, -3.9))))
            + 0.07 * sin(dot(p.xz, vec2(11.3, -8.7))),
            0.0, 1.0
        )
    ),
    vec3(0.24, 0.235, 0.225),
    0.22 * pow(max(0.0, 1.0 - abs(sin(dot(p.xz, vec2(1.8, -1.1)) + 0.6 * sin(dot(p.xz, vec2(2.9, 2.2)))))), 24.0)
)`;

// Warm honed pale-stone tabletop beneath the dark slate tray.
const TABLE_STONE_GLSL = `mix(
    vec3(0.27, 0.255, 0.235),
    vec3(0.36, 0.34, 0.31),
    clamp(
        0.50
        + 0.20 * sin(dot(p.xz, vec2(1.3, 0.9)) + 0.8 * sin(dot(p.xz, vec2(-1.1, 1.7))))
        + 0.13 * sin(dot(p.xz, vec2(-3.2, 2.5)) + 0.6 * cos(dot(p.xz, vec2(3.7, -2.9)))),
        0.0, 1.0
    )
)`;

const TEAPOT_POS: [number, number, number] = [-0.34, TRAY_TOP_Y, -0.06];
const COASTER_H = 0.014;
const CUP_POS: [number, number, number] = [0.74, TRAY_TOP_Y + COASTER_H + 0.001, 0.28];

export const porcelainTeaScene: SceneDescription = {
    id: 'porcelain-tea',
    name: 'Porcelain Teapot & Amber Tea',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Warm honed pale-limestone tabletop.
        {
            type: 'plane',
            name: 'tabletop',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'warm_stone',
        },
        // Beveled honed dark charcoal slate tea tray resting flush on the tabletop.
        {
            type: slateTeaTray,
            name: 'slate_tray',
            parameters: { hx: 1.32, hy: TRAY_TOP_Y * 0.5, hz: 0.78, bevel: 0.012 },
            material: 'dark_slate',
            transform: { position: [0.16, TRAY_TOP_Y * 0.5, 0.08] },
        },

        // Hero 1: hand-thrown glazed cream porcelain teapot rotated slightly toward the teacup.
        {
            type: porcelainTeapot,
            name: 'teapot_body',
            parameters: { scale: 1.0 },
            material: 'cream_porcelain',
            transform: {
                position: TEAPOT_POS,
                rotation: { axis: [0, 1, 0], angle: -0.26 },
            },
        },
        // Brushed 18k gold spherical finial perched atop the porcelain lid.
        {
            type: 'sphere',
            name: 'teapot_gold_finial',
            parameters: { radius: 0.064 },
            material: 'brushed_gold',
            transform: { position: [TEAPOT_POS[0], TRAY_TOP_Y + 0.772, TEAPOT_POS[2]] },
        },

        // Hero 2: hand-blown clear crystal teacup filled with golden-amber oolong tea.
        {
            type: glassTeacup,
            name: 'glass_teacup',
            parameters: { height: 0.38 },
            material: 'crystal_glass',
            transform: { position: CUP_POS },
        },
        {
            type: amberTea,
            name: 'amber_tea',
            parameters: { fillY: 0.305, cupH: 0.38 },
            material: 'oolong_tea',
            transform: { position: CUP_POS },
        },

        // Thin dark brushed-bronze coaster beneath the glass teacup.
        {
            type: 'cylinder',
            name: 'tea_coaster',
            parameters: { radius: 0.28, halfHeight: COASTER_H * 0.5 },
            material: 'brushed_bronze',
            transform: { position: [CUP_POS[0], TRAY_TOP_Y + COASTER_H * 0.5, CUP_POS[2]] },
        },
    ],
    materials: {
        warm_stone: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: TABLE_STONE_GLSL },
        },
        dark_slate: {
            model: 'lambert',
            albedo: { kind: 'glsl', source: DARK_SLATE_GLSL },
        },
        // Glazed cream bone-china porcelain: satin refractive clear glaze (ior 1.52,
        // roughness 0.14 for clean NEE exit lobes) over a dense warm-cream isotropic
        // random-walk subsurface interior.
        cream_porcelain: {
            model: 'rough_dielectric',
            ior: 1.52,
            roughness: 0.14,
            medium: subsurfaceMedium({
                color: [0.92, 0.87, 0.77],
                radius: 0.012,
                anisotropy: 0.0,
            }),
        },
        brushed_gold: {
            model: 'ggx',
            f0: [0.98, 0.78, 0.36],
            roughness: 0.16,
        },
        brushed_bronze: {
            model: 'ggx',
            f0: [0.22, 0.17, 0.13],
            roughness: 0.30,
        },
        // Clear thin-walled borosilicate glass cup.
        crystal_glass: {
            model: 'dielectric',
            ior: 1.50,
        },
        // Clear steeped golden-amber oolong tea (water IOR 1.335 + rich Beer-Lambert absorption).
        oolong_tea: {
            model: 'dielectric',
            ior: 1.335,
            medium: {
                sigma_a: [0.38, 2.45, 9.2],
            },
        },
    },
    lights: [
        // Off-frame warm morning rim disk behind-right to make the amber tea glow like liquid
        // honey and cast a luminous golden caustic onto the bronze coaster and dark slate tray.
        {
            kind: 'disk',
            position: [2.9, 1.85, -2.0],
            normal: [-0.66, -0.45, 0.60],
            radius: 0.40,
            emission: [28, 19.5, 10.5],
        },
    ],
    // Warm late-morning outdoor HDRI providing natural soft window reflections on the glazed
    // porcelain curve, clear glass rim, and concave tea meniscus.
    environment: {
        type: 'image',
        url: '/hdri/autumn_field_1k.hdr',
        intensity: 0.95,
        rotation: 2.35,
    },
};

export const porcelainTeaStrategy: RenderStrategy = {
    id: 'porcelain-sss',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 36 * Math.PI / 180,
            aperture: 0.020,
            focusDistance: 3.10,
            position: [0.38, 1.16, 3.05],
            target: [0.08, 0.40, 0.06],
        },
        maxBounces: 32,
    },
    estimator: {
        directLighting: 'mis',
        russianRoulette: { startDepth: 6 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 1.05 } },
};

/** Key 2: scattering ignored — porcelain turns to clear glass while the amber tea stays glowing. */
export const porcelainTeaNoScatterStrategy: RenderStrategy = {
    ...porcelainTeaStrategy,
    id: 'no-scatter',
    measurement: {
        ...porcelainTeaStrategy.measurement,
        scattering: 'ignored',
        maxBounces: 16,
    },
};
