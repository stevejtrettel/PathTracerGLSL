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
import { quatFromAxes, quatRotate, type Quat } from '../geometry/similarity.js';
import type { Vec3 } from '../../compiler/types.js';

export interface AmbientDescriptor {
    /** Registry key — `scene.ambientSpace.type` (Validator-gated against this registry). */
    type: string;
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
    /** Exponential coordinates at the origin → shader point. Omit for identity. */
    embedPoint?(v: Vec3): Vec3 | [number, number, number, number];
    /** Express a radially transported axis in the local frame. Identity in E³ and the H³ boost frame. */
    transportFromOrigin?(position: Vec3, axis: Vec3): Vec3;
    /** Vector towards the target in the observer's orthonormal frame, up to scale. */
    relativePosition(from: Vec3, to: Vec3): Vec3;
    /** Signed transverse length per radian at geodesic distance t, in unit curvature conventions. */
    transverseScale(t: number): number;
}

// A fixed target determines the whole remaining path in E³ and H³.
const endpoint = { origin: 'components/ambient/segments/endpoint.glsl', source: endpointSegment };
const unique = { origin: 'components/ambient/aim/unique.glsl', source: uniqueAim };

export const AMBIENT_SPACES: Record<string, AmbientDescriptor> = {
    euclidean: {
        type: 'euclidean', glsl: euclideanGLSL, pointType: 'vec3',
        aim: unique, shadowSegment: euclideanSegment,
        crossingSegment: endpoint,
        equiangular: euclideanEquiangular,
        transverseScale: t => t,
        relativePosition: (x, y) => [y[0] - x[0], y[1] - x[1], y[2] - x[2]],
    },
    spherical: {
        marchLimit: 'TWO_PI', // One circuit exhausts the great circle.
        type: 'spherical', placement: sphericalPlacement, glsl: sphericalGLSL, pointType: 'vec4', embedPoint: sphericalPoint,
        aim: { origin: 'components/ambient/spherical/aim.glsl', source: sphericalAim, hasOther: true },
        shadowSegment: sphericalSegment, relativePosition: sphericalRelative,
        crossingSegment: { origin: 'components/ambient/spherical/crossing.glsl', source: sphericalCrossing },
        transverseScale: Math.sin,
        transportFromOrigin: sphericalTransportFromOrigin,
    },
    hyperbolic: {
        marchLimit: '32.0', // Keep cosh(t) and squared norms finite.
        type: 'hyperbolic', placement: hyperbolicPlacement, glsl: hyperbolicGLSL, pointType: 'vec3',
        aim: unique, shadowSegment: hyperbolicSegment,
        crossingSegment: endpoint,
        embedPoint: hyperbolicPoint, relativePosition, transverseScale: Math.sinh,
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
    origin: Vec3 | [number, number, number, number];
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
export function framePoint(frame: IntrinsicFrame, local: number[]): IntrinsicFrame['origin'] {
    const { axes, origin } = frame;
    const [a, b, c] = origin;
    const [x, y, z] = applyAxes(axes, local);
    if (frame.ambient === 'euclidean') return [x + a, y + b, z + c];
    if (origin.length === 4) {
        const dot = a*x + b*y + c*z;
        // Left multiplication by the anchor quaternion.
        const w = origin[3], t = local[3];
        return [w*x + a*t + b*z - c*y, w*y + b*t + c*x - a*z, w*z + c*t + a*y - b*x, w*t - dot];
    }
    return boostPoint(origin, [x, y, z]);
}

/** Differential at a LOCAL embedded point. In the left-invariant S³ basis
 * left translation preserves coefficients. A boost instead rotates them. */
export function frameTangent(frame: IntrinsicFrame, local: number[], v: Vec3): Vec3 {
    const rotated = applyAxes(frame.axes, v);
    if (frame.ambient !== 'hyperbolic') return rotated;
    return hyperbolicTransport(rotated, frame.origin as Vec3, framePoint(frame, local) as Vec3);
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
    const transpose = [0, 1, 2].map(i => axes.map(a => a[i])) as IntrinsicFrame['axes'];
    const p = applyAxes(transpose, [-origin[0], -origin[1], -origin[2]]);
    return { ambient, axes: transpose, origin: origin.length === 4 ? [...p, origin[3]] : p };
}

/** A position in scene coordinates relative to a frame, returned in
 * scene coordinates at the world pole. Only the location survives here. */
export function framePosition(frame: IntrinsicFrame, local: Vec3): Vec3 {
    const space = AMBIENT_SPACES[frame.ambient];
    const embedded = space.embedPoint?.(local) ?? local;
    return principalPosition(frame.ambient, framePoint(frame, embedded));
}

export function principalPosition(ambient: string, origin: IntrinsicFrame['origin']): Vec3 {
    if (origin.length === 3) return ambient === 'hyperbolic' ? fromHyperboloid(origin) : [...origin];
    const [x, y, z, w] = origin;
    const r = Math.hypot(x, y, z);
    const t = Math.atan2(r, w);
    return r === 0 ? [t, 0, 0] : [x*t/r, y*t/r, z*t/r];
}

/** Choose a principal radial path and undo its transport. At the antipode
 * any path works because the residual rotation carries the complete frame. */
export function frameCoordinates({ ambient, origin, axes }: IntrinsicFrame): { translation: Vec3; rotation: Quat } {
    const translation = principalPosition(ambient, origin);
    if (origin.length === 4) {
        const back = translation.map(a => -a) as Vec3;
        const basis = axes.map(v => sphericalTransportFromOrigin(back, v)) as IntrinsicFrame['axes'];
        return { translation, rotation: quatFromAxes(basis) };
    }
    return { translation, rotation: quatFromAxes(axes) };
}
