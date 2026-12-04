// Cúanda Engine Viewer — WebGL2 Shaders (Verbatim v0.3 Coherent Modernized-PSX + PCF Shadows)

export const SHADOW_VS = `#version 300 es
layout(location=0) in vec3 a_pos;
uniform mat4 u_light_vp;
uniform mat4 u_model;
void main() { gl_Position = u_light_vp * u_model * vec4(a_pos, 1.0); }`;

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
out vec3 v_world_pos;
out vec3 v_world_norm;
out vec2 v_uv;
out vec4 v_light_pos;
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
out vec3 v_world_pos;
out vec3 v_world_norm;
out vec2 v_uv;
out vec4 v_light_pos;
void main() {
  vec4 wp = u_model * vec4(a_pos, 1.0);
  v_world_pos = wp.xyz;
  v_world_norm = normalize(mat3(u_model) * a_norm);
  v_light_pos = u_light_vp * wp;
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

export const MAIN_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;

in vec3 v_world_pos;
in vec3 v_world_norm;
in vec2 v_uv;
in vec4 v_light_pos;

uniform vec3 u_tint;
uniform vec3 u_cam_pos;
uniform float u_highlight;
uniform int u_psx_mode;
uniform int u_use_tex;
uniform int u_has_shadow;
uniform int u_use_pbr;
uniform float u_roughness_val;
uniform float u_metallic_val;
uniform float u_normal_strength;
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
  float sum = 0.0;
  vec2 ts = vec2(1.0 / 2048.0);
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      sum += texture(u_shadow_map, vec3(p.xy + vec2(float(x), float(y)) * ts, p.z - bias));
    }
  }
  return sum / 9.0;
}

void main() {
  vec3 geomN = normalize(v_world_norm);
  vec3 n = geomN;
  vec3 sunDir = normalize(vec3(0.46, 0.78, 0.42));
  vec3 viewDir = normalize(u_cam_pos - v_world_pos);
  vec3 texCol = (u_use_tex == 1) ? texture(u_tex, v_uv).rgb : vec3(1.0);
  vec3 albedo = texCol * u_tint;

  float rough = 0.72;
  float metal = 0.0;
  float matAO = 1.0;

  if (u_use_pbr == 1) {
    vec3 mapN = texture(u_normal_map, v_uv).xyz * 2.0 - 1.0;
    float nStr = (u_normal_strength > 0.001) ? u_normal_strength : 0.75;
    mapN.xy *= nStr;
    mat3 TBN = calcCotangentFrame(geomN, -viewDir, v_uv);
    n = normalize(TBN * mapN);
    vec3 rSample = texture(u_rough_map, v_uv).rgb;
    rough = clamp(rSample.r * max(0.15, u_roughness_val), 0.08, 0.98);
    matAO = clamp(mix(1.0, rSample.g, 0.65), 0.45, 1.0);
    metal = clamp(u_metallic_val, 0.0, 1.0);
  }

  float ndl = max(dot(n, sunDir), 0.0);
  float shadow = calcShadow(v_light_pos, geomN, sunDir);
  float ndv = max(dot(n, viewDir), 0.001);
  float rim = pow(1.0 - ndv, 2.8);
  vec3 hemi = mix(vec3(0.34, 0.29, 0.25), vec3(0.58, 0.66, 0.78), n.y * 0.5 + 0.5);
  float ao = mix(0.84, 1.0, clamp(v_world_pos.y * 1.4, 0.0, 1.0)) * matAO;
  vec3 sunCol = vec3(1.06, 0.96, 0.82) * ndl * mix(0.26, 1.0, shadow);

  // PBR microfacet-style specular highlight + sky Fresnel reflection
  vec3 specCol = vec3(0.0);
  if (u_use_pbr == 1) {
    vec3 halfVec = normalize(sunDir + viewDir);
    float ndh = max(dot(n, halfVec), 0.0);
    float shininess = mix(96.0, 8.0, rough * rough);
    float specNorm = (shininess + 8.0) / 28.0;
    vec3 F0 = mix(vec3(0.04), albedo, metal);
    vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(halfVec, viewDir), 0.0), 5.0);
    float specAmt = pow(ndh, shininess) * specNorm * (1.0 - rough * 0.65) * mix(0.25, 1.0, shadow);
    vec3 skyReflect = mix(vec3(0.45, 0.55, 0.66), vec3(0.75, 0.86, 0.98), clamp(reflect(-viewDir, n).y * 0.5 + 0.5, 0.0, 1.0));
    specCol = F * (vec3(1.04, 0.96, 0.84) * specAmt * 0.55 + skyReflect * (1.0 - rough) * 0.28);
    albedo *= (1.0 - metal * 0.55);
  }

  // Subtle stylized cool sky rim catches sculpted low-poly facets cleanly
  vec3 rimLight = vec3(0.58, 0.72, 0.88) * (rim * 0.14 * (0.35 + 0.65 * max(n.y, 0.0)));
  vec3 lit = albedo * (hemi * 0.60 * ao + sunCol * 0.84) + specCol + rimLight;

  if (u_highlight > 0.01) {
    // Crisp golden Fresnel rim highlight — preserves character colors & sculpted facets (no beige washout!)
    lit = lit * (1.0 + 0.12 * u_highlight) + vec3(1.0, 0.84, 0.42) * (rim * 0.48 * u_highlight);
  }

  float dist = length(u_cam_pos - v_world_pos);
  float fog = clamp((dist - 30.0) / 88.0, 0.0, 1.0);
  vec3 skyFog = vec3(0.68, 0.79, 0.91);
  vec3 col = mix(lit, skyFog, fog * 0.76);

  if (u_psx_mode == 1) {
    float d = bayer4x4(gl_FragCoord.xy) / 32.0;
    col = floor(clamp(col + d, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
  }

  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.15));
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
