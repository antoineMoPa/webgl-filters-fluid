// FilterContext uses RGBA8 targets. Each signed value occupies two channels so
// velocity, curl and pressure retain subpixel precision through repeated passes.
const packed = `
const float FIELD_RANGE = 64.0;
vec2 packField(float value) {
  float code = floor(32512.5 + clamp(value / FIELD_RANGE, -1.0, 1.0) * 32000.0);
  return vec2(floor(code / 255.0), mod(code, 255.0)) / 255.0;
}
float field(vec2 bytes) {
  return (dot(bytes, vec2(65025.0, 255.0)) - 32512.0) * (FIELD_RANGE / 32000.0);
}
vec2 velocity(vec4 bytes) {
  return vec2(field(bytes.rg), field(bytes.ba));
}
vec4 packVelocity(vec2 value) {
  return vec4(packField(value.x), packField(value.y));
}
`;

const sampling = `
vec4 sampleLinear(sampler2D tex, vec2 uv, vec2 size) {
  vec2 grid = uv * size - 0.5;
  vec2 cell = floor(grid);
  vec2 t = fract(grid);
  vec2 low = (cell + 0.5) / size;
  vec2 high = low + 1.0 / size;
  return mix(
    mix(texture2D(tex, low), texture2D(tex, vec2(high.x, low.y)), t.x),
    mix(texture2D(tex, vec2(low.x, high.y)), texture2D(tex, high), t.x),
    t.y
  );
}
`;

const stencil = `
vec2 leftUV() { return v_texCoord - vec2(u_texelSize.x, 0.0); }
vec2 rightUV() { return v_texCoord + vec2(u_texelSize.x, 0.0); }
vec2 belowUV() { return v_texCoord - vec2(0.0, u_texelSize.y); }
vec2 aboveUV() { return v_texCoord + vec2(0.0, u_texelSize.y); }
`;

const neighbors = `
vec2 velocityAt(vec2 uv) {
  vec2 value = velocity(texture2D(u_texture, uv));
  if (uv.x < 0.0 || uv.x > 1.0) value.x = -value.x;
  if (uv.y < 0.0 || uv.y > 1.0) value.y = -value.y;
  return value;
}
`;

export const SPLAT_COUNT = 8;

const splats = `
const int SPLAT_COUNT = ${SPLAT_COUNT};
float splat(vec2 point, float radius) {
  vec2 offset = (v_texCoord - point) * u_resolution;
  return exp(-dot(offset, offset) / (radius * radius));
}
`;

export const shaders = {
  zero: {
    source: "gl_FragColor = vec4(packField(0.0), packField(0.0));",
    helpers: packed,
  },
  resample: {
    source: "gl_FragColor = sampleLinear(u_previous, v_texCoord, vec2(u_previousSize[0], u_previousSize[1]));",
    helpers: sampling,
  },
  resampleVelocity: {
    source: `
      vec2 previousSize = vec2(u_previousSize[0], u_previousSize[1]);
      vec2 value = velocity(sampleLinear(u_previous, v_texCoord, previousSize));
      gl_FragColor = packVelocity(value * u_resolution / previousSize);
    `,
    helpers: packed + sampling,
  },
  velocitySplat: {
    source: `
      vec2 value = velocity(texture2D(u_texture, v_texCoord));
      for (int i = 0; i < SPLAT_COUNT; i++) {
        vec2 point = vec2(u_points[i * 4], u_points[i * 4 + 1]);
        vec2 force = vec2(u_points[i * 4 + 2], u_points[i * 4 + 3]);
        value += force * splat(point, u_radius);
      }
      gl_FragColor = packVelocity(clamp(value, -18.0, 18.0));
    `,
    helpers: packed + splats,
  },
  dyeSplat: {
    source: `
      vec3 dye = texture2D(u_texture, v_texCoord).rgb;
      for (int i = 0; i < SPLAT_COUNT; i++) {
        vec2 point = vec2(u_points[i * 4], u_points[i * 4 + 1]);
        vec3 ink = vec3(u_colors[i * 3], u_colors[i * 3 + 1], u_colors[i * 3 + 2]);
        dye += ink * (1.0 - dye) * splat(point, u_radius);
      }
      gl_FragColor = vec4(dye, 1.0);
    `,
    helpers: splats,
  },
  advectVelocity: {
    source: `
      vec2 value = velocity(texture2D(u_texture, v_texCoord));
      vec2 previous = v_texCoord - value * u_step * u_texelSize;
      vec2 transported = velocity(sampleLinear(u_texture, previous, u_resolution));
      gl_FragColor = packVelocity(transported * pow(0.974, u_step));
    `,
    helpers: packed + sampling,
  },
  curl: {
    source: `
      float curl = velocityAt(rightUV()).y - velocityAt(leftUV()).y
                - velocityAt(aboveUV()).x + velocityAt(belowUV()).x;
      gl_FragColor = vec4(packField(curl * 0.5), 0.0, 1.0);
    `,
    helpers: packed + stencil + neighbors,
  },
  confine: {
    source: `
      float left = abs(field(texture2D(u_curl, leftUV()).rg));
      float right = abs(field(texture2D(u_curl, rightUV()).rg));
      float below = abs(field(texture2D(u_curl, belowUV()).rg));
      float above = abs(field(texture2D(u_curl, aboveUV()).rg));
      vec2 gradient = 0.5 * vec2(right - left, above - below);
      float curl = field(texture2D(u_curl, v_texCoord).rg);
      vec2 force = vec2(gradient.y, -gradient.x) * curl / (length(gradient) + 0.15);
      vec2 value = velocity(texture2D(u_texture, v_texCoord));
      gl_FragColor = packVelocity(clamp(value + force * u_strength * u_step, -18.0, 18.0));
    `,
    helpers: packed + stencil,
  },
  divergence: {
    source: `
      float divergence = velocityAt(rightUV()).x - velocityAt(leftUV()).x
                      + velocityAt(aboveUV()).y - velocityAt(belowUV()).y;
      gl_FragColor = vec4(packField(divergence * 0.5), 0.0, 1.0);
    `,
    helpers: packed + stencil + neighbors,
  },
  pressure: {
    source: `
      float sum = field(texture2D(u_texture, leftUV()).rg)
                + field(texture2D(u_texture, rightUV()).rg)
                + field(texture2D(u_texture, belowUV()).rg)
                + field(texture2D(u_texture, aboveUV()).rg);
      float divergence = field(texture2D(u_divergence, v_texCoord).rg);
      gl_FragColor = vec4(packField((sum - divergence) * 0.25), 0.0, 1.0);
    `,
    helpers: packed + stencil,
  },
  project: {
    source: `
      float left = field(texture2D(u_pressure, leftUV()).rg);
      float right = field(texture2D(u_pressure, rightUV()).rg);
      float below = field(texture2D(u_pressure, belowUV()).rg);
      float above = field(texture2D(u_pressure, aboveUV()).rg);
      vec2 value = velocity(texture2D(u_texture, v_texCoord));
      gl_FragColor = packVelocity(value - 0.5 * vec2(right - left, above - below));
    `,
    helpers: packed + stencil,
  },
  advectDye: {
    source: `
      vec2 value = velocity(texture2D(u_velocity, v_texCoord));
      vec3 dye = sampleLinear(u_texture, v_texCoord - value * u_step * u_texelSize, u_resolution).rgb;
      dye *= pow(0.990, u_step);
      // Stochastic rounding lets faint dye decay below one RGBA8 step.
      float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy + u_frame, vec2(0.06711056, 0.00583715))));
      gl_FragColor = vec4(floor(dye * 255.0 + noise) / 255.0, 1.0);
    `,
    helpers: packed + sampling,
  },
  display: {
    source: `
      vec3 dye = texture2D(u_texture, v_texCoord).rgb;
      vec2 center = (v_texCoord - vec2(0.5, 0.5)) * vec2(1.1, 0.9);
      float falloff = exp(-4.5 * dot(center, center));
      vec3 background = mix(vec3(0.037, 0.025, 0.054), vec3(0.086, 0.046, 0.11), falloff);
      vec3 light = 1.0 - exp(-dye * 3.3);
      float core = max(max(dye.r, dye.g), dye.b);
      vec3 color = background * (1.0 - 0.35 * core) + light * 0.88;
      gl_FragColor = vec4(color, 1.0);
    `,
  },
};
