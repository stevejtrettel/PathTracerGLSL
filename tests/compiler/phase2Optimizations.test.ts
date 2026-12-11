// Phase 2 compiler optimization invariants:
//   - PCG32 default sampler + Duff branchless ONB
//   - Pre-shadow BSDF/back-face NEE cull in light_sample_direct
//   - Hybrid deferred hit shading, hoisted inv_dir, axis-aligned plane fast path
//   - Blocker-first primitive_intersect_any ordering
//   - Deferred mesh attribute fetches + omitted unused u_data_normals/u_data_uvs
//   - Pruned empty scene_table_leaf branches

import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/compiler/Compiler.js';
import { SAMPLERS } from '../../src/components/sampler/index.js';
import type { SceneDescription, RenderStrategy } from '../../src/compiler/types.js';
import { cornellBox } from '../witnesses/scenes/cornellBox.js';
import { sdfTableTwin, sdfTableStrategy } from '../witnesses/scenes/sdfTableWitness.js';

const misStrategy: RenderStrategy = {
    id: 'pt-mis',
    measurement: { camera: { type: 'pinhole', fov: 0.8 }, maxBounces: 4 },
    estimator: { directLighting: 'mis', russianRoulette: null, accumulation: { type: 'average' } },
    view: { tonemap: { type: 'reinhard' } },
};

function fragOf(scene: SceneDescription, strategy: RenderStrategy = misStrategy): string {
    const res = new Compiler().compile(scene, strategy);
    return [...res.shaders.entries()].find(([id]) => id.endsWith('-main'))![1].fragment;
}

function fnBody(frag: string, sig: string): string {
    const start = frag.indexOf(sig);
    expect(start, `expected function '${sig}'`).toBeGreaterThanOrEqual(0);
    const end = frag.indexOf('\n}', start);
    return frag.slice(start, end + 2);
}

describe('Phase 2 micro-optimizations (RNG, ONB, pre-shadow NEE cull)', () => {
    it('uses stateful PCG32 by default while keeping pcg4d registered', () => {
        expect(SAMPLERS.pcg4d).toBeDefined();
        expect(SAMPLERS.pcg32).toBeDefined();
        const frag = fragOf(cornellBox);
        expect(frag).toContain('uint rng_state;');
        expect(frag).toContain('747796405u');
    });

    it('uses Duff branchless ONB in ambient_frame and build_basis', () => {
        const frag = fragOf(cornellBox);
        const af = fnBody(frag, 'Frame ambient_frame(Direction n) {');
        expect(af).toContain('-1.0 / (s + nn.z)');
        // build_basis is tree-shaken in pure-Lambert scenes; verify it on an anisotropic medium scene that calls it.
        const hgScene: SceneDescription = {
            ...cornellBox,
            id: 'cornell-hg',
            ambientMedium: 'fog',
            materials: {
                ...cornellBox.materials,
                fog: { model: 'none', medium: { sigma_a: [0.05, 0.05, 0.05], sigma_s: [0.2, 0.2, 0.2], phase_g: 0.4 } },
            },
        };
        const bb = fnBody(fragOf(hgScene), 'void build_basis(vec3 n, out vec3 t, out vec3 b) {');
        expect(bb).toContain('-1.0 / (s + n.z)');
    });

    it('evaluates BSDF and culls black/back-face samples BEFORE tracing shadow_transmittance', () => {
        const frag = fragOf(cornellBox);
        const lsd = fnBody(frag, 'void light_sample_direct(');
        const evalPos = lsd.indexOf('lambert_eval(');
        const shadowPos = lsd.indexOf('primitive_intersect_any(');
        expect(evalPos).toBeGreaterThan(0);
        expect(shadowPos).toBeGreaterThan(evalPos);
    });
});

describe('Phase 2 intersection optimizations', () => {
    const cornellArea: SceneDescription = {
        id: 'cornell-p2',
        ambientSpace: { type: 'euclidean' },
        objects: [
            { type: 'plane', parameters: { normal: [0, 1, 0], offset: 0 }, material: 'white' },
            { type: 'plane', parameters: { normal: [0, -1, 0], offset: 2 }, material: 'white' },
            { type: 'plane', parameters: { normal: [1, 0, 0], offset: 1.5 }, material: 'white' },
            { type: 'box', parameters: { center: [0, 0.5, 0], halfSize: [0.3, 0.5, 0.3] }, material: 'white' },
            { type: 'sphere', parameters: { center: [0.6, 0.4, 0.2], radius: 0.4 }, material: 'white' },
        ],
        materials: { white: { model: 'lambert', albedo: [0.7, 0.7, 0.7] } },
        lights: [{ kind: 'quad', corner: [-0.4, 1.99, -0.4], edge1: [0.8, 0, 0], edge2: [0, 0, 0.8], emission: 15 }],
    };

    it('uses deferred hit shading (single ambient_frame), hoisted inv_dir, axis-aligned planes, and box_intersect_inv', () => {
        const frag = fragOf(cornellArea);
        const pi = fnBody(frag, 'bool primitive_intersect(Ray ray, inout Hit hit) {');
        expect(pi).toContain('vec3 inv_dir = 1.0 / ray.direction;');
        expect(pi).toContain('int best_idx = -1;');
        expect(pi).toContain('box_intersect_inv(ray, inv_dir,');
        expect(pi).toContain('abs(ray.direction.y) >= 1e-8');
        // Deferred shading sets hit.n only inside the post-loop best_idx switch, and lazy
        // Euclidean frames avoid building ambient_frame inside primitive_intersect completely.
        const postLoop = pi.slice(pi.indexOf('if (best_idx >= 0)'));
        const preLoop = pi.slice(0, pi.indexOf('if (best_idx >= 0)'));
        expect(preLoop).not.toContain('ambient_frame(');
        expect(postLoop).not.toContain('ambient_frame(');
        expect(postLoop).toContain('hit.n =');
    });

    it('orders primitive_intersect_any blocker-first (solids before walls before emitters)', () => {
        const frag = fragOf(cornellArea);
        const any = fnBody(frag, 'bool primitive_intersect_any(Ray ray, float maxDist) {');
        const boxPos = any.indexOf('box_intersect_inv(');
        const spherePos = any.indexOf('sphere_intersect(');
        const wallPos = any.indexOf('abs(ray.direction.y) >= 1e-8');
        const quadLightPos = any.indexOf('1.99 - ray.origin.y');
        expect(boxPos).toBeGreaterThan(0);
        expect(spherePos).toBeGreaterThan(0);
        expect(wallPos).toBeGreaterThan(boxPos);
        expect(wallPos).toBeGreaterThan(spherePos);
        expect(quadLightPos).toBeGreaterThan(wallPos);
    });

    it('drops unused u_data_normals and u_data_uvs for flat non-UV meshes', () => {
        const flatMesh: SceneDescription = {
            id: 'flat-mesh',
            ambientSpace: { type: 'euclidean' },
            objects: [
                {
                    kind: 'mesh',
                    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
                    indices: new Uint32Array([0, 1, 2]),
                    material: 'm',
                },
            ],
            materials: { m: { model: 'lambert', albedo: [0.5, 0.5, 0.5] } },
            lights: [{ kind: 'point', position: [0, 3, 2], emission: 10 }],
        };
        const frag = fragOf(flatMesh);
        expect(frag).toContain('u_data_vertices');
        expect(frag).toContain('u_data_indices');
        expect(frag).not.toContain('u_data_normals');
        expect(frag).not.toContain('u_data_uvs');
    });

    it('prunes empty scene_table_leaf branches when only SDF leaves exist', () => {
        const frag = fragOf(sdfTableTwin, sdfTableStrategy);
        const leaf = fnBody(frag, 'bool scene_table_leaf(');
        expect(leaf).not.toContain('lk == 1');   // no LEAF_MESH branch
        expect(leaf).not.toContain('lk == 2');   // no LEAF_BATCH branch
    });
});
