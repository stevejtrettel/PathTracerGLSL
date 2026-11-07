# Draine — the occupant's math

## The function

Draine (2003), introduced for interstellar dust and adopted for rendering by Jendersie & d'Eon
(2023). Per unit solid angle, in the deflection cosine `u = cos θ` measured from the propagation
direction:

```
                  1        1 − g²                1 + α u²
   φ_{α,g}(u) = ───── · ──────────────────── · ─────────────────
                 4π     (1 + g² − 2gu)^3/2     1 + α(1 + 2g²)/3
```

The first factor is Henyey–Greenstein exactly. The second tilts it by a quadratic in `u`, and the
denominator is the normalizer that keeps `∮ φ dω = 1` (verified numerically to 1e-8 across the
parameter grid).

## Why it earns a slot: it contains what we already ship

| parameters | function | gate in `draine.test.ts` |
|---|---|---|
| α = 0 | Henyey–Greenstein | eval to 1e-12, **sampling bit-identical** |
| α = 1 | Cornette–Shanks | eval to 1e-12 against an independent spelling |
| g = 0, α = 1 | Rayleigh | eval to 1e-14, sampling to 1e-12 |

`hg` and `rayleigh` remain separate occupants — they are the cheap exact-sampler paths and the
entire witness suite rests on them. Draine's value is that the *general* case is now expressible,
and that its correctness is anchored to theirs.

## Sampling

The marginal in `u` is inverted exactly, so `weight = 1` in every branch. Three branches, because
the closed form is singular exactly where the family degenerates.

**General (Jendersie & d'Eon 2023).** The substitution `u → (1 + g² − s²)/(2g)` clears the 3/2
power: with `A = 1 + g²`,

```
   ∫ (1 + αu²)/(1 + g² − 2gu)^3/2 du   →   −(1/g) ∫ [ (1 + αA²/4g²)/s²  −  αA/2g²  +  αs²/4g² ] ds
```

whose antiderivative has the shape `C/s + Bs + Ds³`. Setting the CDF equal to `ξ` and clearing the
`1/s` gives a **quartic in `s`** with no cubic term, solved in closed form; `u` follows from the
substitution. The solution is transcribed from the authors' MIT-licensed `draine.hlsl`.

**α ≈ 0** — the quartic carries `1/(α − αg²)`, which diverges. The function *is* HG there, so the
branch is HG's exact inverse, written to match `hg.glsl` character for character so the
equivalence is bit-exact rather than statistical.

**g ≈ 0** — the substitution's final `1/(2g)` diverges. The lobe factor is 1 and the marginal is
`p(u) ∝ 1 + αu²`, whose CDF inverts as a depressed cubic:

```
   u³ + p·u + q = 0,      p = 3/α,      q = (3/α + 1) − ξ(6/α + 2)
```

`p > 0` for `α > 0`, so the discriminant is positive, there is exactly one real root, and Cardano
applies with no trigonometric case. At α = 1 this is `rayleigh.glsl`'s `μ³ + 3μ + (4 − 8ξ) = 0`.

## Declared facts and their measurements

- **α ≥ 0, Validator-enforced.** The quartic radicand is `T4a² − 4·T4b³` with
  `T4b = −144αg²(1−g²)²`. For α ≥ 0 that is `T4a²` plus a non-negative term and the root is always
  real; below 0 the sign flips and the sampler returns NaN (checked at α = −0.5 and −1). The
  *density* only needs α ≥ −1 — this floor is the sampler's requirement, not the function's.
- **No upper bound on α.** The fog fit reaches α ≈ 37; endpoints stay accurate to 1e-14 at α = 10⁴.
- **One numerical deviation from the reference, value-preserving.** It computes
  `T4 = T4a + √(T4a² − 4T4b³)`; when `T4a < 0` that is a difference of nearly equal quantities and
  loses most of the significand, which in fp32 is the answer. The conjugate form
  `−4T4b³ / (√(…) − T4a)` is used instead. `draine.test.ts` pins the two as equal in float64, so
  it stays a deviation rather than becoming a divergence.
- **Orientation is not part of the sampler contract.** At g ≈ 0, α ≈ 0 this inherits `hg.glsl`'s
  isotropic line `1 − 2ξ`, which runs opposite to hg's own exact-inverse branch. Harmless (a
  correct inverse CDF either way) and deliberately not "fixed": changing `hg.glsl` would re-roll
  the sample stream of every scattering witness for no correctness gain.

## Not built here

The paper's headline result is the **HG + Draine blend** — a two-lobe mixture that matches 95% of
the Mie phase function's energy for water droplets, with all four parameters driven by a single
droplet-diameter dial (its Eqs. 3–7). That is a *different occupant* (a mixture with its own rows
and lobe selection) which would reuse this file's sampler for its Draine lobe. See
`docs/opus-subsurface-models.md` §2.1.

## Sources

- Draine, B.T. 2003. *Scattering by interstellar dust grains I.* ApJ 598, 1017.
- Cornette & Shanks 1992. *Physically reasonable analytic expression for the single-scattering
  phase function.* Applied Optics 31, 3152.
- Jendersie & d'Eon 2023. *An Approximate Mie Scattering Function for Fog and Cloud Rendering.*
  SIGGRAPH Talks. Paper, supplemental and the MIT-licensed `draine.hlsl` at
  <https://research.nvidia.com/labs/rtr/approximate-mie/>.
