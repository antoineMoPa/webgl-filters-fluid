import { createFilterContext, customShader } from "webgl-filters";
import { shaders, SPLAT_COUNT } from "./shaders.js";

const SHORT_EDGE_CELLS = 320;
const MAX_EDGE_CELLS = 720;
const PRESSURE_ITERATIONS = 14;

export class Fluid {
  constructor(canvas, gl) {
    this.canvas = canvas;
    this.context = createFilterContext(gl);
    this.filters = new Map();
    this.width = 0;
    this.height = 0;
    this.frame = 0;
    gl.disable(gl.DITHER);
  }

  pass(shader, input, uniforms, textures) {
    if (!this.filters.has(shader)) {
      this.filters.set(shader, customShader({ ...shader, uniforms, textures, precision: "highp" }));
    }
    const filter = this.filters.get(shader);
    return this.context.run([{ ...filter, uniforms: uniforms ?? {}, textures }], input);
  }

  replace(field, shader, uniforms, textures) {
    const old = this[field];
    this[field] = this.pass(shader, old, uniforms, textures);
    this.context.release(old);
  }

  resize(viewWidth, viewHeight) {
    const scale = Math.min(
      SHORT_EDGE_CELLS / Math.min(viewWidth, viewHeight),
      MAX_EDGE_CELLS / Math.max(viewWidth, viewHeight),
    );
    const width = Math.max(2, Math.round(viewWidth * scale));
    const height = Math.max(2, Math.round(viewHeight * scale));
    if (width === this.width && height === this.height) return;

    const oldVelocity = this.velocity;
    const oldDye = this.dye;
    const previousSize = [this.width, this.height];
    if (this.pressure) this.context.release(this.pressure);

    this.width = width;
    this.height = height;
    const blank = this.context.upload(new ImageData(width, height));
    this.pressure = this.pass(shaders.zero, blank);

    if (oldVelocity) {
      this.velocity = this.pass(shaders.resampleVelocity, blank, { u_previousSize: previousSize }, { u_previous: oldVelocity });
      this.dye = this.pass(shaders.resample, blank, { u_previousSize: previousSize }, { u_previous: oldDye });
      this.context.release(oldVelocity);
      this.context.release(oldDye);
      this.context.release(blank);
    } else {
      this.velocity = this.pass(shaders.zero, blank);
      this.dye = blank;
    }
  }

  clear() {
    this.context.release(this.velocity);
    this.context.release(this.dye);
    this.context.release(this.pressure);
    this.dye = this.context.upload(new ImageData(this.width, this.height));
    this.velocity = this.pass(shaders.zero, this.dye);
    this.pressure = this.pass(shaders.zero, this.dye);
    this.frame = 0;
  }

  splat(stamps, radius) {
    if (stamps.length === 0) return;
    const points = Array(SPLAT_COUNT * 4).fill(0);
    const colors = Array(SPLAT_COUNT * 3).fill(0);

    stamps.forEach(({ x, y, dx, dy, color }, index) => {
      points.splice(index * 4, 4, x, y, dx, dy);
      colors.splice(index * 3, 3, ...color);
    });

    this.replace("velocity", shaders.velocitySplat, { u_points: points, u_radius: radius * 1.5 });
    this.replace("dye", shaders.dyeSplat, { u_points: points, u_colors: colors, u_radius: radius });
  }

  step(step, strength) {
    const time = { u_step: step };
    this.replace("velocity", shaders.advectVelocity, time);

    if (strength > 0) {
      const curl = this.pass(shaders.curl, this.velocity);
      this.replace("velocity", shaders.confine, { ...time, u_strength: strength }, { u_curl: curl });
      this.context.release(curl);
    }

    const divergence = this.pass(shaders.divergence, this.velocity);
    for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
      this.replace("pressure", shaders.pressure, {}, { u_divergence: divergence });
    }
    this.context.release(divergence);
    this.replace("velocity", shaders.project, {}, { u_pressure: this.pressure });
    this.replace("dye", shaders.advectDye, { ...time, u_frame: this.frame }, { u_velocity: this.velocity });
    this.frame = (this.frame + 1) % 512;
  }

  draw() {
    const image = this.pass(shaders.display, this.dye);
    this.context.present(image, this.canvas);
    this.context.release(image);
  }

  dispose() {
    this.context.dispose();
  }
}
