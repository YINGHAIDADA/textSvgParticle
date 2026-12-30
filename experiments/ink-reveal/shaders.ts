export const MAX_STAMPS = 32;
export const MAX_PULSES = 8;

export const vertex = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const grain = `
float hash(vec2 p) {
  vec3 t = fract(vec3(p.xyx) * 0.1031);
  t += dot(t, t.yzx + 33.33);
  return fract((t.x + t.y) * t.z);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y);
}`;

// Manual interpolation keeps the half-float state independent of float-filtering support.
const fieldSample = `
uniform highp sampler2D state;
uniform vec2 size;

vec4 fieldAt(vec2 xy) {
  vec2 p = clamp(xy * size - 0.5, vec2(0.0), size - 1.0);
  ivec2 i = ivec2(p), j = min(i + 1, ivec2(size) - 1);
  vec2 f = fract(p);
  return mix(
    mix(texelFetch(state, i, 0), texelFetch(state, ivec2(j.x, i.y), 0), f.x),
    mix(texelFetch(state, ivec2(i.x, j.y), 0), texelFetch(state, j, 0), f.x),
    f.y
  );
}`;

export const simulation = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 result;
${fieldSample}
${grain}

uniform float dt;
uniform float flow;
uniform float rate;
uniform bool dry;
uniform int stampCount;
uniform vec4 stamps[${MAX_STAMPS}]; // xy: center, zw: pointer velocity
uniform vec4 drops[${MAX_STAMPS}];  // x: amount, y: radius, z: curl, w: outward impulse
uniform float rough[${MAX_STAMPS}];

// State holds two velocity components, transient water, and permanent exposure.
void main() {
  vec4 here = texture(state, uv);
  if (dry) {
    result = vec4(0.0, 0.0, 0.0, here.w);
    return;
  }

  vec2 cell = 1.0 / size;
  vec3 neighbors = (texture(state, uv + vec2(cell.x, 0.0)).xyz
    + texture(state, uv - vec2(cell.x, 0.0)).xyz
    + texture(state, uv + vec2(0.0, cell.y)).xyz
    + texture(state, uv - vec2(0.0, cell.y)).xyz) * 0.25;
  // Nearby threads of the paper catch the advancing wash at slightly different rates.
  float fiber = noise(uv * vec2(138.0, 87.0));
  float tooth = noise(uv * vec2(38.0, 25.0));
  vec2 wander = vec2(sin(29.0 * uv.y + tooth * 3.0), cos(25.0 * uv.x + tooth * 3.0));
  vec2 transport = (here.xy * (0.63 + 0.72 * tooth) + wander * flow * 0.065 * here.z);
  vec3 moved = fieldAt(uv - transport * dt).xyz;
  float spread = 1.0 - exp(-dt * (7.0 + flow * 7.0) * (0.65 + 0.72 * fiber));
  vec2 velocity = mix(moved.xy, neighbors.xy, spread * 0.57) * exp(-dt * 2.05);
  float wet = max(0.0, mix(moved.z, neighbors.z, spread) * exp(-dt * 0.96) - dt * 0.022);

  const vec2 paperRatio = vec2(1.0, 0.65);
  for (int i = 0; i < ${MAX_STAMPS}; ++i) {
    if (i >= stampCount) break;
    vec2 d = (uv - stamps[i].xy) * paperRatio / drops[i].y;
    float r2 = dot(d, d);
    if (r2 > 8.0) continue;

    float pool = exp(-r2 * (1.45 + rough[i] * (1.25 * tooth + 0.36 * fiber - 0.81)));
    wet += pool * drops[i].x;
    vec2 curl = vec2(-d.y, d.x) / paperRatio * drops[i].z;
    vec2 push = d / paperRatio * drops[i].w;
    velocity += (stamps[i].zw * 0.62 + curl + push) * exp(-r2 * 0.79) * flow;
  }

  float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  velocity *= smoothstep(0.0, 0.025, edge);
  float speed = length(velocity * paperRatio);
  velocity *= min(1.0, 0.68 / max(speed, 0.001));
  if (flow == 0.0) velocity = vec2(0.0);
  wet = min(wet, 1.0);
  // The little delay is what separates a passing wet mark from the ink that follows.
  float dose = min(1.0, here.w + dt * rate * smoothstep(0.022, 0.28, wet) * (0.25 + 0.72 * wet));
  result = vec4(velocity, wet, dose);
}`;

export const composite = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 result;
${fieldSample}
${grain}
uniform sampler2D artwork;
uniform vec2 surface;
uniform int pulseCount;
uniform vec4 pulses[${MAX_PULSES}]; // xy: origin, z: elapsed, w: strength
uniform float pulseKinds[${MAX_PULSES}];
uniform float time;

vec4 layer(vec3 color, float a) { return vec4(color * a, a); }
vec4 over(vec4 bottom, vec4 top) { return top + bottom * (1.0 - top.a); }

void main() {
  vec2 grainScale = vec2(130.0, 85.0);
  float fiber = noise(uv * grainScale);
  float cloud = noise(uv * vec2(44.0, 28.0));
  vec2 tooth = vec2(fiber + cloud - 1.0, noise(uv * grainScale + 12.0) + noise(uv * vec2(44.0, 28.0) + 71.0) - 1.0) * 0.008;
  vec2 sampleUv = uv + tooth;
  vec4 sampleState = fieldAt(sampleUv);
  vec4 uphill = fieldAt(sampleUv + vec2(-1.15, 1.22) / size);
  float wet = sampleState.z, dose = sampleState.w;
  float damp = smoothstep(0.027, 0.24, wet);

  vec4 art = texture(artwork, uv - sampleState.xy * damp * 0.020);
  float density = art.a * (1.12 - 0.28 * dot(art.rgb, vec3(0.21, 0.72, 0.07)));
  float strength = smoothstep(0.27, 0.84, density);
  float rim = smoothstep(0.012, 0.052, wet) * (1.0 - smoothstep(0.07, 0.16, wet));
  float speck = 0.72 + 0.31 * cloud + 0.29 * fiber;
  float contour = smoothstep(0.022, 0.27, dose * speck);
  float detail = smoothstep(0.085, 0.58, dose * speck);
  vec2 tail = (uv - vec2(0.195, 0.46)) * vec2(10.2, 7.0);
  float clue = 0.009 + exp(-dot(tail, tail)) * 0.10;
  float developed = max(clue, mix(detail, contour, strength));
  float grainAlpha = mix(0.78, 1.0, hash(floor(uv * surface * 0.72)));
  float tideLine = clamp((dose - uphill.w) * 1.9, 0.0, 0.26);
  vec3 pigment = art.rgb * (0.97 - 0.12 * rim - tideLine);

  // Advecting veins and a bright meniscus keep flowing water legible on cream paper.
  float veins = noise(sampleUv * vec2(62.0, 42.0) - sampleState.xy * 5.7);
  float sheen = clamp((wet - uphill.z) * 2.6, 0.0, 0.54) * smoothstep(0.016, 0.10, wet);
  float shadow = clamp((uphill.z - wet) * 2.0, 0.0, 0.40) * smoothstep(0.008, 0.064, wet);
  float granule = smoothstep(0.28, 0.72, fiber);
  vec3 waterInk = mix(vec3(0.18, 0.27, 0.28), vec3(0.40, 0.48, 0.43), granule);
  vec4 optical = layer(vec3(0.43, 0.34, 0.25), 0.036 * smoothstep(0.018, 0.24, dose) * speck);
  optical = over(optical, layer(waterInk, damp * (0.18 + 0.19 * veins) + rim * 0.15 + shadow * 0.47));
  vec4 colored = over(optical, layer(pigment, art.a * developed * grainAlpha));

  float light = 0.0, shade = 0.0;
  for (int i = 0; i < ${MAX_PULSES}; ++i) {
    if (i >= pulseCount) break;
    vec4 pulse = pulses[i];
    bool rain = pulseKinds[i] < 1.5;
    bool swirl = pulseKinds[i] > 2.5;
    vec2 delta = (uv - pulse.xy) * vec2(1.0, 0.65);
    float distance = length(delta);
    float rho = (1.0 - exp(-pulse.z * (rain ? 2.55 : 3.25))) * (rain ? 0.158 : 0.222);
    if (abs(distance - rho) > 0.085) continue;
    float angle = atan(delta.y, delta.x);
    float mask = 1.0 - smoothstep(0.10, rain ? 1.12 : 0.87, pulse.z);
    float ring = distance - rho + (cloud - 0.5) * (rain ? 0.004 : 0.019);
    float arc = rain ? 0.76 + 0.24 * sin(angle * 2.0 + 0.8) : smoothstep(-0.25, 0.62, sin(angle * 3.0 + time * 4.0));
    if (swirl) {
      ring += sin(angle * 2.0 - time * 7.0) * 0.019;
      mask *= damp * 0.7;
    }
    float amplitude = arc * mask * pulse.w;
    light += amplitude * (1.0 - smoothstep(0.001, 0.0058, abs(ring)));
    light += amplitude * 0.45 * (1.0 - smoothstep(0.001, 0.0058, abs(ring + 0.031)));
    shade += amplitude * (1.0 - smoothstep(0.001, 0.009, abs(ring - 0.0065)));
  }
  colored = over(colored, layer(vec3(0.23, 0.32, 0.30), min(0.33, shade * 0.24)));
  result = over(colored, layer(vec3(1.0, 0.99, 0.90), min(0.83, sheen + light * 0.69)));
}`;

export const inspect = `#version 300 es
precision highp float;
out vec4 result;
${fieldSample}
uniform vec2 centers[3];

void main() {
  vec2 center = centers[int(gl_FragCoord.x)];
  float total = 0.0;
  for (int y = -2; y <= 2; ++y) {
    for (int x = -2; x <= 2; ++x) {
      total += smoothstep(0.09, 0.60, fieldAt(center + vec2(float(x) * 0.015, float(y) * 0.023)).w);
    }
  }
  result = vec4(total / 25.0, 0.0, 0.0, 1.0);
}`;
