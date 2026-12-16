# Image textures and surface detail

**Design only.** The [compiler contract](fable-compiler-contracts.md) still
excludes image-valued material rows under V1-C4. [Surface coordinates](claude-surface-coordinates.md)
are implemented. This proposal keeps the locked engine boundary and separates
sampling a property from changing the scattering frame.

## 1. Image-valued material fields

Start with one image on a Lambert albedo. Proposed syntax, subject to review:

```ts
images: { glaze: { url: '/glaze.png', encoding: 'srgb' } },
materials: {
    cup: { model: 'lambert', albedo: {
        kind: 'image', image: 'glaze', wrap: ['repeat', 'clamp'],
        scale: [1, 1], offset: [0, 0],
    } },
}
```

- The authoring layer declares sources once per scene. Give texture coordinates
  a bottom-left origin and apply exactly one vertical conversion at upload.
  Apply scale and offset before wrapping. A tiled plane needs repeat on both
  axes. A sphere usually repeats in longitude and clamps in latitude.
- Treat a sampled RGB value as input to the existing reflectance or emission
  conversion, including spectral transport. Decode sRGB before filtering.
  Roughness and heights use a selected linear channel. Reject color decoding
  on data, and reject images on region indices. An image emitter is path-found
  until its sampler and PDF account for the spatially varying radiance.
- The planner follows actually read rows per strategy, including emission,
  albedo guides, illustration and secondary probes. Require a declared chart
  or mesh UVs for an image. Validate scale, supported channels, dimensions,
  decoded storage and remaining sampler units alongside the data rail,
  environment and spectral resources. Report owners and required counts.
  Do not silently substitute white or discard another binding.
- Resolve reachable sources before the first sample. Deduplicate decoding by
  source and encoding. Share uploads only for compatible sampler state.
  Use the existing external texture bindings, with named static samplers in
  generated branches. The App owns upload, context restoration, release and
  invalidation of accumulation on replacement. Verify sampler state, formats
  and mip support against the engine before committing to an upload format.
  No image readers means no network fetch, binding, UV fetch or shader helper.
- Begin with explicit level-zero bilinear sampling and document the aliasing
  limit. Implicit fragment derivatives are unreliable after divergent bounces.
  A later footprint model must address seams and geodesic expansion. Keep
  that decision independent of material color conversion.

First acceptance images should use a labeled four-corner test card, a
periodic seam, and a constant image paired with the same literal material.
Check static versus live placement, flipped V, CPU reference interpolation,
missing images, shared resource disposal, sampler exhaustion and unchanged
untextured shaders. Compare linear exports in E³, H³ and S³.

## 2. Normal maps and bump maps

Do this after image sampling. A scattering ONB has arbitrary roll. A texture
needs the surface derivatives with respect to the chart axes at the hit.

1. Ask the chart for tangent vectors ∂X/∂u and ∂X/∂v in the hit tangent
   space, plus a validity flag. Transport them by the same placement as the
   surface. For a triangle, solve the two UV edge equations and differentiate
   the insertion map at the hit. Curved mesh tangents transform by the
   differential, normals by its inverse transpose. Test against finite
   geodesic displacements. Keep mirrored UV handedness.
2. For a tangent-space normal, decode linear RGB to a signed vector,
   orthogonalize the U tangent against the base shading normal, and derive
   the V tangent with the recorded sign. Specify the green channel convention.
   A flat map must recover the original shading frame. At poles, singular
   UV triangles or invalid samples keep the original frame.
3. For height h in intrinsic units, transform the two height derivatives by
   the inverse first fundamental form of the chart before applying the
   tangent gradient. A raw pair of texel differences would make slope depend
   on parameterization. Handle wrapping and one-sided boundaries explicitly.
4. Keep `hit.ng`, ownership, ray offsets, containment and light geometry
   unchanged. Define reflection/transmission side checks and shading-normal
   correction for evaluation, sampling and density together. Require a
   furnace test, grazing and backface cases, mirrored UVs, and agreement
   between BSDF-only, direct sampling and MIS before enabling perturbed
   normals in transport. Start with an illustration diagnostic.

The decisions to settle before implementation are image storage and sampler
budget, normal-map convention, and the transport correction for perturbed
normals. No loader, tangent payload or new BRDF belongs in the current
coordinate change.
