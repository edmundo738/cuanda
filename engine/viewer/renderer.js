(() => {
  'use strict';

  const canvas = document.getElementById('glcanvas');
  const overlay = document.getElementById('click-overlay');
  const banner = document.getElementById('event-banner');

  function showFatalError(msg) {
    console.error('[CUANDA]', msg);
    if (banner) {
      banner.style.borderColor = '#ff7b7b';
      banner.style.color = '#ffd4d4';
      banner.textContent = `Erro gráfico: ${msg}`;
    }
    const info = document.getElementById('engine-info');
    if (info) info.textContent = `Erro WebGL2: ${msg}`;
  }

  // Bind start overlay IMMEDIATELY so clicking ALWAYS works even if pointer lock is restricted
  let pointerLocked = false;
  let draggingLook = false;
  let lastMouseX = 0, lastMouseY = 0;

  function enterGame() {
    if (overlay) overlay.style.display = 'none';
    try {
      if (canvas && canvas.requestPointerLock) {
        const res = canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch (_) {}
  }
  if (overlay) overlay.addEventListener('click', enterGame);

  const gl = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' });
  if (!gl) {
    showFatalError('WebGL2 não suportado neste navegador.');
    return;
  }
  const anisoExt = gl.getExtension('EXT_texture_filter_anisotropic') ||
                   gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
  const maxAniso = anisoExt ? Math.min(8, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;

  // ---------- Matrix Math ----------
  const mat4 = {
    identity() {
      const m = new Float32Array(16);
      m[0] = m[5] = m[10] = m[15] = 1;
      return m;
    },
    mul(a, b) {
      const out = new Float32Array(16);
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
          out[c * 4 + r] =
            a[0 * 4 + r] * b[c * 4 + 0] +
            a[1 * 4 + r] * b[c * 4 + 1] +
            a[2 * 4 + r] * b[c * 4 + 2] +
            a[3 * 4 + r] * b[c * 4 + 3];
        }
      }
      return out;
    },
    perspective(fovRad, aspect, near, far) {
      const f = 1.0 / Math.tan(fovRad * 0.5);
      const m = new Float32Array(16);
      m[0] = f / aspect; m[5] = f;
      m[10] = (far + near) / (near - far);
      m[11] = -1;
      m[14] = (2 * far * near) / (near - far);
      return m;
    },
    ortho(l, r, b, t, n, f) {
      const m = new Float32Array(16);
      m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
      m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n);
      m[15] = 1;
      return m;
    },
    lookAt(eye, target, up) {
      let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
      let fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      let sx = fy * up[2] - fz * up[1], sy = fz * up[0] - fx * up[2], sz = fx * up[1] - fy * up[0];
      let sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
      const ux = sy * fz - sz * fy, uy = sz * fx - sx * fz, uz = sx * fy - sy * fx;
      const m = mat4.identity();
      m[0] = sx; m[4] = sy; m[8]  = sz;
      m[1] = ux; m[5] = uy; m[9]  = uz;
      m[2] = -fx; m[6] = -fy; m[10] = -fz;
      m[12] = -(sx * eye[0] + sy * eye[1] + sz * eye[2]);
      m[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
      m[14] =  (fx * eye[0] + fy * eye[1] + fz * eye[2]);
      return m;
    },
    translate(x, y, z) {
      const m = mat4.identity(); m[12] = x; m[13] = y; m[14] = z; return m;
    },
    scale(x, y, z) {
      const m = mat4.identity(); m[0] = x; m[5] = y; m[10] = z; return m;
    },
    rotateY(rad) {
      const m = mat4.identity(), c = Math.cos(rad), s = Math.sin(rad);
      m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m;
    },
    rotateX(rad) {
      const m = mat4.identity(), c = Math.cos(rad), s = Math.sin(rad);
      m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m;
    }
  };

  function compileShader(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  }
  function linkProgram(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compileShader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compileShader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  // ---------- Shaders: Shadow + Coherent Modernized-PSX (Object-Local UVs, NO giant-quad warp!) ----------
  const SHADOW_VS = `#version 300 es
  layout(location=0) in vec3 a_pos;
  uniform mat4 u_light_vp;
  uniform mat4 u_model;
  void main() { gl_Position = u_light_vp * u_model * vec4(a_pos, 1.0); }`;
  const SHADOW_FS = `#version 300 es
  precision mediump float;
  void main() {}`;

  const MAIN_VS = `#version 300 es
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
      // Road centered local UV: yellow dashed centerline stays 100% aligned!
      vec3 lp = a_pos * u_box_size;
      v_uv = vec2(lp.x * 0.25, a_pos.z + 0.5);
    } else {
      // Object-local face-aligned metric UV (zero brick misalign, zero door texture swimming!)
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

  const MAIN_FS = `#version 300 es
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
  uniform sampler2D u_tex;
  uniform sampler2DShadow u_shadow_map;

  out vec4 outColor;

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
    vec3 n = normalize(v_world_norm);
    vec3 sunDir = normalize(vec3(0.46, 0.78, 0.42));
    vec3 texCol = (u_use_tex == 1) ? texture(u_tex, v_uv).rgb : vec3(1.0);
    vec3 albedo = texCol * u_tint;

    float ndl = max(dot(n, sunDir), 0.0);
    float shadow = calcShadow(v_light_pos, n, sunDir);
    vec3 hemi = mix(vec3(0.32, 0.27, 0.23), vec3(0.56, 0.64, 0.76), n.y * 0.5 + 0.5);
    float ao = mix(0.84, 1.0, clamp(v_world_pos.y * 1.4, 0.0, 1.0));
    vec3 sunCol = vec3(1.04, 0.94, 0.80) * ndl * mix(0.24, 1.0, shadow);
    vec3 lit = albedo * (hemi * 0.58 * ao + sunCol * 0.84);

    if (u_highlight > 0.01) {
      lit = mix(lit, vec3(1.0, 0.88, 0.52), u_highlight * 0.34);
    }

    float dist = length(u_cam_pos - v_world_pos);
    float fog = clamp((dist - 22.0) / 52.0, 0.0, 1.0);
    vec3 skyFog = vec3(0.68, 0.79, 0.91);
    vec3 col = mix(lit, skyFog, fog * 0.80);

    // Coherent Modernized-PSX: ordered 4x4 Bayer dithering + warm 32-level color depth
    if (u_psx_mode == 1) {
      float d = bayer4x4(gl_FragCoord.xy) / 32.0;
      col = floor(clamp(col + d, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
    }

    col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.15));
    outColor = vec4(col, 1.0);
  }`;

  let shadowProg, mainProg;
  try {
    shadowProg = linkProgram(SHADOW_VS, SHADOW_FS);
    mainProg   = linkProgram(MAIN_VS, MAIN_FS);
  } catch (err) {
    showFatalError(err.message || String(err));
    return;
  }
  const sLoc = { lightVP: gl.getUniformLocation(shadowProg, 'u_light_vp'), model: gl.getUniformLocation(shadowProg, 'u_model') };
  const mLoc = {
    vp: gl.getUniformLocation(mainProg, 'u_vp'),
    model: gl.getUniformLocation(mainProg, 'u_model'),
    lightVP: gl.getUniformLocation(mainProg, 'u_light_vp'),
    uvScale: gl.getUniformLocation(mainProg, 'u_uv_scale'),
    uvMode: gl.getUniformLocation(mainProg, 'u_uv_mode'),
    boxSize: gl.getUniformLocation(mainProg, 'u_box_size'),
    tint: gl.getUniformLocation(mainProg, 'u_tint'),
    camPos: gl.getUniformLocation(mainProg, 'u_cam_pos'),
    highlight: gl.getUniformLocation(mainProg, 'u_highlight'),
    psxMode: gl.getUniformLocation(mainProg, 'u_psx_mode'),
    useTex: gl.getUniformLocation(mainProg, 'u_use_tex'),
    hasShadow: gl.getUniformLocation(mainProg, 'u_has_shadow'),
    tex: gl.getUniformLocation(mainProg, 'u_tex'),
    shadowMap: gl.getUniformLocation(mainProg, 'u_shadow_map'),
  };

  // ---------- 2048x2048 Depth Shadow Map ----------
  const SHADOW_RES = 2048;
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_RES, SHADOW_RES, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const shadowFBO = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFBO);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  const shadowOK = (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // ---------- Geometry Builders: Unit Box + Unit Sloped Ramp Wedge ----------
  function createMeshVAO(positions, normals, uvs, indices) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const pb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, pb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const nb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, nb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(normals), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const ub = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ub);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    const idxArr = positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idxArr, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: indices.length, idxType: idxArr instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT };
  }

  function createUnitBoxVAO() {
    const P = [
      -0.5,0, 0.5,  0.5,0, 0.5,  0.5,1, 0.5, -0.5,1, 0.5,
       0.5,0,-0.5, -0.5,0,-0.5, -0.5,1,-0.5,  0.5,1,-0.5,
      -0.5,0,-0.5, -0.5,0, 0.5, -0.5,1, 0.5, -0.5,1,-0.5,
       0.5,0, 0.5,  0.5,0,-0.5,  0.5,1,-0.5,  0.5,1, 0.5,
      -0.5,1, 0.5,  0.5,1, 0.5,  0.5,1,-0.5, -0.5,1,-0.5,
      -0.5,0,-0.5,  0.5,0,-0.5,  0.5,0, 0.5, -0.5,0, 0.5,
    ];
    const N = [
       0,0,1,  0,0,1,  0,0,1,  0,0,1,
       0,0,-1, 0,0,-1, 0,0,-1, 0,0,-1,
      -1,0,0, -1,0,0, -1,0,0, -1,0,0,
       1,0,0,  1,0,0,  1,0,0,  1,0,0,
       0,1,0,  0,1,0,  0,1,0,  0,1,0,
       0,-1,0, 0,-1,0, 0,-1,0, 0,-1,0,
    ];
    const U = [
      0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,  0,0, 1,0, 1,1, 0,1,
    ];
    const I = [
      0,1,2, 0,2,3,  4,5,6, 4,6,7,  8,9,10, 8,10,11,
      12,13,14, 12,14,15,  16,17,18, 16,18,19,  20,21,22, 20,22,23
    ];
    return createMeshVAO(P, N, U, I);
  }

  function createUnitRampVAO() {
    // Wedge rising from y=0 at z=+0.5 to y=1 at z=-0.5
    const snY = 1 / Math.SQRT2, snZ = 1 / Math.SQRT2;
    const P = [
      // Slope face
      -0.5,0, 0.5,  0.5,0, 0.5,  0.5,1,-0.5, -0.5,1,-0.5,
      // Back vertical face (z=-0.5)
       0.5,0,-0.5, -0.5,0,-0.5, -0.5,1,-0.5,  0.5,1,-0.5,
      // Left triangle (x=-0.5)
      -0.5,0,-0.5, -0.5,0, 0.5, -0.5,1,-0.5,
      // Right triangle (x=+0.5)
       0.5,0, 0.5,  0.5,0,-0.5,  0.5,1,-0.5,
    ];
    const N = [
      0,snY,snZ, 0,snY,snZ, 0,snY,snZ, 0,snY,snZ,
      0,0,-1, 0,0,-1, 0,0,-1, 0,0,-1,
      -1,0,0, -1,0,0, -1,0,0,
       1,0,0,  1,0,0,  1,0,0,
    ];
    const U = [
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 0,1,
      0,0, 1,0, 1,1,
    ];
    const I = [0,1,2, 0,2,3,  4,5,6, 4,6,7,  8,9,10,  11,12,13];
    return createMeshVAO(P, N, U, I);
  }

  const unitBoxVAO  = createUnitBoxVAO();
  const unitRampVAO = createUnitRampVAO();

  // ---------- Texture Cache (C++20 baked BMPs + Anisotropic Filtering) ----------
  const textures = new Map();
  function loadMaterialTexture(matName) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([190, 185, 175, 255]));
    textures.set(matName, tex);
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    };
    img.src = `/api/tex/${matName}.bmp`;
  }

  // ---------- Web Audio API: Subtle Warm Lo-Fi Semba/Kizomba Radio Synth ----------
  let audioCtx = null, radioGain = null, radioInterval = null, radioPlaying = false;
  function setRadioAudio(on) {
    radioPlaying = on;
    if (!on) {
      if (radioInterval) { clearInterval(radioInterval); radioInterval = null; }
      if (radioGain && audioCtx) radioGain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.12);
      return;
    }
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        radioGain = audioCtx.createGain();
        radioGain.gain.value = 0.0001;
        const filter = audioCtx.createBiquadFilter();
        filter.type = 'bandpass'; filter.frequency.value = 1050; filter.Q.value = 1.1;
        radioGain.connect(filter); filter.connect(audioCtx.destination);
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const chords = [
        [220.0, 261.63, 329.63], // Am
        [174.61, 220.0, 261.63], // F
        [196.0, 246.94, 293.66], // G
        [164.81, 196.0, 246.94], // Em
      ];
      let step = 0;
      if (radioInterval) clearInterval(radioInterval);
      const playBeat = () => {
        if (!radioPlaying || !audioCtx) return;
        const now = audioCtx.currentTime;
        const ch = chords[Math.floor(step / 4) % chords.length];
        const beat = step % 4;
        // Soft warm rhodes-like chord pulse
        if (beat === 0 || beat === 2) {
          ch.forEach((freq) => {
            const osc = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, now);
            g.gain.setValueAtTime(0.05, now);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
            osc.connect(g); g.connect(radioGain);
            osc.start(now); osc.stop(now + 0.58);
          });
        }
        // Soft bass note
        const bOsc = audioCtx.createOscillator();
        const bG = audioCtx.createGain();
        bOsc.type = 'sine';
        bOsc.frequency.setValueAtTime(ch[0] * 0.5, now);
        bG.gain.setValueAtTime(beat === 0 ? 0.11 : 0.06, now);
        bG.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        bOsc.connect(bG); bG.connect(radioGain);
        bOsc.start(now); bOsc.stop(now + 0.38);
        step++;
      };
      playBeat();
      radioInterval = setInterval(playBeat, 440);
    } catch (_) {}
  }

  // ---------- Scene & Fixed v0.3 Physics State ----------
  let sceneData = null;
  let glbVAOs = [];
  let psxMode = true;
  let serverState = null;
  let pendingBonusKz = 0;

  const PHYS = {
    GRAVITY: -22.0, WALK: 4.6, SPRINT: 7.4, ACCEL: 38.0, AIR_ACCEL: 11.0, FRICTION: 12.5,
    JUMP: 7.9, STEP_H: 0.42, CLIMB_H: 1.65, COYOTE: 0.12, JBUF: 0.12, MANTLE_T: 0.24,
    RADIUS: 0.34, HEIGHT: 1.76, SKIN: 0.002, VERT_INSET: 0.008, INTERACT_RANGE: 3.0,
  };

  const player = {
    x: 0, y: 0, z: 8.8, vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: -0.06, grounded: true,
    posture: 'standing', // 'standing' | 'sitting' | 'lying' | 'mantling'
    activeFurnitureId: 0,
    exitStandPos: [0, 0, 8.8],
    eyeSmoothY: 1.62,
    coyote: 0, jbuf: 0, mantleT: 0, mStart: [0,0,0], mEnd: [0,0,0],
    stepSmooth: 0, focusId: 0, focusNpcId: 0, focusLabel: '',
    lastEvent: 'Cúanda Engine v0.3 pronta.'
  };

  function entityAABB(e) {
    const hx = e.size[0] * 0.5, hz = e.size[2] * 0.5;
    return [e.pos[0] - hx, e.pos[1], e.pos[2] - hz, e.pos[0] + hx, e.pos[1] + e.size[1], e.pos[2] + hz];
  }
  function isBlocking(e) {
    if (!e.solid) return false;
    if (e.kind === 2 && e.state_open) return false; // open Door
    if (e.kind === 4) return false; // Ramp uses sloped surface solver
    return true;
  }
  // Open-interval strict AABB overlap (eliminates wall/corner boundary-touch snagging!)
  function strictOverlap(a, b) {
    return a[0] < b[3] && a[3] > b[0] && a[1] < b[4] && a[4] > b[1] && a[2] < b[5] && a[5] > b[2];
  }
  function findOverlap(box) {
    if (!sceneData) return null;
    for (const e of sceneData.entities) {
      if (!isBlocking(e)) continue;
      if (strictOverlap(box, entityAABB(e))) return e;
    }
    return null;
  }
  function rampHeightAt(e, wx, wz) {
    const b = entityAABB(e);
    let t = 0;
    if (e.ramp_dir === 0) t = (b[5] - wz) / Math.max(0.001, e.size[2]);
    else if (e.ramp_dir === 1) t = (wz - b[2]) / Math.max(0.001, e.size[2]);
    else if (e.ramp_dir === 2) t = (wx - b[0]) / Math.max(0.001, e.size[0]);
    else t = (b[3] - wx) / Math.max(0.001, e.size[0]);
    return b[1] + Math.max(0, Math.min(1, t)) * e.size[1];
  }

  function depenetrateHorizontal() {
    if (!sceneData) return;
    for (let pass = 0; pass < 2; pass++) {
      let pb = [player.x - PHYS.RADIUS, player.y + 0.04, player.z - PHYS.RADIUS,
                player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
      for (const e of sceneData.entities) {
        if (!isBlocking(e)) continue;
        const eb = entityAABB(e);
        if (!strictOverlap(pb, eb)) continue;
        const pL = pb[3] - eb[0], pR = eb[3] - pb[0], pB = pb[5] - eb[2], pF = eb[5] - pb[2];
        if (Math.min(pL, pR) < Math.min(pB, pF)) {
          player.x = (pL < pR) ? (eb[0] - PHYS.RADIUS - PHYS.SKIN) : (eb[3] + PHYS.RADIUS + PHYS.SKIN);
          player.vx = 0;
        } else {
          player.z = (pB < pF) ? (eb[2] - PHYS.RADIUS - PHYS.SKIN) : (eb[5] + PHYS.RADIUS + PHYS.SKIN);
          player.vz = 0;
        }
        pb = [player.x - PHYS.RADIUS, player.y + 0.04, player.z - PHYS.RADIUS,
              player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
      }
    }
  }

  function resolveAxis(delta, isX) {
    if (Math.abs(delta) < 1e-6) return;
    const cx = isX ? player.x + delta : player.x;
    const cz = isX ? player.z : player.z + delta;
    const box = [cx - PHYS.RADIUS, player.y + 0.03, cz - PHYS.RADIUS,
                 cx + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, cz + PHYS.RADIUS];
    const hit = findOverlap(box);
    if (!hit) { player.x = cx; player.z = cz; return; }

    if (player.grounded) {
      const topY = hit.pos[1] + hit.size[1];
      const dh = topY - player.y;
      if (dh > 0.01 && dh <= PHYS.STEP_H + 0.005) {
        const elev = [cx - PHYS.RADIUS, topY + PHYS.SKIN, cz - PHYS.RADIUS,
                      cx + PHYS.RADIUS, topY + PHYS.HEIGHT, cz + PHYS.RADIUS];
        if (!findOverlap(elev)) {
          const oldY = player.y;
          player.x = cx; player.z = cz; player.y = topY;
          player.stepSmooth = Math.max(-0.26, Math.min(0, player.stepSmooth + (oldY - topY)));
          return;
        }
      }
    }

    // Exact face clamping (zero snagging or oscillation on walls/corners!)
    if (isX) {
      let clamped = cx;
      for (const e of sceneData.entities) {
        if (!isBlocking(e)) continue;
        const eb = entityAABB(e);
        const tb = [clamped - PHYS.RADIUS, player.y + 0.03, player.z - PHYS.RADIUS,
                    clamped + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, player.z + PHYS.RADIUS];
        if (strictOverlap(tb, eb)) {
          clamped = delta > 0 ? Math.min(clamped, eb[0] - PHYS.RADIUS - PHYS.SKIN)
                              : Math.max(clamped, eb[3] + PHYS.RADIUS + PHYS.SKIN);
        }
      }
      player.x = clamped; player.vx = 0;
    } else {
      let clamped = cz;
      for (const e of sceneData.entities) {
        if (!isBlocking(e)) continue;
        const eb = entityAABB(e);
        const tb = [player.x - PHYS.RADIUS, player.y + 0.03, clamped - PHYS.RADIUS,
                    player.x + PHYS.RADIUS, player.y + PHYS.HEIGHT - 0.02, clamped + PHYS.RADIUS];
        if (strictOverlap(tb, eb)) {
          clamped = delta > 0 ? Math.min(clamped, eb[2] - PHYS.RADIUS - PHYS.SKIN)
                              : Math.max(clamped, eb[5] + PHYS.RADIUS + PHYS.SKIN);
        }
      }
      player.z = clamped; player.vz = 0;
    }
  }

  function tryMantle(wx, wz) {
    let dx = wx, dz = wz;
    const dl = Math.hypot(dx, dz);
    if (dl < 0.05) { dx = Math.sin(player.yaw); dz = -Math.cos(player.yaw); }
    else { dx /= dl; dz /= dl; }
    const px = player.x + dx * 0.55, pz = player.z + dz * 0.55;
    const probe = [px - PHYS.RADIUS, player.y + 0.12, pz - PHYS.RADIUS,
                   px + PHYS.RADIUS, player.y + 1.45, pz + PHYS.RADIUS];
    const wall = findOverlap(probe);
    if (!wall || !wall.climbable) return false;
    const topY = wall.pos[1] + wall.size[1];
    const dh = topY - player.y;
    if (dh <= 0.15 || dh > PHYS.CLIMB_H) return false;
    const land = [px - PHYS.RADIUS, topY + PHYS.SKIN, pz - PHYS.RADIUS,
                  px + PHYS.RADIUS, topY + PHYS.HEIGHT, pz + PHYS.RADIUS];
    if (findOverlap(land)) return false;
    player.mStart = [player.x, player.y, player.z];
    player.mEnd   = [px, topY + PHYS.SKIN, pz];
    player.mantleT = PHYS.MANTLE_T;
    player.vx = player.vy = player.vz = 0;
    player.grounded = false;
    player.posture = 'mantling';
    player.lastEvent = `A escalar obstáculo: ${wall.name}`;
    return true;
  }

  function rayAABB(ox, oy, oz, dx, dy, dz, b) {
    let tmin = -Infinity, tmax = Infinity;
    const o = [ox, oy, oz], d = [dx, dy, dz];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(d[i]) < 1e-6) { if (o[i] < b[i] || o[i] > b[i + 3]) return -1; }
      else {
        let t1 = (b[i] - o[i]) / d[i], t2 = (b[i + 3] - o[i]) / d[i];
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) return -1;
      }
    }
    return tmax < 0 ? -1 : Math.max(tmin, 0);
  }

  function stepPhysics(dt, fIn, rIn, sprint, jumpPressed, interactPressed) {
    if (!sceneData) return;

    // Smooth hinge animations for Door (kind=2) and Chest lid (kind=8)
    for (const e of sceneData.entities) {
      if (e.kind === 2 || e.kind === 8) {
        if (e.animAngle === undefined) e.animAngle = 0;
        const target = e.state_open ? 1.56 : 0;
        e.animAngle += (target - e.animAngle) * Math.min(1, dt * 8.5);
      }
    }

    player.stepSmooth *= Math.exp(-18.0 * dt);
    if (Math.abs(player.stepSmooth) < 0.0005) player.stepSmooth = 0;

    // Smooth eye height transition for postures
    const targetEye = player.posture === 'sitting' ? 1.18 : (player.posture === 'lying' ? 0.90 : 1.62);
    player.eyeSmoothY += (targetEye - player.eyeSmoothY) * Math.min(1, dt * 10.0);

    // Sitting / Lying posture mode (exit cleanly without clipping!)
    if (player.posture === 'sitting' || player.posture === 'lying') {
      player.focusId = player.activeFurnitureId;
      player.focusNpcId = 0;
      player.focusLabel = player.posture === 'sitting'
        ? '[E / WASD / Espaço: Levantar da cadeira]'
        : '[E / WASD / Espaço: Levantar da cama]';
      if (interactPressed || jumpPressed || Math.abs(fIn) > 0.25 || Math.abs(rIn) > 0.25) {
        player.x = player.exitStandPos[0];
        player.y = player.exitStandPos[1];
        player.z = player.exitStandPos[2];
        depenetrateHorizontal();
        player.posture = 'standing';
        player.activeFurnitureId = 0;
        player.vx = player.vy = player.vz = 0;
        player.grounded = true;
        player.lastEvent = 'Levantou-se com estabilidade.';
      }
      return;
    }

    if (player.mantleT > 0) {
      player.mantleT = Math.max(0, player.mantleT - dt);
      const t = 1 - player.mantleT / PHYS.MANTLE_T;
      const ease = t * t * (3 - 2 * t);
      player.x = player.mStart[0] + (player.mEnd[0] - player.mStart[0]) * ease;
      player.y = player.mStart[1] + (player.mEnd[1] - player.mStart[1]) * Math.sin(t * Math.PI * 0.5);
      player.z = player.mStart[2] + (player.mEnd[2] - player.mStart[2]) * ease;
      if (player.mantleT === 0) {
        player.x = player.mEnd[0]; player.y = player.mEnd[1]; player.z = player.mEnd[2];
        player.grounded = true; player.posture = 'standing';
      }
      return;
    }

    if (player.grounded) player.coyote = PHYS.COYOTE;
    else player.coyote = Math.max(0, player.coyote - dt);
    if (jumpPressed) player.jbuf = PHYS.JBUF;
    else player.jbuf = Math.max(0, player.jbuf - dt);

    const fx = Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = Math.sin(player.yaw);
    let wx = fx * fIn + rx * rIn, wz = fz * fIn + rz * rIn;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) { wx /= wl; wz /= wl; }

    const maxSpd = sprint ? PHYS.SPRINT : PHYS.WALK;
    if (player.grounded) {
      if (wl < 0.01) {
        const drop = Math.exp(-PHYS.FRICTION * dt);
        player.vx *= drop; player.vz *= drop;
        if (Math.abs(player.vx) < 0.02) player.vx = 0;
        if (Math.abs(player.vz) < 0.02) player.vz = 0;
      } else {
        const a = 1 - Math.exp(-(PHYS.ACCEL / maxSpd) * dt);
        player.vx += (wx * maxSpd - player.vx) * a;
        player.vz += (wz * maxSpd - player.vz) * a;
      }
    } else {
      player.vx += wx * PHYS.AIR_ACCEL * dt;
      player.vz += wz * PHYS.AIR_ACCEL * dt;
      const hs = Math.hypot(player.vx, player.vz);
      if (hs > maxSpd) { player.vx *= maxSpd / hs; player.vz *= maxSpd / hs; }
    }

    if (player.jbuf > 0) {
      if (tryMantle(wx, wz)) { player.jbuf = 0; player.coyote = 0; return; }
      if (player.coyote > 0) {
        player.vy = PHYS.JUMP;
        player.grounded = false;
        player.coyote = 0; player.jbuf = 0;
        player.lastEvent = 'Salto executado.';
      }
    }

    player.vy += PHYS.GRAVITY * dt;
    resolveAxis(player.vx * dt, true);
    resolveAxis(player.vz * dt, false);
    depenetrateHorizontal();

    // Vertical resolution with inset footprint (side walls NEVER catch jumps or teleport player!)
    const vr = Math.max(0.05, PHYS.RADIUS - PHYS.VERT_INSET);
    const dy = player.vy * dt;
    const nextY = player.y + dy;
    const vbox = [player.x - vr, nextY, player.z - vr, player.x + vr, nextY + PHYS.HEIGHT, player.z + vr];

    let hitV = false, bestFloor = -Infinity, bestCeil = Infinity;
    for (const e of sceneData.entities) {
      if (!isBlocking(e)) continue;
      const eb = entityAABB(e);
      if (!strictOverlap(vbox, eb)) continue;
      if (dy <= 0) {
        if (eb[4] <= player.y + PHYS.STEP_H + 0.05) { bestFloor = Math.max(bestFloor, eb[4]); hitV = true; }
      } else {
        if (eb[1] >= player.y + PHYS.HEIGHT - 0.15) { bestCeil = Math.min(bestCeil, eb[1]); hitV = true; }
      }
    }

    if (hitV && dy <= 0 && bestFloor > -1e9) {
      player.y = bestFloor; player.vy = 0; player.grounded = true;
    } else if (hitV && dy > 0 && bestCeil < 1e9) {
      player.y = bestCeil - PHYS.HEIGHT - PHYS.SKIN; player.vy = 0;
    } else {
      player.y = nextY; player.grounded = false;
    }

    // Continuous Sloped Ramp surface follow (ZERO downward push!)
    for (const e of sceneData.entities) {
      if (e.kind !== 4) continue;
      const rb = entityAABB(e);
      if (player.x + vr > rb[0] && player.x - vr < rb[3] && player.z + vr > rb[2] && player.z - vr < rb[5]) {
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const surfY = Math.max(
          rampHeightAt(e, player.x, player.z),
          rampHeightAt(e, player.x, clamp(player.z - vr, rb[2], rb[5])),
          rampHeightAt(e, player.x, clamp(player.z + vr, rb[2], rb[5])),
          rampHeightAt(e, clamp(player.x - vr, rb[0], rb[3]), player.z),
          rampHeightAt(e, clamp(player.x + vr, rb[0], rb[3]), player.z)
        );
        if (hitV && dy <= 0 && bestFloor >= surfY) continue;
        if (player.vy <= 0.5 && player.y <= surfY + 0.20 && player.y >= surfY - PHYS.STEP_H) {
          player.y = surfY; player.vy = 0; player.grounded = true;
        }
      }
    }

    if (player.y < -15) {
      player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
      player.vx = player.vy = player.vz = 0;
    }

    // Interaction raycast (objects + NPCs!)
    const ex = player.x, ey = player.y + player.eyeSmoothY + player.stepSmooth, ez = player.z;
    const cp = Math.cos(player.pitch);
    const ldx = Math.sin(player.yaw) * cp, ldy = Math.sin(player.pitch), ldz = -Math.cos(player.yaw) * cp;

    let bestT = PHYS.INTERACT_RANGE, bestEnt = null, bestNpc = null;
    for (const e of sceneData.entities) {
      if (!e.interactable) continue;
      const b = entityAABB(e);
      const pad = [b[0]-0.08, b[1]-0.08, b[2]-0.08, b[3]+0.08, b[4]+0.08, b[5]+0.08];
      const t = rayAABB(ex, ey, ez, ldx, ldy, ldz, pad);
      if (t >= 0 && t < bestT) { bestT = t; bestEnt = e; bestNpc = null; }
    }
    for (const npc of npcs) {
      const nb = [npc.x - 0.36, npc.y, npc.z - 0.36, npc.x + 0.36, npc.y + 1.75, npc.z + 0.36];
      const t = rayAABB(ex, ey, ez, ldx, ldy, ldz, nb);
      if (t >= 0 && t < bestT) { bestT = t; bestNpc = npc; bestEnt = null; }
    }

    if (bestNpc) {
      player.focusId = 0; player.focusNpcId = bestNpc.id;
      player.focusLabel = `${bestNpc.name} (${bestNpc.role}) [E: Conversar]`;
      if (interactPressed) {
        bestNpc.state = 'react_player';
        bestNpc.stateTimer = 5.5;
        const replies = [
          `"Olá kamba! Tudo firme aqui no Test Grounds de Cúanda?"`,
          `"Experimenta sentar nas cadeiras, ligar o rádio ou examinar a lanterna do Nsambo na mesa!"`,
          `"A rampa inclinada ali ao lado ficou super suave de subir!"`,
        ];
        bestNpc.speech = replies[(bestNpc.id + Math.floor(performance.now() / 1000)) % replies.length];
        player.lastEvent = `${bestNpc.name}: ${bestNpc.speech}`;
      }
    } else if (bestEnt) {
      player.focusId = bestEnt.id; player.focusNpcId = 0;
      if (bestEnt.kind === 2) player.focusLabel = `${bestEnt.name} ${bestEnt.state_open ? '[E: Fechar]' : '[E: Abrir]'}`;
      else if (bestEnt.kind === 6) player.focusLabel = `${bestEnt.name} [E: Sentar]`;
      else if (bestEnt.kind === 7) player.focusLabel = `${bestEnt.name} [E: Deitar / Descansar]`;
      else if (bestEnt.kind === 8) player.focusLabel = `${bestEnt.name} ${bestEnt.state_open ? '[E: Fechar baú]' : '[E: Abrir baú]'}`;
      else if (bestEnt.kind === 9) player.focusLabel = `${bestEnt.name} ${bestEnt.state_open ? '[E: Desligar rádio]' : '[E: Ligar rádio]'}`;
      else player.focusLabel = `${bestEnt.name} [E: Examinar]`;

      if (interactPressed) {
        if (bestEnt.kind === 2) {
          bestEnt.state_open = !bestEnt.state_open;
          player.lastEvent = `${bestEnt.name} ${bestEnt.state_open ? 'aberta' : 'fechada'}.`;
        } else if (bestEnt.kind === 6) {
          player.exitStandPos = [player.x, player.y, player.z];
          player.x = bestEnt.pos[0]; player.y = bestEnt.pos[1]; player.z = bestEnt.pos[2];
          player.vx = player.vy = player.vz = 0; player.yaw = bestEnt.rotation_y || 0;
          player.posture = 'sitting'; player.activeFurnitureId = bestEnt.id;
          player.lastEvent = `Sentado em ${bestEnt.name} (E ou WASD para levantar).`;
        } else if (bestEnt.kind === 7) {
          player.exitStandPos = [player.x, player.y, player.z];
          player.x = bestEnt.pos[0]; player.y = bestEnt.pos[1] + 0.15; player.z = bestEnt.pos[2];
          player.vx = player.vy = player.vz = 0;
          player.posture = 'lying'; player.activeFurnitureId = bestEnt.id;
          player.lastEvent = `Deitado em ${bestEnt.name} — a recuperar energia...`;
        } else if (bestEnt.kind === 8) {
          bestEnt.state_open = !bestEnt.state_open;
          if (bestEnt.state_open && !bestEnt.looted) {
            bestEnt.looted = true;
            pendingBonusKz += 1500;
            player.lastEvent = bestEnt.interact_text || 'Baú aberto (+1 500 Kz)!';
          } else {
            player.lastEvent = bestEnt.state_open ? 'Baú aberto.' : 'Baú fechado.';
          }
        } else if (bestEnt.kind === 9) {
          bestEnt.state_open = !bestEnt.state_open;
          setRadioAudio(bestEnt.state_open);
          player.lastEvent = bestEnt.state_open
            ? 'Rádio Cúanda FM 98.4 ligado (áudio espacial ativo)!'
            : 'Rádio desligado.';
        } else {
          player.lastEvent = bestEnt.interact_text || `Examinou ${bestEnt.name}.`;
        }
      }
    } else {
      player.focusId = 0; player.focusNpcId = 0; player.focusLabel = '';
    }

    // Spatial volume attenuation for radio
    if (radioPlaying && radioGain && audioCtx && sceneData) {
      const rad = sceneData.entities.find((e) => e.kind === 9);
      if (rad) {
        const d = Math.hypot(player.x - rad.pos[0], player.z - rad.pos[2]);
        const vol = Math.max(0.015, Math.min(0.45, 1.35 / (1.0 + d * d * 0.18)));
        radioGain.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.12);
      }
    }
  }

  // ---------- Intelligent NPC System (2D A* NavGrid + Steering + Socializing + Object Use) ----------
  const NAV = { MIN: -19.5, CELL: 0.5, COLS: 78, ROWS: 78, blocked: new Uint8Array(78 * 78) };
  let npcs = [];

  function rebuildNavGrid() {
    NAV.blocked.fill(0);
    if (!sceneData) return;
    for (let gz = 0; gz < NAV.ROWS; gz++) {
      for (let gx = 0; gx < NAV.COLS; gx++) {
        if (gx <= 1 || gx >= NAV.COLS - 2 || gz <= 1 || gz >= NAV.ROWS - 2) {
          NAV.blocked[gz * NAV.COLS + gx] = 1; continue;
        }
        const wx = NAV.MIN + (gx + 0.5) * NAV.CELL;
        const wz = NAV.MIN + (gz + 0.5) * NAV.CELL;
        for (const e of sceneData.entities) {
          if (!e.solid || e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk') continue;
          if (e.kind === 2 && e.state_open) continue;
          if (e.kind === 4) continue;
          const b = entityAABB(e);
          if (b[4] <= 0.16 || b[1] >= 1.85) continue;
          if (wx + 0.38 > b[0] && wx - 0.38 < b[3] && wz + 0.38 > b[2] && wz - 0.38 < b[5]) {
            NAV.blocked[gz * NAV.COLS + gx] = 1; break;
          }
        }
      }
    }
  }
  function navWalkable(gx, gz) {
    return gx >= 0 && gx < NAV.COLS && gz >= 0 && gz < NAV.ROWS && NAV.blocked[gz * NAV.COLS + gx] === 0;
  }
  function findPathAStar(sxW, szW, gxW, gzW) {
    let sx = Math.floor((sxW - NAV.MIN) / NAV.CELL), sz = Math.floor((szW - NAV.MIN) / NAV.CELL);
    let gx = Math.floor((gxW - NAV.MIN) / NAV.CELL), gz = Math.floor((gzW - NAV.MIN) / NAV.CELL);
    const snapFree = (c) => {
      if (navWalkable(c[0], c[1])) return true;
      for (let r = 1; r <= 6; r++) {
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          if (navWalkable(c[0] + dx, c[1] + dz)) { c[0] += dx; c[1] += dz; return true; }
        }
      }
      return false;
    };
    const sc = [sx, sz], gc = [gx, gz];
    if (!snapFree(sc) || !snapFree(gc)) return null;
    [sx, sz] = sc; [gx, gz] = gc;

    const N = NAV.COLS * NAV.ROWS;
    const gScore = new Float32Array(N).fill(1e9);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const sId = sz * NAV.COLS + sx, gId = gz * NAV.COLS + gx;
    gScore[sId] = 0;
    const open = [[Math.hypot(gx - sx, gz - sz), sId]];
    const dirs = [[1,0,1],[-1,0,1],[0,1,1],[0,-1,1],[1,1,1.414],[1,-1,1.414],[-1,1,1.414],[-1,-1,1.414]];

    let found = false;
    while (open.length > 0) {
      let bestI = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bestI][0]) bestI = i;
      const cur = open[bestI][1];
      open[bestI] = open[open.length - 1]; open.pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === gId) { found = true; break; }
      const cx = cur % NAV.COLS, cz = (cur / NAV.COLS) | 0;
      for (const [dx, dz, cost] of dirs) {
        const nx = cx + dx, nz = cz + dz;
        if (!navWalkable(nx, nz)) continue;
        if (dx !== 0 && dz !== 0 && (!navWalkable(cx + dx, cz) || !navWalkable(cx, cz + dz))) continue;
        const nid = nz * NAV.COLS + nx;
        if (closed[nid]) continue;
        const tent = gScore[cur] + cost;
        if (tent < gScore[nid]) {
          came[nid] = cur; gScore[nid] = tent;
          open.push([tent + Math.hypot(gx - nx, gz - nz), nid]);
        }
      }
    }
    if (!found) return null;
    const pts = [];
    let c = gId;
    while (c !== -1 && c !== sId) {
      pts.push([NAV.MIN + ((c % NAV.COLS) + 0.5) * NAV.CELL, NAV.MIN + (((c / NAV.COLS) | 0) + 0.5) * NAV.CELL]);
      c = came[c];
    }
    pts.reverse();
    return pts;
  }

  function chooseNpcGoal(npc) {
    npc.seated = false; npc.targetEnt = null;
    const cands = [
      [-2.5, -7.2, null], [6.5, -7.2, null], [0.5, 4.0, null], [-9.2, 4.5, null], [9.2, 4.8, null]
    ];
    if (sceneData) {
      for (const e of sceneData.entities) {
        if (e.kind === 6 || e.kind === 8 || e.kind === 9 || e.kind === 5) {
          cands.push([e.pos[0], e.pos[2] + e.size[2] * 0.5 + 0.72, e]);
        }
      }
    }
    for (let t = 0; t < 6; t++) {
      const pick = cands[Math.floor(Math.random() * cands.length)];
      if (Math.hypot(pick[0] - npc.x, pick[1] - npc.z) < 2.0) continue;
      const p = findPathAStar(npc.x, npc.z, pick[0], pick[1]);
      if (p && p.length > 0) {
        npc.path = p; npc.pathIdx = 0; npc.targetEnt = pick[2];
        npc.state = 'walking'; npc.stateTimer = 15.0;
        return;
      }
    }
    npc.state = 'idle'; npc.stateTimer = 2.2;
  }

  const SOCIAL_LINES = [
    'Kamba, tudo fixe por Cúanda?',
    'A zona doméstica ficou bem organizada!',
    'Ouves o som tranquilo do rádio?',
    'Vamos continuar a explorar o laboratório.',
  ];

  function stepNpcs(dt) {
    if (!sceneData) return;
    for (const npc of npcs) {
      npc.socialCd = Math.max(0, (npc.socialCd || 0) - dt);
      npc.stateTimer -= dt;
      const dPlayer = Math.hypot(player.x - npc.x, player.z - npc.z);

      if (dPlayer < 2.8 && npc.state !== 'using_object' && npc.state !== 'react_player') {
        npc.state = 'react_player'; npc.stateTimer = 3.8; npc.vx = npc.vz = 0;
        npc.speech = npc.id === 1 ? 'Olá kamba! Bem-vindo a Cúanda.'
                   : npc.id === 2 ? 'Olá! Os novos móveis já funcionam.'
                                  : 'Tudo calmo nesta área.';
      }

      if (npc.state === 'react_player') {
        const ty = Math.atan2(player.x - npc.x, -(player.z - npc.z));
        let df = ty - npc.yaw; while (df > Math.PI) df -= 2 * Math.PI; while (df < -Math.PI) df += 2 * Math.PI;
        npc.yaw += df * Math.min(1, dt * 6);
        npc.vx *= 0.85; npc.vz *= 0.85;
        if (dPlayer > 4.2 || npc.stateTimer <= 0) chooseNpcGoal(npc);
        continue;
      }

      if (npc.state === 'walking' && npc.socialCd <= 0) {
        for (const other of npcs) {
          if (other.id === npc.id || (other.socialCd || 0) > 0) continue;
          if (other.state !== 'walking' && other.state !== 'idle') continue;
          if (Math.hypot(other.x - npc.x, other.z - npc.z) < 2.3) {
            npc.state = 'socializing'; npc.partnerId = other.id; npc.stateTimer = 4.6; npc.socialCd = 16;
            npc.speech = SOCIAL_LINES[(npc.id + Math.floor(performance.now() / 3000)) % SOCIAL_LINES.length];
            other.state = 'socializing'; other.partnerId = npc.id; other.stateTimer = 4.6; other.socialCd = 16;
            other.speech = 'Tudo ótimo, kamba! A apreciar o sol.';
            break;
          }
        }
      }

      if (npc.state === 'socializing') {
        npc.vx = npc.vz = 0;
        const p = npcs.find((o) => o.id === npc.partnerId);
        if (p) npc.yaw = Math.atan2(p.x - npc.x, -(p.z - npc.z));
        if (npc.stateTimer <= 0) { npc.partnerId = 0; chooseNpcGoal(npc); }
        continue;
      }

      if (npc.state === 'using_object') {
        npc.vx = npc.vz = 0;
        if (npc.stateTimer <= 0) { npc.seated = false; chooseNpcGoal(npc); }
        continue;
      }

      if (npc.state === 'idle') {
        npc.vx = npc.vz = 0;
        if (npc.stateTimer <= 0) chooseNpcGoal(npc);
        continue;
      }

      if (!npc.path || npc.pathIdx >= npc.path.length || npc.stateTimer <= 0) {
        if (npc.targetEnt) {
          const e = npc.targetEnt;
          npc.state = 'using_object'; npc.stateTimer = 5.0;
          if (e.kind === 6 && !(player.posture === 'sitting' && player.activeFurnitureId === e.id)) {
            npc.seated = true; npc.x = e.pos[0]; npc.z = e.pos[2]; npc.yaw = e.rotation_y || 0;
            npc.speech = `Sentado em ${e.name}.`;
          } else if (e.kind === 9) {
            npc.speech = 'A ouvir Rádio Cúanda FM.';
          } else {
            npc.speech = `A observar ${e.name}.`;
          }
          continue;
        }
        chooseNpcGoal(npc);
        continue;
      }

      const wp = npc.path[npc.pathIdx];
      const dx = wp[0] - npc.x, dz = wp[1] - npc.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.35) { npc.pathIdx++; continue; }

      let dvx = (dx / dist) * npc.walk_speed, dvz = (dz / dist) * npc.walk_speed;
      // Local avoidance (player + other NPCs + solid obstacles)
      const pdx = npc.x - player.x, pdz = npc.z - player.z, pd = Math.hypot(pdx, pdz);
      if (pd > 0.01 && pd < 1.25) { dvx += (pdx / pd) * (1.25 - pd) * 2.2; dvz += (pdz / pd) * (1.25 - pd) * 2.2; }
      for (const o of npcs) {
        if (o.id === npc.id) continue;
        const odx = npc.x - o.x, odz = npc.z - o.z, od = Math.hypot(odx, odz);
        if (od > 0.01 && od < 1.15) { dvx += (odx / od) * (1.15 - od) * 2.4; dvz += (odz / od) * (1.15 - od) * 2.4; }
      }
      for (const e of sceneData.entities) {
        if (!e.solid || e.tag === 'ground' || e.tag === 'road' || e.tag === 'sidewalk') continue;
        if (e.kind === 2 && e.state_open) continue;
        const b = entityAABB(e);
        if (b[4] <= 0.16) continue;
        const cx = Math.max(b[0], Math.min(b[3], npc.x));
        const cz = Math.max(b[2], Math.min(b[5], npc.z));
        const ax = npc.x - cx, az = npc.z - cz, ad = Math.hypot(ax, az);
        if (ad > 0.001 && ad < 0.56) { dvx += (ax / ad) * (0.56 - ad) * 4.5; dvz += (az / ad) * (0.56 - ad) * 4.5; }
      }

      const dSpd = Math.hypot(dvx, dvz);
      if (dSpd > npc.walk_speed * 1.25) { dvx *= (npc.walk_speed * 1.25) / dSpd; dvz *= (npc.walk_speed * 1.25) / dSpd; }
      const steer = Math.min(1, dt * 6.5);
      npc.vx += (dvx - npc.vx) * steer;
      npc.vz += (dvz - npc.vz) * steer;
      npc.x = Math.max(-18.2, Math.min(18.2, npc.x + npc.vx * dt));
      npc.z = Math.max(-18.2, Math.min(18.2, npc.z + npc.vz * dt));

      const spd = Math.hypot(npc.vx, npc.vz);
      if (spd > 0.12) {
        const ty = Math.atan2(npc.vx, -npc.vz);
        let df = ty - npc.yaw; while (df > Math.PI) df -= 2 * Math.PI; while (df < -Math.PI) df += 2 * Math.PI;
        npc.yaw += df * Math.min(1, dt * 8.0);
        npc.walkPhase = (npc.walkPhase || 0) + dt * spd * 4.2;
      }
    }
  }

  // ---------- Compound Drawing Helpers (Multi-Part Furniture + Articulated 3D NPCs) ----------
  let activePass = 'main';
  let curVP = null, curLightVP = null;

  function drawVAO(vaoInfo, model, matName, tint, uvScale, uvMode, boxSize, highlight, useTex = true) {
    if (activePass === 'shadow') {
      gl.uniformMatrix4fv(sLoc.model, false, model);
      gl.bindVertexArray(vaoInfo.vao);
      gl.drawElements(gl.TRIANGLES, vaoInfo.count, vaoInfo.idxType, 0);
      return;
    }
    gl.uniformMatrix4fv(mLoc.model, false, model);
    gl.uniform3fv(mLoc.tint, tint);
    gl.uniform2f(mLoc.uvScale, uvScale[0], uvScale[1]);
    gl.uniform1i(mLoc.uvMode, uvMode);
    gl.uniform3f(mLoc.boxSize, boxSize[0], boxSize[1], boxSize[2]);
    gl.uniform1f(mLoc.highlight, highlight);
    gl.uniform1i(mLoc.useTex, useTex ? 1 : 0);
    if (useTex) {
      const tex = textures.get(matName) || textures.get('concrete');
      if (tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); }
    }
    gl.bindVertexArray(vaoInfo.vao);
    gl.drawElements(gl.TRIANGLES, vaoInfo.count, vaoInfo.idxType, 0);
  }

  function drawPart(parentM, lx, ly, lz, sx, sy, sz, mat, tint, hl = 0, useTex = true) {
    const m = mat4.mul(parentM, mat4.mul(mat4.translate(lx, ly, lz), mat4.scale(sx, sy, sz)));
    drawVAO(unitBoxVAO, m, mat, tint, [0.5, 0.5], 0, [sx, sy, sz], hl, useTex);
  }

  function renderEntity(e) {
    const hl = (e.id === player.focusId) ? 1.0 : 0.0;
    const c = e.color;

    // 1. GLB mesh (Reference cube + 4 Nsambo PSX props!)
    if (e.mesh_index >= 0 && glbVAOs[e.mesh_index]) {
      const sc = e.glb_scale || 1.0;
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      m = mat4.mul(m, mat4.scale(sc, sc, sc));
      drawVAO(glbVAOs[e.mesh_index], m, e.material, c, [1, 1], 1, e.size, hl, true);
      return;
    }

    // 2. Sloped Ramp (kind = 4)
    if (e.kind === 4) {
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.scale(e.size[0], e.size[1], e.size[2]));
      drawVAO(unitRampVAO, m, e.material, c, [0.5, 0.5], 0, e.size, hl, true);
      return;
    }

    // 3. Hinged Door (kind = 2) — local UV moves WITH door, ZERO texture swimming!
    if (e.kind === 2) {
      const hx = e.pos[0] - e.size[0] * 0.5;
      let m = mat4.translate(hx, e.pos[1], e.pos[2]);
      m = mat4.mul(m, mat4.rotateY(e.animAngle || 0));
      m = mat4.mul(m, mat4.translate(e.size[0] * 0.5, 0, 0));
      m = mat4.mul(m, mat4.scale(e.size[0], e.size[1], e.size[2]));
      drawVAO(unitBoxVAO, m, e.material, c, [0.5, 0.5], 0, e.size, hl, true);
      return;
    }

    // 4. Compound Table (kind = 5): tabletop + 4 sturdy legs + apron
    if (e.kind === 5) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      const topT = 0.06, legW = 0.07;
      drawPart(base, 0, h - topT, 0, w, topT, d, e.material, c, hl);
      drawPart(base, 0, h - topT - 0.07, 0, w - 0.14, 0.07, d - 0.14, 'wood', [0.85, 0.78, 0.70], hl);
      const lx = w * 0.5 - 0.08, lz = d * 0.5 - 0.08;
      drawPart(base, -lx, 0, -lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0, -lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base, -lx, 0,  lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0,  lz, legW, h - topT, legW, 'wood', [0.85, 0.78, 0.70], hl);
      return;
    }

    // 5. Compound Chair (kind = 6): 4 legs + seat + cushion + backrest
    if (e.kind === 6) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      const seatY = 0.45, legW = 0.055;
      const lx = w * 0.5 - 0.05, lz = d * 0.5 - 0.05;
      drawPart(base, -lx, 0, -lz, legW, seatY, legW, 'wood', c, hl);
      drawPart(base,  lx, 0, -lz, legW, seatY, legW, 'wood', c, hl);
      drawPart(base, -lx, 0,  lz, legW, h,     legW, 'wood', c, hl);
      drawPart(base,  lx, 0,  lz, legW, h,     legW, 'wood', c, hl);
      drawPart(base, 0, seatY, 0, w, 0.05, d, 'wood_light', c, hl);
      drawPart(base, 0, seatY + 0.05, 0, w - 0.08, 0.035, d - 0.08, 'fabric', [0.95, 0.76, 0.56], hl);
      drawPart(base, 0, seatY + 0.18, lz, w - 0.06, 0.28, 0.045, 'wood_light', c, hl);
      return;
    }

    // 6. Compound Bed (kind = 7): wooden frame + headboard + mattress + woven blanket + pillow
    if (e.kind === 7) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      drawPart(base, 0, 0.12, 0, w, 0.16, d, 'wood', [0.88, 0.80, 0.72], hl);
      // 4 legs
      const lx = w * 0.5 - 0.06, lz = d * 0.5 - 0.06;
      drawPart(base, -lx, 0, -lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0, -lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base, -lx, 0,  lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      drawPart(base,  lx, 0,  lz, 0.08, 0.28, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      // Headboard
      drawPart(base, 0, 0.12, -d * 0.5 + 0.04, w, 0.82, 0.08, 'wood', [0.85, 0.78, 0.70], hl);
      // Mattress
      drawPart(base, 0, 0.28, 0.02, w - 0.08, 0.22, d - 0.12, 'plaster', [0.96, 0.94, 0.90], hl);
      // Woven Blanket
      drawPart(base, 0, 0.30, 0.24, w - 0.04, 0.23, d * 0.68, 'fabric', [0.95, 0.98, 1.0], hl);
      // Pillow
      drawPart(base, 0, 0.50, -d * 0.5 + 0.34, w * 0.65, 0.12, 0.38, 'plaster', [1.0, 0.98, 0.95], hl);
      return;
    }

    // 7. Compound Chest (kind = 8): wooden chest + brass trim + animated hinged lid!
    if (e.kind === 8) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      const bodyH = h * 0.70, lidH = h * 0.30;
      drawPart(base, 0, 0, 0, w, bodyH, d, 'wood', c, hl);
      // Brass clasp
      drawPart(base, 0, bodyH - 0.09, d * 0.5 + 0.015, 0.12, 0.14, 0.03, 'glb_checker', [1.0, 0.84, 0.38], hl);
      // Hinged lid rotating around back top edge (z = -d/2, y = bodyH)
      let lidM = mat4.mul(base, mat4.translate(0, bodyH, -d * 0.5));
      lidM = mat4.mul(lidM, mat4.rotateX(-(e.animAngle || 0) * 0.92));
      lidM = mat4.mul(lidM, mat4.translate(0, 0, d * 0.5));
      drawPart(lidM, 0, 0, 0, w + 0.02, lidH, d + 0.02, 'wood_light', [0.95, 0.88, 0.76], hl);
      return;
    }

    // 8. Compound Radio (kind = 9): body + speaker grille + glowing LED + antenna
    if (e.kind === 9) {
      const base = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      const [w, h, d] = e.size;
      drawPart(base, 0, 0, 0, w, h, d, 'metal_dark', [0.85, 0.82, 0.78], hl);
      drawPart(base, -w * 0.18, 0.04, d * 0.5 + 0.008, w * 0.48, h * 0.65, 0.015, 'wood', [0.55, 0.45, 0.36], hl);
      // Power LED (green when ON, dark red when OFF)
      const ledCol = e.state_open ? [0.22, 1.0, 0.45] : [0.50, 0.14, 0.14];
      drawPart(base, w * 0.30, h * 0.58, d * 0.5 + 0.01, 0.045, 0.045, 0.015, 'plaster', ledCol, hl, false);
      // Antenna
      drawPart(base, w * 0.36, h, -d * 0.2, 0.014, 0.32, 0.014, 'metal_dark', [0.88, 0.90, 0.94], hl, false);
      return;
    }

    // 9. Standard Architectural Box (Road uses centered UV mode 2; everything else aligned local mode 0)
    const uvMode = (e.material === 'asphalt') ? 2 : 0;
    const uvScale = e.material === 'concrete' ? [0.35, 0.35] : [0.5, 0.5];
    const m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.scale(e.size[0], e.size[1], e.size[2]));
    drawVAO(unitBoxVAO, m, e.material, c, uvScale, uvMode, e.size, hl, true);
  }

  function renderNpc(npc) {
    const hl = (npc.id === player.focusNpcId) ? 1.0 : 0.0;
    const spd = Math.hypot(npc.vx || 0, npc.vz || 0);
    const swing = npc.seated ? 0 : Math.sin(npc.walkPhase || 0) * Math.min(1, spd / 1.4) * 0.55;
    const bob = npc.seated ? 0 : Math.abs(Math.sin(npc.walkPhase || 0)) * Math.min(1, spd / 1.4) * 0.04;
    const hipY = npc.seated ? 0.52 : (0.78 + bob);

    const root = mat4.mul(mat4.translate(npc.x, npc.y, npc.z), mat4.rotateY(npc.yaw));

    // Legs (articulated hip rotation when walking or seated!)
    const lLegM = mat4.mul(root, mat4.mul(mat4.translate(-0.11, hipY, 0), mat4.rotateX(npc.seated ? -1.42 : swing)));
    drawPart(lLegM, 0, -0.76, 0, 0.16, 0.76, 0.17, 'fabric', npc.pants, hl, false);
    const rLegM = mat4.mul(root, mat4.mul(mat4.translate( 0.11, hipY, 0), mat4.rotateX(npc.seated ? -1.42 : -swing)));
    drawPart(rLegM, 0, -0.76, 0, 0.16, 0.76, 0.17, 'fabric', npc.pants, hl, false);

    // Torso
    drawPart(root, 0, hipY, 0, 0.42, 0.58, 0.24, 'fabric', npc.shirt, hl, false);

    // Arms (opposite swing to legs)
    const lArmM = mat4.mul(root, mat4.mul(mat4.translate(-0.28, hipY + 0.52, 0), mat4.rotateX(npc.seated ? -0.55 : -swing * 0.85)));
    drawPart(lArmM, 0, -0.52, 0, 0.13, 0.54, 0.14, 'fabric', npc.shirt, hl, false);
    drawPart(lArmM, 0, -0.60, 0, 0.11, 0.10, 0.11, 'plaster', npc.skin, hl, false);

    const rArmM = mat4.mul(root, mat4.mul(mat4.translate( 0.28, hipY + 0.52, 0), mat4.rotateX(npc.seated ? -0.55 : swing * 0.85)));
    drawPart(rArmM, 0, -0.52, 0, 0.13, 0.54, 0.14, 'fabric', npc.shirt, hl, false);
    drawPart(rArmM, 0, -0.60, 0, 0.11, 0.10, 0.11, 'plaster', npc.skin, hl, false);

    // Head + dark hair cap
    drawPart(root, 0, hipY + 0.60, 0, 0.26, 0.27, 0.26, 'plaster', npc.skin, hl, false);
    drawPart(root, 0, hipY + 0.82, 0.01, 0.27, 0.08, 0.27, 'metal_dark', [0.14, 0.12, 0.11], hl, false);
  }

  // ---------- Input ----------
  const keys = new Set();
  let queuedJump = false, queuedInteract = false;

  canvas.addEventListener('click', () => {
    if (!pointerLocked) enterGame();
  });
  canvas.addEventListener('mousedown', (e) => {
    if (!pointerLocked) { draggingLook = true; lastMouseX = e.clientX; lastMouseY = e.clientY; }
  });
  window.addEventListener('mouseup', () => { draggingLook = false; });
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = (document.pointerLockElement === canvas);
  });
  document.addEventListener('mousemove', (e) => {
    if (pointerLocked) {
      player.yaw += e.movementX * 0.0022;
      player.pitch = Math.max(-1.42, Math.min(1.42, player.pitch - e.movementY * 0.0022));
    } else if (draggingLook) {
      const dx = e.clientX - lastMouseX, dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX; lastMouseY = e.clientY;
      player.yaw += dx * 0.004;
      player.pitch = Math.max(-1.42, Math.min(1.42, player.pitch - dy * 0.004));
    }
  });
  window.addEventListener('keydown', (e) => {
    const code = e.code;
    if (code === 'Space' && !keys.has('Space')) { queuedJump = true; e.preventDefault(); }
    if (code === 'KeyE' && !keys.has('KeyE')) queuedInteract = true;
    if (code === 'KeyP') togglePsx();
    if (code === 'KeyR') resetPlayer();
    keys.add(code);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  function togglePsx() {
    psxMode = !psxMode;
    document.getElementById('btn-psx').textContent = `PSX: ${psxMode ? 'ON' : 'OFF'}`;
  }
  document.getElementById('btn-psx').addEventListener('click', togglePsx);

  async function resetPlayer() {
    if (sceneData) {
      player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
      player.vx = player.vy = player.vz = 0; player.yaw = sceneData.spawn_yaw || 0; player.pitch = -0.06;
      player.posture = 'standing'; player.activeFurnitureId = 0;
      player.lastEvent = 'Jogador reposto no ponto inicial.';
    }
    fetch('/api/reset', { method: 'POST' }).catch(() => {});
  }
  document.getElementById('btn-reset').addEventListener('click', resetPlayer);
  document.getElementById('btn-reload').addEventListener('click', async () => {
    const res = await fetch('/api/reload', { method: 'POST' });
    applyScene(await res.json());
    player.lastEvent = 'Cena recarregada a quente (Hot-Reload).';
  });

  function applyScene(data) {
    sceneData = data;
    glbVAOs = (data.meshes || []).map((m) => createMeshVAO(m.positions, m.normals, m.uvs, m.indices));
    for (const mat of (data.materials || [])) {
      if (!textures.has(mat)) loadMaterialTexture(mat);
    }
    npcs = (data.npcs || []).map((n) => ({
      id: n.id, name: n.name, role: n.role,
      x: n.pos[0], y: n.pos[1], z: n.pos[2], vx: 0, vz: 0,
      yaw: n.yaw || 0, walk_speed: n.walk_speed || 1.65,
      shirt: n.shirt, pants: n.pants, skin: n.skin,
      speech: n.speech || '', state: 'idle', stateTimer: 0.4,
      walkPhase: 0, seated: false, socialCd: 3.0
    }));
    rebuildNavGrid();
    for (const n of npcs) chooseNpcGoal(n);

    document.getElementById('engine-info').textContent =
      `${data.engine} | ${data.entities.length} entidades | ${data.meshes.length} GLBs | ${npcs.length} NPCs`;
    const b = document.getElementById('audit-badge');
    if (data.audit && data.audit.passed) {
      b.textContent = `AUDIT OK (${data.audit.total_triangles} tris)`;
      b.style.color = '#7ae9b1';
    } else {
      b.textContent = `AUDIT ERR (${data.audit ? data.audit.error_count : '?'})`;
      b.style.color = '#ff8b8b';
    }
  }

  async function init() {
    const res = await fetch('/api/scene');
    applyScene(await res.json());
    player.x = sceneData.spawn[0]; player.y = sceneData.spawn[1]; player.z = sceneData.spawn[2];
    player.yaw = sceneData.spawn_yaw || 0;
    const st = await fetch('/api/state');
    serverState = await st.json();
    requestAnimationFrame(frame);
  }

  let syncAccum = 0;
  function syncBackend(dt, sprint) {
    syncAccum += dt;
    if (syncAccum < 0.25) return;
    const elapsed = syncAccum; syncAccum = 0;
    const bonus = pendingBonusKz; pendingBonusKz = 0;
    fetch('/api/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
        sprint, resting: player.posture === 'lying', bonus_kz: bonus, dt: elapsed
      })
    }).then((r) => r.json()).then((d) => { serverState = d; }).catch(() => {});
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(window.innerWidth * dpr), h = Math.floor(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  let lastT = performance.now(), physAcc = 0, fpsFrames = 0, fpsTimer = 0, fpsVal = 60;
  const FIXED_DT = 1 / 120;

  function frame(now) {
    resize();
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    let fIn = 0, rIn = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) fIn += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fIn -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) rIn += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) rIn -= 1;
    const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');

    physAcc += dt;
    while (physAcc >= FIXED_DT) {
      stepPhysics(FIXED_DT, fIn, rIn, sprint, queuedJump, queuedInteract);
      queuedJump = false; queuedInteract = false;
      physAcc -= FIXED_DT;
    }
    stepNpcs(dt);
    syncBackend(dt, sprint);

    const lightView = mat4.lookAt([15, 25, 13], [0, 0, -2], [0, 1, 0]);
    const lightProj = mat4.ortho(-24, 24, -24, 24, 1, 64);
    curLightVP = mat4.mul(lightProj, lightView);

    // Pass 1: 2048x2048 Shadow Map
    gl.enable(gl.DEPTH_TEST);
    if (shadowOK) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFBO);
      gl.viewport(0, 0, SHADOW_RES, SHADOW_RES);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadowProg);
      gl.uniformMatrix4fv(sLoc.lightVP, false, curLightVP);
      activePass = 'shadow';
      if (sceneData) {
        for (const e of sceneData.entities) renderEntity(e);
        for (const n of npcs) renderNpc(n);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // Pass 2: Main Coherent Modernized-PSX Forward Render
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.68, 0.79, 0.91, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const eye = [player.x, player.y + player.eyeSmoothY + player.stepSmooth, player.z];
    const cp = Math.cos(player.pitch);
    const target = [eye[0] + Math.sin(player.yaw) * cp, eye[1] + Math.sin(player.pitch), eye[2] - Math.cos(player.yaw) * cp];
    const proj = mat4.perspective(68 * Math.PI / 180, canvas.width / Math.max(1, canvas.height), 0.08, 160);
    curVP = mat4.mul(proj, mat4.lookAt(eye, target, [0, 1, 0]));

    gl.useProgram(mainProg);
    gl.uniformMatrix4fv(mLoc.vp, false, curVP);
    gl.uniformMatrix4fv(mLoc.lightVP, false, curLightVP);
    gl.uniform3fv(mLoc.camPos, eye);
    gl.uniform1i(mLoc.psxMode, psxMode ? 1 : 0);
    gl.uniform1i(mLoc.hasShadow, shadowOK ? 1 : 0);
    gl.uniform1i(mLoc.tex, 0);
    gl.uniform1i(mLoc.shadowMap, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);

    activePass = 'main';
    if (sceneData) {
      for (const e of sceneData.entities) renderEntity(e);
      for (const n of npcs) renderNpc(n);
    }

    // HUD
    fpsFrames++; fpsTimer += dt;
    if (fpsTimer >= 0.35) { fpsVal = Math.round(fpsFrames / fpsTimer); fpsFrames = 0; fpsTimer = 0; }
    const posturePt = player.posture === 'sitting' ? 'Sentado'
                    : player.posture === 'lying' ? 'Deitado (a descansar)'
                    : player.posture === 'mantling' ? 'A escalar'
                    : (player.grounded ? 'Em pé (no chão)' : 'No ar');
    document.getElementById('telemetry').textContent =
      `Pos: (${player.x.toFixed(2)}, ${player.y.toFixed(2)}, ${player.z.toFixed(2)}) m | ${posturePt}`;
    document.getElementById('perf-line').textContent =
      `FPS: ${fpsVal} | Física 120Hz | PSX Modernizado: ${psxMode ? 'ON' : 'OFF'} | Rádio: ${radioPlaying ? 'ON' : 'OFF'}`;

    const prompt = document.getElementById('interact-prompt');
    if (player.focusLabel) { prompt.style.display = 'block'; prompt.textContent = player.focusLabel; }
    else prompt.style.display = 'none';
    document.getElementById('event-banner').textContent = player.lastEvent;

    const npcEl = document.getElementById('npc-list');
    npcEl.innerHTML = npcs.map((n) => {
      const st = n.seated ? 'Sentado'
               : n.state === 'socializing' ? 'A conversar'
               : n.state === 'react_player' ? 'A cumprimentar'
               : n.state === 'using_object' ? 'A usar objeto'
               : 'A caminhar (A*)';
      return `<div class="npc-row"><span class="npc-tag">${n.name}</span> (${st}): ${n.speech}</div>`;
    }).join('');

    if (serverState && serverState.gameplay) {
      const g = serverState.gameplay;
      document.getElementById('kz-val').textContent = `${Number(g.kwanza).toLocaleString('pt-PT')} Kz`;
      document.getElementById('sec-val').textContent = `(${serverState.sector.x}, ${serverState.sector.z})`;
      document.getElementById('bar-energy').style.width = `${Math.max(0, Math.min(100, g.energy))}%`;
      document.getElementById('bar-hunger').style.width = `${Math.max(0, Math.min(100, g.hunger))}%`;
      document.getElementById('bar-hydro').style.width  = `${Math.max(0, Math.min(100, g.hydration))}%`;
    }

    requestAnimationFrame(frame);
  }

  init().catch((err) => {
    document.getElementById('event-banner').textContent = `Erro ao iniciar: ${err.message}`;
  });
})();
