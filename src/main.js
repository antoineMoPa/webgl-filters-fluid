import { Fluid } from "./fluid.js";
import { SPLAT_COUNT } from "./shaders.js";

const palette = [
  [0.92, 0.12, 0.42],
  [0.95, 0.49, 0.16],
  [0.35, 0.12, 0.95],
  [0.13, 0.30, 0.91],
  [0.10, 0.77, 0.62],
  [0.52, 0.90, 0.28],
];

const VORTICITY = 0.32;
const SETTLE_FRAMES = 840;
const INPUT_QUEUE_LIMIT = SPLAT_COUNT * 4;

const stage = document.querySelector("#stage");
const canvas = document.querySelector("#fluid");
const status = document.querySelector("#status");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

const pointers = new Map();
const input = [];
const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false });
let fluid;
let request = 0;
let lastTime = 0;
let framesSinceInk = SETTLE_FRAMES;
let inkIndex = 0;

function start() {
  if (fluid && !request && !document.hidden && framesSinceInk < SETTLE_FRAMES) {
    lastTime = 0;
    request = requestAnimationFrame(tick);
  }
}

function stop() {
  cancelAnimationFrame(request);
  request = 0;
  pointers.clear();
  input.length = 0;
}

function resize() {
  const { clientWidth, clientHeight } = stage;
  if (!fluid || !clientWidth || !clientHeight) return;
  fluid.resize(clientWidth, clientHeight);
  fluid.draw();
}

function ink(index, amount) {
  return palette[index % palette.length].map(channel => channel * amount);
}

function seed() {
  const shortEdge = Math.min(fluid.width, fluid.height);
  for (let ribbon = 0; ribbon < 4; ribbon++) {
    const phase = ribbon * Math.PI * 0.5;
    const stamps = Array.from({ length: SPLAT_COUNT }, (_, index) => {
      const position = -3.7 + index * 0.52;
      const angle = position * (0.44 + 0.045 * ribbon) + phase;
      const radius = shortEdge * (0.26 + 0.08 * Math.sin(position * 0.54 + phase * 2));
      const sweep = Math.sin(position * 0.72 + phase);
      return {
        x: 0.5 + Math.cos(angle) * radius * 1.5 / fluid.width,
        y: 0.49 + Math.sin(angle * 0.93) * radius / fluid.height,
        dx: (Math.sin(angle) + 0.5 * sweep) * 3.1,
        dy: (-Math.cos(angle) + 0.4 * Math.cos(position + phase)) * 3.1,
        color: ink(ribbon, 0.28 + index * 0.035),
      };
    });
    fluid.splat(stamps, shortEdge * 0.045);
  }
}

function tick(now) {
  request = 0;
  try {
    const step = lastTime ? Math.min((now - lastTime) / (1000 / 60), 2) : 1;
    lastTime = now;
    const stamps = input.splice(0, SPLAT_COUNT);
    if (stamps.length) {
      framesSinceInk = 0;
      fluid.splat(stamps, Math.min(fluid.width, fluid.height) * 0.038);
    } else {
      framesSinceInk += step;
    }

    if (framesSinceInk >= SETTLE_FRAMES) {
      fluid.clear();
    } else {
      fluid.step(step, VORTICITY);
      request = requestAnimationFrame(tick);
    }
    fluid.draw();
  } catch (error) {
    fail("The fluid simulation stopped. Reload the page to try again.", error);
  }
}

function queueStamp(event, previous) {
  // FilterContext presents with a Y flip, so its texture coordinates grow downward.
  const bounds = canvas.getBoundingClientRect();
  const point = {
    x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
    y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
    index: previous?.index ?? inkIndex++,
  };
  const dx = previous ? (point.x - previous.x) * fluid.width : 0;
  const dy = previous ? (point.y - previous.y) * fluid.height : 0;
  const distance = Math.hypot(dx, dy);
  const count = previous ? Math.min(SPLAT_COUNT, Math.max(1, Math.ceil(distance / 6))) : 1;
  const scale = Math.min(0.78, 12 / Math.max(distance, 1));

  for (let index = 1; index <= count; index++) {
    const fraction = index / count;
    input.push({
      x: previous ? previous.x + (point.x - previous.x) * fraction : point.x,
      y: previous ? previous.y + (point.y - previous.y) * fraction : point.y,
      dx: dx * scale / count,
      dy: dy * scale / count,
      color: ink(point.index, previous ? 0.31 : 0.75),
    });
  }
  if (input.length > INPUT_QUEUE_LIMIT) input.splice(0, input.length - INPUT_QUEUE_LIMIT);
  framesSinceInk = 0;
  start();
  return point;
}

canvas.addEventListener("pointerdown", event => {
  if (!fluid || event.button !== 0) return;
  canvas.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, queueStamp(event));
});
canvas.addEventListener("pointermove", event => {
  const previous = pointers.get(event.pointerId);
  if (previous && fluid) pointers.set(event.pointerId, queueStamp(event, previous));
});
for (const eventName of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(eventName, event => pointers.delete(event.pointerId));
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
  else start();
});
window.addEventListener("resize", () => {
  try {
    resize();
  } catch (error) {
    fail("Vortex could not resize the WebGL simulation.", error);
  }
});

function fail(message, error) {
  stop();
  fluid?.dispose();
  fluid = undefined;
  status.textContent = message;
  status.hidden = false;
  if (error) console.error(error);
}

function initialize() {
  if (!gl || !gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision) {
    fail("Vortex needs WebGL with high-precision fragment shaders. Try a browser with hardware acceleration enabled.");
    return;
  }

  try {
    fluid = new Fluid(canvas, gl);
    resize();
    seed();
    fluid.draw();
    status.hidden = true;
    status.textContent = "";
    framesSinceInk = reducedMotion.matches ? SETTLE_FRAMES : 0;
    start();
  } catch (error) {
    fail("Vortex could not start the WebGL fluid simulation.", error);
  }
}

canvas.addEventListener("webglcontextlost", event => {
  event.preventDefault();
  fail("WebGL was interrupted. Waiting for the graphics context to recover.");
});
canvas.addEventListener("webglcontextrestored", initialize);

initialize();
