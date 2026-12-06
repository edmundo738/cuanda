// Cúanda Engine Viewer — WebGL2 Shaders (Tunable Anime-Realistic Stylized PBR + Makoto Shinkai Sky Dome + PCF Shadows)

export const SHADOW_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
uniform mat4 u_light_vp;
uniform mat4 u_model;
void main() { gl_Position = u_light_vp * u_model * vec4(a_pos, 1.0); }`;

export const INSTANCED_SHADOW_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=5) in vec4 a_inst_m0;
layout(location=6) in vec4 a_inst_m1;
layout(location=7) in vec4 a_inst_m2;
layout(location=8) in vec4 a_inst_m3;
uniform mat4 u_light_vp;
void main() {
  mat4 model = mat4(a_inst_m0, a_inst_m1, a_inst_m2, a_inst_m3);
  gl_Position = u_light_vp * model * vec4(a_pos, 1.0);
}`;

export const SKIN_SHADOW_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=3) in vec4 a_joints;
layout(location=4) in vec4 a_weights;
uniform mat4 u_light_vp;
uniform mat4 u_model;
uniform mat4 u_bones[19];
void main() {
  mat4 sm = a_weights.x * u_bones[int(a_joints.x + 0.5)]
          + a_weights.y * u_bones[int(a_joints.y + 0.5)]
          + a_weights.z * u_bones[int(a_joints.z + 0.5)]
          + a_weights.w * u_bones[int(a_joints.w + 0.5)];
  gl_Position = u_light_vp * u_model * (sm * vec4(a_pos, 1.0));
}`;

export const SHADOW_FS = `#version 300 es
precision mediump float;
void main() {}`;

// ============================================================================
// ANIME-REALISTIC PROCEDURAL SKY DOME (Fullscreen Triangle — Clouds + Sun + Stars)
// ============================================================================
export const SKY_VS = `#version 300 es
out vec2 v_ndc;
void main() {
  vec2 pos[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  v_ndc = pos[gl_VertexID];
  gl_Position = vec4(v_ndc, 0.9999, 1.0);
}`;

export const SKY_FS = `#version 300 es
precision highp float;
in vec2 v_ndc;
uniform mat4 u_inv_vp;
uniform vec3 u_cam_pos;
uniform vec3 u_sun_dir;
uniform vec3 u_sky_zenith;
uniform vec3 u_sky_horizon;
uniform vec3 u_sun_col;
uniform float u_time;
uniform float u_night_factor;
uniform float u_sky_brightness;
uniform float u_noir_mode;
out vec4 outColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0, a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = rot * p * 2.04 + vec2(7.3, 3.1);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec4 nearP = u_inv_vp * vec4(v_ndc, -1.0, 1.0);
  vec4 farP  = u_inv_vp * vec4(v_ndc,  1.0, 1.0);
  vec3 rd = normalize(farP.xyz / farP.w - nearP.xyz / nearP.w);
  vec3 sunDir = normalize(u_sun_dir);
  float skyGain = (u_sky_brightness > 0.05) ? u_sky_brightness : 0.86;

  float h = clamp(rd.y, 0.0, 1.0);
  // Deep, rich Makoto Shinkai / Ghibli blue sky gradient (balanced — NEVER washed white!)
  vec3 midSky = mix(u_sky_horizon, u_sky_zenith, 0.52);
  vec3 sky = mix(u_sky_horizon, midSky, smoothstep(0.0, 0.22, h));
  sky = mix(sky, u_sky_zenith, smoothstep(0.18, 0.78, h));

  // Controlled warm atmospheric sun glow (gentle Mie halo, no whiteout)
  float sunCos = max(dot(rd, sunDir), 0.0);
  float horizonBand = exp(-abs(rd.y) * 6.0);
  sky += u_sun_col * (pow(sunCos, 7.0) * 0.18 + pow(sunCos, 32.0) * 0.24) * (1.0 - u_night_factor * 0.75);
  sky += mix(vec3(0.95, 0.78, 0.56), vec3(0.75, 0.50, 0.75), u_night_factor) * horizonBand * 0.09;

  // Crisp glowing sun disc + soft halo
  float sunDisc = smoothstep(0.9980, 0.9993, dot(rd, sunDir));
  float sunHalo = pow(sunCos, 110.0) * 0.45;
  sky += (u_sun_col * sunHalo + vec3(1.05, 0.98, 0.86) * sunDisc * 1.15) * (1.0 - u_night_factor * 0.85);

  // Stylized painted anime cumulus clouds (crisp warm cream tops + rich periwinkle shadows!)
  if (rd.y > 0.02) {
    vec2 cloudUV = rd.xz / (rd.y + 0.15) * 1.48 + vec2(u_time * 0.010, u_time * 0.004);
    float n1 = fbm(cloudUV);
    float n2 = fbm(cloudUV * 2.15 + vec2(3.4, -2.1) - sunDir.xz * 0.18);
    float cloudMask = smoothstep(0.49, 0.71, n1 * 0.72 + n2 * 0.34) * smoothstep(0.02, 0.19, rd.y);
    float litSample = fbm(cloudUV + sunDir.xz * 0.09);
    float cloudLit = clamp((n1 - litSample) * 4.5 + 0.55 + sunCos * 0.20, 0.0, 1.0);
    vec3 cloudShadow = mix(vec3(0.42, 0.54, 0.76), vec3(0.14, 0.18, 0.32), u_night_factor);
    vec3 cloudLight  = mix(vec3(0.92, 0.90, 0.86), vec3(0.38, 0.44, 0.60), u_night_factor);
    cloudLight += u_sun_col * pow(sunCos, 9.0) * 0.22 * (1.0 - u_night_factor);
    vec3 cloudCol = mix(cloudShadow, cloudLight, smoothstep(0.24, 0.84, cloudLit));
    sky = mix(sky, cloudCol, cloudMask * 0.82);
  }

  // Twinkling anime stars at night
  if (u_night_factor > 0.15 && rd.y > 0.06) {
    vec2 sGrid = floor((rd.xz / (rd.y + 0.35)) * 110.0);
    float st = hash21(sGrid);
    if (st > 0.992) {
      float twinkle = 0.65 + 0.35 * sin(u_time * 3.0 + st * 60.0);
      sky += vec3(0.92, 0.95, 1.0) * twinkle * u_night_factor * smoothstep(0.06, 0.30, rd.y);
    }
  }

  if (rd.y < 0.0) {
    sky = mix(u_sky_horizon, u_sky_horizon * 0.55, clamp(-rd.y * 4.0, 0.0, 1.0));
  }

  // Blade Runner 2049 / Color-Transition Noir Sky Override (only active in Noir Dream level!)
  if (u_noir_mode > 0.01) {
    vec3 noirZen = vec3(0.014, 0.024, 0.034);
    vec3 noirHor = vec3(0.055, 0.072, 0.082);
    vec3 noirSodium = vec3(0.24, 0.12, 0.055);
    vec3 nSky = mix(noirHor, noirZen, smoothstep(0.0, 0.55, clamp(rd.y, 0.0, 1.0)));
    // Subtle heavy industrial cloud ceiling drifting slowly in cold fog
    if (rd.y > 0.01) {
      vec2 nUv = rd.xz / (rd.y + 0.25) * 1.15 + vec2(u_time * 0.009, -u_time * 0.005);
      float nCloud = fbm(nUv * 2.1);
      nSky = mix(nSky, vec3(0.075, 0.095, 0.11), smoothstep(0.42, 0.80, nCloud) * 0.45 * smoothstep(0.01, 0.25, rd.y));
    }
    // Distant sodium smog glow right along the tight urban horizon
    float smogGlow = exp(-abs(rd.y) * 9.0) * (0.45 + 0.55 * clamp(rd.z * -0.5 + 0.5, 0.0, 1.0));
    nSky += noirSodium * smogGlow * 0.42;
    sky = mix(sky * skyGain, nSky, clamp(u_noir_mode, 0.0, 1.0));
  } else {
    sky *= skyGain;
  }
  sky = (sky * (2.51 * sky + 0.03)) / (sky * (2.43 * sky + 0.59) + 0.14);
  sky = pow(clamp(sky, 0.0, 1.0), vec3(1.0 / 2.2));
  outColor = vec4(sky, 1.0);
}`;

export const SKIN_MAIN_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_norm;
layout(location=2) in vec2 a_uv;
layout(location=3) in vec4 a_joints;
layout(location=4) in vec4 a_weights;
uniform mat4 u_vp;
uniform mat4 u_model;
uniform mat4 u_light_vp;
uniform mat4 u_bones[19];
uniform vec3 u_tint;
uniform float u_emissive;
out vec3 v_world_pos;
out vec3 v_world_norm;
out vec2 v_uv;
out vec4 v_light_pos;
out vec3 v_local_pos;
out vec3 v_color_tint;
out float v_emissive;
void main() {
  mat4 sm = a_weights.x * u_bones[int(a_joints.x + 0.5)]
          + a_weights.y * u_bones[int(a_joints.y + 0.5)]
          + a_weights.z * u_bones[int(a_joints.z + 0.5)]
          + a_weights.w * u_bones[int(a_joints.w + 0.5)];
  vec4 sp = sm * vec4(a_pos, 1.0);
  vec3 sn = normalize(mat3(sm) * a_norm);
  vec4 wp = u_model * sp;
  v_world_pos = wp.xyz;
  v_world_norm = normalize(mat3(u_model) * sn);
  v_light_pos = u_light_vp * wp;
  v_uv = a_uv;
  v_local_pos = vec3(0.0, clamp(sp.y / 1.65, 0.0, 1.0), 0.0);
  v_color_tint = u_tint;
  v_emissive = u_emissive;
  gl_Position = u_vp * wp;
}`;

export const MAIN_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_norm;
layout(location=2) in vec2 a_uv;
uniform mat4 u_vp;
uniform mat4 u_model;
uniform mat4 u_light_vp;
uniform vec2 u_uv_scale;
uniform int u_uv_mode; // 0 = aligned box-local metric UV, 1 = native mesh UV, 2 = road centered UV
uniform vec3 u_box_size;
uniform vec3 u_tint;
uniform float u_emissive;
out vec3 v_world_pos;
out vec3 v_world_norm;
out vec2 v_uv;
out vec4 v_light_pos;
out vec3 v_local_pos;
out vec3 v_color_tint;
out float v_emissive;
void main() {
  vec4 wp = u_model * vec4(a_pos, 1.0);
  v_world_pos = wp.xyz;
  v_world_norm = normalize(mat3(u_model) * a_norm);
  v_light_pos = u_light_vp * wp;
  v_local_pos = a_pos;
  v_color_tint = u_tint;
  v_emissive = u_emissive;
  if (u_uv_mode == 1) {
    v_uv = a_uv * u_uv_scale;
  } else if (u_uv_mode == 2) {
    vec3 lp = a_pos * u_box_size;
    v_uv = vec2(lp.x * 0.25, a_pos.z + 0.5);
  } else {
    vec3 an = abs(a_norm);
    vec3 lp = a_pos * u_box_size;
    if (an.y > 0.65) {
      v_uv = vec2(lp.x, lp.z) * u_uv_scale;
    } else if (an.x > 0.65) {
      v_uv = vec2(lp.z, lp.y) * u_uv_scale;
    } else {
      v_uv = vec2(lp.x, lp.y) * u_uv_scale;
    }
  }
  gl_Position = u_vp * wp;
}`;

export const INSTANCED_MAIN_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
layout(location=1) in vec3 a_norm;
layout(location=2) in vec2 a_uv;
layout(location=5) in vec4 a_inst_m0;
layout(location=6) in vec4 a_inst_m1;
layout(location=7) in vec4 a_inst_m2;
layout(location=8) in vec4 a_inst_m3;
layout(location=9) in vec4 a_inst_tint; // rgb = tint, a = emissive
layout(location=10) in vec4 a_inst_uv;  // xy = uvScale, z = uvMode, w = boxHeight
uniform mat4 u_vp;
uniform mat4 u_light_vp;
out vec3 v_world_pos;
out vec3 v_world_norm;
out vec2 v_uv;
out vec4 v_light_pos;
out vec3 v_local_pos;
out vec3 v_color_tint;
out float v_emissive;
void main() {
  mat4 model = mat4(a_inst_m0, a_inst_m1, a_inst_m2, a_inst_m3);
  vec3 boxSize = vec3(length(a_inst_m0.xyz), length(a_inst_m1.xyz), length(a_inst_m2.xyz));
  vec4 wp = model * vec4(a_pos, 1.0);
  v_world_pos = wp.xyz;
  // Remove non-uniform box scale cleanly when transforming normals
  vec3 invScale = 1.0 / max(boxSize, vec3(1e-4));
  mat3 rotMat = mat3(a_inst_m0.xyz * invScale.x, a_inst_m1.xyz * invScale.y, a_inst_m2.xyz * invScale.z);
  v_world_norm = normalize(rotMat * a_norm);
  v_light_pos = u_light_vp * wp;
  v_local_pos = a_pos;
  v_color_tint = a_inst_tint.rgb;
  v_emissive = a_inst_tint.a;
  int uvMode = int(a_inst_uv.z + 0.5);
  if (uvMode == 1) {
    v_uv = a_uv * a_inst_uv.xy;
  } else if (uvMode == 2) {
    vec3 lp = a_pos * boxSize;
    v_uv = vec2(lp.x * 0.25, a_pos.z + 0.5);
  } else {
    vec3 an = abs(a_norm);
    vec3 lp = a_pos * boxSize;
    if (an.y > 0.65) {
      v_uv = vec2(lp.x, lp.z) * a_inst_uv.xy;
    } else if (an.x > 0.65) {
      v_uv = vec2(lp.z, lp.y) * a_inst_uv.xy;
    } else {
      v_uv = vec2(lp.x, lp.y) * a_inst_uv.xy;
    }
  }
  gl_Position = u_vp * wp;
}`;

export const MAIN_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;

in vec3 v_world_pos;
in vec3 v_world_norm;
in vec2 v_uv;
in vec4 v_light_pos;
in vec3 v_local_pos;
in vec3 v_color_tint;
in float v_emissive;

uniform vec3 u_cam_pos;
uniform float u_highlight;
uniform int u_psx_mode;
uniform int u_use_tex;
uniform int u_has_shadow;
uniform int u_shadow_quality; // 2 = 9-tap PCF, 1 = 5-tap rotated PCF, 0 = 1-tap crisp
uniform int u_use_pbr;
uniform float u_roughness_val;
uniform float u_metallic_val;
uniform float u_normal_strength;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_col;
uniform vec3 u_sky_zenith;
uniform vec3 u_sky_horizon;
uniform float u_night_factor;
uniform int u_is_character;
uniform float u_alpha;
uniform int u_is_glass; // 0 = opaque, 1 = transparent architectural tinted blue reflective glass, 2 = reflective brook water

// Depth, Grounding & Scale Enhancement Uniforms (APA v1.0)
uniform float u_ao_strength;
uniform vec2 u_inv_res;
uniform int u_contact_count;
uniform vec4 u_contact_casters[8]; // xyz = caster base world pos, w = shadow radius

// Live Tunable Anime-Realistic Shader Studio Uniforms ([F3] Panel!)
uniform float u_exposure;
uniform float u_sun_intensity;
uniform float u_ambient_intensity;
uniform float u_vibrance;
uniform float u_contrast;
uniform float u_cel_strength;
uniform float u_outline_strength;
uniform float u_rim_strength;
uniform float u_warmth;
uniform float u_fog_strength;
uniform float u_noir_mode;
uniform int u_point_count;
uniform vec4 u_point_pos[8];
uniform vec4 u_point_col[8];

uniform sampler2D u_tex;
uniform sampler2D u_normal_map;
uniform sampler2D u_rough_map;
uniform sampler2DShadow u_shadow_map;

out vec4 outColor;

// Screen-space cotangent frame for tangent-space PBR Normal Mapping on any box, ramp, or GLB mesh!
mat3 calcCotangentFrame(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-6);
  return mat3(T * invmax, B * invmax, N);
}

float bayer2(float x, float y) {
  return mod(2.0 * x + 3.0 * y, 4.0);
}
float bayer4x4(vec2 fragCoord) {
  vec2 p = floor(mod(fragCoord, 4.0));
  float b = 4.0 * bayer2(mod(p.x, 2.0), mod(p.y, 2.0))
          + bayer2(floor(p.x * 0.5), floor(p.y * 0.5));
  return (b + 0.5) / 16.0 - 0.5;
}

float calcShadow(vec4 lp, vec3 n, vec3 ldir) {
  if (u_has_shadow == 0) return 1.0;
  vec3 p = lp.xyz / lp.w * 0.5 + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  float bias = max(0.0018 * (1.0 - dot(n, ldir)), 0.0005);
  float z = p.z - bias;
  vec2 ts = vec2(1.0 / 2048.0);
  if (u_shadow_quality <= 0) {
    return texture(u_shadow_map, vec3(p.xy, z));
  }
  if (u_shadow_quality == 1) {
    // 5-tap Quincunx rotated PCF: 44% fewer shadow fetches than 3x3 with nearly identical smoothness!
    float s = texture(u_shadow_map, vec3(p.xy, z)) * 0.28;
    s += texture(u_shadow_map, vec3(p.xy + vec2(-1.1, -0.9) * ts, z)) * 0.18;
    s += texture(u_shadow_map, vec3(p.xy + vec2( 1.1, -0.9) * ts, z)) * 0.18;
    s += texture(u_shadow_map, vec3(p.xy + vec2(-1.1,  0.9) * ts, z)) * 0.18;
    s += texture(u_shadow_map, vec3(p.xy + vec2( 1.1,  0.9) * ts, z)) * 0.18;
    return s;
  }
  float sum = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      sum += texture(u_shadow_map, vec3(p.xy + vec2(float(x), float(y)) * ts, z));
    }
  }
  return sum / 9.0;
}

// Analytical Grounded Contact Shadows under Ana, nearby NPCs & Sokoban crates (anchors actors in interiors & shade!)
float calcContactShadows(vec3 wp, vec3 geomN) {
  if (u_contact_count <= 0 || u_is_character == 1 || geomN.y < 0.45) return 1.0;
  float occ = 1.0;
  for (int i = 0; i < 8; i++) {
    if (i >= u_contact_count) break;
    vec4 c = u_contact_casters[i];
    float dy = c.y - wp.y;
    if (dy < -0.14 || dy > 1.85) continue;
    vec2 d = wp.xz - c.xz;
    float r = max(c.w, 0.22);
    float d2 = dot(d, d) / (r * r);
    if (d2 >= 1.65) continue;
    float heightFade = 1.0 - smoothstep(0.05, 1.85, max(dy, 0.0));
    float radial = exp(-d2 * 2.25) * heightFade;
    occ *= (1.0 - radial * 0.44);
  }
  return occ;
}

vec3 adjustVibrance(vec3 c, float amount) {
  float luma = dot(c, vec3(0.299, 0.587, 0.114));
  float maxC = max(c.r, max(c.g, c.b));
  float minC = min(c.r, min(c.g, c.b));
  float sat = maxC - minC;
  float factor = clamp(1.0 + amount * (1.0 - sat * 0.55), 0.25, 1.85);
  return max(mix(vec3(luma), c, factor), vec3(0.0));
}

vec3 acesAnimeToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 geomN = normalize(v_world_norm);
  vec3 n = geomN;
  vec3 sunDir = (length(u_sun_dir) > 0.1) ? normalize(u_sun_dir) : normalize(vec3(0.46, 0.78, 0.42));
  vec3 sunCol = (length(u_sun_col) > 0.05) ? u_sun_col : vec3(1.02, 0.94, 0.84);
  vec3 skyZen = (length(u_sky_zenith) > 0.05) ? u_sky_zenith : vec3(0.18, 0.44, 0.86);
  vec3 skyHor = (length(u_sky_horizon) > 0.05) ? u_sky_horizon : vec3(0.56, 0.76, 0.92);
  vec3 viewDir = normalize(u_cam_pos - v_world_pos);
  float dist = length(u_cam_pos - v_world_pos);

  // Safe defaults when a uniform has not yet been updated
  float exposure   = (u_exposure > 0.01) ? u_exposure : 0.90;
  float sunInt     = (u_sun_intensity > 0.01) ? u_sun_intensity : 0.84;
  float ambInt     = (u_ambient_intensity > 0.01) ? u_ambient_intensity : 0.46;
  float vibrance   = u_vibrance;
  float contrast   = (u_contrast > 0.01) ? u_contrast : 1.06;
  float celStr     = clamp(u_cel_strength, 0.0, 1.0);
  float outlineStr = max(u_outline_strength, 0.0);
  float rimStr     = max(u_rim_strength, 0.0);
  float warmth     = clamp(u_warmth, 0.0, 1.0);
  float fogStr     = clamp(u_fog_strength, 0.0, 1.0);
  float aoStr      = (u_ao_strength > 0.01) ? u_ao_strength : 1.0;

  vec3 texCol = (u_use_tex == 1) ? texture(u_tex, v_uv).rgb : vec3(1.0);
  // Proper linear-space decode (~2.0 gamma) so concrete, wood, grass & sky NEVER blow out to white!
  vec3 baseAlbedo = pow(max(texCol * v_color_tint, vec3(0.001)), vec3(1.98));

  float rough = 0.72;
  float metal = 0.0;
  float matAO = 1.0;

  if (u_use_pbr == 1) {
    // Distance LOD on expensive normal-map tangent reconstruction (>55m surfaces look cleaner & faster without micro-noise!)
    if (dist < 58.0) {
      vec3 mapN = texture(u_normal_map, v_uv).xyz * 2.0 - 1.0;
      float nFade = 1.0 - smoothstep(32.0, 58.0, dist);
      float nStr = ((u_normal_strength > 0.001) ? u_normal_strength : 0.78) * nFade;
      mapN.xy *= nStr;
      mat3 TBN = calcCotangentFrame(geomN, -viewDir, v_uv);
      n = normalize(TBN * mapN);
    }
    vec3 rSample = texture(u_rough_map, v_uv).rgb;
    rough = clamp(rSample.r * max(0.15, u_roughness_val), 0.08, 0.98);
    matAO = clamp(mix(1.0, rSample.g, 0.72), 0.42, 1.0);
    metal = clamp(u_metallic_val, 0.0, 1.0);
  }

  float rawNdl = dot(n, sunDir);
  float shadow = calcShadow(v_light_pos, geomN, sunDir);
  float ndv = max(dot(n, viewDir), 0.001);

  // =========================================================================
  // ARCHITECTURAL TRANSPARENT BLUE REFLECTIVE GLASS & BROOK WATER SHADER
  // =========================================================================
  if (u_is_glass == 3) {
    // Soft volumetric Noir steam / streetlight mist (edge-faded by view-normal angle so zero hard box edges!)
    float softEdge = pow(clamp(abs(dot(geomN, viewDir)), 0.0, 1.0), 1.35);
    float vertFade = smoothstep(0.0, 0.25, v_local_pos.y) * smoothstep(1.0, 0.25, v_local_pos.y);
    float mistAlpha = clamp(u_alpha * softEdge * (0.35 + 0.65 * vertFade), 0.0, 0.35);
    vec3 mistCol = v_color_tint * (0.95 + v_emissive * 0.65);
    outColor = vec4(mistCol, mistAlpha);
    return;
  }
  if (u_is_glass >= 1) {
    vec3 gN = gl_FrontFacing ? n : -n;
    float gNdv = clamp(dot(gN, viewDir), 0.0, 1.0);
    float f0 = (u_is_glass == 2) ? 0.08 : 0.14;
    float gFresnel = clamp(f0 + (1.0 - f0) * pow(1.0 - gNdv, 3.2), 0.0, 1.0);
    vec3 reflDir = reflect(-viewDir, gN);

    float upF = clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 envRefl = mix(skyHor * 0.85, skyZen * 1.15, pow(upF, 0.72));
    float cloudWave = sin(reflDir.x * 7.5 + reflDir.z * 5.2 + v_world_pos.y * 0.45) * 0.5 + 0.5;
    envRefl = mix(envRefl, vec3(0.92, 0.96, 1.00), smoothstep(0.58, 0.92, cloudWave) * smoothstep(0.02, 0.45, reflDir.y) * 0.34 * (1.0 - u_night_factor * 0.7));

    vec3 gHalf = normalize(sunDir + viewDir);
    float sunGlint = pow(max(dot(gN, gHalf), 0.0), (u_is_glass == 2) ? 64.0 : 120.0) * 1.65 * mix(0.35, 1.0, shadow);
    float diagCoord = fract((v_world_pos.x + v_world_pos.z) * 0.32 + v_world_pos.y * 0.48);
    float animeSheen = (smoothstep(0.18, 0.24, diagCoord) * (1.0 - smoothstep(0.28, 0.34, diagCoord))) * 0.24
                     + (smoothstep(0.37, 0.40, diagCoord) * (1.0 - smoothstep(0.42, 0.45, diagCoord))) * 0.14;

    vec3 glassTint = (u_is_glass == 2)
      ? vec3(0.16, 0.54, 0.72) * v_color_tint
      : vec3(0.28, 0.58, 0.84) * v_color_tint;

    vec3 glassLit = mix(glassTint * (0.45 + 0.55 * sunInt), envRefl * (0.88 + 0.25 * sunInt), clamp(gFresnel * 0.88 + 0.18, 0.0, 0.95));
    glassLit += sunCol * (sunGlint + ((u_is_glass == 1) ? animeSheen * (0.4 + 0.6 * gFresnel) : 0.0));
    if (u_highlight > 0.01) {
      glassLit += vec3(0.98, 0.86, 0.45) * (0.32 * u_highlight);
    }

    float gFog = clamp((dist - 28.0) / 112.0, 0.0, 1.0) * fogStr;
    vec3 gFogCol = skyHor * 0.80;
    glassLit = mix(glassLit, gFogCol, gFog * 0.72);

    vec3 gCol = acesAnimeToneMap(glassLit * exposure);
    gCol = pow(max(gCol, vec3(0.0)), vec3(1.0 / 2.2));
    gCol = clamp((gCol - 0.5) * contrast + 0.5, 0.0, 1.0);
    gCol = adjustVibrance(gCol, vibrance);

    float baseAlpha = (u_alpha > 0.01) ? u_alpha : ((u_is_glass == 2) ? 0.64 : 0.30);
    float finalAlpha = clamp(baseAlpha + gFresnel * 0.46 + clamp(sunGlint, 0.0, 0.65) * 0.45 + ((u_is_glass == 1) ? animeSheen * 0.35 : 0.0), 0.22, 0.92);
    outColor = vec4(gCol, finalAlpha);
    return;
  }

  // =========================================================================
  // BALANCED ANIME-REALISTIC 3-BAND SOFT-CEL + PBR + REAL DEPTH/SCALE AO!
  // =========================================================================
  float effLight = max(rawNdl, 0.0) * mix(0.18, 1.0, shadow);
  float band1 = smoothstep(0.14, 0.28, effLight);
  float band2 = smoothstep(0.56, 0.72, effLight);
  float celRamp = band1 * 0.68 + band2 * 0.32;
  float smoothRamp = effLight;
  float litMask = mix(smoothRamp, celRamp, (u_is_character == 1) ? min(1.0, celStr * 1.15) : celStr);

  // Warm peach/coral terminator right on the light-shadow boundary (Genshin / Ghibli charm!)
  float termBand = exp(-pow((effLight - 0.24) / 0.16, 2.0));
  vec3 warmTerminator = vec3(0.95, 0.48, 0.28) * termBand * warmth * ((u_is_character == 1) ? 0.28 : 0.16) * (1.0 - u_night_factor * 0.7);

  // Cool periwinkle/indigo anime shadows + soft warm ground bounce (rich depth, NEVER gray or white!)
  vec3 coolShadowTint = mix(vec3(0.30, 0.43, 0.72), vec3(0.14, 0.18, 0.36), u_night_factor);
  vec3 warmGroundBounce = mix(vec3(0.46, 0.40, 0.34), vec3(0.14, 0.16, 0.24), u_night_factor);
  vec3 hemiSky = mix(warmGroundBounce, mix(skyHor, skyZen, 0.45) * 0.85, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));

  // Multi-layer Baked-Style Ambient Occlusion (gives true 3D volume, grounding & real architectural scale!):
  //   1) World ground contact AO (near y=0)
  //   2) Local vertical base-contact AO (darkens bottom contact edge of walls, furniture & crates on ANY floor!)
  //   3) Subtle architectural edge/corner cavity darkening
  //   4) Analytical soft ground contact shadows under Ana, NPCs & Sokoban crates
  float worldGroundAO = mix(0.84, 1.0, clamp(v_world_pos.y * 1.15, 0.0, 1.0));
  float localBaseAO = 1.0;
  float cavityAO = 1.0;
  if (u_is_character == 0 && abs(geomN.y) < 0.75) {
    // Vertical wall/crate/furniture face: grounded base darkening + subtle top overhang shade
    float ly = clamp(v_local_pos.y, 0.0, 1.0);
    localBaseAO = mix(0.76, 1.0, smoothstep(0.0, 0.26, ly)) * mix(0.90, 1.0, smoothstep(1.0, 0.84, ly));
    // Subtle horizontal corner shading along vertical edges enhances architectural box depth!
    float edgeDist = min(0.5 - abs(v_local_pos.x), 0.5 - abs(v_local_pos.z));
    cavityAO = mix(0.88, 1.0, smoothstep(0.0, 0.14, edgeDist));
  }
  float contactShad = calcContactShadows(v_world_pos, geomN);
  float totalAO = mix(1.0, worldGroundAO * localBaseAO * cavityAO * matAO, aoStr) * contactShad;

  vec3 ambientTerm = baseAlbedo * mix(hemiSky, coolShadowTint, 0.36) * totalAO * ambInt;
  vec3 directTerm  = baseAlbedo * (sunCol * sunInt * litMask + warmTerminator) * mix(0.82, 1.0, totalAO) * contactShad;
  vec3 diffuse     = ambientTerm + directTerm;

  // Stylized clean specular highlight
  vec3 specCol = vec3(0.0);
  vec3 halfVec = normalize(sunDir + viewDir);
  float ndh = max(dot(n, halfVec), 0.0);
  if (u_use_pbr == 1) {
    float shininess = mix(115.0, 14.0, rough * rough);
    float rawSpec = pow(ndh, shininess);
    float animeSpec = mix(rawSpec, smoothstep(0.32, 0.62, rawSpec), celStr * 0.55) * (1.0 - rough * 0.72) * mix(0.15, 1.0, shadow);
    vec3 F0 = mix(vec3(0.035), baseAlbedo, metal);
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(halfVec, viewDir), 0.0), 5.0);
    vec3 reflDir = reflect(-viewDir, n);
    vec3 skyReflect = mix(skyHor * 0.72, skyZen * 0.95, clamp(reflDir.y * 0.5 + 0.5, 0.0, 1.0));
    specCol = F * (sunCol * sunInt * animeSpec * 0.52 + skyReflect * (1.0 - rough) * 0.22) * contactShad;
    diffuse *= (1.0 - metal * 0.42);
  } else if (u_is_character == 1) {
    float sheen = smoothstep(0.84, 0.94, ndh) * 0.18 * litMask * sunInt;
    specCol = sunCol * sheen;
  }

  // Controlled Anime Rim Light (separates foreground/midground silhouettes cleanly!)
  float fresnel = pow(1.0 - ndv, 3.0);
  float sunBack = clamp(dot(-viewDir, sunDir) * 0.5 + 0.5, 0.0, 1.0);
  vec3 sunRim = sunCol * fresnel * (0.20 + 0.35 * sunBack) * litMask * (1.0 - u_night_factor * 0.55);
  vec3 skyRim = mix(skyHor, vec3(0.62, 0.80, 0.98), 0.4) * fresnel * 0.16 * (0.35 + 0.65 * max(n.y, 0.0));
  vec3 lit = diffuse + specCol + (sunRim + skyRim) * rimStr * ((u_is_character == 1) ? 1.05 : 0.55);

  // Dynamic Noir Streetlamp & Window Point Lights + Wet Cobblestone Reflections (active when u_point_count > 0)
  if (u_point_count > 0) {
    vec3 pAccum = vec3(0.0);
    // Wet ground sheen for Noir alleys (cobblestones catch amber & cold sodium pools!)
    float wetFactor = (u_noir_mode > 0.01 && u_is_character == 0 && geomN.y > 0.72) ? 1.0 : 0.0;
    for (int pi = 0; pi < 8; pi++) {
      if (pi >= u_point_count) break;
      vec3 lp = u_point_pos[pi].xyz;
      float rad = max(u_point_pos[pi].w, 1.0);
      vec3 toL = lp - v_world_pos;
      float dL = length(toL);
      if (dL >= rad) continue;
      vec3 lDir = toL / max(dL, 1e-4);
      float atten = clamp(1.0 - dL / rad, 0.0, 1.0);
      atten = atten * atten;
      // Subtle downward streetlight pool bias so alleys have moody Pools of Light + Deep Shadow!
      float downPool = mix(1.0, smoothstep(-0.35, 0.55, lDir.y), 0.35);
      float pNdl = max(dot(n, lDir), 0.0);
      vec3 lCol = u_point_col[pi].rgb * u_point_col[pi].w;
      pAccum += baseAlbedo * lCol * (0.14 + 0.86 * pNdl) * atten * downPool;
      // Crisp wet cobblestone & metallic corrugated-sheet specular glint!
      vec3 pHalf = normalize(lDir + viewDir);
      float pNdh = max(dot(n, pHalf), 0.0);
      float pShin = mix(26.0, 96.0, wetFactor);
      float pSpec = pow(pNdh, pShin) * mix(0.22, 1.15, wetFactor) * (1.0 - rough * 0.55);
      pAccum += lCol * pSpec * atten * downPool;
    }
    lit += pAccum * totalAO;
  }

  // Hand-Drawn Anime Line Art & Architectural Edge Creases
  float edgeFade = 1.0 - smoothstep(12.0, 48.0, dist);
  if (u_is_character == 1) {
    float charInk = smoothstep(0.30, 0.09, ndv) * edgeFade * clamp(outlineStr * 0.62, 0.0, 0.85);
    vec3 inkCol = baseAlbedo * vec3(0.16, 0.11, 0.22);
    lit = mix(lit, inkCol, charInk);
  } else if (edgeFade > 0.01) {
    float nGrad = length(fwidth(geomN));
    float crease = smoothstep(0.24, 0.72, nGrad) * edgeFade * clamp(outlineStr * 0.48, 0.0, 0.75);
    vec3 archInk = baseAlbedo * vec3(0.18, 0.20, 0.30);
    lit = mix(lit, archInk, crease);
  }

  if (v_emissive > 0.01) {
    lit += baseAlbedo * (v_emissive * 1.45) + vec3(0.98, 0.90, 0.65) * (v_emissive * 0.38);
  }
  if (u_highlight > 0.01) {
    lit = lit * (1.0 + 0.12 * u_highlight) + vec3(1.0, 0.84, 0.38) * (fresnel * 0.48 * u_highlight);
  }

  // =========================================================================
  // REAL SCALE & AERIAL PERSPECTIVE (Distance + Height Valley Haze + Sun Scatter)
  // =========================================================================
  // 1. Midground aerial separation (gives monumental sense of real distance & architectural scale!)
  float aerialMid = smoothstep(14.0, 88.0, dist) * 0.24 * fogStr;
  // 2. Exponential height-attenuated valley haze + distant horizon fog (hides distance culling seamlessly!)
  float heightFactor = exp(-max(v_world_pos.y, 0.0) * 0.075);
  float farFog = clamp((dist - 34.0) / 108.0, 0.0, 1.0);
  farFog = farFog * farFog * (3.0 - 2.0 * farFog) * fogStr;
  float totalFog = clamp(aerialMid * (0.55 + 0.45 * heightFactor) + farFog * 0.82, 0.0, 0.90);

  float sunScatter = pow(max(dot(-viewDir, sunDir), 0.0), 6.0);
  vec3 aerialTint = mix(skyHor * 0.80, mix(skyZen, skyHor, 0.72) * 0.88, 0.35);
  vec3 fogCol = mix(aerialTint, sunCol * 0.84, sunScatter * 0.34 * (1.0 - u_night_factor));
  vec3 col = mix(lit, fogCol, totalFog);

  // =========================================================================
  // NOIR DREAM: HEAVY COLD FOG + BLADE RUNNER 2049 COLOR-TRANSITION GRADING
  // =========================================================================
  if (u_noir_mode > 0.01) {
    float nm = clamp(u_noir_mode, 0.0, 1.0);
    // Claustrophobic thick cold mist starting at 3.5m + low ground vapor blanket!
    float noirDistFog = 1.0 - exp(-max(dist - 2.8, 0.0) * 0.068);
    float lowVapor = exp(-max(v_world_pos.y, 0.0) * 0.42) * smoothstep(2.0, 18.0, dist) * 0.36;
    float noirFogAmt = clamp(noirDistFog + lowVapor, 0.0, 0.94);
    // Cold teal-slate fog with faint amber sodium haze deep down the alley
    vec3 noirFogCol = mix(vec3(0.036, 0.054, 0.066), vec3(0.095, 0.072, 0.052), clamp(smoothstep(10.0, 42.0, dist) * 0.35, 0.0, 0.35));
    col = mix(col, mix(lit, noirFogCol, noirFogAmt), nm);
  }

  // Subtle filmic tone mapping -> Gamma -> Contrast -> Vibrance
  col = acesAnimeToneMap(col * exposure);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  col = clamp((col - 0.5) * contrast + 0.5, 0.0, 1.0);
  col = adjustVibrance(col, vibrance);

  // Early Color-Transition Film Noir Grade (Silver/Charcoal desaturation preserving warm amber & cold cyan!)
  if (u_noir_mode > 0.01) {
    float nm = clamp(u_noir_mode, 0.0, 1.0);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    // Selective color-transition era look: desaturated silver-teal base, warm amber highlights pop through!
    float warmMask = clamp((col.r - col.b) * 1.85, 0.0, 1.0);
    vec3 monoCol = mix(vec3(luma * 0.88, luma * 0.96, luma * 1.05), vec3(luma * 1.12, luma * 0.96, luma * 0.82), warmMask);
    vec3 graded = mix(monoCol, col, mix(0.32, 0.72, warmMask));
    // High-contrast chiaroscuro film curve (Blade Runner 2049 / Classic Noir shadows!)
    graded = clamp((graded - 0.46) * 1.24 + 0.44, 0.0, 1.0);
    col = mix(col, graded, nm);
  }

  // Subtle cinematic optical vignette (deeper chiaroscuro framing in Noir Dream mode!)
  if (u_inv_res.x > 0.0) {
    vec2 uvScreen = gl_FragCoord.xy * u_inv_res - 0.5;
    float vigStr = mix(0.26, 0.78, clamp(u_noir_mode, 0.0, 1.0));
    float vigFloor = mix(0.84, 0.52, clamp(u_noir_mode, 0.0, 1.0));
    float vig = 1.0 - dot(uvScreen, uvScreen) * vigStr;
    col *= clamp(vig, vigFloor, 1.0);
  }

  if (u_psx_mode == 1) {
    float d = bayer4x4(gl_FragCoord.xy) / 32.0;
    col = floor(clamp(col + d, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
  }

  outColor = vec4(col, 1.0);
}`;

export function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
  return sh;
}

export function linkProgram(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
