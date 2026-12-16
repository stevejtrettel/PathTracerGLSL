// Environment-chart registry (estimator pick-one axis — plan D11: WHICH chart the env
// sampler's CDF table lives in; radiance is chart-independent). A chart occupant = one
// folder (env_chart_uv / env_chart_dir / env_texel_dOmega behind the pinned seam names)
// + one line below (D3: the name-ternaries in generate/features/environment.ts and
// EnvironmentBake.ts are dead). `sampler_cdf.glsl` at the family root is the SHARED
// chart-independent sampler both charts feed (structure-test allowlisted).
// Origin is DERIVED from the key (components/env/<id>/<id>.glsl).

import equirectGLSL from './equirect/equirect.glsl?raw';
import equirectMapGLSL from './equirect/equirect_map.glsl?raw';
import octahedralGLSL from './octahedral/octahedral.glsl?raw';

/** A GLSL file given with the path it is reported under (a program block's origin). */
export interface EnvGlslFile {
    origin: string;
    source: string;
}

/** The equirect mapping, equirect_uv (equirect/equirect_map.glsl): read by the equirect chart,
 *  and by the image environment's radiance lookup whichever chart samples it (the map itself is
 *  equirect). */
export const EQUIRECT_MAP: EnvGlslFile = { origin: 'components/env/equirect/equirect_map.glsl', source: equirectMapGLSL };

export interface EnvChartDescriptor {
    /** Registry key — `estimator.envSampler` (Validator-gated). */
    id: string;
    /** ?raw source providing the chart seam (env_chart_uv/dir/sample, env_texel_dOmega). */
    glsl: string;
    /** Files the chart's GLSL calls into, included before it wherever the chart is. */
    needs: EnvGlslFile[];
}

export const ENV_CHARTS: Record<string, EnvChartDescriptor> = {
    equirect: { id: 'equirect', glsl: equirectGLSL, needs: [EQUIRECT_MAP] },
    octahedral: { id: 'octahedral', glsl: octahedralGLSL, needs: [] },
};

/** The compiler and the uploader share the same names for each sampling table. */
export const ENV_EXTERN_NAMES = { map: 'env_map', cond: 'env_cdf_cond', marg: 'env_cdf_marg' } as const;

export function envTableNames(chart: string, compensation: boolean) {
    const suffix = (chart === 'octahedral' ? '_oct' : '') + (compensation ? '_comp' : '');
    const { map, cond, marg } = ENV_EXTERN_NAMES;
    return { map, cond: cond + suffix, marg: marg + suffix };
}
