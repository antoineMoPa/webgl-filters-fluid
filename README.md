# Vortex

Vortex is an ink simulation built on the GPU-resident filter API in [webgl-filters](https://github.com/antoineMoPa/webgl-filters).

## Run locally

With Node.js 18 or newer:

```sh
npm ci
npm run dev
```

# How it works

In 2D, vorticity is the scalar curl of the velocity field. The curl shader estimates it with centered differences. For velocity components $u$ and $v$, and neighboring cells $R$, $L$, $+$, and $-$ along the two grid axes, the unit-cell stencil is

$$
\omega \approx \frac{v_R-v_L}{2} - \frac{u_+-u_-}{2}.
$$

Backtracing and interpolating the velocity during advection smooths out small vortices. The confinement shader counteracts that diffusion with a force perpendicular to the centered gradient $\mathbf{g} = \nabla_h |\omega|$.

$$
\mathbf{f}_{\mathrm{conf}}
= \kappa\,\omega \frac{(g_y,-g_x)}{\lVert\mathbf{g}\rVert + 0.15}.
$$

The force follows contours of vorticity magnitude, and the sign of $\omega$ sets its direction so it reinforces the existing circulation. Here $\kappa = 0.32$ sets the strength, and the constant in the denominator keeps the force small when the gradient is weak. After applying the force, a pressure solve projects the velocity toward zero divergence. That corrected velocity transports the ink, while damping lets the motion settle after you stop stirring.
