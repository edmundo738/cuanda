(() => {
  "use strict";

  const canvas = document.getElementById("viewport");
  const gl = canvas.getContext("webgl2", { antialias: true, powerPreference: "high-performance" });
  if (!gl) {
    document.getElementById("hud-event").textContent = "WebGL2 indisponível neste navegador.";
    return;
  }

  // =========================================================================
  // 1. SHADERS: Sky Dome + 1024x1024 Directional Shadow Map + Textured PSX PBR
  // =========================================================================
  const SKY_VS = `#version 300 es
  precision highp float;
  out vec2 v_ndc;
  void main() {
    vec2 verts[3] = vec2[](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
    v_ndc = verts[gl_VertexID];
    gl_Position = vec4(v_ndc, 0.9999, 1.0);
  }`;

  const SKY_FS = `#version 300 es
  precision highp float;
  in vec2 v_ndc;
  uniform mat4 u_inv_vp;
  uniform vec3 u_cam_pos;
  uniform vec3 u_sun_dir;
  out vec4 out_color;
  void main() {
    vec4 wp = u_inv_vp * vec4(v_ndc, 1.0, 1.0);
    vec3 dir = normalize(wp.xyz / wp.w - u_cam_pos);
    float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 zenith  = vec3(0.16, 0.42, 0.76);
    vec3 horizon = vec3(0.86, 0.80, 0.69);
    vec3 ground  = vec3(0.42, 0.39, 0.35);
    vec3 sky = dir.y >= 0.0
      ? mix(horizon, zenith, pow(clamp(dir.y, 0.0, 1.0), 0.55))
      : mix(horizon, ground, clamp(-dir.y * 4.0, 0.0, 1.0));
    float sunDot = max(dot(dir, normalize(u_sun_dir)), 0.0);
    sky += vec3(1.0, 0.92, 0.72) * (pow(sunDot, 220.0) * 1.4 + pow(sunDot, 14.0) * 0.22);
    out_color = vec4(sky, 1.0);
  }`;

  const SHADOW_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 a_pos;
  uniform mat4 u_light_mvp;
  void main() {
    gl_Position = u_light_mvp * vec4(a_pos, 1.0);
  }`;

  const SHADOW_FS = `#version 300 es
  precision highp float;
  void main() {}`;

  const MAIN_VS = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 a_pos;
  layout(location = 1) in vec3 a_normal;
  layout(location = 2) in vec2 a_uv;

  uniform mat4 u_mvp;
  uniform mat4 u_model;
  uniform mat4 u_light_vp;
  uniform float u_psx_snap;

  out vec3 v_world_pos;
  out vec3 v_normal;
  out vec2 v_uv;
  out vec4 v_shadow_coord;

  void main() {
    vec4 world = u_model * vec4(a_pos, 1.0);
    v_world_pos = world.xyz;
    v_normal = normalize(mat3(u_model) * a_normal);
    v_uv = a_uv;
    v_shadow_coord = u_light_vp * world;

    vec4 clip = u_mvp * vec4(a_pos, 1.0);
    if (u_psx_snap > 0.5) {
      vec2 grid = vec2(260.0, 160.0);
      clip.xy = floor((clip.xy / clip.w) * grid + 0.5) / grid * clip.w;
    }
    gl_Position = clip;
  }`;

  const MAIN_FS = `#version 300 es
  precision highp float;
  in vec3 v_world_pos;
  in vec3 v_normal;
  in vec2 v_uv;
  in vec4 v_shadow_coord;

  uniform sampler2D u_tex;
  uniform sampler2D u_shadow_map;
  uniform vec3 u_color;
  uniform vec3 u_cam_pos;
  uniform vec3 u_sun_dir;
  uniform float u_use_world_uv;
  uniform float u_uv_scale;
  uniform float u_shadows_on;

  out vec4 out_color;

  float sampleShadow(vec4 sc, float ndotl) {
    if (u_shadows_on < 0.5) return 1.0;
    vec3 proj = sc.xyz / sc.w * 0.5 + 0.5;
    if (proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0 || proj.z > 1.0) {
      return 1.0;
    }
    float bias = max(0.0022 * (1.0 - ndotl), 0.0008);
    vec2 texel = 1.0 / vec2(textureSize(u_shadow_map, 0));
    float lit = 0.0;
    for (int y = -1; y <= 1; ++y) {
      for (int x = -1; x <= 1; ++x) {
        float d = texture(u_shadow_map, proj.xy + vec2(x, y) * texel).r;
        lit += (proj.z - bias <= d) ? 1.0 : 0.0;
      }
    }
    return mix(0.42, 1.0, lit / 9.0);
  }

  void main() {
    vec3 n = normalize(v_normal);
    vec2 uv = v_uv;
    if (u_use_world_uv > 0.5) {
      vec3 an = abs(n);
      if (an.y > 0.65) {
        uv = v_world_pos.xz * u_uv_scale;
      } else if (an.x > 0.65) {
        uv = v_world_pos.zy * u_uv_scale;
      } else {
        uv = v_world_pos.xy * u_uv_scale;
      }
    }

    vec3 texel = texture(u_tex, uv).rgb * u_color;
    vec3 sunDir = normalize(u_sun_dir);
    float ndotl = max(dot(n, sunDir), 0.0);
    float shadow = sampleShadow(v_shadow_coord, ndotl);

    // Warm Luanda daylight + sky bounce hemisphere + soft ground AO
    vec3 hemi = mix(vec3(0.32, 0.28, 0.25), vec3(0.44, 0.50, 0.58), n.y * 0.5 + 0.5);
    float contactAO = mix(0.84, 1.0, clamp(v_world_pos.y * 1.4, 0.0, 1.0));
    vec3 direct = vec3(1.04, 0.98, 0.88) * ndotl * shadow * 0.78;
    vec3 lit = texel * (hemi * contactAO + direct);

    float dist = length(v_world_pos - u_cam_pos);
    float fog = clamp((dist - 22.0) / 72.0, 0.0, 0.72);
    vec3 fogColor = vec3(0.85, 0.79, 0.69);
    vec3 col = mix(lit, fogColor, fog);

    // Subtle filmic curve
    col = col / (col + vec3(0.85)) * 1.65;
    out_color = vec4(clamp(col, 0.0, 1.0), 1.0);
  }`;

  function compileProgram(vs, fs) {
    const mk = (t, s) => {
      const sh = gl.createShader(t);
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }

  const skyProg = compileProgram(SKY_VS, SKY_FS);
  const shadowProg = compileProgram(SHADOW_VS, SHADOW_FS);
  const mainProg = compileProgram(MAIN_VS, MAIN_FS);
  const emptyVao = gl.createVertexArray();

  // =========================================================================
  // 2. SHADOW MAP FRAMEBUFFER (1024x1024 depth texture)
  // =========================================================================
  const SHADOW_RES = 1024;
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_RES, SHADOW_RES, 0,
                gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const shadowFbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // =========================================================================
  // 3. GEOMETRY + TEXTURE LOADER (C++20 Baked Seamless BMP Textures)
  // =========================================================================
  function createMeshVao(positions, normals, uvs, indices) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const pbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const nbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(normals), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);

    const ubo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ubo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uvs), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    return { vao, count: indices.length };
  }

  function createUnitBox() {
    const p = [
      -0.5,0,0.5,  0.5,0,0.5,  0.5,1,0.5, -0.5,1,0.5,
       0.5,0,-0.5,-0.5,0,-0.5,-0.5,1,-0.5, 0.5,1,-0.5,
       0.5,0,0.5,  0.5,0,-0.5, 0.5,1,-0.5, 0.5,1,0.5,
      -0.5,0,-0.5,-0.5,0,0.5, -0.5,1,0.5, -0.5,1,-0.5,
      -0.5,1,0.5,  0.5,1,0.5,  0.5,1,-0.5,-0.5,1,-0.5,
      -0.5,0,-0.5, 0.5,0,-0.5, 0.5,0,0.5, -0.5,0,0.5,
    ];
    const n = [
      0,0,1, 0,0,1, 0,0,1, 0,0,1,
      0,0,-1,0,0,-1,0,0,-1,0,0,-1,
      1,0,0, 1,0,0, 1,0,0, 1,0,0,
      -1,0,0,-1,0,0,-1,0,0,-1,0,0,
      0,1,0, 0,1,0, 0,1,0, 0,1,0,
      0,-1,0,0,-1,0,0,-1,0,0,-1,0,
    ];
    const uv = [];
    for (let f = 0; f < 6; f++) uv.push(0,0, 1,0, 1,1, 0,1);
    const idx = [];
    for (let f = 0; f < 6; f++) {
      const b = f * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    return createMeshVao(p, n, uv, idx);
  }

  const unitBox = createUnitBox();
  const textures = new Map();

  function makeFallbackTex() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([190, 185, 175]));
    return t;
  }
  const fallbackTex = makeFallbackTex();

  async function loadMaterialTexture(matName) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); // Crisp PSX modernized look
        textures.set(matName, tex);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = `/api/tex/${encodeURIComponent(matName)}.bmp`;
    });
  }

  // =========================================================================
  // 4. MATRIX MATH (Column-major WebGL2, zero allocations in hot loops)
  // =========================================================================
  function mat4Mul(a, b, out = new Float32Array(16)) {
    for (let c = 0; c < 4; c++) {
      const bc0 = b[c*4], bc1 = b[c*4+1], bc2 = b[c*4+2], bc3 = b[c*4+3];
      out[c*4+0] = a[0]*bc0 + a[4]*bc1 + a[8]*bc2  + a[12]*bc3;
      out[c*4+1] = a[1]*bc0 + a[5]*bc1 + a[9]*bc2  + a[13]*bc3;
      out[c*4+2] = a[2]*bc0 + a[6]*bc1 + a[10]*bc2 + a[14]*bc3;
      out[c*4+3] = a[3]*bc0 + a[7]*bc1 + a[11]*bc2 + a[15]*bc3;
    }
    return out;
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const nf = 1.0 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  }

  function mat4Ortho(l, r, b, t, n, f) {
    return new Float32Array([
      2/(r-l), 0, 0, 0,
      0, 2/(t-b), 0, 0,
      0, 0, -2/(f-n), 0,
      -(r+l)/(r-l), -(t+b)/(t-b), -(f+n)/(f-n), 1,
    ]);
  }

  function mat4LookAt(eye, target) {
    let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    let sx = -fz, sy = 0, sz = fx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    const ux = sy * fz - sz * fy;
    const uy = sz * fx - sx * fz;
    const uz = sx * fy - sy * fx;
    return new Float32Array([
      sx, ux, -fx, 0,
      sy, uy, -fy, 0,
      sz, uz, -fz, 0,
      -(sx*eye[0] + sy*eye[1] + sz*eye[2]),
      -(ux*eye[0] + uy*eye[1] + uz*eye[2]),
       (fx*eye[0] + fy*eye[1] + fz*eye[2]),
      1,
    ]);
  }

  function mat4Invert(m) {
    const inv = new Float32Array(16);
    inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
    inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
    inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
    inv[12]= -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
    inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
    inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
    inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
    inv[13]= m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
    inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
    inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
    inv[10]= m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
    inv[14]= -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
    inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
    inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
    inv[11]= -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
    inv[15]= m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
    let det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
    det = det ? 1.0 / det : 1.0;
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  }

  function mat4Entity(e) {
    if (e.kind === 2) {
      // Smoothly rotating hinged door around left jamb (pos.x - size.x*0.5)
      const angle = e.doorAngle || 0.0;
      const hx = e.pos[0] - e.size[0] * 0.5;
      const hz = e.pos[2];
      const c = Math.cos(angle), s = Math.sin(angle);
      const sx = e.size[0], sy = e.size[1], sz = e.size[2];
      // T(hinge) * Ry(angle) * T(+sx/2, 0, 0) * S(sx, sy, sz)
      const cx = hx + c * (sx * 0.5);
      const cz = hz - s * (sx * 0.5);
      return new Float32Array([
        c * sx,  0, -s * sx, 0,
        0,       sy, 0,      0,
        s * sz,  0,  c * sz, 0,
        cx, e.pos[1], cz,    1,
      ]);
    }
    const sx = e.kind === 1 ? 1 : e.size[0];
    const sy = e.kind === 1 ? 1 : e.size[1];
    const sz = e.kind === 1 ? 1 : e.size[2];
    return new Float32Array([
      sx, 0, 0, 0,
      0, sy, 0, 0,
      0, 0, sz, 0,
      e.pos[0], e.pos[1], e.pos[2], 1,
    ]);
  }

  // =========================================================================
  // 5. AAA 120 Hz LOCAL FIXED-TIMESTEP PHYSICS (ZERO NETWORK STUTTER!)
  // =========================================================================
  const PHYS = {
    FIXED_DT: 1 / 120,
    GRAVITY: -24.0,
    WALK_SPEED: 4.8,
    SPRINT_SPEED: 8.0,
    GROUND_ACCEL: 52.0,
    GROUND_FRICTION: 12.0,
    AIR_ACCEL: 14.0,
    JUMP_VEL: 7.8,
    COYOTE_TIME: 0.12,
    JUMP_BUFFER: 0.14,
    STEP_HEIGHT: 0.42,
    MAX_CLIMB: 1.65,
    MANTLE_DUR: 0.24,
    INTERACT_RANGE: 3.4,
    RADIUS: 0.35,
    HEIGHT: 1.75,
    EYE_HEIGHT: 1.58,
  };

  let sceneData = null;
  let entities = [];
  let glbVaos = [];
  let spawnPos = [0, 0, 7.5];

  const player = {
    x: 0, y: 0, z: 7.5,
    prevX: 0, prevY: 0, prevZ: 7.5,
    vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: -0.06,
    grounded: true,
    climbing: false,
    coyoteTimer: 0,
    jumpBuffer: 0,
    stepSmoothY: 0,
    landDip: 0,
    landDipVel: 0,
    bobPhase: 0,
    bobAmp: 0,
    fovDeg: 68,
    mantleTimer: 0,
    mantleStart: [0, 0, 0],
    mantleEnd: [0, 0, 0],
    focusedId: 0,
    focusedLabel: "",
    lastEvent: "Motor C++20 + Física 120 Hz prontos.",
  };

  const gameplay = {
    kwanza: 25000,
    energy: 100,
    hunger: 88,
    hydration: 92,
  };

  function aabbIntersects(ax0, ay0, az0, ax1, ay1, az1, e) {
    const hx = e.size[0] * 0.5, hz = e.size[2] * 0.5;
    return (ax0 <= e.pos[0] + hx && ax1 >= e.pos[0] - hx) &&
           (ay0 <= e.pos[1] + e.size[1] && ay1 >= e.pos[1]) &&
           (az0 <= e.pos[2] + hz && az1 >= e.pos[2] - hz);
  }

  function overlapsSolid(x, y, z, yPad = 0.0) {
    const r = PHYS.RADIUS;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e.solid || (e.kind === 2 && e.state_open)) continue;
      if (aabbIntersects(x - r, y + yPad, z - r, x + r, y + PHYS.HEIGHT, z + r, e)) {
        return e;
      }
    }
    return null;
  }

  function rayAABB(ox, oy, oz, dx, dy, dz, e) {
    const hx = e.size[0] * 0.5, hz = e.size[2] * 0.5;
    const mins = [e.pos[0] - hx, e.pos[1], e.pos[2] - hz];
    const maxs = [e.pos[0] + hx, e.pos[1] + e.size[1], e.pos[2] + hz];
    const orig = [ox, oy, oz], dir = [dx, dy, dz];
    let tmin = -1e30, tmax = 1e30;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dir[i]) < 1e-8) {
        if (orig[i] < mins[i] || orig[i] > maxs[i]) return -1;
      } else {
        let t1 = (mins[i] - orig[i]) / dir[i];
        let t2 = (maxs[i] - orig[i]) / dir[i];
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return -1;
      }
    }
    if (tmax < 0) return -1;
    return tmin >= 0 ? tmin : tmax;
  }

  function tryStartMantle(wx, wz) {
    let dx = wx, dz = wz;
    const l = Math.hypot(dx, dz);
    if (l < 0.05) { dx = Math.sin(player.yaw); dz = -Math.cos(player.yaw); }
    else { dx /= l; dz /= l; }

    const px = player.x + dx * 0.55;
    const pz = player.z + dz * 0.55;
    const wall = overlapsSolid(px, player.y + 0.12, pz, 0.0);
    if (!wall || !wall.climbable) return false;

    const topY = wall.pos[1] + wall.size[1];
    const dh = topY - player.y;
    if (dh <= 0.15 || dh > PHYS.MAX_CLIMB) return false;
    if (overlapsSolid(px, topY + 0.01, pz, 0.0)) return false;

    player.mantleStart = [player.x, player.y, player.z];
    player.mantleEnd = [px, topY + 0.005, pz];
    player.mantleTimer = PHYS.MANTLE_DUR;
    player.vx = player.vy = player.vz = 0;
    player.grounded = false;
    player.climbing = true;
    player.lastEvent = `A escalar: ${wall.name}`;
    return true;
  }

  const keys = new Set();
  let jumpEdge = false;
  let interactEdge = false;

  function stepPhysics(dt) {
    player.prevX = player.x;
    player.prevY = player.y;
    player.prevZ = player.z;

    // Animate hinged doors smoothly
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (e.kind === 2) {
        const target = e.state_open ? 1.58 : 0.0;
        e.doorAngle = (e.doorAngle || 0.0) + (target - (e.doorAngle || 0.0)) * Math.min(1, dt * 8.5);
      }
    }

    // Damped stair-step smoothing & landing camera dip spring
    player.stepSmoothY *= Math.exp(-16.0 * dt);
    if (Math.abs(player.stepSmoothY) < 0.0005) player.stepSmoothY = 0;
    const springF = -140.0 * player.landDip - 18.0 * player.landDipVel;
    player.landDipVel += springF * dt;
    player.landDip += player.landDipVel * dt;

    // Active smooth vault/mantle arc
    if (player.mantleTimer > 0) {
      player.mantleTimer = Math.max(0, player.mantleTimer - dt);
      const t = 1.0 - player.mantleTimer / PHYS.MANTLE_DUR;
      const ease = t * t * (3 - 2 * t);
      player.x = player.mantleStart[0] + (player.mantleEnd[0] - player.mantleStart[0]) * ease;
      player.y = player.mantleStart[1] + (player.mantleEnd[1] - player.mantleStart[1]) * Math.sin(t * Math.PI * 0.5);
      player.z = player.mantleStart[2] + (player.mantleEnd[2] - player.mantleStart[2]) * ease;
      player.climbing = player.mantleTimer > 0;
      if (!player.climbing) {
        player.x = player.mantleEnd[0];
        player.y = player.mantleEnd[1];
        player.z = player.mantleEnd[2];
        player.grounded = true;
      }
      return;
    }
    player.climbing = false;

    const fwd = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const right = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");

    if (player.grounded) player.coyoteTimer = PHYS.COYOTE_TIME;
    else player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);

    if (jumpEdge) {
      player.jumpBuffer = PHYS.JUMP_BUFFER;
      jumpEdge = false;
    } else {
      player.jumpBuffer = Math.max(0, player.jumpBuffer - dt);
    }

    const fx = Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = Math.sin(player.yaw);
    let wx = fx * fwd + rx * right;
    let wz = fz * fwd + rz * right;
    const wl = Math.hypot(wx, wz);
    if (wl > 1.0) { wx /= wl; wz /= wl; }

    const maxSpeed = sprint ? PHYS.SPRINT_SPEED : PHYS.WALK_SPEED;

    if (player.grounded) {
      if (wl < 0.01) {
        const drop = Math.exp(-PHYS.GROUND_FRICTION * dt);
        player.vx *= drop;
        player.vz *= drop;
        if (Math.abs(player.vx) < 0.02) player.vx = 0;
        if (Math.abs(player.vz) < 0.02) player.vz = 0;
      } else {
        const alpha = 1.0 - Math.exp(-(PHYS.GROUND_ACCEL / maxSpeed) * dt);
        player.vx += (wx * maxSpeed - player.vx) * alpha;
        player.vz += (wz * maxSpeed - player.vz) * alpha;
      }
    } else {
      player.vx += wx * PHYS.AIR_ACCEL * dt;
      player.vz += wz * PHYS.AIR_ACCEL * dt;
      const hs = Math.hypot(player.vx, player.vz);
      if (hs > maxSpeed) {
        const s = maxSpeed / hs;
        player.vx *= s;
        player.vz *= s;
      }
    }

    // Buffered jump or ledge climb
    if (player.jumpBuffer > 0) {
      if (tryStartMantle(wx, wz)) {
        player.jumpBuffer = 0;
        player.coyoteTimer = 0;
        return;
      }
      if (player.coyoteTimer > 0) {
        player.vy = PHYS.JUMP_VEL;
        player.grounded = false;
        player.coyoteTimer = 0;
        player.jumpBuffer = 0;
        player.lastEvent = "Salto suave executado (120 Hz).";
      }
    }

    player.vy += PHYS.GRAVITY * dt;

    // Horizontal sweep with exact step-up & smooth camera Y compensation
    const sweepHoriz = (delta, isX) => {
      if (Math.abs(delta) < 1e-6) return;
      const nx = isX ? player.x + delta : player.x;
      const nz = isX ? player.z : player.z + delta;
      if (!overlapsSolid(nx, player.y, nz, 0.02)) {
        player.x = nx; player.z = nz;
        return;
      }
      if (player.grounded && !overlapsSolid(nx, player.y + PHYS.STEP_HEIGHT, nz, 0.02)) {
        let bestY = player.y;
        const r = PHYS.RADIUS;
        for (let i = 0; i < entities.length; i++) {
          const e = entities[i];
          if (!e.solid || (e.kind === 2 && e.state_open)) continue;
          const hx = e.size[0] * 0.5, hz = e.size[2] * 0.5;
          if (nx + r > e.pos[0] - hx && nx - r < e.pos[0] + hx &&
              nz + r > e.pos[2] - hz && nz - r < e.pos[2] + hz) {
            const topY = e.pos[1] + e.size[1];
            if (topY > bestY && topY <= player.y + PHYS.STEP_HEIGHT + 0.01) bestY = topY;
          }
        }
        const oldY = player.y;
        player.x = nx; player.y = bestY; player.z = nz;
        player.stepSmoothY += (oldY - bestY);
        return;
      }
      if (isX) player.vx = 0; else player.vz = 0;
    };

    sweepHoriz(player.vx * dt, true);
    sweepHoriz(player.vz * dt, false);

    // Vertical resolution + landing camera impact dip
    const prevGrounded = player.grounded;
    const prevVy = player.vy;
    const ny = player.y + player.vy * dt;
    const vHit = overlapsSolid(player.x, ny, player.z, 0.0);
    if (vHit) {
      if (player.vy <= 0) {
        player.y = vHit.pos[1] + vHit.size[1];
        player.vy = 0;
        player.grounded = true;
        if (!prevGrounded && prevVy < -3.5) {
          player.landDipVel = Math.max(-2.6, prevVy * 0.22);
        }
      } else {
        player.y = vHit.pos[1] - PHYS.HEIGHT - 0.001;
        player.vy = 0;
      }
    } else {
      player.y = ny;
      player.grounded = false;
    }

    if (player.y < -15) {
      player.x = spawnPos[0]; player.y = spawnPos[1] + 0.2; player.z = spawnPos[2];
      player.vx = player.vy = player.vz = 0;
    }

    // Subtle AAA head-bob & sprint FOV kick
    const hSpeed = Math.hypot(player.vx, player.vz);
    const targetBob = (player.grounded && hSpeed > 0.35) ? Math.min(1.0, hSpeed / PHYS.SPRINT_SPEED) : 0.0;
    player.bobAmp += (targetBob - player.bobAmp) * Math.min(1, dt * 12.0);
    if (player.bobAmp > 0.01) player.bobPhase += dt * (sprint ? 12.5 : 8.8);
    const targetFov = (sprint && hSpeed > 4.2) ? 74.5 : 68.0;
    player.fovDeg += (targetFov - player.fovDeg) * Math.min(1, dt * 9.0);

    // Interaction raycast (door)
    const cp = Math.cos(player.pitch);
    const ldx = Math.sin(player.yaw) * cp;
    const ldy = Math.sin(player.pitch);
    const ldz = -Math.cos(player.yaw) * cp;
    const ey = player.y + PHYS.EYE_HEIGHT;

    let bestDist = PHYS.INTERACT_RANGE;
    let bestEnt = null;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e.interactable) continue;
      const t = rayAABB(player.x, ey, player.z, ldx, ldy, ldz, e);
      if (t >= 0 && t < bestDist) { bestDist = t; bestEnt = e; }
    }

    if (bestEnt) {
      player.focusedId = bestEnt.id;
      player.focusedLabel = `${bestEnt.name} ${bestEnt.state_open ? "[E: Fechar]" : "[E: Abrir]"}`;
      if (interactEdge) {
        bestEnt.state_open = !bestEnt.state_open;
        player.lastEvent = `${bestEnt.name} ${bestEnt.state_open ? "aberta" : "fechada"}.`;
        interactEdge = false;
      }
    } else {
      player.focusedId = 0;
      player.focusedLabel = "";
      interactEdge = false;
    }
  }

  // =========================================================================
  // 6. INPUT & UI CONTROLS
  // =========================================================================
  let psxSnap = false;
  let shadowsOn = true;
  let retroRes = false;
  let dragging = false;
  let lastMX = 0, lastMY = 0;

  function resize() {
    const dpr = retroRes ? 0.36 : Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(320, Math.floor(window.innerWidth * dpr));
    canvas.height = Math.max(180, Math.floor(window.innerHeight * dpr));
    canvas.classList.toggle("retro", retroRes);
  }
  window.addEventListener("resize", resize);
  resize();

  canvas.addEventListener("mousedown", (e) => {
    dragging = true; lastMX = e.clientX; lastMY = e.clientY;
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try { canvas.requestPointerLock(); } catch (_) {}
    }
  });
  window.addEventListener("mouseup", () => { dragging = false; });
  window.addEventListener("mousemove", (e) => {
    if (document.pointerLockElement === canvas) {
      player.yaw += e.movementX * 0.0024;
      player.pitch = Math.max(-1.42, Math.min(1.42, player.pitch - e.movementY * 0.0024));
    } else if (dragging) {
      const dx = e.clientX - lastMX, dy = e.clientY - lastMY;
      lastMX = e.clientX; lastMY = e.clientY;
      player.yaw += dx * 0.0042;
      player.pitch = Math.max(-1.42, Math.min(1.42, player.pitch - dy * 0.0042));
    }
  });

  window.addEventListener("keydown", (e) => {
    if (!keys.has(e.code)) {
      if (e.code === "Space") { jumpEdge = true; e.preventDefault(); }
      if (e.code === "KeyE") interactEdge = true;
      if (e.code === "KeyR") resetPlayer();
      if (e.code === "KeyP") togglePsx();
    }
    keys.add(e.code);
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));

  function resetPlayer() {
    player.x = player.prevX = spawnPos[0];
    player.y = player.prevY = spawnPos[1];
    player.z = player.prevZ = spawnPos[2];
    player.vx = player.vy = player.vz = 0;
    player.yaw = sceneData?.spawn_yaw || 0;
    player.pitch = -0.06;
    player.mantleTimer = 0;
    player.lastEvent = "Posição reposta no ponto inicial.";
  }

  function togglePsx() {
    psxSnap = !psxSnap;
    const btn = document.getElementById("btn-psx");
    btn.textContent = `PSX Snap: ${psxSnap ? "ON" : "OFF"}`;
    btn.classList.toggle("active", psxSnap);
  }
  document.getElementById("btn-psx").addEventListener("click", togglePsx);
  document.getElementById("btn-shadows").addEventListener("click", (e) => {
    shadowsOn = !shadowsOn;
    e.target.textContent = `Sombras: ${shadowsOn ? "ON" : "OFF"}`;
    e.target.classList.toggle("active", shadowsOn);
  });
  document.getElementById("btn-retro").addEventListener("click", (e) => {
    retroRes = !retroRes;
    e.target.classList.toggle("active", retroRes);
    resize();
  });
  document.getElementById("btn-reset").addEventListener("click", resetPlayer);
  document.getElementById("btn-reload").addEventListener("click", async () => {
    const res = await fetch("/api/reload", { method: "POST" });
    if (res.ok) {
      applyScene(await res.json());
      player.lastEvent = "Hot-reload da cena .cuanda.json concluído!";
    }
  });

  function applyScene(data) {
    sceneData = data;
    spawnPos = data.spawn || [0, 0, 7.5];
    entities = (data.entities || []).map((e) => ({ ...e, doorAngle: e.state_open ? 1.58 : 0.0 }));
    glbVaos = (data.meshes || []).map((m) => createMeshVao(m.positions, m.normals, m.uvs || [], m.indices));

    document.getElementById("hud-scene").textContent = "Test Grounds v0.2";
    const au = data.audit;
    const auditEl = document.getElementById("hud-audit");
    auditEl.textContent = au && au.passed
      ? `0 erros · ${au.entity_count} ent. · ${au.total_triangles} tris`
      : `${au ? au.error_count : "?"} erros`;
    document.getElementById("hud-assets").textContent =
      `${(data.meshes || []).length} GLB · ${(data.materials || []).length} tex C++`;
  }

  async function init() {
    const res = await fetch("/api/scene");
    const data = await res.json();
    await Promise.all((data.materials || []).map(loadMaterialTexture));
    applyScene(data);
    resetPlayer();
    requestAnimationFrame(frame);
  }

  // Background non-blocking telemetry sync with C++20/Rust ABI every 500ms
  setInterval(async () => {
    const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch, sprint, dt: 0.5 }),
      });
      if (res.ok) {
        const st = await res.json();
        gameplay.kwanza = st.gameplay.kwanza;
        gameplay.energy = st.gameplay.energy;
        gameplay.hunger = st.gameplay.hunger;
        gameplay.hydration = st.gameplay.hydration;
        const sec = st.sector;
        document.getElementById("hud-sector").textContent = `(${sec.x}, ${sec.z}) ${sec.in_bounds ? "60 km²" : "Oceano"}`;
      }
    } catch (_) {}
  }, 500);

  // =========================================================================
  // 7. MAIN RENDER LOOP (120 Hz accumulator + Shadow Pass + Sky + Main Pass)
  // =========================================================================
  const SUN_DIR = [0.46, 0.78, 0.42];
  const lightView = mat4LookAt([18, 30, 14], [0, 0, -4]);
  const lightProj = mat4Ortho(-24, 24, -24, 24, 2, 75);
  const lightVP = mat4Mul(lightProj, lightView);

  const skyLoc = {
    invVP: gl.getUniformLocation(skyProg, "u_inv_vp"),
    camPos: gl.getUniformLocation(skyProg, "u_cam_pos"),
    sunDir: gl.getUniformLocation(skyProg, "u_sun_dir"),
  };
  const shLoc = { lightMvp: gl.getUniformLocation(shadowProg, "u_light_mvp") };
  const mLoc = {
    mvp: gl.getUniformLocation(mainProg, "u_mvp"),
    model: gl.getUniformLocation(mainProg, "u_model"),
    lightVp: gl.getUniformLocation(mainProg, "u_light_vp"),
    psxSnap: gl.getUniformLocation(mainProg, "u_psx_snap"),
    tex: gl.getUniformLocation(mainProg, "u_tex"),
    shadowMap: gl.getUniformLocation(mainProg, "u_shadow_map"),
    color: gl.getUniformLocation(mainProg, "u_color"),
    camPos: gl.getUniformLocation(mainProg, "u_cam_pos"),
    sunDir: gl.getUniformLocation(mainProg, "u_sun_dir"),
    useWorldUv: gl.getUniformLocation(mainProg, "u_use_world_uv"),
    uvScale: gl.getUniformLocation(mainProg, "u_uv_scale"),
    shadowsOn: gl.getUniformLocation(mainProg, "u_shadows_on"),
  };

  let lastTime = performance.now();
  let accumulator = 0;
  let fpsCount = 0;
  let fpsStamp = performance.now();
  let fpsVal = 60;
  let avgMs = 16.6;
  let hudTick = 0;

  function drawSceneGeometry(isShadowPass, vp) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      const isGlb = e.kind === 1 && e.mesh_index >= 0 && glbVaos[e.mesh_index];
      const model = mat4Entity(e);
      const mesh = isGlb ? glbVaos[e.mesh_index] : unitBox;

      if (isShadowPass) {
        gl.uniformMatrix4fv(shLoc.lightMvp, false, mat4Mul(lightVP, model));
      } else {
        gl.uniformMatrix4fv(mLoc.model, false, model);
        gl.uniformMatrix4fv(mLoc.mvp, false, mat4Mul(vp, model));
        gl.uniform3fv(mLoc.color, e.color);
        gl.uniform1f(mLoc.useWorldUv, isGlb ? 0.0 : 1.0);
        gl.uniform1f(mLoc.uvScale, e.material === "asphalt" ? 0.18 : (e.material === "concrete" ? 0.35 : 0.65));

        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, textures.get(e.material) || fallbackTex);
      }

      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    }
  }

  function frame(now) {
    const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    accumulator += rawDt;
    let steps = 0;
    while (accumulator >= PHYS.FIXED_DT && steps < 8) {
      stepPhysics(PHYS.FIXED_DT);
      accumulator -= PHYS.FIXED_DT;
      steps++;
    }
    const alpha = accumulator / PHYS.FIXED_DT;

    // Interpolated render position for zero-judder motion at ANY monitor refresh rate
    const rx = player.prevX + (player.x - player.prevX) * alpha;
    const ry = player.prevY + (player.y - player.prevY) * alpha;
    const rz = player.prevZ + (player.z - player.prevZ) * alpha;

    const bobY = Math.sin(player.bobPhase * 2.0) * 0.028 * player.bobAmp;
    const bobX = Math.cos(player.bobPhase) * 0.016 * player.bobAmp;
    const rightX = Math.cos(player.yaw), rightZ = Math.sin(player.yaw);

    const eye = [
      rx + rightX * bobX,
      ry + PHYS.EYE_HEIGHT + player.stepSmoothY + player.landDip + bobY,
      rz + rightZ * bobX,
    ];
    const cp = Math.cos(player.pitch);
    const target = [
      eye[0] + Math.sin(player.yaw) * cp,
      eye[1] + Math.sin(player.pitch),
      eye[2] - Math.cos(player.yaw) * cp,
    ];

    const proj = mat4Perspective((player.fovDeg * Math.PI) / 180, canvas.width / canvas.height, 0.08, 180.0);
    const view = mat4LookAt(eye, target);
    const vp = mat4Mul(proj, view);

    // 1. Directional Shadow Pass
    if (shadowsOn) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, SHADOW_RES, SHADOW_RES);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.FRONT); // Prevents shadow acne cleanly
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadowProg);
      drawSceneGeometry(true, lightVP);
      gl.cullFace(gl.BACK);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // 2. Main Viewport Pass
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // 2a. Sky Dome
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(skyProg);
    gl.uniformMatrix4fv(skyLoc.invVP, false, mat4Invert(vp));
    gl.uniform3fv(skyLoc.camPos, eye);
    gl.uniform3fv(skyLoc.sunDir, SUN_DIR);
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2b. Textured + Shadowed 3D World
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(mainProg);
    gl.uniformMatrix4fv(mLoc.lightVp, false, lightVP);
    gl.uniform1f(mLoc.psxSnap, psxSnap ? 1.0 : 0.0);
    gl.uniform3fv(mLoc.camPos, eye);
    gl.uniform3fv(mLoc.sunDir, SUN_DIR);
    gl.uniform1f(mLoc.shadowsOn, shadowsOn ? 1.0 : 0.0);
    gl.uniform1i(mLoc.tex, 0);
    gl.uniform1i(mLoc.shadowMap, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, shadowTex);

    drawSceneGeometry(false, vp);

    // FPS & lightweight HUD update (~15 Hz DOM updates so DOM never causes frame drops!)
    fpsCount++;
    if (now - fpsStamp >= 500) {
      fpsVal = Math.round((fpsCount * 1000) / (now - fpsStamp));
      avgMs = (now - fpsStamp) / Math.max(1, fpsCount);
      fpsCount = 0;
      fpsStamp = now;
    }

    if (++hudTick % 4 === 0) {
      const hSpd = Math.hypot(player.vx, player.vz);
      document.getElementById("hud-pos").textContent = `${rx.toFixed(2)}, ${ry.toFixed(2)}, ${rz.toFixed(2)}`;
      document.getElementById("hud-phys").textContent =
        `${hSpd.toFixed(1)} m/s · ${player.climbing ? "A escalar" : (player.grounded ? "Chão" : "No ar")}`;
      document.getElementById("hud-perf").textContent = `${fpsVal} FPS · ${avgMs.toFixed(1)} ms`;
      document.getElementById("hud-kz").textContent = `${gameplay.kwanza.toLocaleString("pt-PT")} Kz`;
      document.getElementById("hud-energy").textContent = `${Math.round(gameplay.energy)}%`;
      document.getElementById("hud-needs").textContent = `${Math.round(gameplay.hunger)}% / ${Math.round(gameplay.hydration)}%`;
      document.getElementById("hud-event").textContent = player.lastEvent;

      const prompt = document.getElementById("interact-prompt");
      if (player.focusedLabel) {
        prompt.style.display = "block";
        prompt.textContent = player.focusedLabel;
      } else {
        prompt.style.display = "none";
      }
    }

    requestAnimationFrame(frame);
  }

  init();
})();
