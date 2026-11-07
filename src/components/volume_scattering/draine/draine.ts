// Draine phase-function descriptor — co-located with draine.glsl.
//
// TWO ROWS, AND ONE OF THEM IS SHARED ON PURPOSE. `phase_g` is declared with the same name,
// source and default as hg's, so a scene carrying both an hg medium and a draine medium gets ONE
// `phase_g` field in the generated MediumProperties rather than two spellings of the same
// quantity — the §3.4 union dedupe, the pattern mirror/ggx established with `f0`. It is the same
// physical parameter with the same meaning in both models; giving it a second name would be the
// drift, not the sharing.
//
// `phase_alpha` is the shape parameter that turns the family: 0 → HG, 1 → Cornette–Shanks, and
// (with g = 0) 1 → Rayleigh. Default 0, so an author who names `draine` and sets nothing gets
// exactly HG — the family's own identity element, and a sane thing to land on.

import type { VolumeScatteringModelDescriptor } from '../../descriptors.js';
import draineGLSL from './draine.glsl?raw';

export const draineDescriptor: VolumeScatteringModelDescriptor = {
    id: 'draine',
    glsl: draineGLSL,
    // Fields read (matches draine.glsl's header): phase_g, phase_alpha.
    properties: [
        { name: 'phase_g', glslType: 'float', semantic: 'geometric', source: 'phase_g', default: 0, storage: 'field' },
        { name: 'phase_alpha', glslType: 'float', semantic: 'geometric', source: 'phase_alpha', default: 0, storage: 'field' },
    ],
};
