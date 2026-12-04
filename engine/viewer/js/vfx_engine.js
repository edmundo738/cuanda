/**
 * engine/viewer/js/vfx_engine.js
 * Cúanda Engine — CuandaVFX Pro v1.0 (AAA Real-Time 3D Volumetric & GPU Particle VFX Engine)
 *
 * Inspired by MIT open-source VFX architectures:
 *   - dgreenheck/threejs-fire-pro (MIT): 3D Raymarched Volumetric Fire, Smoke, Steam & Explosions with Blackbody Shading
 *   - holokat/AetherFX (MIT): Procedural Lightning Bolts, Arcane Portals, Ice Bursts & Zero-Asset Game VFX
 *   - haowg/GODOT-VFX-LIBRARY & gdquest-demos/godot-shaders: Combat Impacts, Shockwaves & Hex Force Fields
 *   - Soullnik/babylon.quarks-standalone (MIT): GPU Instanced Particles with Curl Turbulence, Bounce & Sub-Emitters
 *
 * Three dedicated WebGL2 GLSL ES 3.00 passes:
 *   1. Raymarched 3D Volumetric Shader (Fire / Industrial Steam / Volumetric Explosion / Arcane Vortex & Hex Shield)
 *   2. GPU-Instanced Procedural Soft-Particle System (up to 2,048 particles in 1 draw call, velocity-stretched sparks,
 *      turbulent smoke/steam puffs, ground shockwave rings, ice/arcane shards)
 *   3. Procedural Fractal 3D Lightning Ribbon Renderer (midpoint-displacement bolts + forks + additive HDR glow)
 */

// ============================================================================
// 1. RAYMARCHED 3D VOLUMETRIC SHADER (Fire, Steam/Smoke, Explosion, Arcane/Shield)
// ============================================================================
export const VFX_VOL_VS = `#version 300 es
layout(location=0) in vec3 a_pos; // Unit box [-0.5, +0.5]^3

uniform mat4 u_view;
uniform mat4 u_proj;
uniform mat4 u_model;

out vec3 v_local_pos;
out vec3 v_world_pos;

void main() {
  v_local_pos = a_pos;
  vec4 wp = u_model * vec4(a_pos, 1.0);
  v_world_pos = wp.xyz;
  gl_Position = u_proj * u_view * wp;
}`;

export const VFX_VOL_FS = `#version 300 es
precision highp float;

in vec3 v_local_pos;
in vec3 v_world_pos;

uniform vec3 u_cam_pos;
uniform mat4 u_inv_model;
uniform float u_time;
uniform int u_mode;         // 0=Fire, 1=Steam/Smoke, 2=Explosion, 3=Arcane/ForceField
uniform float u_progress;   // 0..1 lifetime (continuous effects use 0.5)
uniform float u_intensity;
uniform float u_turbulence;
uniform vec3 u_color_a;
uniform vec3 u_color_b;

out vec4 outColor;

// Fast 3D hash & smooth value noise for real-time 60fps WebGL2 raymarching
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3D(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    v += a * noise3D(p);
    p = p * 2.04 + vec3(13.1, 7.7, 5.3);
    a *= 0.48;
  }
  return v;
}

// Physical Blackbody radiation ramp (Smoke -> Deep Red -> Bright Orange -> Golden Yellow -> Incandescent White)
vec3 blackbodyFire(float temp) {
  float t = clamp(temp, 0.0, 1.5);
  vec3 c0 = vec3(0.05, 0.04, 0.04); // dense soot
  vec3 c1 = vec3(0.75, 0.12, 0.02); // dark ember red
  vec3 c2 = vec3(1.35, 0.48, 0.06); // hot fire orange
  vec3 c3 = vec3(1.85, 1.32, 0.42); // golden flame
  vec3 c4 = vec3(2.40, 2.25, 1.85); // white-hot plasma core
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.58) return mix(c1, c2, (t - 0.25) / 0.33);
  if (t < 0.92) return mix(c2, c3, (t - 0.58) / 0.34);
  return mix(c3, c4, clamp((t - 0.92) / 0.55, 0.0, 1.0));
}

// Ray-box intersection in unit local space [-0.5, +0.5]^3
vec2 intersectUnitBox(vec3 ro, vec3 rd) {
  vec3 invD = 1.0 / (rd + vec3(1e-6));
  vec3 t0 = (-0.5 - ro) * invD;
  vec3 t1 = ( 0.5 - ro) * invD;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tNear = max(max(tmin.x, tmin.y), tmin.z);
  float tFar  = min(min(tmax.x, tmax.y), tmax.z);
  return vec2(max(tNear, 0.0), tFar);
}

void main() {
  vec3 camLocal = (u_inv_model * vec4(u_cam_pos, 1.0)).xyz;
  vec3 rayDir = normalize(v_local_pos - camLocal);
  vec2 hit = intersectUnitBox(camLocal, rayDir);
  if (hit.y <= hit.x) discard;

  // Special analytic + volumetric Fresnel Hex-Grid Force Field (mode == 3 && u_progress > 0.5 uses Vortex)
  if (u_mode == 3) {
    // Ray-sphere intersection inside unit box (radius = 0.47)
    float b = dot(camLocal, rayDir);
    float c = dot(camLocal, camLocal) - 0.47 * 0.47;
    float disc = b * b - c;
    if (disc < 0.0) discard;
    float sq = sqrt(disc);
    float tHit = (-b - sq > 0.0) ? (-b - sq) : (-b + sq);
    if (tHit <= 0.0) discard;
    vec3 sp = camLocal + rayDir * tHit;
    vec3 sn = normalize(sp);
    float fres = pow(1.0 - abs(dot(sn, -rayDir)), 2.25);

    // Animated hexagonal / energy ripple lattice
    float ang = atan(sn.z, sn.x);
    float lat = acos(clamp(sn.y, -1.0, 1.0));
    float hexA = abs(sin(ang * 9.0 + u_time * 1.4) * sin(lat * 9.0 - u_time * 0.9));
    float grid = smoothstep(0.62, 0.94, hexA);
    float wave = fbm3(sp * 5.2 + vec3(0.0, -u_time * 1.6, 0.0));
    float pulse = 0.72 + 0.28 * sin(u_time * 4.2 + sp.y * 8.0);
    float fadeOut = 1.0 - smoothstep(0.80, 1.0, u_progress);

    vec3 col = mix(u_color_a, u_color_b, clamp(fres * 0.75 + wave * 0.55, 0.0, 1.0));
    col *= (1.15 + grid * 1.35 + fres * 1.65) * u_intensity * pulse;
    float alpha = clamp((fres * 0.78 + grid * 0.28 + wave * 0.14) * fadeOut, 0.0, 0.92);
    if (alpha < 0.01) discard;
    outColor = vec4(col, alpha);
    return;
  }

  // Raymarch 24 steps with screen-space dither jitter (eliminates slicing artifacts!)
  const int STEPS = 24;
  float totalDist = hit.y - hit.x;
  float stepLen = totalDist / float(STEPS);
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + u_time * 13.7) * 43758.5453);
  float t = hit.x + stepLen * jitter;

  vec3 accumCol = vec3(0.0);
  float accumAlpha = 0.0;
  float turb = max(0.35, u_turbulence);

  for (int i = 0; i < STEPS; i++) {
    vec3 p = camLocal + rayDir * t; // in [-0.5, +0.5]^3
    float y01 = p.y + 0.5;          // 0 = bottom, 1 = top
    float rXZ = length(p.xz);

    if (u_mode == 0) {
      // === MODE 0: VOLUMETRIC 3D FIRE + RISING SMOKE (threejs-fire-pro Blackbody style!) ===
      // Flame narrows cleanly toward tip while curling upward with 3D turbulence
      float coneRad = mix(0.36, 0.06, pow(y01, 0.78));
      vec3 q = p * vec3(3.4, 2.2, 3.4) + vec3(0.0, -u_time * 2.55, 0.0);
      float n1 = fbm3(q);
      vec3 warp = vec3(n1 - 0.5, 0.0, fbm3(q + vec3(5.2, 1.3, 2.8)) - 0.5) * 0.22 * turb;
      float rWarped = length(p.xz + warp.xz);
      float shape = 1.0 - smoothstep(coneRad * 0.25, coneRad * 1.15, rWarped);
      float vertMask = smoothstep(0.0, 0.12, y01) * smoothstep(1.0, 0.55, y01);
      float turbDetail = fbm3(p * 5.6 + vec3(0.0, -u_time * 3.8, 0.0));
      float dens = shape * vertMask * smoothstep(0.24, 0.78, turbDetail + (1.0 - y01) * 0.32);

      if (dens > 0.01) {
        // Temperature drops with height: white-hot base -> orange tongue -> dark smoke tips
        float temp = clamp((1.22 - y01 * 1.28) * (0.65 + 0.65 * turbDetail) * u_intensity, 0.0, 1.45);
        vec3 sampleCol = blackbodyFire(temp);
        // Subtle tint blend if custom magic fire colors requested
        sampleCol = mix(sampleCol, u_color_a * (temp * 1.5), 0.12);
        float stepA = 1.0 - exp(-dens * stepLen * 9.5);
        accumCol += (1.0 - accumAlpha) * sampleCol * stepA;
        accumAlpha += (1.0 - accumAlpha) * stepA;
      }
    } else if (u_mode == 1) {
      // === MODE 1: VOLUMETRIC COLD STEAM / INDUSTRIAL SMOKE PLUME ===
      float plumeRad = mix(0.22, 0.48, pow(y01, 0.62));
      float driftX = sin(u_time * 0.65 + y01 * 3.2) * 0.08 * y01;
      float driftZ = cos(u_time * 0.52 + y01 * 2.7) * 0.06 * y01;
      vec3 sp = p - vec3(driftX, 0.0, driftZ);
      float r = length(sp.xz);
      float radial = 1.0 - smoothstep(plumeRad * 0.22, plumeRad, r);
      float vert = smoothstep(0.0, 0.16, y01) * smoothstep(1.0, 0.22, y01);
      float n = fbm3(sp * vec3(3.1, 2.3, 3.1) + vec3(0.0, -u_time * 0.92, u_time * 0.18));
      float dens = radial * vert * smoothstep(0.32, 0.76, n * (0.85 + 0.25 * turb));

      if (dens > 0.006) {
        // Soft directional self-shading: brighter top/rim catching streetlights, cool shadowed belly
        float lightShade = 0.55 + 0.45 * y01 + 0.25 * n;
        vec3 sampleCol = mix(u_color_b, u_color_a, clamp(lightShade, 0.0, 1.0)) * u_intensity;
        float stepA = 1.0 - exp(-dens * stepLen * 2.35);
        accumCol += (1.0 - accumAlpha) * sampleCol * stepA;
        accumAlpha += (1.0 - accumAlpha) * stepA;
      }
    } else if (u_mode == 2) {
      // === MODE 2: VOLUMETRIC 3D EXPLOSION FIREBALL -> BILLOWING SMOKE CLOUD ===
      float prog = clamp(u_progress, 0.0, 1.0);
      float expandR = mix(0.14, 0.48, 1.0 - pow(1.0 - prog, 2.6));
      vec3 q = p * 3.8 + vec3(0.0, -prog * 2.4, 0.0);
      float n = fbm3(q);
      float disp = (n - 0.45) * 0.18 * turb * (0.4 + 0.8 * prog);
      float dist3 = length(p) + disp;
      float shell = 1.0 - smoothstep(expandR * 0.45, expandR, dist3);
      float fade = 1.0 - smoothstep(0.68, 1.0, prog);
      float dens = shell * fade * smoothstep(0.22, 0.72, n + 0.25 * (1.0 - prog));

      if (dens > 0.01) {
        // Core starts incandescent white/orange then cools outward into dark billowing smoke with glowing fissures!
        float coreHeat = (1.0 - smoothstep(0.0, expandR * 0.95, dist3));
        float fissure = smoothstep(0.42, 0.76, n) * (1.0 - prog * 0.85);
        float temp = clamp((coreHeat * 1.45 + fissure * 0.85) * (1.15 - prog * 0.95) * u_intensity, 0.0, 1.5);
        vec3 sampleCol = blackbodyFire(temp);
        // Dark charred smoke outer rim
        vec3 smokeCol = mix(vec3(0.08, 0.07, 0.07), vec3(0.22, 0.20, 0.19), y01);
        sampleCol = mix(smokeCol, sampleCol, smoothstep(0.12, 0.45, temp));
        float stepA = 1.0 - exp(-dens * stepLen * 11.0);
        accumCol += (1.0 - accumAlpha) * sampleCol * stepA;
        accumAlpha += (1.0 - accumAlpha) * stepA;
      }
    }

    if (accumAlpha > 0.96) break;
    t += stepLen;
  }

  if (accumAlpha < 0.008) discard;
  outColor = vec4(accumCol, clamp(accumAlpha, 0.0, 0.96));
}`;

// ============================================================================
// 2. GPU-INSTANCED SOFT PARTICLE SHADER (Sparks, Smoke, Shockwave Rings, Shards)
// ============================================================================
export const VFX_PARTICLE_VS = `#version 300 es
layout(location=0) in vec2 a_corner;      // Quad corner [-0.5, +0.5]^2
layout(location=1) in vec4 a_pos_size;    // xyz = world pos, w = size
layout(location=2) in vec4 a_vel_rot;     // xyz = world vel, w = rotation rad
layout(location=3) in vec4 a_color;       // rgba HDR color
layout(location=4) in vec4 a_params;      // x = shape (0..4), y = age01, z = stretch, w = flatOnGround

uniform mat4 u_view;
uniform mat4 u_proj;
uniform vec3 u_cam_right;
uniform vec3 u_cam_up;
uniform vec3 u_cam_pos;

out vec2 v_uv;
out vec4 v_color;
out float v_shape;
out float v_age;

void main() {
  v_uv = a_corner + 0.5;
  v_color = a_color;
  v_shape = a_params.x;
  v_age = a_params.y;

  vec3 center = a_pos_size.xyz;
  float sz = a_pos_size.w;
  float stretch = a_params.z;
  float flatGround = a_params.w;

  vec3 worldPos;
  if (flatGround > 0.5) {
    // Horizontal ground shockwave ring (XZ plane)
    float ca = cos(a_vel_rot.w), sa = sin(a_vel_rot.w);
    vec2 r = vec2(a_corner.x * ca - a_corner.y * sa, a_corner.x * sa + a_corner.y * ca);
    worldPos = center + vec3(r.x * sz, 0.0, r.y * sz);
  } else if (stretch > 0.05 && dot(a_vel_rot.xyz, a_vel_rot.xyz) > 0.01) {
    // Velocity-stretched spark / energy streak aligned to motion vector!
    vec3 vDir = normalize(a_vel_rot.xyz);
    vec3 toCam = normalize(u_cam_pos - center);
    vec3 side = normalize(cross(toCam, vDir) + vec3(1e-4));
    float spd = length(a_vel_rot.xyz);
    float len = sz * (1.0 + clamp(spd * stretch, 0.0, 5.5));
    worldPos = center + side * (a_corner.x * sz * 0.42) + vDir * (a_corner.y * len);
  } else {
    // Camera-facing billboard with rotation
    float ca = cos(a_vel_rot.w), sa = sin(a_vel_rot.w);
    vec2 r = vec2(a_corner.x * ca - a_corner.y * sa, a_corner.x * sa + a_corner.y * ca);
    worldPos = center + u_cam_right * (r.x * sz) + u_cam_up * (r.y * sz);
  }

  gl_Position = u_proj * u_view * vec4(worldPos, 1.0);
}`;

export const VFX_PARTICLE_FS = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;
in float v_shape;
in float v_age;

out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float n2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

void main() {
  vec2 c = v_uv * 2.0 - 1.0;
  float r = length(c);
  int shape = int(v_shape + 0.5);
  float mask = 0.0;
  vec3 col = v_color.rgb;

  if (shape == 0) {
    // Soft HDR glow / ember core
    float core = exp(-r * r * 6.5);
    float halo = exp(-r * r * 2.0) * 0.45;
    mask = clamp(core + halo, 0.0, 1.0) * smoothstep(1.0, 0.72, r);
    col = mix(col, vec3(1.6, 1.45, 1.15), core * 0.55);
  } else if (shape == 1) {
    // Billowing procedural smoke / steam puff
    float puff = n2(v_uv * 4.2 + vec2(v_age * 1.1)) * 0.65 + n2(v_uv * 8.5) * 0.35;
    mask = smoothstep(0.96, 0.25, r + (puff - 0.5) * 0.42);
    mask *= (0.45 + 0.55 * puff);
  } else if (shape == 2) {
    // Razor-crisp velocity spark streak
    float gx = exp(-c.x * c.x * 10.0);
    float gy = exp(-c.y * c.y * 2.4);
    mask = gx * gy;
    col = mix(col, vec3(2.0, 1.85, 1.4), mask * 0.65);
  } else if (shape == 3) {
    // Expanding ground Shockwave Ring / Energy Halo!
    float ring = exp(-pow((r - 0.76) * 8.5, 2.0));
    float inner = exp(-pow((r - 0.52) * 6.0, 2.0)) * 0.35;
    float angular = 0.78 + 0.22 * n2(vec2(atan(c.y, c.x) * 3.0, r * 6.0));
    mask = (ring + inner) * angular * smoothstep(1.0, 0.88, r);
    col = mix(col, vec3(1.8, 1.9, 2.0), ring * 0.55);
  } else {
    // Sharp diamond / Ice & Arcane crystal shard
    float dia = abs(c.x) * 1.35 + abs(c.y) * 0.85;
    mask = smoothstep(0.95, 0.42, dia);
    col = mix(col, vec3(1.6, 1.9, 2.2), smoothstep(0.55, 0.0, dia) * 0.65);
  }

  float a = mask * v_color.a;
  if (a < 0.008) discard;
  outColor = vec4(col, a);
}`;

// ============================================================================
// 3. PROCEDURAL FRACTAL 3D LIGHTNING RIBBON SHADER (AetherFX style!)
// ============================================================================
export const VFX_BOLT_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec2 a_uv; // x = across ribbon (0..1), y = intensity

uniform mat4 u_view;
uniform mat4 u_proj;

out vec2 v_uv;

void main() {
  v_uv = a_uv;
  gl_Position = u_proj * u_view * vec4(a_pos, 1.0);
}`;

export const VFX_BOLT_FS = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform vec3 u_bolt_color;
uniform float u_alpha;

out vec4 outColor;

void main() {
  float d = abs(v_uv.x - 0.5) * 2.0; // 0 = center core, 1 = outer edge
  float core = exp(-d * d * 18.0);
  float glow = exp(-d * d * 2.6) * 0.72;
  vec3 col = mix(u_bolt_color * 1.65, vec3(2.4, 2.5, 2.6), core);
  float a = clamp((core + glow) * u_alpha * v_uv.y, 0.0, 1.0);
  if (a < 0.01) discard;
  outColor = vec4(col, a);
}`;

// ============================================================================
// VFX CATALOG METADATA (Used by [F6] VFX Studio UI & Tests)
// ============================================================================
export const VFX_PRESETS = [
  { id: 'explosion',   label: '💥 Explosão Volumétrica',  desc: 'Fireball raymarched 3D + Onda de Choque + 90 Faíscas c/ quique + Fumo + Luz HDR' },
  { id: 'fire',        label: '🔥 Fogo Volumétrico 3D',   desc: 'Chama Blackbody raymarched 3D + Brasas ascendentes + Fumo + Luz tremeluzente' },
  { id: 'lightning',   label: '⚡ Relâmpago 3D Fractal',  desc: 'Raio procedural ramificado + Shockwave elétrica + Faíscas ciano + Flash' },
  { id: 'force_field', label: '🛡️ Escudo Force Field',    desc: 'Esfera Fresnel hexagonal + Ondas de energia + Partículas orbitais' },
  { id: 'teleport',    label: '🌀 Portal / Teletransporte', desc: 'Anéis arcanos ascendentes + Espiral de energia HDR + Shockwave' },
  { id: 'ice_burst',   label: '❄️ Explosão de Gelo',      desc: 'Onda congelante ciano + Estilhaços de cristal 3D + Névoa volumétrica fria' },
  { id: 'impact',      label: '💢 Impacto de Combate',    desc: 'Shockwave instantânea + Faíscas radiais de alto impacto (auto-ativo no combate!)' },
  { id: 'steam',       label: '💨 Vapor Industrial 3D',   desc: 'Coluna volumétrica raymarched 3D de vapor frio/fumo (ativo nos bueiros Noir!)' },
];

// ============================================================================
// UTILITY: Build Unit Box Geometry & Quad Geometry
// ============================================================================
function buildUnitCubeVerts() {
  const f = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];
  const p = [
    [-0.5, -0.5, -0.5], [ 0.5, -0.5, -0.5], [ 0.5,  0.5, -0.5], [-0.5,  0.5, -0.5],
    [-0.5, -0.5,  0.5], [ 0.5, -0.5,  0.5], [ 0.5,  0.5,  0.5], [-0.5,  0.5,  0.5],
  ];
  return new Float32Array([
    ...f(p[4], p[5], p[6], p[7]), // +Z
    ...f(p[1], p[0], p[3], p[2]), // -Z
    ...f(p[5], p[1], p[2], p[6]), // +X
    ...f(p[0], p[4], p[7], p[3]), // -X
    ...f(p[7], p[6], p[2], p[3]), // +Y
    ...f(p[0], p[1], p[5], p[4]), // -Y
  ]);
}

function makeScaleTranslateMat(px, py, pz, sx, sy, sz) {
  const m = new Float32Array(16);
  m[0] = sx; m[5] = sy; m[10] = sz; m[15] = 1;
  m[12] = px; m[13] = py; m[14] = pz;
  return m;
}

function makeInvScaleTranslateMat(px, py, pz, sx, sy, sz) {
  const ix = 1 / Math.max(1e-4, sx);
  const iy = 1 / Math.max(1e-4, sy);
  const iz = 1 / Math.max(1e-4, sz);
  const m = new Float32Array(16);
  m[0] = ix; m[5] = iy; m[10] = iz; m[15] = 1;
  m[12] = -px * ix; m[13] = -py * iy; m[14] = -pz * iz;
  return m;
}

// ============================================================================
// MAIN VFX ENGINE FACTORY (Headless-safe for Node tests + Full WebGL2 GPU!)
// ============================================================================
export function createVfxEngine(gl = null, linkProgramFn = null) {
  const MAX_PARTICLES = 2048;
  const particles = [];
  const volumes = [];   // Active raymarched 3D volumes (fire, steam, explosion, force_field)
  const bolts = [];     // Active procedural fractal 3D lightning bolts
  const lights = [];    // Active dynamic HDR point lights contributed by VFX!
  const emitters = [];  // Persistent world emitters (e.g., Noir steam vents, burning barrels, arcing lamps)

  const config = {
    globalScale: 1.0,
    globalIntensity: 1.15,
    turbulence: 1.0,
    timeScale: 1.0,
    enabled: true,
  };

  let simTime = 0;

  // GPU resources (initialized only when gl + linkProgramFn are provided)
  let volProg = null, volLoc = null, volVao = null;
  let partProg = null, partLoc = null, partVao = null, partInstBuf = null;
  let boltProg = null, boltLoc = null, boltVao = null, boltVbo = null;
  const partInstData = new Float32Array(MAX_PARTICLES * 16); // 4 vec4s per particle
  const boltScratch = new Float32Array(4096 * 5); // pos(3) + uv(2)

  if (gl && linkProgramFn) {
    // 1. Volumetric Raymarching Program
    volProg = linkProgramFn(gl, VFX_VOL_VS, VFX_VOL_FS);
    volLoc = {
      view:       gl.getUniformLocation(volProg, 'u_view'),
      proj:       gl.getUniformLocation(volProg, 'u_proj'),
      model:      gl.getUniformLocation(volProg, 'u_model'),
      invModel:   gl.getUniformLocation(volProg, 'u_inv_model'),
      camPos:     gl.getUniformLocation(volProg, 'u_cam_pos'),
      time:       gl.getUniformLocation(volProg, 'u_time'),
      mode:       gl.getUniformLocation(volProg, 'u_mode'),
      progress:   gl.getUniformLocation(volProg, 'u_progress'),
      intensity:  gl.getUniformLocation(volProg, 'u_intensity'),
      turbulence: gl.getUniformLocation(volProg, 'u_turbulence'),
      colorA:     gl.getUniformLocation(volProg, 'u_color_a'),
      colorB:     gl.getUniformLocation(volProg, 'u_color_b'),
    };
    volVao = gl.createVertexArray();
    gl.bindVertexArray(volVao);
    const volVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, volVbo);
    gl.bufferData(gl.ARRAY_BUFFER, buildUnitCubeVerts(), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // 2. GPU-Instanced Particle Program
    partProg = linkProgramFn(gl, VFX_PARTICLE_VS, VFX_PARTICLE_FS);
    partLoc = {
      view:     gl.getUniformLocation(partProg, 'u_view'),
      proj:     gl.getUniformLocation(partProg, 'u_proj'),
      camRight: gl.getUniformLocation(partProg, 'u_cam_right'),
      camUp:    gl.getUniformLocation(partProg, 'u_cam_up'),
      camPos:   gl.getUniformLocation(partProg, 'u_cam_pos'),
    };
    partVao = gl.createVertexArray();
    gl.bindVertexArray(partVao);
    const quadVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -0.5, -0.5,  0.5, -0.5,  0.5,  0.5,
      -0.5, -0.5,  0.5,  0.5, -0.5,  0.5,
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    partInstBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, partInstBuf);
    gl.bufferData(gl.ARRAY_BUFFER, partInstData.byteLength, gl.DYNAMIC_DRAW);
    const stride = 16 * 4;
    for (let attr = 1; attr <= 4; attr++) {
      gl.enableVertexAttribArray(attr);
      gl.vertexAttribPointer(attr, 4, gl.FLOAT, false, stride, (attr - 1) * 16);
      gl.vertexAttribDivisor(attr, 1);
    }
    gl.bindVertexArray(null);

    // 3. Fractal 3D Lightning Ribbon Program
    boltProg = linkProgramFn(gl, VFX_BOLT_VS, VFX_BOLT_FS);
    boltLoc = {
      view:      gl.getUniformLocation(boltProg, 'u_view'),
      proj:      gl.getUniformLocation(boltProg, 'u_proj'),
      boltColor: gl.getUniformLocation(boltProg, 'u_bolt_color'),
      alpha:     gl.getUniformLocation(boltProg, 'u_alpha'),
    };
    boltVao = gl.createVertexArray();
    gl.bindVertexArray(boltVao);
    boltVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, boltVbo);
    gl.bufferData(gl.ARRAY_BUFFER, boltScratch.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindVertexArray(null);
  }

  // --------------------------------------------------------------------------
  // Particle Spawner Helper
  // --------------------------------------------------------------------------
  function emitParticle(p) {
    if (particles.length >= MAX_PARTICLES) return;
    particles.push({
      x: p.x, y: p.y, z: p.z,
      vx: p.vx || 0, vy: p.vy || 0, vz: p.vz || 0,
      size0: p.size0 ?? 0.25,
      size1: p.size1 ?? 0.05,
      age: 0,
      life: Math.max(0.05, p.life ?? 0.8),
      rot: p.rot ?? (Math.random() * 6.283),
      rotSpeed: p.rotSpeed ?? 0,
      gravity: p.gravity ?? 0,
      drag: p.drag ?? 0.96,
      bounce: p.bounce ?? 0,
      curl: p.curl ?? 0,
      col0: p.col0 || [1.4, 0.7, 0.2, 1.0],
      col1: p.col1 || [0.3, 0.1, 0.05, 0.0],
      shape: p.shape ?? 0,
      stretch: p.stretch ?? 0,
      flatGround: p.flatGround ? 1 : 0,
      additive: p.additive !== false,
    });
  }

  // --------------------------------------------------------------------------
  // Procedural 3D Fractal Lightning Generator (Midpoint Displacement + Forks!)
  // --------------------------------------------------------------------------
  function buildFractalPolyline(start, end, depth = 4, jitter = 0.65) {
    let pts = [[start[0], start[1], start[2]], [end[0], end[1], end[2]]];
    let curJ = jitter;
    for (let d = 0; d < depth; d++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const mx = (a[0] + b[0]) * 0.5 + (Math.random() - 0.5) * curJ;
        const my = (a[1] + b[1]) * 0.5 + (Math.random() - 0.5) * curJ * 0.55;
        const mz = (a[2] + b[2]) * 0.5 + (Math.random() - 0.5) * curJ;
        next.push([mx, my, mz], b);
      }
      pts = next;
      curJ *= 0.54;
    }
    return pts;
  }

  function spawnLightningBolt(start, end, opts = {}) {
    const sc = (opts.scale ?? 1.0) * config.globalScale;
    const color = opts.color || [0.45, 0.85, 1.8];
    const life = opts.life ?? 0.34;
    const mainPts = buildFractalPolyline(start, end, 4, 0.85 * sc);
    const segments = [{ pts: mainPts, width: 0.11 * sc, intensity: 1.0 }];

    // Spawn 3-5 branching fractal forks from mid-segments!
    const forkCount = opts.forks ?? 4;
    for (let f = 0; f < forkCount; f++) {
      const idx = 2 + Math.floor(Math.random() * Math.max(1, mainPts.length - 5));
      const root = mainPts[idx];
      const forkEnd = [
        root[0] + (Math.random() - 0.5) * 2.2 * sc,
        Math.max(0.05, root[1] - (0.6 + Math.random() * 1.4) * sc),
        root[2] + (Math.random() - 0.5) * 2.2 * sc,
      ];
      segments.push({
        pts: buildFractalPolyline(root, forkEnd, 3, 0.38 * sc),
        width: 0.055 * sc,
        intensity: 0.72,
      });
    }

    bolts.push({ segments, color, age: 0, life, reseedTimer: 0, start, end, sc, forks: forkCount });
    lights.push({
      pos: [end[0], end[1] + 0.8, end[2]],
      radius: 16.0 * sc,
      color: [color[0] * 0.7, color[1] * 0.9, 1.0],
      intensity: 5.2 * config.globalIntensity,
      age: 0,
      life: life * 1.2,
    });
  }

  // --------------------------------------------------------------------------
  // AAA VFX PRESET SPAWNER: spawnVfx(type, pos, opts)
  // --------------------------------------------------------------------------
  function spawnVfx(type, pos, opts = {}) {
    const px = pos[0], py = pos[1], pz = pos[2];
    const sc = (opts.scale ?? 1.0) * config.globalScale;
    const inten = (opts.intensity ?? 1.0) * config.globalIntensity;

    if (type === 'explosion') {
      // 1. Raymarched 3D Volumetric Fireball -> Smoke Cloud
      volumes.push({
        mode: 2,
        pos: [px, py + 1.45 * sc, pz],
        size: [3.6 * sc, 3.8 * sc, 3.6 * sc],
        age: 0,
        life: 2.35,
        intensity: 1.45 * inten,
        turbulence: 1.25 * config.turbulence,
        colorA: [1.5, 0.75, 0.25],
        colorB: [0.14, 0.13, 0.13],
        persistent: false,
      });
      // 2. Ground Shockwave Ring
      emitParticle({
        x: px, y: py + 0.08, z: pz,
        size0: 0.5 * sc, size1: 6.2 * sc, life: 0.55,
        col0: [1.9, 1.15, 0.45, 0.95], col1: [1.0, 0.35, 0.08, 0.0],
        shape: 3, flatGround: true, additive: true,
      });
      // 3. 85 Velocity-Stretched Glowing Sparks with Gravity & Ground Bounce!
      for (let i = 0; i < 85; i++) {
        const th = Math.random() * 6.283;
        const elev = 0.22 + Math.random() * 1.15;
        const spd = (3.5 + Math.random() * 8.5) * sc;
        emitParticle({
          x: px + (Math.random() - 0.5) * 0.4,
          y: py + 0.35 + Math.random() * 0.6,
          z: pz + (Math.random() - 0.5) * 0.4,
          vx: Math.cos(th) * Math.cos(elev) * spd,
          vy: Math.sin(elev) * spd * 1.15,
          vz: Math.sin(th) * Math.cos(elev) * spd,
          size0: (0.14 + Math.random() * 0.14) * sc,
          size1: 0.02 * sc,
          life: 0.65 + Math.random() * 0.95,
          gravity: 11.5,
          drag: 0.985,
          bounce: 0.42,
          col0: [2.2, 1.35, 0.45, 1.0],
          col1: [1.2, 0.22, 0.02, 0.0],
          shape: 2,
          stretch: 0.22,
          additive: true,
        });
      }
      // 4. 26 Billowing Dark Smoke Sub-Emitter Puffs
      for (let i = 0; i < 26; i++) {
        const th = Math.random() * 6.283;
        const spd = (0.8 + Math.random() * 2.4) * sc;
        emitParticle({
          x: px + (Math.random() - 0.5) * 0.9 * sc,
          y: py + 0.5 + Math.random() * 1.1 * sc,
          z: pz + (Math.random() - 0.5) * 0.9 * sc,
          vx: Math.cos(th) * spd,
          vy: (1.2 + Math.random() * 2.2) * sc,
          vz: Math.sin(th) * spd,
          size0: 0.9 * sc,
          size1: 3.1 * sc,
          life: 1.5 + Math.random() * 1.2,
          gravity: -0.35,
          drag: 0.96,
          curl: 0.9,
          rotSpeed: (Math.random() - 0.5) * 1.4,
          col0: [0.22, 0.19, 0.18, 0.58],
          col1: [0.09, 0.10, 0.11, 0.0],
          shape: 1,
          additive: false,
        });
      }
      // 5. Dynamic HDR Explosion Flash Light!
      lights.push({
        pos: [px, py + 1.4 * sc, pz],
        radius: 19.0 * sc,
        color: [1.0, 0.58, 0.18],
        intensity: 6.5 * inten,
        age: 0,
        life: 1.35,
      });
      return { type, active: true };
    }

    if (type === 'fire') {
      const persistent = opts.persistent !== false;
      const vol = {
        mode: 0,
        pos: [px, py + 0.85 * sc, pz],
        size: [1.35 * sc, 1.85 * sc, 1.35 * sc],
        age: 0,
        life: persistent ? 99999 : (opts.life ?? 6.0),
        intensity: 1.28 * inten,
        turbulence: 1.05 * config.turbulence,
        colorA: opts.colorA || [1.3, 0.55, 0.12],
        colorB: opts.colorB || [0.12, 0.10, 0.10],
        persistent,
      };
      volumes.push(vol);
      const em = {
        kind: 'fire',
        pos: [px, py, pz],
        sc,
        inten,
        vol,
        timer: 0,
        life: vol.life,
        age: 0,
        persistent,
      };
      emitters.push(em);
      return em;
    }

    if (type === 'steam') {
      const persistent = opts.persistent !== false;
      const vol = {
        mode: 1,
        pos: [px, py + 1.55 * sc, pz],
        size: [1.65 * sc, 3.15 * sc, 1.65 * sc],
        age: 0,
        life: persistent ? 99999 : (opts.life ?? 8.0),
        intensity: 0.72 * inten,
        turbulence: 0.92 * config.turbulence,
        colorA: opts.colorA || [0.64, 0.74, 0.82],
        colorB: opts.colorB || [0.16, 0.22, 0.28],
        persistent,
      };
      volumes.push(vol);
      const em = {
        kind: 'steam',
        pos: [px, py, pz],
        sc,
        inten,
        vol,
        timer: 0,
        life: vol.life,
        age: 0,
        persistent,
      };
      emitters.push(em);
      return em;
    }

    if (type === 'lightning') {
      const start = opts.start || [px + (Math.random() - 0.5) * 1.6, py + 7.5 * sc, pz + (Math.random() - 0.5) * 1.6];
      const end = [px, py + 0.06, pz];
      spawnLightningBolt(start, end, { scale: sc, life: 0.42, forks: 5, color: [0.42, 0.88, 1.9] });
      // Electric ground shockwave
      emitParticle({
        x: px, y: py + 0.08, z: pz,
        size0: 0.3 * sc, size1: 3.6 * sc, life: 0.38,
        col0: [0.75, 1.55, 2.2, 0.95], col1: [0.2, 0.6, 1.4, 0.0],
        shape: 3, flatGround: true, additive: true,
      });
      // 42 Electric sparks bouncing off wet cobblestones!
      for (let i = 0; i < 42; i++) {
        const th = Math.random() * 6.283;
        const spd = (2.4 + Math.random() * 6.5) * sc;
        emitParticle({
          x: px, y: py + 0.15, z: pz,
          vx: Math.cos(th) * spd, vy: (2.2 + Math.random() * 4.8) * sc, vz: Math.sin(th) * spd,
          size0: 0.12 * sc, size1: 0.02 * sc,
          life: 0.35 + Math.random() * 0.45,
          gravity: 12.0, bounce: 0.5,
          col0: [1.1, 1.85, 2.5, 1.0], col1: [0.15, 0.45, 1.4, 0.0],
          shape: 2, stretch: 0.28, additive: true,
        });
      }
      return { type, active: true };
    }

    if (type === 'force_field') {
      const life = opts.life ?? 3.6;
      volumes.push({
        mode: 3,
        pos: [px, py + 0.95 * sc, pz],
        size: [2.45 * sc, 2.45 * sc, 2.45 * sc],
        age: 0,
        life,
        intensity: 1.25 * inten,
        turbulence: 1.0 * config.turbulence,
        colorA: opts.colorA || [0.12, 0.78, 1.55],
        colorB: opts.colorB || [0.65, 1.45, 2.10],
        persistent: false,
      });
      emitParticle({
        x: px, y: py + 0.06, z: pz,
        size0: 0.5 * sc, size1: 2.8 * sc, life: 0.45,
        col0: [0.35, 1.25, 2.0, 0.85], col1: [0.1, 0.4, 1.2, 0.0],
        shape: 3, flatGround: true, additive: true,
      });
      lights.push({
        pos: [px, py + 1.0 * sc, pz],
        radius: 10.0 * sc,
        color: [0.22, 0.78, 1.0],
        intensity: 2.8 * inten,
        age: 0,
        life,
      });
      return { type, active: true };
    }

    if (type === 'teleport') {
      // Rising energy vortex rings + arcane spiral particles!
      for (let r = 0; r < 4; r++) {
        emitParticle({
          x: px, y: py + 0.1 + r * 0.45 * sc, z: pz,
          vy: (1.2 + r * 0.25) * sc,
          size0: (1.8 - r * 0.2) * sc, size1: (0.4 + r * 0.15) * sc,
          life: 0.95 + r * 0.12,
          col0: [0.95, 0.42, 2.1, 0.92], col1: [0.25, 0.95, 2.0, 0.0],
          shape: 3, flatGround: true, additive: true,
        });
      }
      for (let i = 0; i < 64; i++) {
        const th = (i / 64) * 6.283 * 3.0;
        const rad = (0.35 + Math.random() * 0.65) * sc;
        emitParticle({
          x: px + Math.cos(th) * rad,
          y: py + Math.random() * 0.4,
          z: pz + Math.sin(th) * rad,
          vx: -Math.sin(th) * 2.2 * sc,
          vy: (1.8 + Math.random() * 3.2) * sc,
          vz:  Math.cos(th) * 2.2 * sc,
          size0: 0.14 * sc, size1: 0.02 * sc,
          life: 0.75 + Math.random() * 0.65,
          curl: 1.4,
          col0: [1.35, 0.55, 2.3, 1.0], col1: [0.2, 1.4, 2.1, 0.0],
          shape: 0, additive: true,
        });
      }
      lights.push({
        pos: [px, py + 1.2 * sc, pz],
        radius: 13.0 * sc,
        color: [0.72, 0.35, 1.0],
        intensity: 4.2 * inten,
        age: 0,
        life: 1.15,
      });
      return { type, active: true };
    }

    if (type === 'ice_burst') {
      // Cold volumetric mist cloud + icy shockwave + 55 sharp crystal shards!
      volumes.push({
        mode: 1,
        pos: [px, py + 0.95 * sc, pz],
        size: [2.8 * sc, 2.1 * sc, 2.8 * sc],
        age: 0,
        life: 1.85,
        intensity: 1.15 * inten,
        turbulence: 1.1 * config.turbulence,
        colorA: [0.68, 0.94, 1.25],
        colorB: [0.18, 0.45, 0.78],
        persistent: false,
      });
      emitParticle({
        x: px, y: py + 0.07, z: pz,
        size0: 0.4 * sc, size1: 4.6 * sc, life: 0.48,
        col0: [0.75, 1.65, 2.2, 0.95], col1: [0.22, 0.75, 1.4, 0.0],
        shape: 3, flatGround: true, additive: true,
      });
      for (let i = 0; i < 55; i++) {
        const th = Math.random() * 6.283;
        const spd = (2.2 + Math.random() * 6.0) * sc;
        emitParticle({
          x: px, y: py + 0.35, z: pz,
          vx: Math.cos(th) * spd, vy: (2.4 + Math.random() * 4.2) * sc, vz: Math.sin(th) * spd,
          size0: (0.16 + Math.random() * 0.14) * sc, size1: 0.03 * sc,
          life: 0.65 + Math.random() * 0.65,
          gravity: 9.8, bounce: 0.35, rotSpeed: (Math.random() - 0.5) * 8.0,
          col0: [0.95, 1.75, 2.35, 1.0], col1: [0.3, 0.8, 1.5, 0.0],
          shape: 4, additive: true,
        });
      }
      lights.push({
        pos: [px, py + 0.8 * sc, pz],
        radius: 12.0 * sc,
        color: [0.45, 0.88, 1.0],
        intensity: 3.6 * inten,
        age: 0,
        life: 0.95,
      });
      return { type, active: true };
    }

    if (type === 'impact') {
      // Crisp Action-Game Combat Impact (GODOT-VFX-LIBRARY style!)
      const col = opts.color || [1.9, 1.35, 0.45];
      emitParticle({
        x: px, y: py, z: pz,
        size0: 0.18 * sc, size1: 1.45 * sc, life: 0.24,
        col0: [col[0], col[1], col[2], 0.95], col1: [col[0] * 0.6, col[1] * 0.4, 0.1, 0.0],
        shape: 3, flatGround: false, additive: true,
      });
      for (let i = 0; i < 24; i++) {
        const th = Math.random() * 6.283;
        const el = (Math.random() - 0.3) * 1.4;
        const spd = (2.8 + Math.random() * 5.2) * sc;
        emitParticle({
          x: px, y: py, z: pz,
          vx: Math.cos(th) * Math.cos(el) * spd,
          vy: Math.sin(el) * spd + 1.2,
          vz: Math.sin(th) * Math.cos(el) * spd,
          size0: 0.11 * sc, size1: 0.02 * sc,
          life: 0.22 + Math.random() * 0.24,
          gravity: 8.5, bounce: 0.3,
          col0: [col[0] * 1.1, col[1] * 1.1, col[2] * 1.1, 1.0],
          col1: [col[0] * 0.5, 0.15, 0.05, 0.0],
          shape: 2, stretch: 0.24, additive: true,
        });
      }
      lights.push({
        pos: [px, py, pz],
        radius: 7.5 * sc,
        color: [Math.min(1, col[0] * 0.65), Math.min(1, col[1] * 0.65), Math.min(1, col[2] * 0.65)],
        intensity: 3.4 * inten,
        age: 0,
        life: 0.22,
      });
      return { type, active: true };
    }

    return null;
  }

  // Clear persistent emitters & active VFX when switching levels
  function clearAll() {
    particles.length = 0;
    volumes.length = 0;
    bolts.length = 0;
    lights.length = 0;
    emitters.length = 0;
  }

  // --------------------------------------------------------------------------
  // STEP SIMULATION (Physics, Turbulence, Ground Bounce, Sub-Emitters, Lights)
  // --------------------------------------------------------------------------
  function step(dt) {
    if (!config.enabled) return;
    const safeDt = Math.min(0.05, Math.max(0.001, dt || (1 / 60))) * config.timeScale;
    simTime += safeDt;

    // 1. Update persistent emitters (fire embers/smoke, steam wisps, flickering lights)
    for (let i = emitters.length - 1; i >= 0; i--) {
      const em = emitters[i];
      em.age += safeDt;
      if (!em.persistent && em.age >= em.life) {
        emitters.splice(i, 1);
        continue;
      }
      em.timer += safeDt;
      if (em.kind === 'fire' && em.timer >= 0.065) {
        em.timer = 0;
        // Rising hot ember spark
        emitParticle({
          x: em.pos[0] + (Math.random() - 0.5) * 0.36 * em.sc,
          y: em.pos[1] + 0.18 * em.sc,
          z: em.pos[2] + (Math.random() - 0.5) * 0.36 * em.sc,
          vx: (Math.random() - 0.5) * 0.7 * em.sc,
          vy: (1.4 + Math.random() * 1.6) * em.sc,
          vz: (Math.random() - 0.5) * 0.7 * em.sc,
          size0: 0.08 * em.sc, size1: 0.015 * em.sc,
          life: 0.75 + Math.random() * 0.75,
          curl: 1.2 * config.turbulence,
          col0: [2.2, 1.2, 0.35, 1.0], col1: [1.1, 0.25, 0.02, 0.0],
          shape: 0, additive: true,
        });
        // Subtle dark smoke wisp above fire
        if (Math.random() < 0.35) {
          emitParticle({
            x: em.pos[0] + (Math.random() - 0.5) * 0.25 * em.sc,
            y: em.pos[1] + 1.1 * em.sc,
            z: em.pos[2] + (Math.random() - 0.5) * 0.25 * em.sc,
            vx: (Math.random() - 0.5) * 0.3, vy: 0.9 * em.sc, vz: (Math.random() - 0.5) * 0.3,
            size0: 0.45 * em.sc, size1: 1.45 * em.sc,
            life: 1.6, curl: 0.65, rotSpeed: 0.6,
            col0: [0.16, 0.15, 0.15, 0.32], col1: [0.08, 0.09, 0.10, 0.0],
            shape: 1, additive: false,
          });
        }
      } else if (em.kind === 'steam' && em.timer >= 0.28) {
        em.timer = 0;
        // Soft rising mist wisp complementing the raymarched steam volume
        emitParticle({
          x: em.pos[0] + (Math.random() - 0.5) * 0.35 * em.sc,
          y: em.pos[1] + 0.12,
          z: em.pos[2] + (Math.random() - 0.5) * 0.35 * em.sc,
          vx: (Math.random() - 0.5) * 0.22,
          vy: (0.65 + Math.random() * 0.45) * em.sc,
          vz: (Math.random() - 0.5) * 0.22,
          size0: 0.55 * em.sc, size1: 1.65 * em.sc,
          life: 2.2, curl: 0.45, rotSpeed: (Math.random() - 0.5) * 0.5,
          col0: [0.58, 0.68, 0.76, 0.16], col1: [0.22, 0.30, 0.38, 0.0],
          shape: 1, additive: false,
        });
      }
    }

    // 2. Step Raymarched 3D Volumes
    for (let i = volumes.length - 1; i >= 0; i--) {
      const v = volumes[i];
      v.age += safeDt;
      if (!v.persistent && v.age >= v.life) volumes.splice(i, 1);
    }

    // 3. Step Fractal 3D Lightning Bolts (re-crackle every ~0.07s for authentic electricity!)
    for (let i = bolts.length - 1; i >= 0; i--) {
      const b = bolts[i];
      b.age += safeDt;
      if (b.age >= b.life) {
        bolts.splice(i, 1);
        continue;
      }
      b.reseedTimer += safeDt;
      if (b.reseedTimer >= 0.075) {
        b.reseedTimer = 0;
        b.segments[0].pts = buildFractalPolyline(b.start, b.end, 4, 0.85 * b.sc);
      }
    }

    // 4. Step GPU Particles (Physics + Curl Turbulence + Ground Collision Bounce)
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += safeDt;
      if (p.age >= p.life) {
        particles[i] = particles[particles.length - 1];
        particles.pop();
        continue;
      }
      if (p.curl > 0.01) {
        const t = simTime * 2.1 + p.y * 1.7;
        p.vx += Math.sin(t + p.z * 2.3) * p.curl * safeDt * 2.2;
        p.vz += Math.cos(t + p.x * 2.3) * p.curl * safeDt * 2.2;
      }
      p.vy -= p.gravity * safeDt;
      const damp = Math.pow(p.drag, safeDt * 60);
      p.vx *= damp;
      p.vy *= damp;
      p.vz *= damp;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.rot += p.rotSpeed * safeDt;

      // Ground bounce for sparks & ice shards!
      if (p.bounce > 0 && p.y < 0.03 && p.vy < 0) {
        p.y = 0.03;
        p.vy = -p.vy * p.bounce;
        p.vx *= 0.72;
        p.vz *= 0.72;
      }
    }

    // 5. Step Dynamic VFX Lights
    for (let i = lights.length - 1; i >= 0; i--) {
      lights[i].age += safeDt;
      if (lights[i].age >= lights[i].life) lights.splice(i, 1);
    }
  }

  // Collect active dynamic HDR lights (both transient flashes & persistent burning fires!)
  function getActiveLights(px, pz) {
    const out = [];
    for (let i = 0; i < lights.length; i++) {
      const l = lights[i];
      const u = l.age / Math.max(0.01, l.life);
      const fade = (1.0 - u) * (1.0 - u);
      if (fade > 0.02) {
        out.push({
          name: 'vfx_flash',
          pos: l.pos,
          radius: l.radius,
          color: l.color,
          intensity: l.intensity * fade,
        });
      }
    }
    for (let i = 0; i < emitters.length; i++) {
      const em = emitters[i];
      if (em.kind === 'fire') {
        const flick = 0.82 + 0.18 * Math.sin(simTime * 19.3 + i * 3.7) * Math.sin(simTime * 31.7);
        out.push({
          name: 'vfx_fire',
          pos: [em.pos[0], em.pos[1] + 0.9 * em.sc, em.pos[2]],
          radius: 13.5 * em.sc,
          color: [1.0, 0.48, 0.14],
          intensity: 3.4 * em.inten * flick,
        });
      }
    }
    out.sort((a, b) => {
      const da = (a.pos[0] - px) ** 2 + (a.pos[2] - pz) ** 2;
      const db = (b.pos[0] - px) ** 2 + (b.pos[2] - pz) ** 2;
      return da - db;
    });
    return out;
  }

  // --------------------------------------------------------------------------
  // WEBGL2 RENDER PASS (Volumetric Raymarching + Instanced Particles + Bolts)
  // --------------------------------------------------------------------------
  function render(viewMat, projMat, camPos) {
    if (!gl || !config.enabled) return;
    if (volumes.length === 0 && particles.length === 0 && bolts.length === 0) return;

    // Extract camera Right & Up from column-major view matrix
    const camRight = [viewMat[0], viewMat[4], viewMat[8]];
    const camUp    = [viewMat[1], viewMat[5], viewMat[9]];

    gl.enable(gl.BLEND);
    gl.depthMask(false);

    // --- PASS A: RAYMARCHED 3D VOLUMES (Back-face culled FRONT so camera can fly INSIDE volumes!) ---
    if (volumes.length > 0 && volProg) {
      // Sort back-to-front by distance from camera
      const sorted = volumes.slice().sort((a, b) => {
        const da = (a.pos[0] - camPos[0]) ** 2 + (a.pos[1] - camPos[1]) ** 2 + (a.pos[2] - camPos[2]) ** 2;
        const db = (b.pos[0] - camPos[0]) ** 2 + (b.pos[1] - camPos[1]) ** 2 + (b.pos[2] - camPos[2]) ** 2;
        return db - da;
      });
      gl.useProgram(volProg);
      gl.uniformMatrix4fv(volLoc.view, false, viewMat);
      gl.uniformMatrix4fv(volLoc.proj, false, projMat);
      gl.uniform3fv(volLoc.camPos, camPos);
      gl.uniform1f(volLoc.time, simTime);
      gl.bindVertexArray(volVao);
      gl.cullFace(gl.FRONT); // Render back faces of bounding box so ray always enters from cam even when inside!

      for (let i = 0; i < sorted.length; i++) {
        const v = sorted[i];
        const isAdd = (v.mode === 0 || v.mode === 3);
        gl.blendFunc(gl.SRC_ALPHA, isAdd ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        const m = makeScaleTranslateMat(v.pos[0], v.pos[1], v.pos[2], v.size[0], v.size[1], v.size[2]);
        const im = makeInvScaleTranslateMat(v.pos[0], v.pos[1], v.pos[2], v.size[0], v.size[1], v.size[2]);
        gl.uniformMatrix4fv(volLoc.model, false, m);
        gl.uniformMatrix4fv(volLoc.invModel, false, im);
        gl.uniform1i(volLoc.mode, v.mode);
        gl.uniform1f(volLoc.progress, v.persistent ? 0.5 : Math.min(1, v.age / Math.max(0.01, v.life)));
        gl.uniform1f(volLoc.intensity, v.intensity);
        gl.uniform1f(volLoc.turbulence, v.turbulence);
        gl.uniform3fv(volLoc.colorA, v.colorA);
        gl.uniform3fv(volLoc.colorB, v.colorB);
        gl.drawArrays(gl.TRIANGLES, 0, 36);
      }
      gl.cullFace(gl.BACK);
      gl.bindVertexArray(null);
    }

    // --- PASS B: GPU-INSTANCED PARTICLES (Alpha-blended smoke first, then Additive HDR sparks/rings!) ---
    if (particles.length > 0 && partProg) {
      gl.useProgram(partProg);
      gl.uniformMatrix4fv(partLoc.view, false, viewMat);
      gl.uniformMatrix4fv(partLoc.proj, false, projMat);
      gl.uniform3fv(partLoc.camRight, camRight);
      gl.uniform3fv(partLoc.camUp, camUp);
      gl.uniform3fv(partLoc.camPos, camPos);
      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(partVao);

      for (const passAdd of [false, true]) {
        let count = 0;
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          if (p.additive !== passAdd) continue;
          const u = Math.min(1, p.age / Math.max(0.01, p.life));
          const sz = p.size0 + (p.size1 - p.size0) * u;
          const o = count * 16;
          partInstData[o + 0] = p.x;
          partInstData[o + 1] = p.y;
          partInstData[o + 2] = p.z;
          partInstData[o + 3] = sz;
          partInstData[o + 4] = p.vx;
          partInstData[o + 5] = p.vy;
          partInstData[o + 6] = p.vz;
          partInstData[o + 7] = p.rot;
          partInstData[o + 8]  = p.col0[0] + (p.col1[0] - p.col0[0]) * u;
          partInstData[o + 9]  = p.col0[1] + (p.col1[1] - p.col0[1]) * u;
          partInstData[o + 10] = p.col0[2] + (p.col1[2] - p.col0[2]) * u;
          partInstData[o + 11] = p.col0[3] + (p.col1[3] - p.col0[3]) * u;
          partInstData[o + 12] = p.shape;
          partInstData[o + 13] = u;
          partInstData[o + 14] = p.stretch;
          partInstData[o + 15] = p.flatGround;
          count++;
        }
        if (count === 0) continue;
        gl.blendFunc(gl.SRC_ALPHA, passAdd ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, partInstBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, partInstData.subarray(0, count * 16));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
      }
      gl.enable(gl.CULL_FACE);
      gl.bindVertexArray(null);
    }

    // --- PASS C: PROCEDURAL FRACTAL 3D LIGHTNING RIBBONS ---
    if (bolts.length > 0 && boltProg) {
      gl.useProgram(boltProg);
      gl.uniformMatrix4fv(boltLoc.view, false, viewMat);
      gl.uniformMatrix4fv(boltLoc.proj, false, projMat);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(boltVao);

      for (let bi = 0; bi < bolts.length; bi++) {
        const b = bolts[bi];
        const fade = 1.0 - (b.age / Math.max(0.01, b.life));
        const flicker = 0.72 + 0.28 * Math.sin(simTime * 95.0 + bi * 5.0);
        gl.uniform3fv(boltLoc.boltColor, b.color);
        gl.uniform1f(boltLoc.alpha, fade * flicker);

        let vCount = 0;
        for (const seg of b.segments) {
          const pts = seg.pts;
          const w = seg.width;
          const inten = seg.intensity;
          for (let i = 0; i < pts.length - 1; i++) {
            if (vCount + 6 >= 4096) break;
            const a = pts[i], c = pts[i + 1];
            const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2];
            const mx = (a[0] + c[0]) * 0.5, my = (a[1] + c[1]) * 0.5, mz = (a[2] + c[2]) * 0.5;
            const cx = camPos[0] - mx, cy = camPos[1] - my, cz = camPos[2] - mz;
            // Ribbon perpendicular vector = normalize(cross(segDir, toCam))
            let sx = dy * cz - dz * cy;
            let sy = dz * cx - dx * cz;
            let sz = dx * cy - dy * cx;
            const sl = Math.hypot(sx, sy, sz) || 1;
            sx = (sx / sl) * w; sy = (sy / sl) * w; sz = (sz / sl) * w;

            const pushV = (x, y, z, u, v) => {
              const o = vCount * 5;
              boltScratch[o] = x; boltScratch[o + 1] = y; boltScratch[o + 2] = z;
              boltScratch[o + 3] = u; boltScratch[o + 4] = v;
              vCount++;
            };
            pushV(a[0] - sx, a[1] - sy, a[2] - sz, 0, inten);
            pushV(a[0] + sx, a[1] + sy, a[2] + sz, 1, inten);
            pushV(c[0] + sx, c[1] + sy, c[2] + sz, 1, inten);
            pushV(a[0] - sx, a[1] - sy, a[2] - sz, 0, inten);
            pushV(c[0] + sx, c[1] + sy, c[2] + sz, 1, inten);
            pushV(c[0] - sx, c[1] - sy, c[2] - sz, 0, inten);
          }
        }
        if (vCount > 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, boltVbo);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, boltScratch.subarray(0, vCount * 5));
          gl.drawArrays(gl.TRIANGLES, 0, vCount);
        }
      }
      gl.enable(gl.CULL_FACE);
      gl.bindVertexArray(null);
    }

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function getStats() {
    return {
      volumes: volumes.length,
      particles: particles.length,
      bolts: bolts.length,
      emitters: emitters.length,
      lights: lights.length + emitters.filter((e) => e.kind === 'fire').length,
    };
  }

  return {
    config,
    spawnVfx,
    spawnLightningBolt,
    step,
    render,
    getActiveLights,
    clearAll,
    getStats,
  };
}
