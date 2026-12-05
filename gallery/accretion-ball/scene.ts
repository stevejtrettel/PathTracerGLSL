// gallery/accretion-ball/scene.ts — a black hole with a glowing accretion ring, in a
// crystal ball, on the site's paper. Adapted from demos/accretionScene.ts (same physics,
// same GRIN walker); new here: a live disk tilt, a temperature-graded ring, and a paper
// studio (bright environment, white floor) in place of the dark one.
//
// Field: one Majumdar–Papapetrou hole, n = U² = (1 + M/r)², filling a dielectric ball
// whose wall refracts with the local field value (one field governs wall and interior).
// The ring is EMISSIVE MEDIUM inside that field: the walker collects ε along each bent
// path, so the lensed images of the ring (over and under the shadow) come from the
// transport, not from drawn geometry. The ring is a static glow: no orbital motion, so no
// Doppler beaming, and its colour is a drawing choice (hotter inside), not a spectrum.

import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';

export const C: [number, number, number] = [0, 1.2, 0]; // ball + hole centre
export const BALL_R = 1.15;
export const RING_R = 0.8;

const f = (x: number) => x.toFixed(4);
const d = `(p - vec3(${f(C[0])}, ${f(C[1])}, ${f(C[2])}))`;
const mpField = `pow(1.0 + u_bh_mass / max(length(${d}), 0.0001), 2.0)`;

// The ring lives in the plane through C tilted by u_disk_tilt about the x axis.
// Height above that plane and radius within it:
const h = `(${d}.y * cos(u_disk_tilt) - ${d}.z * sin(u_disk_tilt))`;
const zr = `(${d}.y * sin(u_disk_tilt) + ${d}.z * cos(u_disk_tilt))`;
const rho = `length(vec2(${d}.x, ${zr}))`;
// Profile: a Gaussian ring (radius RING_R, width 0.13) × a thin Gaussian slab (0.04).
const profile = `exp(-pow((${rho} - ${RING_R.toFixed(2)}) / 0.13, 2.0)) * exp(-pow(${h} / 0.04, 2.0))`;
// Colour by radius: white-hot inside, amber, then deep orange outside.
const warmth = `clamp((${rho} - 0.66) / 0.3, 0.0, 1.0)`;
const colour = `mix(vec3(1.0, 0.78, 0.45), vec3(0.95, 0.28, 0.05), ${warmth})`;
const disk = `u_disk_glow * ${profile} * ${colour}`;

export const MASS = { param: 'bh.mass', default: 0.15, min: 0.0, max: 0.26 };
export const TILT = { param: 'disk.tilt', default: 0.3, min: -0.2, max: 1.4 };

export const scene: SceneDescription = {
    id: 'accretion-ball',
    name: 'Accretion ring in a crystal ball',
    ambientSpace: { type: 'euclidean' },
    objects: [
        { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'floor', name: 'floor' },
        { type: 'sphere', parameters: { center: C, radius: BALL_R }, material: 'ball', name: 'ball' },
    ],
    materials: {
        // Near-white floor under a near-white sky: the horizon all but disappears and the
        // ball sits on paper, with its own soft shadow and the ring's glow at its foot.
        floor: { model: 'lambert', albedo: [0.69, 0.665, 0.62] },
        ball: {
            model: 'dielectric',
            medium: {
                ior: { kind: 'glsl', source: mpField, params: [MASS] },
                emission: {
                    kind: 'glsl',
                    source: disk,
                    params: [TILT, { param: 'disk.glow', default: 60.0, min: 0, max: 200 }],
                },
                // A dark skin: clear glass inside, absorbing in the outer ~0.1 of the ball.
                // Light from the ring crosses the skin once, light from the room twice, so
                // the ball reads dark against the paper and the ring's glow carries.
                // Absorption only: it changes no ray's path.
                sigma_a: { kind: 'glsl', source: `vec3(13.0, 13.5, 14.5) * smoothstep(0.96, 1.06, length(${d}))` },
            },
        },
    },
    lights: [],
    // The studio, as a sky: paper everywhere, a large softbox overhead-left, and two dark
    // cards high to either side. The cards never sit behind the ball at the default view;
    // they are what the glass reflects and refracts, so its edge and lower rim read.
    environment: {
        type: 'procedural',
        glsl: {
            kind: 'glsl',
            source:
                'vec3(1.0, 0.962, 0.895)' +
                ' * mix(1.0, 0.07, smoothstep(0.5, 0.7, abs(dir.x)) * smoothstep(0.42, 0.55, dir.y) * (1.0 - smoothstep(0.85, 0.95, dir.y)))' +
                ' + vec3(2.4, 2.3, 2.2) * smoothstep(0.72, 0.88, dot(dir, normalize(vec3(-0.5, 0.82, 0.3))))',
        },
        tableSize: [512, 256],
    },
};

export const strategy: RenderStrategy = {
    id: 'pt',
    measurement: {
        camera: { type: 'pinhole', fov: { param: 'camera.fov', default: 0.62, min: 0.3, max: 1.4 } },
        maxBounces: 20,
    },
    estimator: {
        directLighting: 'none',
        russianRoulette: { startDepth: 4 },
        accumulation: { type: 'average' },
    },
    view: { tonemap: { type: 'aces' } },
};
