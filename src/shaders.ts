export const MAX_TRAIL = 28;
export const MAX_RIPPLES = 3;

export const vertexShader = `
attribute vec4 a_home;
attribute vec4 a_from;
attribute vec4 a_own;
uniform vec4 u_page; // CSS size, DPR, point-size limit
uniform vec4 u_clock; // time, gather age, pointer weight, perspective distance
uniform vec4 u_cursor; // position and tilt
uniform vec4 u_trailFeel; // reach, coherent push, scatter distance, scatter fraction
uniform vec4 u_motionFeel; // return time, hover reach, hover push, idle drift
uniform vec3 u_eventFeel; // ripple gain, ripple speed, gather duration
uniform vec4 u_path[${MAX_TRAIL}]; // segment endpoints
uniform vec2 u_when[${MAX_TRAIL}]; // age at each endpoint
uniform vec3 u_taps[${MAX_RIPPLES}]; // origin and age
varying float v_light;
varying float v_radius;

const float TAU = 6.28318530718;

float release(float age) {
  return smoothstep(0.0, 0.13, age) * (1.0 - smoothstep(0.14, 1.0, age));
}

float swing(float age, float dust) {
  float a = max(age, 0.0);
  float k = mix(1.9, 4.0, dust);
  return exp(-a * mix(1.35, 3.2, dust)) * sin(a * k) / k;
}

vec2 turn(vec2 p, float angle) {
  float c = cos(angle), s = sin(angle);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void main() {
  float time = u_clock.x;
  float phase = a_own.x * TAU;
  float size = a_from.z;
  float light = a_from.w;
  vec2 p;
  if (a_home.w < 0.5) {
    vec2 slip = vec2(3.0, -6.0) * (0.25 + a_own.x) * time;
    vec2 span = u_page.xy + 24.0;
    p = mod(a_from.xy + slip - u_cursor.zw * (12.0 + 26.0 * a_own.y) + span * 0.5, span) - span * 0.5;
    light *= 0.72 + 0.28 * sin(time * (0.55 + a_own.y) + phase);
  } else {
    float dust = step(1.5, a_home.w);
    vec3 home = a_home.xyz;
    home.xz = turn(home.xz, -0.055 * u_cursor.z);
    home.yz = turn(home.yz, -0.045 * u_cursor.w);
    vec2 goal = home.xy * (u_clock.w / (u_clock.w - home.z));
    goal += u_motionFeel.w * 0.6 * vec2(sin(time * 1.4 + phase), cos(time * 1.1 + phase));
    float drift = time * (0.22 + 0.15 * a_own.y) + phase;
    goal += u_motionFeel.w * dust * (4.0 + 17.0 * a_own.y) * vec2(cos(drift), sin(drift * 0.91 + phase));

    float gather = smoothstep(0.0, u_eventFeel.z, u_clock.y - a_own.y * u_eventFeel.z * (0.45 / 1.45));
    gather = 1.0 - pow(1.0 - gather, 2.4);
    p = mix(turn(a_from.xy, -1.5 * (1.0 - gather)), goal, gather);
    float sweep = (fract(time / 8.0) - 0.5) * (u_clock.w / 2.2);
    float band = (home.x + home.y * 0.65 - sweep) / 30.0;
    light *= 0.85 + 0.15 * sin(time * (1.1 + a_own.y) + phase) + 0.28 * exp(-band * band);
    light *= mix(0.18 + 0.22 * a_own.x, 1.0, gather);
    light *= mix(1.0, 0.52 + 0.36 * sin(drift), dust);

    vec2 offset = vec2(0.0);
    vec2 delta = p - u_cursor.xy;
    float distance2 = dot(delta, delta);
    float hover = exp(-distance2 / (u_motionFeel.y * u_motionFeel.y)) * u_clock.z;
    offset += delta * inversesqrt(max(distance2, 1.0)) * (u_motionFeel.z * hover) * (0.55 + 0.65 * a_own.y);
    vec2 carried = vec2(0.0);
    float coherentPeak = 0.0;
    float scatterPeak = 0.0;
    float scatterAge = 0.0;
    bool canScatter = a_own.z < u_trailFeel.w && u_trailFeel.z > 0.0;
    for (int i = 0; i < ${MAX_TRAIL}; i++) {
      if (u_when[i].x < 0.0) break;
      if (u_trailFeel.y <= 0.0 && !canScatter) break;
      vec2 segment = u_path[i].zw - u_path[i].xy;
      float lengthPx = max(length(segment), 0.001);
      vec2 d = segment / lengthPx;
      vec2 local = p - u_path[i].xy;
      float along = clamp(dot(local, d) / lengthPx, 0.0, 1.0);
      vec2 nearest = local - segment * along;
      float reach = u_trailFeel.x * (0.8 + 0.45 * a_own.z);
      float distance = dot(nearest, nearest) / (reach * reach);
      if (distance > 4.0) continue;
      float speed = lengthPx / max(0.018, u_when[i].x - u_when[i].y);
      float energy = exp(-1.25 * distance) * smoothstep(12.0, 900.0, speed);
      float age = mix(u_when[i].x, u_when[i].y, along);
      float carry = energy * release(age / (0.55 * u_motionFeel.x));
      if (carry > coherentPeak) {
        coherentPeak = carry;
        carried = d * carry;
      }
      if (canScatter) {
        float individualAge = (age - 0.08 * a_own.w) / (u_motionFeel.x * (0.62 + 0.65 * a_own.y));
        float scattered = energy * release(individualAge);
        if (scattered > scatterPeak) {
          scatterPeak = scattered;
          scatterAge = individualAge;
        }
      }
    }
    offset += carried * u_trailFeel.y;
    if (scatterPeak > 0.0) {
      // The trail excites independent grains: the direction is not tied to the mouse.
      float angle = TAU * a_own.w + (0.5 - a_own.x) * scatterAge * 1.8;
      vec2 direction = vec2(cos(angle), sin(angle));
      float distance = u_trailFeel.z * (0.25 + 0.75 * a_own.x);
      offset += direction * (distance * scatterPeak);
    }
    float rings = 0.0;
    for (int i = 0; i < ${MAX_RIPPLES}; i++) {
      float age = u_taps[i].z;
      if (age < 0.0 || u_eventFeel.x <= 0.0) break;
      vec2 radial = p - u_taps[i].xy;
      float r = length(radial);
      float ring = 640.0 * (1.0 - exp(-u_eventFeel.y * age));
      float front = (r - ring) / 44.0;
      rings += 0.34 * exp(-front * front - r / 490.0);
      float arrival = -log(max(1.0 - r / 640.0, 0.0001)) / u_eventFeel.y;
      offset += radial / max(r, 1.0) * u_eventFeel.x * 220.0 * exp(-r / 260.0) * swing(age - arrival, dust);
    }
    p += offset * gather;
    light += gather * (0.0025 * u_motionFeel.z * hover +
      min(length(offset) * .0035, .15) + 0.12 * scatterPeak + u_eventFeel.x * rings);
  }
  gl_Position = vec4(p * vec2(2.0, -2.0) / u_page.xy, 0.0, 1.0);
  float dots = size * u_page.z;
  float faint = min(1.0, dots / 1.7);
  float core = min(max(dots, 1.7), u_page.w - 1.0);
  gl_PointSize = core + 1.0;
  v_radius = core / gl_PointSize;
  v_light = light * faint * faint;
}
`;

export const fragmentShader = `
precision mediump float;
varying float v_light;
varying float v_radius;
void main() {
  float radial = length(gl_PointCoord * 2.0 - 1.0);
  float spot = 1.0 - smoothstep(v_radius * 0.21, 1.0, radial);
  gl_FragColor = vec4(vec3(v_light * spot), 0.0);
}
`;
