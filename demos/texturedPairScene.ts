import { pathTrace } from '../src/authoring/strategy.js';
import type { PrimitiveObject, SceneDescription, Vec3 } from '../src/compiler/types.js';

export function texturedPair(space: 'euclidean' | 'hyperbolic' | 'spherical') {
    const [prefix, label] = {
        euclidean: ['e3', 'E³'], hyperbolic: ['h3', 'H³'], spherical: ['s3', 'S³'],
    }[space];

    function ball(center: Vec3, radius: number, material: string): PrimitiveObject {
        return { type: 'sphere', parameters: { center, radius }, material };
    }

    const scene: SceneDescription = {
        id: prefix + '-balls', name: 'Painted spheres in ' + label,
        ambientSpace: { type: space },
        objects: [
            ball([-0.33, -0.045, -1.1], 0.21, 'waves'),
            ball([0.39, 0.06, -1.3], 0.21, 'checks'),
            ball([-0.1, 0.55, 0], 0.33, 'lamp'),
        ],
        materials: {
            waves: { model: 'lambert', albedo: {
                kind: 'glsl',
                source: `mix(vec3(0.025, 0.18, 0.46), vec3(0.78, 0.92, 0.95),
                    smoothstep(0.25, 0.35, cos(12.0 * PI * uv.y + 1.3 * sin(6.0 * PI * uv.x))))`,
            } },
            checks: { model: 'lambert', albedo: {
                kind: 'glsl',
                source: `mix(vec3(0.69, 0.095, 0.035), vec3(0.95, 0.66, 0.32),
                    mod(floor(16.0 * uv.x) + floor(8.0 * uv.y), 2.0))`,
            } },
            lamp: { model: 'emitter', emission: [9, 9, 9] },
        },
        lights: [],
    };
    return {
        scene,
        strategies: [pathTrace({
            camera: { type: 'pinhole', position: [0, 0, 0], target: [0, 0, -1], fov: 1.23 },
            maxBounces: 6, estimator: { directLighting: 'none' },
        })],
        exercises: 'Compare the same two painted spheres in E³, H³ and S³.',
        expected: 'Both have equal radius. The farther checkered sphere appears smallest in H³ and largest in S³.',
    };
}
