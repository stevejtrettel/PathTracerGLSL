import type { PrimitiveValues, StaticMarchBound } from '../../descriptors.js';

/** In coordinates x/w a geodesic plane is affine. An axial distance d
 * maps to tanh(d) in the Klein ball and tan(d) in the upper hemisphere. */
export interface ProjectiveChart {
    tan(d: number): number;
    cos(d: number): number;
    distance(r: number): number;
}

export const klein: ProjectiveChart = {
    tan: Math.tanh, cos: Math.cosh,
    // A vertex on or beyond the ideal sphere gives no finite enclosure.
    // Also decline one that rounds onto the boundary in shader precision.
    distance: r => Math.fround(r) < 1 ? Math.atanh(r) : Infinity,
};

export const gnomonic: ProjectiveChart = {
    tan: Math.tan, cos: Math.cos, distance: Math.atan,
};

/** A convex polytope attains its largest chart norm at a vertex. Convert
 * that norm to intrinsic distance before adding any metric thickening. */
export function vertexBall(chart: ProjectiveChart,
    vertexNorm: (v: PrimitiveValues, chart: ProjectiveChart) => number,
    thickness?: (v: PrimitiveValues) => number): StaticMarchBound {
    return {
        type: 'sphere',
        staticValues(v) {
            const radius = chart.distance(vertexNorm(v, chart)) + (thickness?.(v) ?? 0);
            if (!Number.isFinite(radius)) return 'unbounded';
            return { center: v.center ?? [0, 0, 0], radius };
        },
    };
}
