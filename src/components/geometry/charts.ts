/** An occupant's chart can use the same Point-based implementation in all
 * three spaces. Each ambient implementation supplies its own metric operations. */
export function charted(glsl: string, hyperbolic: string, spherical: string, chart: string) {
    const append = (source: string) => source + '\n' + chart;
    return { glsl: append(glsl), intrinsic: { hyperbolic: append(hyperbolic), spherical: append(spherical) }, uvChart: true };
}
