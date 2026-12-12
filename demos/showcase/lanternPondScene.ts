// demos/showcase/lanternPondScene.ts — Floating Lantern Pond (Tōrō Nagashi · Instancing + Light BVH).
//
// A tranquil twilight Japanese temple pond across which 220 glowing floating lanterns drift
// along a winding current. Each lantern combines two matched instanced batches:
//   - `lantern_cores`:  220 glowing sphere emitters with per-instance candle colors
//                       (`attributes.emission`), automatically packed into a Light BVH tree.
//   - `lantern_frames`: ONE shared detailed cedar & bamboo Tōrō pavilion mesh instanced 220
//                       times (beveled stepped wooden float tray, four corner cedar posts,
//                       upper & lower cross-rails, delicate chōchin bamboo hoops, and a
//                       flared overhanging Japanese hipped roof with finial).
//
//   KEY 1 `mis-bvh`   — Light-BVH MIS + thin-lens bokeh + AgX (clean reflections & stone lighting)
//   KEY 2 `pt-no-bvh` — plain path tracing without Light BVH (the dramatic before/after comparison)

import type { SceneDescription, RenderStrategy, Transform, MeshObject } from '../../src/compiler/types.js';

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ---------------------------------------------------------------------------
// Procedural traditional Japanese Tōrō floating lantern wooden frame mesh
// (local origin sits at waterline y = 0; glowing paper core is centered at y = CORE_CY).
// ---------------------------------------------------------------------------

const CORE_R = 0.105;
const CORE_CY = 0.168;

function buildLanternFrameMesh(material: string): MeshObject {
    const pos: number[] = [];
    const nrm: number[] = [];
    const idx: number[] = [];

    const pushQuad = (
        a: [number, number, number],
        b: [number, number, number],
        c: [number, number, number],
        d: [number, number, number],
    ) => {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const base = pos.length / 3;
        for (const p of [a, b, c, d]) {
            pos.push(p[0], p[1], p[2]);
            nrm.push(nx, ny, nz);
        }
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };

    const pushTri = (
        a: [number, number, number],
        b: [number, number, number],
        c: [number, number, number],
    ) => {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const base = pos.length / 3;
        for (const p of [a, b, c]) {
            pos.push(p[0], p[1], p[2]);
            nrm.push(nx, ny, nz);
        }
        idx.push(base, base + 1, base + 2);
    };

    /** Axis-aligned box [x0..x1] x [y0..y1] x [z0..z1] with crisp outward normals. */
    const addBox = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
        pushQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // +Z
        pushQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]); // -Z
        pushQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]); // +X
        pushQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); // -X
        pushQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]); // +Y
        pushQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // -Y
    };

    /** Square frustum (chamfered wooden block / pagoda roof tier) from y0 (half-width w0) to y1 (w1). */
    const addFrustum = (y0: number, w0: number, y1: number, w1: number, capTop = true, capBot = true) => {
        const b0: [number, number, number] = [-w0, y0, w0];
        const b1: [number, number, number] = [w0, y0, w0];
        const b2: [number, number, number] = [w0, y0, -w0];
        const b3: [number, number, number] = [-w0, y0, -w0];
        const t0: [number, number, number] = [-w1, y1, w1];
        const t1: [number, number, number] = [w1, y1, w1];
        const t2: [number, number, number] = [w1, y1, -w1];
        const t3: [number, number, number] = [-w1, y1, -w1];
        pushQuad(b0, b1, t1, t0);
        pushQuad(b1, b2, t2, t1);
        pushQuad(b2, b3, t3, t2);
        pushQuad(b3, b0, t0, t3);
        if (capTop && w1 > 1e-4) pushQuad(t0, t1, t2, t3);
        if (capBot && w0 > 1e-4) pushQuad(b3, b2, b1, b0);
    };

    /** Delicate circular bamboo rib / lacquer collar ring around the glowing paper core. */
    const addRing = (cy: number, radius: number, halfH: number, thick: number, segs = 16) => {
        const rIn = radius - thick * 0.5;
        const rOut = radius + thick * 0.5;
        for (let i = 0; i < segs; i++) {
            const a0 = (2 * Math.PI * i) / segs;
            const a1 = (2 * Math.PI * (i + 1)) / segs;
            const c0 = Math.cos(a0), s0 = Math.sin(a0);
            const c1 = Math.cos(a1), s1 = Math.sin(a1);
            const y0 = cy - halfH, y1 = cy + halfH;
            // Outer face
            pushQuad([rOut * c0, y0, rOut * s0], [rOut * c1, y0, rOut * s1], [rOut * c1, y1, rOut * s1], [rOut * c0, y1, rOut * s0]);
            // Top face
            pushQuad([rOut * c0, y1, rOut * s0], [rOut * c1, y1, rOut * s1], [rIn * c1, y1, rIn * s1], [rIn * c0, y1, rIn * s0]);
            // Bottom face
            pushQuad([rIn * c0, y0, rIn * s0], [rIn * c1, y0, rIn * s1], [rOut * c1, y0, rOut * s1], [rOut * c0, y0, rOut * s0]);
        }
    };

    // 1. Hand-crafted cedar floating boat-raft base: gently flared lower hull + stepped upper
    //    deck + low perimeter curb rails so the wooden base sits buoyantly in the dark water.
    addFrustum(0.002, 0.168, 0.024, 0.184, true, true);
    addFrustum(0.024, 0.156, 0.044, 0.146, true, false);
    // Low raised corner deck collar framing the base of the lantern pavilion.
    const railW = 0.130;
    const railT = 0.011;
    addBox(-railW, 0.044, railW - railT, railW, 0.060, railW);
    addBox(-railW, 0.044, -railW, railW, 0.060, -railW + railT);
    addBox(railW - railT, 0.044, -railW + railT, railW, 0.060, railW - railT);
    addBox(-railW, 0.044, -railW + railT, -railW + railT, 0.060, railW - railT);

    // 2. Four slender vertical dark-cedar corner posts rising cleanly around the glowing orb.
    const postOffset = 0.120;
    const postHalf = 0.0085;
    const postBot = 0.044;
    const postTop = 0.286;
    for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
            const cx = sx * postOffset;
            const cz = sz * postOffset;
            addBox(cx - postHalf, postBot, cz - postHalf, cx + postHalf, postTop, cz + postHalf);
        }
    }

    // 3. Upper cedar lintel frame tying the four corner posts together right below the eaves.
    const topRailY0 = 0.272;
    const topRailY1 = 0.286;
    addBox(-postOffset, topRailY0, postOffset - 0.009, postOffset, topRailY1, postOffset + 0.009);
    addBox(-postOffset, topRailY0, -postOffset - 0.009, postOffset, topRailY1, -postOffset + 0.009);
    addBox(postOffset - 0.009, topRailY0, -postOffset, postOffset + 0.009, topRailY1, postOffset);
    addBox(-postOffset - 0.009, topRailY0, -postOffset, -postOffset + 0.009, topRailY1, postOffset);

    // 4. Traditional chōchin silk-lantern bamboo ribs & lacquer collar rings hugging the glowing orb.
    //    Bottom & top wooden mounting rings + three hairline curved bamboo ribs around the globe.
    addRing(CORE_CY - CORE_R * 0.86, CORE_R * 0.54, 0.007, 0.012, 16);
    addRing(CORE_CY + CORE_R * 0.86, CORE_R * 0.54, 0.007, 0.012, 16);
    for (const frac of [-0.46, 0.0, 0.46]) {
        const rr = Math.sqrt(Math.max(0.01, 1 - frac * frac)) * CORE_R + 0.0025;
        addRing(CORE_CY + frac * CORE_R, rr, 0.0026, 0.0042, 18);
    }

    // 5. Graceful overhanging Japanese hipped cedar roof (concave curved pagoda-style two-tier
    //    pitch that catches warm amber up-light on its broad underside eaves!) + small finial knob.
    // Eave fascia trim + lower flared skirt + steeper upper pyramid roof.
    addFrustum(0.286, 0.178, 0.296, 0.184, false, true);
    addFrustum(0.296, 0.184, 0.326, 0.118, false, false);
    addFrustum(0.326, 0.118, 0.360, 0.026, true, false);
    // Tiny turned finial jewel crowning the hipped roof apex.
    const fBase = 0.360, fMid = 0.376, fTop = 0.392;
    addFrustum(fBase, 0.022, fMid, 0.016, false, false);
    const tip: [number, number, number] = [0, fTop, 0];
    const fw = 0.016;
    pushTri([-fw, fMid, fw], [fw, fMid, fw], tip);
    pushTri([fw, fMid, fw], [fw, fMid, -fw], tip);
    pushTri([fw, fMid, -fw], [-fw, fMid, -fw], tip);
    pushTri([-fw, fMid, -fw], [-fw, fMid, fw], tip);

    return {
        kind: 'mesh',
        name: 'lantern_frame_proto',
        material,
        positions: new Float32Array(pos),
        normals: new Float32Array(nrm),
        indices: new Uint32Array(idx),
    };
}

interface LanternSpec {
    x: number;
    z: number;
    scale: number;
    yaw: number;
    emission: [number, number, number];
}

// Generate 220 non-overlapping floating lanterns drifting along a graceful winding river
// current from the foreground pond (z ~ +3.6) deep into the misty twilight distance (z ~ -24).
function buildLanternRiver(count: number, seed: number): LanternSpec[] {
    const rand = mulberry32(seed);
    const out: LanternSpec[] = [];

    // Hand-placed hero foreground lanterns right in the tack-sharp focal plane so the carved
    // cedar rafts, four corner posts, bamboo ribs, and flared overhanging eaves read crisply.
    const heroes: Array<[number, number, number, number, [number, number, number]]> = [
        [-0.46, 2.38, 1.16, 0.36, [13.5, 4.9, 0.88]],
        [0.54, 1.92, 1.08, -0.48, [12.0, 4.1, 0.72]],
        [-0.04, 1.12, 1.02, 0.22, [14.0, 5.6, 1.08]],
        [1.10, 0.72, 1.06, 0.62, [11.5, 3.8, 0.65]],
        [-1.08, 0.55, 0.98, -0.28, [13.0, 5.1, 0.92]],
    ];
    for (const [x, z, scale, yaw, emission] of heroes) {
        out.push({ x, z, scale, yaw, emission });
    }

    let attempts = 0;
    while (out.length < count && attempts < 14000) {
        attempts++;
        const u = Math.pow(rand(), 0.88);
        const z = 3.6 - u * 27.5;
        const riverCenter = 1.85 * Math.sin(z * 0.16 + 0.55) - 0.35 * Math.cos(z * 0.09);
        const spread = 1.65 + u * 5.2;
        const g = (rand() + rand() + rand() - 1.5) * 0.95;
        const x = riverCenter + g * spread;

        // Keep foreground stepping-stone pockets clear.
        if (Math.hypot(x + 1.50, z - 2.45) < 0.74) continue;
        if (Math.hypot(x + 0.82, z - 3.15) < 0.70) continue;

        const scale = 0.82 + 0.40 * rand();
        const minSep = 0.50 * scale;
        let clash = false;
        for (const o of out) {
            if (Math.hypot(x - o.x, z - o.z) < minSep + 0.26 * o.scale) {
                clash = true;
                break;
            }
        }
        if (clash) continue;

        // Warm per-instance paper-lantern candle hue: deep saffron-amber through honey gold,
        // tuned below AgX's desaturation knee so every orb glows rich warm amber instead of white.
        const hue = rand();
        const brightness = 8.5 + 6.5 * rand();
        const r = brightness * (1.05 + 0.10 * (1 - hue));
        const gCol = brightness * (0.24 + 0.24 * hue);
        const b = brightness * (0.032 + 0.068 * hue * hue);
        out.push({ x, z, scale, yaw: rand() * Math.PI * 2, emission: [r, gCol, b] });
    }
    return out;
}

const LANTERNS = buildLanternRiver(220, 2026);
const lanternFrameProto = buildLanternFrameMesh('dark_cedar');

const corePlacements: Transform[] = LANTERNS.map((l) => ({
    position: [l.x, CORE_CY * l.scale, l.z],
    scale: l.scale,
}));
const coreEmissions: [number, number, number][] = LANTERNS.map((l) => l.emission);

const framePlacements: Transform[] = LANTERNS.map((l) => ({
    position: [l.x, 0, l.z],
    rotation: { axis: [0, 1, 0], angle: l.yaw },
    scale: l.scale,
}));

// Partially submerged basalt river stones & shoreline boulders framing the dark pond edges
// (spheres centered below y = 0 peek above the water as smooth natural wet river rocks).
const rockPlacements: Transform[] = [];
const rockAlbedos: [number, number, number][] = [];
{
    const rand = mulberry32(909);
    const stepping: Array<[number, number, number, number]> = [
        [-1.50, -0.74, 2.45, 0.88],
        [-0.82, -0.78, 3.15, 0.88],
        [-2.35, -0.58, 1.45, 0.86],
        [2.55, -0.62, 1.75, 0.92],
    ];
    for (const [x, y, z, s] of stepping) {
        rockPlacements.push({ position: [x, y, z], scale: s });
        rockAlbedos.push([0.075, 0.078, 0.084]);
    }
    for (let i = 0; i < 34; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const u = i / 34;
        const z = 3.2 - u * 23.0;
        const riverCenter = 1.85 * Math.sin(z * 0.16 + 0.55) - 0.35 * Math.cos(z * 0.09);
        const bankDist = 3.2 + u * 5.0 + 1.4 * rand();
        const x = riverCenter + side * bankDist;
        const r = 0.75 + 1.15 * rand();
        const y = -r * (0.58 + 0.22 * rand());
        rockPlacements.push({ position: [x, y, z], scale: r });
        const shade = 0.055 + 0.045 * rand();
        rockAlbedos.push([shade, shade * 1.04, shade * 1.08]);
    }
}

// Gently rippled dark twilight pond surface: micro-ripple roughness streaks the reflected
// lantern orbs into painterly golden columns on mirror-dark water.
const POND_ROUGHNESS_GLSL = `clamp(
    0.018
    + 0.026 * pow(0.5 + 0.5 * sin(p.z * 7.5 + 1.4 * sin(p.x * 2.1 + p.z * 1.7)), 2.0)
    + 0.014 * pow(0.5 + 0.5 * cos(p.z * 16.0 - p.x * 3.8 + 0.9 * sin(p.x * 4.5)), 2.0),
    0.012, 0.08
)`;

export const lanternPondScene: SceneDescription = {
    id: 'lantern-pond',
    name: 'Floating Lantern Pond (220 Light-BVH lanterns)',
    ambientSpace: { type: 'euclidean' },
    objects: [
        // Rippled twilight temple pond mirror surface.
        {
            type: 'plane',
            name: 'pond_water',
            parameters: { normal: [0, 1, 0], offset: 0 },
            material: 'twilight_water',
        },

        // 220 glowing paper-lantern cores — ONE light-eligible instanced sphere batch with
        // per-instance candle colors, automatically built into a Light BVH tree.
        {
            kind: 'instanced',
            name: 'lantern_cores',
            prototype: { type: 'sphere', parameters: { center: [0, 0, 0], radius: CORE_R }, material: 'lantern_glow' },
            placements: corePlacements,
            attributes: { emission: coreEmissions },
        },
        // 220 matched hand-crafted cedar & bamboo Tōrō lantern pavilion frames (ONE shared BLAS mesh).
        {
            kind: 'instanced',
            name: 'lantern_frames',
            prototype: lanternFrameProto,
            placements: framePlacements,
        },

        // 38 partially submerged wet basalt stepping stones & rocky shoreline boulders.
        {
            kind: 'instanced',
            name: 'river_stones',
            prototype: { type: 'sphere', parameters: { center: [0, 0, 0], radius: 1.0 }, material: 'basalt_stone' },
            placements: rockPlacements,
            attributes: { albedo: rockAlbedos },
        },

        // Weathered wooden temple mooring post on the left bank catching warm lantern light.
        {
            type: 'cylinder',
            name: 'mooring_post',
            parameters: { radius: 0.11, halfHeight: 0.62 },
            material: 'weathered_wood',
            transform: { position: [-2.05, 0.48, 1.95] },
        },
        {
            type: 'box',
            name: 'mooring_post_cap',
            parameters: { center: [-2.05, 1.12, 1.95], halfSize: [0.15, 0.028, 0.15] },
            material: 'weathered_wood',
        },
    ],
    materials: {
        twilight_water: {
            model: 'ggx',
            f0: [0.055, 0.062, 0.075],
            roughness: { kind: 'glsl', source: POND_ROUGHNESS_GLSL },
        },
        lantern_glow: {
            model: 'lambert',
            albedo: [0, 0, 0],
            emission: [12, 4.6, 0.9],
        },
        dark_cedar: {
            model: 'lambert',
            albedo: [0.095, 0.064, 0.044],
        },
        weathered_wood: {
            model: 'lambert',
            albedo: [0.095, 0.078, 0.064],
        },
        basalt_stone: {
            model: 'lambert',
            albedo: [0.08, 0.082, 0.088],
        },
    },
    lights: [],
    // Quiet blue-hour twilight sky: soft indigo zenith fading to a faint warm-plum dusk horizon
    // (sampleAsLight: false so 100% of NEE rays descend the 220-lantern Light BVH).
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source: 'mix(vec3(0.11, 0.085, 0.13), vec3(0.014, 0.024, 0.058), smoothstep(0.0, 0.38, max(dir.y, 0.0)))',
        },
        intensity: 1.0,
        sampleAsLight: false,
    },
};

export const lanternPondBvhStrategy: RenderStrategy = {
    id: 'mis-bvh',
    measurement: {
        camera: {
            type: 'thinlens',
            fov: 40 * Math.PI / 180,
            aperture: 0.030,
            focusDistance: 2.80,
            position: [0.06, 0.74, 4.68],
            target: [-0.04, 0.22, -4.5],
        },
        maxBounces: 5,
    },
    estimator: {
        directLighting: 'mis',
        lightSelection: 'bvh',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'agx', exposure: 1.05 } },
};

/** Key 2: plain path tracing (no Light BVH) — shows the dramatic many-lights noise difference. */
export const lanternPondPtStrategy: RenderStrategy = {
    ...lanternPondBvhStrategy,
    id: 'pt-no-bvh',
    estimator: {
        directLighting: 'none',
        russianRoulette: { startDepth: 3 },
        accumulation: { type: 'average' },
    },
};
