# Euclidean geometry

The Cartesian basis gives the same orthonormal frame everywhere. Parallel
transport preserves components, including the move from a surface to the
escaped ray origin. The [ambient functions](euclidean.glsl) reduce to vector
addition, subtraction, normalization and distance. Tangent inner products
and shading frames use [orthonormal.glsl](../orthonormal.glsl).

A unit ray advances by o + td. The analytic medium integrals, equiangular
sampling, area-light densities, similarity transforms and Cartesian bounding
boxes also depend on Euclidean geometry. Each needs its own mathematical
justification before it can be used in another [ambient space](../README.md).
