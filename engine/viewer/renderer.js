(() => {
  "use strict";

  const canvas = document.getElementById("viewport");
  const gl = canvas.getContext("webgl2", { antialias: false });
  if (!gl) {
    document.getElementById("hud-event").textContent = "WebGL2 indisponível neste navegador.";
    return;
  }

  // PSX-modernized GLSL 300 es shaders (vertex snapping + sunlit Luanda fog + subtle floor grid)
  const VS_SRC = `#version 300 es
  precision highp float;
  layout(location = 0) in vec3 a_pos;
  layout(location = 1) in vec3 a_normal;

  uniform mat4 u_mvp;
  uniform mat4 u_model;
  uniform float u_psx_snap;

  out vec3 v_world_pos;
  out vec3 v_normal;

  void main() {
    vec4 world = u_model * vec4(a_pos, 1.0);
    v_world_pos = world.xyz;
    v_normal = normalize(mat3(u_model) * a_normal);
    vec4 clip = u_mvp * vec4(a_pos, 1.0);
    if (u_psx_snap > 0.5) {
      vec2 grid = vec2(220.0, 140.0);
      clip.xy = floor((clip.xy / clip.w) * grid + 0.5) / grid * clip.w;
    }
    gl_Position = clip;
  }`;

  const FS_SRC = `#version 300 es
  precision highp float;
  in vec3 v_world_pos;
  in vec3 v_normal;

  uniform vec3 u_color;
  uniform vec3 u_cam_pos;
  uniform float u_is_ground;
  uniform float u_is_glb;

  out vec4 out_color;

  void main() {
    vec3 n = normalize(v_normal);
    vec3 sun_dir = normalize(vec3(0.48, 0.80, 0.36));
    float ndotl = max(dot(n, sun_dir), 0.0);
    float hemi = 0.32 + 0.14 * (n.y * 0.5 + 0.5);
    vec3 base = u_color;

    if (u_is_ground > 0.5) {
      vec2 cell = abs(fract(v_world_pos.xz - 0.5) - 0.5) / max(fwidth(v_world_pos.xz), vec2(0.001));
      float line = 1.0 - min(min(cell.x, cell.y), 1.0);
      base = mix(base, base * 0.78, line * 0.45);
    } else if (u_is_glb > 0.5) {
      vec2 q = floor(v_world_pos.xy * 4.0 + v_world_pos.zy * 4.0);
      float chk = mod(q.x + q.y, 2.0);
      base = mix(base * 0.85, base * 1.12, chk);
    }

    vec3 lit = base * (hemi + 0.68 * ndotl);

    // Warm Luanda coastal atmospheric haze
    float dist = length(v_world_pos - u_cam_pos);
    float fog = clamp((dist - 16.0) / 56.0, 0.0, 0.78);
    vec3 fog_color = vec3(0.82, 0.77, 0.68);
    vec3 col = mix(lit, fog_color, fog);

    // Subtle PSX color quantization (6-bit feel without looking broken)
    col = floor(col * 48.0 + 0.5) / 48.0;
    out_color = vec4(col, 1.0);
  }`;

  function compileShader(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh));
    }
    return sh;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, VS_SRC));
  gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, FS_SRC));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog));
  }

  const loc = {
    mvp: gl.getUniformLocation(prog, "u_mvp"),
    model: gl.getUniformLocation(prog, "u_model"),
    color: gl.getUniformLocation(prog, "u_color"),
    camPos: gl.getUniformLocation(prog, "u_cam_pos"),
    psxSnap: gl.getUniformLocation(prog, "u_psx_snap"),
    isGround: gl.getUniformLocation(prog, "u_is_ground"),
    isGlb: gl.getUniformLocation(prog, "u_is_glb"),
  };

  function createMeshVao(positions, normals, indices) {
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

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    gl.bindVertexArray(null);
    return { vao, count: indices.length };
  }

  // Unit box resting on Y=0..1, centered in X/Z (-0.5..0.5) matching C++ Entity::world_aabb()
  function createUnitBox() {
    const p = [
      // +Z
      -0.5,0,0.5,  0.5,0,0.5,  0.5,1,0.5, -0.5,1,0.5,
      // -Z
       0.5,0,-0.5,-0.5,0,-0.5,-0.5,1,-0.5, 0.5,1,-0.5,
      // +X
       0.5,0,0.5,  0.5,0,-0.5, 0.5,1,-0.5, 0.5,1,0.5,
      // -X
      -0.5,0,-0.5,-0.5,0,0.5, -0.5,1,0.5, -0.5,1,-0.5,
      // +Y
      -0.5,1,0.5,  0.5,1,0.5,  0.5,1,-0.5,-0.5,1,-0.5,
      // -Y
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
    const idx = [];
    for (let f = 0; f < 6; f++) {
      const b = f * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    return createMeshVao(p, n, idx);
  }

  const unitBox = createUnitBox();

  // Minimal 4x4 matrix math (column-major)
  function mat4Mul(a, b) {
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
  }

  function mat4Perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad / 2);
    const nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0,
    ]);
  }

  function mat4LookAt(eye, target) {
    let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;
    // s = f x up(0,1,0) = (-fz, 0, fx)
    let sx = -fz, sy = 0, sz = fx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    // u = s x f
    const ux = sy * fz - sz * fy;
    const uy = sz * fx - sx * fz;
    const uz = sx * fy - sy * fx;
    return new Float32Array([
      sx, ux, -fx, 0,
      sy, uy, -fy, 0,
      sz, uz, -fz, 0,
      -(sx * eye[0] + sy * eye[1] + sz * eye[2]),
      -(ux * eye[0] + uy * eye[1] + uz * eye[2]),
       (fx * eye[0] + fy * eye[1] + fz * eye[2]),
      1,
    ]);
  }

  function mat4Model(pos, size) {
    return new Float32Array([
      size[0], 0, 0, 0,
      0, size[1], 0, 0,
      0, 0, size[2], 0,
      pos[0], pos[1], pos[2], 1,
    ]);
  }

  // Runtime state synced with C++20 EngineServer
  let sceneData = null;
  let glbVaos = [];
  let engineState = {
    player: { pos: [0, 0, 6], eye: [0, 1.58, 6], yaw: 0, pitch: -0.08, grounded: true, climbing: false, focused_label: "", last_event: "" },
    sector: { x: 5, z: 3, in_bounds: true },
    gameplay: { kwanza: 25000, energy: 100, hunger: 88, hydration: 92, backend: "cpp" },
    doors: [],
    tick_us: 0,
  };

  let yaw = 0.0;
  let pitch = -0.08;
  let psxSnap = true;
  let retroRes = false;
  let dragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;
  const keys = new Set();
  let pendingJump = false;
  let pendingInteract = false;

  function resize() {
    const scale = retroRes ? 0.38 : 1.0;
    canvas.width = Math.max(320, Math.floor(window.innerWidth * scale));
    canvas.height = Math.max(180, Math.floor(window.innerHeight * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener("resize", resize);
  resize();

  // Controls (Pointer Lock with seamless drag fallback inside iframe)
  canvas.addEventListener("mousedown", (e) => {
    dragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    if (document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      try { canvas.requestPointerLock(); } catch (_) {}
    }
  });
  window.addEventListener("mouseup", () => { dragging = false; });
  window.addEventListener("mousemove", (e) => {
    if (document.pointerLockElement === canvas) {
      yaw += e.movementX * 0.0026;
      pitch = Math.max(-1.4, Math.min(1.4, pitch - e.movementY * 0.0026));
    } else if (dragging) {
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      yaw += dx * 0.0045;
      pitch = Math.max(-1.4, Math.min(1.4, pitch - dy * 0.0045));
    }
  });

  window.addEventListener("keydown", (e) => {
    const code = e.code;
    keys.add(code);
    if (code === "Space") { pendingJump = true; e.preventDefault(); }
    if (code === "KeyE") { pendingInteract = true; }
    if (code === "KeyR") { resetPlayer(); }
    if (code === "KeyP") { togglePsx(); }
  });
  window.addEventListener("keyup", (e) => keys.delete(e.code));

  function togglePsx() {
    psxSnap = !psxSnap;
    const btn = document.getElementById("btn-psx");
    btn.textContent = "PSX Snap: " + (psxSnap ? "ON" : "OFF");
    btn.classList.toggle("active", psxSnap);
  }
  document.getElementById("btn-psx").addEventListener("click", togglePsx);
  document.getElementById("btn-retro").addEventListener("click", (e) => {
    retroRes = !retroRes;
    e.target.classList.toggle("active", retroRes);
    resize();
  });

  async function resetPlayer() {
    const res = await fetch("/api/reset", { method: "POST" });
    if (res.ok) {
      engineState = await res.json();
      yaw = engineState.player.yaw;
      pitch = engineState.player.pitch;
    }
  }
  document.getElementById("btn-reset").addEventListener("click", resetPlayer);

  async function loadScene() {
    const res = await fetch("/api/scene");
    sceneData = await res.json();
    glbVaos = (sceneData.meshes || []).map((m) => createMeshVao(m.positions, m.normals, m.indices));
    document.getElementById("hud-scene").textContent = "Test Grounds (Fase 0)";
    if (sceneData.meshes && sceneData.meshes.length > 0) {
      const m0 = sceneData.meshes[0];
      document.getElementById("hud-glb").textContent = `${m0.vertex_count}v / ${m0.triangle_count}t OK`;
    } else {
      document.getElementById("hud-glb").textContent = "Sem GLB";
    }
    const stRes = await fetch("/api/state");
    if (stRes.ok) {
      engineState = await stRes.json();
      yaw = engineState.player.yaw;
      pitch = engineState.player.pitch;
    }
  }

  let inFlight = false;
  async function syncInput(dt) {
    if (inFlight) return;
    inFlight = true;
    const fwd = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
    const right = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
    const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const jump = pendingJump;
    const interact = pendingInteract;
    pendingJump = false;
    pendingInteract = false;

    try {
      const res = await fetch("/api/input", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forward: fwd, right, yaw, pitch, sprint, jump, interact, dt }),
      });
      if (res.ok) {
        engineState = await res.json();
      }
    } catch (_) {
      // Keep rendering smoothly if a transient request drops
    } finally {
      inFlight = false;
    }
  }

  let fpsFrames = 0;
  let fpsTimer = performance.now();
  let currentFps = 60;
  let lastFrame = performance.now();

  function updateHud() {
    const p = engineState.player;
    const g = engineState.gameplay;
    const s = engineState.sector;
    document.getElementById("hud-pos").textContent =
      `${p.pos[0].toFixed(2)}, ${p.pos[1].toFixed(2)}, ${p.pos[2].toFixed(2)}`;
    document.getElementById("hud-phys").textContent =
      p.climbing ? "A ESCALAR" : (p.grounded ? "No chão" : "No ar");
    document.getElementById("hud-sector").textContent =
      `(${s.x}, ${s.z}) ${s.in_bounds ? "60 km²" : "Oceano"}`;
    document.getElementById("hud-perf").textContent =
      `${currentFps} FPS · ${engineState.tick_us.toFixed(1)} µs`;
    document.getElementById("hud-abi").textContent =
      g.backend.includes("rust_ffi") ? "Rust Linked" : "C++ ABI (Rust pronta)";
    document.getElementById("hud-kz").textContent = `${g.kwanza.toLocaleString("pt-PT")} Kz`;
    document.getElementById("hud-energy").textContent = `${Math.round(g.energy)}%`;
    document.getElementById("hud-needs").textContent = `${Math.round(g.hunger)}% / ${Math.round(g.hydration)}%`;
    document.getElementById("hud-event").textContent = p.last_event || "Ativo";

    const prompt = document.getElementById("interact-prompt");
    if (p.focused_label) {
      prompt.style.display = "block";
      prompt.textContent = p.focused_label;
    } else {
      prompt.style.display = "none";
    }
  }

  function renderFrame(now) {
    const dt = Math.min(0.05, Math.max(0.004, (now - lastFrame) / 1000));
    lastFrame = now;
    fpsFrames++;
    if (now - fpsTimer >= 500) {
      currentFps = Math.round((fpsFrames * 1000) / (now - fpsTimer));
      fpsFrames = 0;
      fpsTimer = now;
    }

    syncInput(dt);
    updateHud();

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.clearColor(0.56, 0.71, 0.84, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (sceneData) {
      gl.useProgram(prog);
      const eye = engineState.player.eye;
      const cp = Math.cos(pitch);
      const target = [
        eye[0] + Math.sin(yaw) * cp,
        eye[1] + Math.sin(pitch),
        eye[2] - Math.cos(yaw) * cp,
      ];
      const proj = mat4Perspective((65 * Math.PI) / 180, canvas.width / canvas.height, 0.1, 160.0);
      const view = mat4LookAt(eye, target);
      const vp = mat4Mul(proj, view);

      gl.uniform3fv(loc.camPos, eye);
      gl.uniform1f(loc.psxSnap, psxSnap ? 1.0 : 0.0);

      const openDoors = new Set((engineState.doors || []).filter((d) => d.open).map((d) => d.id));

      for (const e of sceneData.entities) {
        if (e.kind === 2 && openDoors.has(e.id)) continue; // Door open

        const isGlb = e.kind === 1 && e.mesh_index >= 0 && glbVaos[e.mesh_index];
        const model = isGlb ? mat4Model(e.pos, [1, 1, 1]) : mat4Model(e.pos, e.size);
        const mvp = mat4Mul(vp, model);

        gl.uniformMatrix4fv(loc.model, false, model);
        gl.uniformMatrix4fv(loc.mvp, false, mvp);
        gl.uniform3fv(loc.color, e.color);
        gl.uniform1f(loc.isGround, e.tag === "ground" ? 1.0 : 0.0);
        gl.uniform1f(loc.isGlb, isGlb ? 1.0 : 0.0);

        const mesh = isGlb ? glbVaos[e.mesh_index] : unitBox;
        gl.bindVertexArray(mesh.vao);
        gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
      }
    }

    requestAnimationFrame(renderFrame);
  }

  loadScene().then(() => requestAnimationFrame(renderFrame));
})();
