import { AMBIENT_SPACES } from '../../ambient/index.js';
import single from './single.glsl?raw';
import paired from './paired.glsl?raw';

// Point and spot sources use the same discrete draw. The ambient space
// supplies the available paths. The sampler owns their probabilities.
function library(space: string) {
    return AMBIENT_SPACES[space].aim.hasOther
        ? [{ origin: 'components/lights/connection/paired.glsl', source: paired }]
        : [{ origin: 'components/lights/connection/single.glsl', source: single }];
}

const samplerLibrary = {
    euclidean: library('euclidean'),
    hyperbolic: library('hyperbolic'),
    spherical: library('spherical'),
};

export function pointSourceSampler(glsl: string) {
    return { glsl, intrinsic: { hyperbolic: glsl, spherical: glsl }, samplerLibrary };
}
