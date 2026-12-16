import common from './aperture.glsl?raw';
import euclidean from './euclidean.glsl?raw';
import hyperbolic from './hyperbolic.glsl?raw';
import spherical from './spherical.glsl?raw';

// A lamp supplies its own emission profile. The underlying aperture
// supplies the same draw and MIS density to every profile in the scene.
function library(space: string, source: string) {
    return [
        { origin: 'components/lights/aperture/aperture.glsl', source: common },
        { origin: 'components/lights/aperture/' + space + '.glsl', source },
    ];
}

const samplerLibrary = {
    euclidean: library('euclidean', euclidean),
    hyperbolic: library('hyperbolic', hyperbolic),
    spherical: library('spherical', spherical),
};

export function apertureSampler(glsl: string) {
    return { glsl, intrinsic: { hyperbolic: glsl, spherical: glsl }, samplerLibrary };
}
