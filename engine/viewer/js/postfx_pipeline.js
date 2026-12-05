/**
 * engine/viewer/js/postfx_pipeline.js
 * Cúanda Engine — Real-Time WebGL2 Post-Processing Arsenal (PostFX Studio Pipeline)
 *
 * Full-screen offscreen FBO compositing pass supporting:
 *   - Bloom (bright-pass threshold + multi-ring radial blur + intensity)
 *   - Anamorphic Glare / Lens Streak
 *   - Edge Focus / Cinematic DoF Softening
 *   - Radial Chromatic Aberration
 *   - Unsharp-Mask Sharpening
 *   - Color Grading (Exposure, Contrast, Saturation, White Balance Temp/Tint, ACES Filmic)
 *   - Cinematic Vignette (intensity + smoothness)
 *   - Animated Film Grain
 *   - 6 Studio Presets + Real-Time Cost Measurement
 */

export const POSTFX_PRESETS = Object.freeze({
  clean_studio: {
    label: 'Clean Studio (Neutro)',
    enabled: true,
    bloomIntensity: 0.14, bloomThreshold: 0.80, bloomRadius: 2.2,
    glareIntensity: 0.04,
    exposure: 1.02, contrast: 1.03, saturation: 1.04, temperature: 0.02, tint: 0.0,
    vignetteIntensity: 0.14, vignetteSmoothness: 0.55,
    chromaticAberration: 0.0, filmGrain: 0.0, sharpening: 0.18, dofStrength: 0.0,
    filmicACES: true,
  },
  cinematic_daylight: {
    label: 'Cinematic Daylight (AAA)',
    enabled: true,
    bloomIntensity: 0.28, bloomThreshold: 0.74, bloomRadius: 3.0,
    glareIntensity: 0.10,
    exposure: 1.06, contrast: 1.08, saturation: 1.12, temperature: 0.08, tint: 0.02,
    vignetteIntensity: 0.24, vignetteSmoothness: 0.58,
    chromaticAberration: 0.08, filmGrain: 0.03, sharpening: 0.26, dofStrength: 0.06,
    filmicACES: true,
  },
  blade_runner_noir: {
    label: 'Blade Runner Noir',
    enabled: true,
    bloomIntensity: 0.58, bloomThreshold: 0.56, bloomRadius: 4.2,
    glareIntensity: 0.34,
    exposure: 1.08, contrast: 1.22, saturation: 0.84, temperature: -0.14, tint: -0.04,
    vignetteIntensity: 0.46, vignetteSmoothness: 0.48,
    chromaticAberration: 0.22, filmGrain: 0.09, sharpening: 0.22, dofStrength: 0.12,
    filmicACES: true,
  },
  golden_hour: {
    label: 'Golden Hour Luanda',
    enabled: true,
    bloomIntensity: 0.44, bloomThreshold: 0.66, bloomRadius: 3.8,
    glareIntensity: 0.26,
    exposure: 1.08, contrast: 1.12, saturation: 1.18, temperature: 0.28, tint: 0.06,
    vignetteIntensity: 0.28, vignetteSmoothness: 0.60,
    chromaticAberration: 0.10, filmGrain: 0.04, sharpening: 0.18, dofStrength: 0.08,
    filmicACES: true,
  },
  cyberpunk_neon: {
    label: 'Cyberpunk Neon',
    enabled: true,
    bloomIntensity: 0.72, bloomThreshold: 0.50, bloomRadius: 4.6,
    glareIntensity: 0.42,
    exposure: 1.10, contrast: 1.26, saturation: 1.32, temperature: -0.18, tint: 0.18,
    vignetteIntensity: 0.38, vignetteSmoothness: 0.50,
    chromaticAberration: 0.35, filmGrain: 0.07, sharpening: 0.32, dofStrength: 0.08,
    filmicACES: true,
  },
  horror_cold: {
    label: 'Horror Cold Mist',
    enabled: true,
    bloomIntensity: 0.24, bloomThreshold: 0.68, bloomRadius: 3.4,
    glareIntensity: 0.08,
    exposure: 0.90, contrast: 1.28, saturation: 0.52, temperature: -0.30, tint: -0.08,
    vignetteIntensity: 0.62, vignetteSmoothness: 0.42,
    chromaticAberration: 0.26, filmGrain: 0.14, sharpening: 0.30, dofStrength: 0.16,
    filmicACES: true,
  },
});

export const POSTFX_VS = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  v_uv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

export const POSTFX_FS = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform vec2 u_texel;
uniform float u_time;

uniform float u_bloomIntensity;
uniform float u_bloomThreshold;
uniform float u_bloomRadius;
uniform float u_glareIntensity;
uniform float u_exposure;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_temperature;
uniform float u_tint;
uniform float u_vignetteIntensity;
uniform float u_vignetteSmoothness;
uniform float u_chromaticAberration;
uniform float u_filmGrain;
uniform float u_sharpening;
uniform float u_dofStrength;
uniform float u_filmicACES;

vec3 acesFilm(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 brightPass(vec3 c, float thresh) {
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp((lum - thresh) / max(0.08, 1.0 - thresh), 0.0, 1.0);
  return c * soft * soft;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 centered = v_uv - 0.5;
  float r2 = dot(centered, centered);

  // 1. Radial Chromatic Aberration
  vec2 caShift = centered * (u_chromaticAberration * 0.012 * (0.4 + r2 * 2.4));
  vec3 col;
  col.r = texture(u_scene, clamp(v_uv + caShift, 0.001, 0.999)).r;
  col.g = texture(u_scene, v_uv).g;
  col.b = texture(u_scene, clamp(v_uv - caShift, 0.001, 0.999)).b;

  // 2. Unsharp-Mask Sharpening (preserves crisp PBR detail)
  if (u_sharpening > 0.005) {
    vec3 blurN = (
      texture(u_scene, v_uv + vec2( u_texel.x, 0.0)).rgb +
      texture(u_scene, v_uv + vec2(-u_texel.x, 0.0)).rgb +
      texture(u_scene, v_uv + vec2(0.0,  u_texel.y)).rgb +
      texture(u_scene, v_uv + vec2(0.0, -u_texel.y)).rgb
    ) * 0.25;
    col = clamp(col + (col - blurN) * (u_sharpening * 0.95), 0.0, 2.0);
  }

  // 3. Cinematic Edge Focus / Tilt-Shift DoF Softening
  if (u_dofStrength > 0.005) {
    float edgeBlur = smoothstep(0.10, 0.48, r2) * u_dofStrength * 3.8;
    if (edgeBlur > 0.02) {
      vec3 dsum = col;
      dsum += texture(u_scene, v_uv + vec2( edgeBlur,  edgeBlur) * u_texel).rgb;
      dsum += texture(u_scene, v_uv + vec2(-edgeBlur,  edgeBlur) * u_texel).rgb;
      dsum += texture(u_scene, v_uv + vec2( edgeBlur, -edgeBlur) * u_texel).rgb;
      dsum += texture(u_scene, v_uv + vec2(-edgeBlur, -edgeBlur) * u_texel).rgb;
      col = mix(col, dsum * 0.2, clamp(edgeBlur * 0.32, 0.0, 0.65));
    }
  }

  // 4. Multi-Ring Bright-Pass Bloom
  if (u_bloomIntensity > 0.005) {
    vec3 bloom = vec3(0.0);
    float rad = max(1.0, u_bloomRadius);
    vec2 offs[8];
    offs[0] = vec2( 1.0,  0.0); offs[1] = vec2(-1.0,  0.0);
    offs[2] = vec2( 0.0,  1.0); offs[3] = vec2( 0.0, -1.0);
    offs[4] = vec2( 0.71,  0.71); offs[5] = vec2(-0.71,  0.71);
    offs[6] = vec2( 0.71, -0.71); offs[7] = vec2(-0.71, -0.71);
    for (int i = 0; i < 8; i++) {
      bloom += brightPass(texture(u_scene, clamp(v_uv + offs[i] * u_texel * rad * 1.4, 0.001, 0.999)).rgb, u_bloomThreshold);
      bloom += brightPass(texture(u_scene, clamp(v_uv + offs[i] * u_texel * rad * 3.4, 0.001, 0.999)).rgb, u_bloomThreshold) * 0.65;
    }
    col += (bloom / 11.5) * u_bloomIntensity;
  }

  // 5. Anamorphic Horizontal Lens Glare
  if (u_glareIntensity > 0.005) {
    vec3 glare = vec3(0.0);
    for (int s = 1; s <= 4; s++) {
      float dx = float(s) * 4.5 * u_texel.x;
      float w = 1.0 / float(s);
      glare += brightPass(texture(u_scene, clamp(v_uv + vec2( dx, 0.0), 0.001, 0.999)).rgb, u_bloomThreshold + 0.04) * w;
      glare += brightPass(texture(u_scene, clamp(v_uv + vec2(-dx, 0.0), 0.001, 0.999)).rgb, u_bloomThreshold + 0.04) * w;
    }
    col += (glare * 0.16) * u_glareIntensity * vec3(1.0, 0.92, 0.85);
  }

  // 6. Color Grading (Exposure, White Balance Temperature/Tint, Contrast, Saturation)
  col *= u_exposure;
  col.r *= (1.0 + u_temperature * 0.24);
  col.b *= (1.0 - u_temperature * 0.24);
  col.g *= (1.0 - u_tint * 0.18);
  col.r *= (1.0 + u_tint * 0.10);
  col.b *= (1.0 + u_tint * 0.10);

  if (u_filmicACES > 0.5) {
    col = mix(col, acesFilm(col * 1.08), 0.55);
  }
  col = clamp((col - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = clamp(mix(vec3(luma), col, u_saturation), 0.0, 1.0);

  // 7. Cinematic Vignette
  if (u_vignetteIntensity > 0.005) {
    float dist = length(centered) * 1.4142;
    float vig = smoothstep(1.0, max(0.08, 1.0 - u_vignetteSmoothness), dist);
    col *= mix(1.0, vig, clamp(u_vignetteIntensity, 0.0, 0.95));
  }

  // 8. Animated Film Grain
  if (u_filmGrain > 0.002) {
    float g = (hash12(v_uv * 917.3 + fract(u_time * 13.7)) - 0.5) * (u_filmGrain * 0.24);
    col = clamp(col + vec3(g), 0.0, 1.0);
  }

  fragColor = vec4(col, 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('PostFX shader error: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

export function createPostFxPipeline(gl) {
  const config = { ...POSTFX_PRESETS.clean_studio, enabled: false }; // Enabled on demand or preset click!
  let fbo = null;
  let colorTex = null;
  let depthRb = null;
  let fboW = 0;
  let fboH = 0;
  let prog = null;
  let emptyVao = null;
  let lastPassMs = 0;

  if (gl) {
    try {
      const vs = compile(gl, gl.VERTEX_SHADER, POSTFX_VS);
      const fs = compile(gl, gl.FRAGMENT_SHADER, POSTFX_FS);
      prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error('PostFX link error: ' + gl.getProgramInfoLog(prog));
      }
      emptyVao = gl.createVertexArray();
      fbo = gl.createFramebuffer();
    } catch (err) {
      console.warn('[PostFX] Fallback disabled:', err.message);
      prog = null;
    }
  }

  function ensureSize(w, h) {
    if (!gl || !fbo || (w === fboW && h === fboH)) return;
    fboW = Math.max(2, w);
    fboH = Math.max(2, h);
    if (colorTex) gl.deleteTexture(colorTex);
    if (depthRb) gl.deleteRenderbuffer(depthRb);

    colorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, fboW, fboH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, fboW, fboH);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, colorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function isActive() {
    return Boolean(gl && prog && config.enabled);
  }

  function beginScenePass(w, h) {
    if (!isActive()) return false;
    ensureSize(w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, fboW, fboH);
    return true;
  }

  function endAndComposite(w, h, timeSec = 0) {
    if (!isActive() || !colorTex) return;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, colorTex);
    gl.uniform1i(gl.getUniformLocation(prog, 'u_scene'), 0);
    gl.uniform2f(gl.getUniformLocation(prog, 'u_texel'), 1.0 / fboW, 1.0 / fboH);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_time'), timeSec);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_bloomIntensity'), config.bloomIntensity);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_bloomThreshold'), config.bloomThreshold);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_bloomRadius'), config.bloomRadius);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_glareIntensity'), config.glareIntensity);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_exposure'), config.exposure);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_contrast'), config.contrast);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_saturation'), config.saturation);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_temperature'), config.temperature);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_tint'), config.tint);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_vignetteIntensity'), config.vignetteIntensity);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_vignetteSmoothness'), config.vignetteSmoothness);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_chromaticAberration'), config.chromaticAberration);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_filmGrain'), config.filmGrain);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_sharpening'), config.sharpening);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_dofStrength'), config.dofStrength);
    gl.uniform1f(gl.getUniformLocation(prog, 'u_filmicACES'), config.filmicACES ? 1.0 : 0.0);

    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.enable(gl.DEPTH_TEST);
    if (typeof performance !== 'undefined') lastPassMs = Number((performance.now() - t0).toFixed(2));
  }

  function applyPreset(key) {
    const p = POSTFX_PRESETS[key];
    if (!p) return false;
    Object.assign(config, p);
    return true;
  }

  return {
    config,
    presets: POSTFX_PRESETS,
    isActive,
    beginScenePass,
    endAndComposite,
    applyPreset,
    getLastPassMs: () => lastPassMs,
  };
}
