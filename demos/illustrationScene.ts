import { oneShot, pathTrace } from '../src/authoring/strategy.js';
import duotone from './duotone.glsl?raw';
import type { CameraDescription, PrimitiveObject, RenderStrategy, SceneDescription } from '../src/compiler/types.js';

// Four Hopf fibres. Start with a circle of radius √2 centred at (1,0,0),
// tilt its plane by 45° about the radial axis, then revolve about y.
// Every pair is linked once. Each tube is a single marched torus.
const rings = ['coral', 'saffron', 'lagoon', 'iris'].map((material, i): PrimitiveObject => {
    const angle = i * Math.PI / 2;
    const x = Math.cos(angle), z = Math.sin(angle);
    return {
        type: 'torus', parameters: { ringRadius: Math.SQRT2, tubeRadius: 0.185 }, material,
        transform: { position: [x, 0, z], rotation: { axis: [x, 0, z], angle: Math.PI / 4 } },
    };
});

export const illustrationScene: SceneDescription = {
    id: 'hopf-ink', name: 'Four Hopf fibres',
    ambientSpace: { type: 'euclidean' },
    objects: [
        ...rings,
        { type: 'halfspace', parameters: { normal: [0, 1, 0], offset: 1.19 }, material: 'paper' },
    ],
    materials: {
        coral: { model: 'lambert', albedo: [0.98, 0.29, 0.19] },
        saffron: { model: 'lambert', albedo: [1, 0.71, 0.10] },
        lagoon: { model: 'lambert', albedo: [0.06, 0.75, 0.71] },
        iris: { model: 'lambert', albedo: [0.40, 0.38, 0.96] },
        paper: { model: 'lambert', albedo: [1, 0.97, 0.90] },
    },
    lights: [{ kind: 'point', position: [-2.5, 14, 0], emission: 360 }],
    environment: { type: 'constant', color: [0.35, 0.40, 0.52] },
};

// Frame the cast shadow along with the circles.
const camera: CameraDescription = { type: 'orthographic', scale: 3.1, position: [2.8, 10.65, 4], target: [0.3, -0.35, 0] };
export const illustrationStrategies: RenderStrategy[] = [
    oneShot({
        id: 'ink', camera, shading: 'ink',
        probes: {
            shadow: { type: 'hard', light: 0 },
            reflection: { type: 'firstHit', shading: 'flat' },
        },
    }),
    oneShot({ id: 'flat', camera, shading: 'flat' }),
    oneShot({ id: 'normal', camera, shading: 'normal' }),
    pathTrace({ camera }),
    oneShot({ id: 'duotone', camera, shading: 'duotone', shaders: { duotone } }),
];
