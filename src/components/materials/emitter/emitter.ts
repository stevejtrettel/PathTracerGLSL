// Emitter descriptor — pure light-emitting surface that terminates paths on hit.
// Co-located with emitter.glsl. Authored hittable area lights desugar to this model,
// and scenes may author it directly for non-reflecting light fixtures.

import type { MaterialModelDescriptor } from '../../descriptors.js';
import emitterGLSL from './emitter.glsl?raw';

export const emitterDescriptor: MaterialModelDescriptor = {
    id: 'emitter',
    glsl: emitterGLSL,
    properties: [
        { name: 'emission', glslType: 'Spectrum', role: 'emission', source: 'emission', default: 0, storage: 'field' },
    ],
    albedo: { fn: 'emitter_albedo' },
    capabilities: {
        nonDeltaLobes: false,
        transmission: false,
        support: 'hemisphere',
        emissive: true,
        terminatesOnHit: true,
    },
};
