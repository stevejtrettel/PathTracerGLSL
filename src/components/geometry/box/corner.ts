import type { PrimitiveValues } from '../../descriptors.js';
import type { ProjectiveChart } from '../sphere/projective.js';

/** In the chart at the box centre the opposite faces of each pair have
 * coordinates ±tan_K(h). All eight vertices have the same norm. */
export function boxCornerNorm(v: PrimitiveValues, chart: ProjectiveChart): number {
    return Math.hypot(...(v.halfSize as number[]).map(chart.tan));
}
