// A scene picks one space. CPU look-at and GPU transport must use the same
// orthonormal frame at each point. See README.md for the coordinate conventions.

import sphericalPlacement from './spherical/placement.glsl?raw';
import hyperbolicPlacement from './hyperbolic/placement.glsl?raw';
import euclideanEquiangular from './euclidean/equiangular.glsl?raw';
import euclideanSegment from './euclidean/segment.glsl?raw';
import hyperbolicSegment from './hyperbolic/segment.glsl?raw';
import uniqueAim from './aim/unique.glsl?raw';
import sphericalAim from './spherical/aim.glsl?raw';
import endpointSegment from './segments/endpoint.glsl?raw';
import sphericalSegment from './spherical/segment.glsl?raw';
import sphericalCrossing from './spherical/crossing.glsl?raw';
import sphericalGLSL from './spherical/spherical.glsl?raw';
import { sphericalPoint, sphericalRelative, sphericalTransportFromOrigin } from './spherical/spherical.js';
import euclideanGLSL from './euclidean/euclidean.glsl?raw';
import hyperbolicGLSL from './hyperbolic/hyperbolic.glsl?raw';
import { boostPoint, hyperbolicTransport, fromHyperboloid, hyperbolicPoint, relativePosition } from './hyperbolic/hyperbolic.js';
import hyperbolicChartMeshGLSL from '../intersection/mesh/hyperbolic.glsl?raw';
import sphericalChartMeshGLSL from '../intersection/mesh/spherical.glsl?raw';
import { quatFromAxes, quatRotate, type Quat } from '../math/quat.js';
import type { Vec3 } from '../../compiler/types.js';

export type EmbeddedPoint = Vec3 | [number, number, number, number];

export interface ScaleLimitSpec {
    below: number;
    reason: string;
}

/** Live-frame uniform encoding/decoding for curved spaces (pack on CPU, decode in GLSL). */
export interface LiveFrameCodec {
    packBasis(frame: IntrinsicFrame, scale: number, liveScale: boolean): number[];
    packAnchor(frame: IntrinsicFrame, scale: number, liveScale: boolean): number[];
    decode(uniformQ: string, uniformTS: string, liveScale: boolean): { center: string; basis: string; scale?: string };
}

/** Projective chart-mesh parameters for curved spaces where geodesics map to straight rays. */
export interface ChartMeshSpec {
    source: string;
    visits: number;
    chartScale(extent: number, scale: number): number;
    scaleLimit(extent: number): ScaleLimitSpec;
}

export interface AmbientDescriptor {
    /** Registry key — `scene.ambientSpace.type` (Validator-gated against this registry). */
    type: string;
    /** Sectional curvature in unit conventions: 0 (E³), +1 (S³), -1 (H³). */
    curvature: 0 | 1 | -1;
    /** Whether unbounded rays can escape to an environment sky (false in closed S³). */
    hasSky: boolean;
    /** Whether distinct points can be antipodal (true in S³). */
    hasAntipode: boolean;
    /** ?raw source providing the ambient_* contract surface (trace-loop-contract). */
    glsl: string;
    /** GLSL representation is independent of whether a CPU conversion is needed. */
    pointType: 'vec3' | 'vec4';
    /** GLSL travel cap for an intrinsic field search, in geodesic distance. */
    marchLimit?: string;
    /** Solve the two-point problem. Where present, ambient_other_aim
     *  derives the other first arrival from the short one. */
    aim: { origin: string; source: string; hasOther?: true };
    /** Aim at a sampled light after escaping a surface, preserving the chosen path. */
    shadowSegment: string;
    /** Optional segment representation and operations for crossing null interfaces. */
    crossingSegment?: { origin: string; source: string };
    /** Distance along a ray parametrized by angle at a point source. */
    equiangular?: string;
    /** Static local point, tangent and normal maps for retained primitive poses. */
    placement?: string;
    /** Exponential coordinates at the origin -> shader point. Omit for identity. */
    embedPoint?(v: Vec3): EmbeddedPoint;
    /** Shader point -> principal exponential coordinates at the origin. */
    unembedPoint(p: EmbeddedPoint): Vec3;
    /** Apply the space's anchor translation to a rotated embedded local point. */
    translatePoint(origin: EmbeddedPoint, rotatedSpatial: Vec3, localW?: number): EmbeddedPoint;
    /** Carry a rotated local tangent from `origin` to `target` (omitted when identity). */
    transportTangent?(origin: EmbeddedPoint, target: EmbeddedPoint, rotated: Vec3): Vec3;
    /** Build the inverse frame's embedded origin from rotated negated spatial components. */
    inverseOrigin(origin: EmbeddedPoint, rotatedNegSpatial: Vec3): EmbeddedPoint;
    /** Express a radially transported axis in the local frame. Identity in E³ and the H³ boost frame. */
    transportFromOrigin?(position: Vec3, axis: Vec3): Vec3;
    /** Undo radial transport from origin to recover pole axes (omitted when identity). */
    undoTransportFromOrigin?(translation: Vec3, axis: Vec3): Vec3;
    /** Vector towards the target in the observer's orthonormal frame, up to scale. */
    relativePosition(from: Vec3, to: Vec3): Vec3;
    /** Signed transverse length per radian at geodesic distance t, in unit curvature conventions. */
    transverseScale(t: number): number;
    /** Live-frame uniform packing/decoding for driven curved-space transforms. */
    liveFrame?: LiveFrameCodec;
    /** Projective chart-mesh ray mapping and bounding-radius conversion. */
    chartMesh?: ChartMeshSpec;
}

// A fixed target determines the whole remaining path in E³ and H³.
const endpoint = { origin: 'components/ambient/segments/endpoint.glsl', source: endpointSegment };
const unique = { origin: 'components/ambient/aim/unique.glsl', source: uniqueAim };

export const AMBIENT_SPACES: Record<string, AmbientDescriptor> = {
    euclidean: {
        type: 'euclidean',
        curvature: 0,
        hasSky: true,
        hasAntipode: false,
        glsl: euclideanGLSL,
        pointType: 'vec3',
        aim: unique,
        shadowSegment: euclideanSegment,
        crossingSegment: endpoint,
        equiangular: euclideanEquiangular,
        unembedPoint: (p) => [p[0], p[1], p[2]],
        translatePoint: (origin, [x, y, z]) => [x + origin[0], y + origin[1], z + origin[2]],
        inverseOrigin: (_origin, rotatedNeg) => rotatedNeg,
        transverseScale: t => t,
        relativePosition: (x, y) => [y[0] - x[0], y[1] - x[1], y[2] - x[2]],
    },
    spherical: {
        type: 'spherical',
        curvature: 1,
        hasSky: false,
        hasAntipode: true,
        marchLimit: 'TWO_PI', // One circuit exhausts the great circle.
        placement: sphericalPlacement,
        glsl: sphericalGLSL,
        pointType: 'vec4',
        embedPoint: sphericalPoint,
        unembedPoint: (p) => {
            const [x, y, z, w] = p as [number, number, number, number];
            const r = Math.hypot(x, y, z);
            const t = Math.atan2(r, w);
            return r === 0 ? [t, 0, 0] : [x * t / r, y * t / r, z * t / r];
        },
        translatePoint: (origin, [x, y, z], localW = 1) => {
            const [a, b, c, w] = origin as [number, number, number, number];
            const dot = a * x + b * y + c * z;
            // Left multiplication by the anchor quaternion.
            return [
                w * x + a * localW + b * z - c * y,
                w * y + b * localW + c * x - a * z,
                w * z + c * localW + a * y - b * x,
                w * localW - dot,
            ];
        },
        inverseOrigin: (origin, rotatedNeg) => [...rotatedNeg, (origin as [number, number, number, number])[3]],
        transportFromOrigin: sphericalTransportFromOrigin,
        undoTransportFromOrigin: (translation, axis) =>
            sphericalTransportFromOrigin([-translation[0], -translation[1], -translation[2]], axis),
        aim: { origin: 'components/ambient/spherical/aim.glsl', source: sphericalAim, hasOther: true },
        shadowSegment: sphericalSegment,
        relativePosition: sphericalRelative,
        crossingSegment: { origin: 'components/ambient/spherical/crossing.glsl', source: sphericalCrossing },
        transverseScale: Math.sin,
        liveFrame: {
            // S³ needs the full signed 4-vector anchor; encode live scale in the basis quaternion norm.
            packBasis: (frame, scale, liveScale) => {
                const q = quatFromAxes(frame.axes);
                return liveScale ? q.map(x => x * scale) : q;
            },
            packAnchor: (frame) => [...frame.origin],
            decode: (q, ts, liveScale) => ({
                center: ts,
                basis: `intrinsic_basis(${liveScale ? `normalize(${q})` : q})`,
                scale: liveScale ? `length(${q})` : undefined,
            }),
        },
        chartMesh: {
            source: sphericalChartMeshGLSL,
            visits: 2,
            chartScale: (extent, scale) => extent === 0 ? scale : Math.tan(scale * extent) / extent,
            scaleLimit: (extent) => ({ below: Math.PI / 2 / extent, reason: 'a mesh radius below pi/2' }),
        },
    },
    hyperbolic: {
        type: 'hyperbolic',
        curvature: -1,
        hasSky: true,
        hasAntipode: false,
        marchLimit: '32.0', // Keep cosh(t) and squared norms finite.
        placement: hyperbolicPlacement,
        glsl: hyperbolicGLSL,
        pointType: 'vec3',
        embedPoint: hyperbolicPoint,
        unembedPoint: (p) => fromHyperboloid(p as Vec3),
        translatePoint: (origin, rotatedSpatial) => boostPoint(origin as Vec3, rotatedSpatial),
        transportTangent: (origin, target, rotated) => hyperbolicTransport(rotated, origin as Vec3, target as Vec3),
        inverseOrigin: (_origin, rotatedNeg) => rotatedNeg,
        aim: unique,
        shadowSegment: hyperbolicSegment,
        crossingSegment: endpoint,
        relativePosition,
        transverseScale: Math.sinh,
        liveFrame: {
            // H³'s 3-component anchor leaves ts.w free for live scale.
            packBasis: (frame) => quatFromAxes(frame.axes),
            packAnchor: (frame, scale, liveScale) => [...frame.origin, liveScale ? scale : 1],
            decode: (q, ts, liveScale) => ({
                center: `${ts}.xyz`,
                basis: `intrinsic_basis(${q})`,
                scale: liveScale ? `${ts}.w` : undefined,
            }),
        },
        chartMesh: {
            source: hyperbolicChartMeshGLSL,
            visits: 1,
            chartScale: (extent, scale) => extent === 0 ? scale : Math.tanh(scale * extent) / extent,
            // Half the gap from 1 to the next smaller float32 rounds back to 1.
            scaleLimit: (extent) => ({ below: Math.atanh(1 - 2 ** -25) / extent, reason: 'a mesh radius below the float32 Klein boundary' }),
        },
    },
};

/** Concrete type for generated GLSL function parameters and the Point alias. */
export function pointTypeFor(ambient: string): 'vec3' | 'vec4' {
    return AMBIENT_SPACES[ambient].pointType;
}

/** An oriented orthonormal frame determines a rigid motion in E³, H³ and S³.
 * Axes are columns in the ambient tangent basis at the embedded origin. */
export interface IntrinsicFrame {
    ambient: string;
    origin: EmbeddedPoint;
    axes: [Vec3, Vec3, Vec3];
}

/** Rotate at the pole, then parallel transport along exp(t position).
 * Keep the authored path: the S³ antipode alone cannot determine it. */
export function intrinsicFrame(space: AmbientDescriptor, position: Vec3, rotation: Quat): IntrinsicFrame {
    function axis(v: Vec3): Vec3 {
        const rotated = quatRotate(rotation, v);
        return space.transportFromOrigin?.(position, rotated) ?? rotated;
    }
    return {
        ambient: space.type,
        origin: space.embedPoint?.(position) ?? position,
        axes: [axis([1, 0, 0]), axis([0, 1, 0]), axis([0, 0, 1])],
    };
}

function applyAxes(axes: IntrinsicFrame['axes'], v: number[]): Vec3 {
    return [0, 1, 2].map(i => axes[0][i]*v[0] + axes[1][i]*v[1] + axes[2][i]*v[2]) as Vec3;
}

/** Apply a rigid frame to an already embedded local point. Used for folding
 * sphere centres and for sampler positions when the UV chart retains a pose. */
export function framePoint(frame: IntrinsicFrame, local: number[]): EmbeddedPoint {
    const space = AMBIENT_SPACES[frame.ambient];
    return space.translatePoint(frame.origin, applyAxes(frame.axes, local), local[3]);
}

/** Differential at a LOCAL embedded point. In the left-invariant S³ basis
 * left translation preserves coefficients. A boost instead rotates them. */
export function frameTangent(frame: IntrinsicFrame, local: number[], v: Vec3): Vec3 {
    const space = AMBIENT_SPACES[frame.ambient];
    const rotated = applyAxes(frame.axes, v);
    return space.transportTangent ? space.transportTangent(frame.origin, framePoint(frame, local), rotated) : rotated;
}

export function composeFrames(parent: IntrinsicFrame, child: IntrinsicFrame): IntrinsicFrame {
    if (parent.ambient !== child.ambient) throw new Error('Cannot compose frames in different spaces');
    return {
        ambient: parent.ambient,
        origin: framePoint(parent, child.origin),
        axes: child.axes.map(v => frameTangent(parent, child.origin, v)) as IntrinsicFrame['axes'],
    };
}

/** (L_c B)⁻¹ = L_(Bᵀ c⁻¹) Bᵀ. Inverting the translation negates xyz. */
export function inverseFrame({ ambient, origin, axes }: IntrinsicFrame): IntrinsicFrame {
    const space = AMBIENT_SPACES[ambient];
    const transpose = [0, 1, 2].map(i => axes.map(a => a[i])) as IntrinsicFrame['axes'];
    const p = applyAxes(transpose, [-origin[0], -origin[1], -origin[2]]);
    return { ambient, axes: transpose, origin: space.inverseOrigin(origin, p) };
}

/** A position in scene coordinates relative to a frame, returned in
 * scene coordinates at the world pole. Only the location survives here. */
export function framePosition(frame: IntrinsicFrame, local: Vec3): Vec3 {
    const space = AMBIENT_SPACES[frame.ambient];
    const embedded = space.embedPoint?.(local) ?? local;
    return principalPosition(frame.ambient, framePoint(frame, embedded));
}

export function principalPosition(ambient: string, origin: EmbeddedPoint): Vec3 {
    return AMBIENT_SPACES[ambient].unembedPoint(origin);
}

/** Choose a principal radial path and undo its transport. At the antipode
 * any path works because the residual rotation carries the complete frame. */
export function frameCoordinates({ ambient, origin, axes }: IntrinsicFrame): { translation: Vec3; rotation: Quat } {
    const space = AMBIENT_SPACES[ambient];
    const translation = space.unembedPoint(origin);
    const basis = space.undoTransportFromOrigin
        ? axes.map(v => space.undoTransportFromOrigin!(translation, v)) as IntrinsicFrame['axes']
        : axes;
    return { translation, rotation: quatFromAxes(basis) };
}
