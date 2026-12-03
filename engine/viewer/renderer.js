import { mat4, entityAABB, rampHeightAt, rayAABB } from '/js/math.js?v=3.9';
import { SHADOW_VS, SKIN_SHADOW_VS, SHADOW_FS, MAIN_VS, SKIN_MAIN_VS, MAIN_FS, linkProgram } from '/js/shaders.js?v=3.9';
import { createRadioController } from '/js/audio.js?v=3.9';
import { createSingleMeshCharacter, createSkinnedCharacterInstance, MAT } from '/js/character_mesh.js?v=3.9';
import { loadRiggedGLB } from '/js/rigged_glb_loader.js?v=3.9';
import {
  createZeroPose,
  createLocomotionController,
  stepLocomotionController,
  evaluateNaturalTargetPose,
  evaluateSimpleRigPose,
  blendPose,
  computeRigSkinMatrices,
} from '/js/character_animator.js?v=3.9';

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

  let shadowProg, mainProg, skinShadowProg, skinMainProg;
  try {
    shadowProg     = linkProgram(gl, SHADOW_VS, SHADOW_FS);
    mainProg       = linkProgram(gl, MAIN_VS, MAIN_FS);
    skinShadowProg = linkProgram(gl, SKIN_SHADOW_VS, SHADOW_FS);
    skinMainProg   = linkProgram(gl, SKIN_MAIN_VS, MAIN_FS);
  } catch (err) {
    showFatalError(err.message || String(err));
    return;
  }
  const sLoc = { lightVP: gl.getUniformLocation(shadowProg, 'u_light_vp'), model: gl.getUniformLocation(shadowProg, 'u_model') };
  const ssLoc = {
    lightVP: gl.getUniformLocation(skinShadowProg, 'u_light_vp'),
    model:   gl.getUniformLocation(skinShadowProg, 'u_model'),
    bones:   gl.getUniformLocation(skinShadowProg, 'u_bones[0]'),
  };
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
  const smLoc = {
    vp: gl.getUniformLocation(skinMainProg, 'u_vp'),
    model: gl.getUniformLocation(skinMainProg, 'u_model'),
    lightVP: gl.getUniformLocation(skinMainProg, 'u_light_vp'),
    bones: gl.getUniformLocation(skinMainProg, 'u_bones[0]'),
    tint: gl.getUniformLocation(skinMainProg, 'u_tint'),
    camPos: gl.getUniformLocation(skinMainProg, 'u_cam_pos'),
    highlight: gl.getUniformLocation(skinMainProg, 'u_highlight'),
    psxMode: gl.getUniformLocation(skinMainProg, 'u_psx_mode'),
    useTex: gl.getUniformLocation(skinMainProg, 'u_use_tex'),
    hasShadow: gl.getUniformLocation(skinMainProg, 'u_has_shadow'),
    tex: gl.getUniformLocation(skinMainProg, 'u_tex'),
    shadowMap: gl.getUniformLocation(skinMainProg, 'u_shadow_map'),
  };

  // Hardware-skinned rigged GLB characters (mapped by NPC id: 2 = Ana)
  const riggedNpcModels = {};
  loadRiggedGLB(gl, '/api/studio/model/ana_rigged.glb?v=3.8')
    .then((model) => {
      riggedNpcModels[2] = model;
      console.log(`[CUANDA] Rigged GLB loaded for Ana: ${model.vertCount} verts, ${model.indexCount / 3} tris, ${model.joints.length} bones`);
    })
    .catch((err) => console.warn('[CUANDA] Fallback procedural rig for Ana:', err.message));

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

  function createUnitRampVAO(rampDir = 0) {
    // BUG-002 FIX: Wedge supporting all 4 ramp_dir orientations (0=-Z, 1=+Z, 2=+X, 3=-X)
    const rotAngles = [0, Math.PI, -Math.PI * 0.5, Math.PI * 0.5];
    const ang = rotAngles[rampDir] || 0;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const rx = (x, z) => x * ca + z * sa;
    const rz = (x, z) => -x * sa + z * ca;
    const snY = 1 / Math.SQRT2, snZ = 1 / Math.SQRT2;
    const rawP = [
      // Slope face
      [-0.5,0, 0.5], [0.5,0, 0.5], [0.5,1,-0.5], [-0.5,1,-0.5],
      // Back vertical face (z=-0.5)
      [ 0.5,0,-0.5], [-0.5,0,-0.5], [-0.5,1,-0.5], [0.5,1,-0.5],
      // Left triangle (x=-0.5)
      [-0.5,0,-0.5], [-0.5,0, 0.5], [-0.5,1,-0.5],
      // Right triangle (x=+0.5)
      [ 0.5,0, 0.5], [ 0.5,0,-0.5], [ 0.5,1,-0.5],
    ];
    const rawN = [
      [0,snY,snZ],[0,snY,snZ],[0,snY,snZ],[0,snY,snZ],
      [0,0,-1],[0,0,-1],[0,0,-1],[0,0,-1],
      [-1,0,0],[-1,0,0],[-1,0,0],
      [1,0,0],[1,0,0],[1,0,0],
    ];
    const P = [], N = [];
    for (const p of rawP) P.push(rx(p[0], p[2]), p[1], rz(p[0], p[2]));
    for (const n of rawN) N.push(rx(n[0], n[2]), n[1], rz(n[0], n[2]));
    const U = [
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 1,1, 0,1,
      0,0, 1,0, 0,1,
      0,0, 1,0, 1,1,
    ];
    const I = [0,1,2, 0,2,3,  4,5,6, 4,6,7,  8,9,10,  11,12,13];
    return createMeshVAO(P, N, U, I);
  }

  const unitBoxVAO   = createUnitBoxVAO();
  const unitRampVAOs = [0, 1, 2, 3].map((d) => createUnitRampVAO(d));
  const charRigs = {
    1: createSingleMeshCharacter('male_short'),
    2: createSingleMeshCharacter('female_bob'),
    3: createSingleMeshCharacter('male_cap'),
  };

  // ---------- Texture Cache (C++20 baked BMPs + Real GLB Embedded PNGs [BUG-004]) ----------
  const textures = new Map();
  let glbTextures = [];
  let glbPbr = [];

  function loadMaterialTexture(matName) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([190, 185, 175, 255]));
    textures.set(matName, tex);
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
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

  function loadGlbTexture(url) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([220, 215, 205, 255]));
    const img = new Image();
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0); // glTF 2.0 UV origin is top-left
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    };
    img.src = url;
    return tex;
  }

  const radio = createRadioController();
  const setRadioAudio = (on) => radio.setPlaying(on);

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

  // entityAABB, rampHeightAt, rayAABB imported from /js/math.js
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
        fetch('/api/sim/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'release_slot' })
        }).catch(() => {});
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
          fetch('/api/sim/action', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'toggle_object', entity_id: bestEnt.entity_id || '', open: bestEnt.state_open })
          }).catch(() => {});
        } else if (bestEnt.kind === 6) {
          const wo = (serverState && serverState.world_objects || []).find((o) => o.entity_id === bestEnt.entity_id);
          if (wo && wo.slot_status === 'OCCUPIED' && wo.occupied_by && wo.occupied_by !== 'player_001') {
            player.lastEvent = `${bestEnt.name} já está ocupada por ${wo.occupied_by}!`;
          } else {
            player.exitStandPos = [player.x, player.y, player.z];
            player.x = bestEnt.pos[0]; player.y = bestEnt.pos[1]; player.z = bestEnt.pos[2];
            player.vx = player.vy = player.vz = 0; player.yaw = bestEnt.rotation_y || 0;
            player.posture = 'sitting'; player.activeFurnitureId = bestEnt.id;
            player.lastEvent = `Sentado em ${bestEnt.name} (E ou WASD para levantar).`;
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'claim_slot', entity_id: bestEnt.entity_id || '' })
            }).catch(() => {});
          }
        } else if (bestEnt.kind === 7) {
          const wo = (serverState && serverState.world_objects || []).find((o) => o.entity_id === bestEnt.entity_id);
          if (wo && wo.slot_status === 'OCCUPIED' && wo.occupied_by && wo.occupied_by !== 'player_001') {
            player.lastEvent = `${bestEnt.name} já está ocupada por ${wo.occupied_by}!`;
          } else {
            player.exitStandPos = [player.x, player.y, player.z];
            player.x = bestEnt.pos[0]; player.y = bestEnt.pos[1] + 0.15; player.z = bestEnt.pos[2];
            player.vx = player.vy = player.vz = 0;
            player.posture = 'lying'; player.activeFurnitureId = bestEnt.id;
            player.lastEvent = `Deitado em ${bestEnt.name} — a recuperar energia...`;
            fetch('/api/sim/action', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ type: 'claim_slot', entity_id: bestEnt.entity_id || '' })
            }).catch(() => {});
          }
        } else if (bestEnt.kind === 8) {
          bestEnt.state_open = !bestEnt.state_open;
          if (bestEnt.state_open && !bestEnt.looted) {
            bestEnt.looted = true;
            pendingBonusKz += 1500;
            player.lastEvent = bestEnt.interact_text || 'Baú aberto (+1 500 Kz)!';
          } else {
            player.lastEvent = bestEnt.state_open ? 'Baú aberto.' : 'Baú fechado.';
          }
          fetch('/api/sim/action', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'toggle_object', entity_id: bestEnt.entity_id || '', open: bestEnt.state_open })
          }).catch(() => {});
        } else if (bestEnt.kind === 9) {
          bestEnt.state_open = !bestEnt.state_open;
          setRadioAudio(bestEnt.state_open);
          player.lastEvent = bestEnt.state_open
            ? 'Rádio Cúanda FM 98.4 ligado (áudio espacial ativo)!'
            : 'Rádio desligado.';
          fetch('/api/sim/action', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'toggle_object', entity_id: bestEnt.entity_id || '', open: bestEnt.state_open })
          }).catch(() => {});
        } else {
          player.lastEvent = bestEnt.interact_text || `Examinou ${bestEnt.name}.`;
        }
      }
    } else {
      player.focusId = 0; player.focusNpcId = 0; player.focusLabel = '';
    }

    // Spatial volume attenuation for radio
    if (radio.isPlaying() && sceneData) {
      const rad = sceneData.entities.find((e) => e.kind === 9);
      if (rad) radio.updateSpatialVolume(player.x, player.z, rad.pos[0], rad.pos[2]);
    }
  }

  // ---------- Authoritative C++20 NPC & World-Object Mirror (AAA Dead-Reckoning + Continuous Locomotion!) ----------
  let npcs = [];
  function applyAuthoritativeNpcs(srvNpcs) {
    if (!Array.isArray(srvNpcs)) return;
    const now = performance.now();
    if (npcs.length !== srvNpcs.length) {
      npcs = srvNpcs.map((n, idx) => {
        const vel = Array.isArray(n.vel) ? n.vel : [0, 0, 0];
        return {
          id: n.id, actor_id: n.actor_id || '', name: n.name, role: n.role,
          x: n.pos[0], y: n.pos[1], z: n.pos[2],
          srvX: n.pos[0], srvY: n.pos[1], srvZ: n.pos[2],
          srvVx: vel[0] || 0, srvVy: vel[1] || 0, srvVz: vel[2] || 0,
          srvYaw: n.yaw || 0,
          srvAngVel: n.angular_vel || 0,
          srvAccelFwd: n.accel_fwd || 0,
          srvSlope: n.ground_slope || 0,
          srvStamp: now,
          vx: vel[0] || 0, vz: vel[2] || 0,
          yaw: n.yaw || 0,
          shirt: n.shirt, pants: n.pants, skin: n.skin,
          speech: n.speech || '', state: (n.state_name || 'IDLE').toLowerCase(),
          mood: n.mood || 'Contente', taskLabel: n.task_label || '',
          heldEntityId: n.held_entity_id || '',
          reachTimer: n.reach_timer || 0,
          waveTimer: n.wave_timer || 0,
          walkPhase: n.walk_phase || 0, seated: Boolean(n.seated), lying: Boolean(n.lying),
          needs: n.needs || { energy: 85, social: 65, curiosity: 55, comfort: 72 },
          loco: createLocomotionController(idx * 1.9 + 0.5),
        };
      });
      return;
    }
    for (let i = 0; i < srvNpcs.length; i++) {
      const s = srvNpcs[i], n = npcs[i];
      const vel = Array.isArray(s.vel) ? s.vel : [0, 0, 0];
      const wasPosture = (n.seated || n.lying);
      const isPosture = (Boolean(s.seated) || Boolean(s.lying));
      n.srvX = s.pos[0]; n.srvY = s.pos[1]; n.srvZ = s.pos[2];
      n.srvVx = isPosture ? 0 : (vel[0] || 0);
      n.srvVy = isPosture ? 0 : (vel[1] || 0);
      n.srvVz = isPosture ? 0 : (vel[2] || 0);
      n.srvYaw = s.yaw || 0;
      n.srvAngVel = isPosture ? 0 : (s.angular_vel || 0);
      n.srvAccelFwd = isPosture ? 0 : (s.accel_fwd || 0);
      n.srvSlope = isPosture ? 0 : (s.ground_slope || 0);
      n.srvStamp = now;

      // Snap cleanly on large teleport / sit-down / stand-up transition > 1.8m
      const jumpD = Math.hypot(n.srvX - n.x, n.srvZ - n.z);
      if (jumpD > 1.8 || (wasPosture !== isPosture && jumpD > 0.85)) {
        n.x = n.srvX; n.y = n.srvY; n.z = n.srvZ;
        n.vx = n.srvVx; n.vz = n.srvVz;
      }

      n.seated = Boolean(s.seated);
      n.lying = Boolean(s.lying);
      n.state = (s.state_name || 'IDLE').toLowerCase();
      n.mood = s.mood || n.mood;
      n.taskLabel = s.task_label || '';
      n.heldEntityId = s.held_entity_id || '';
      n.reachTimer = s.reach_timer || 0;
      n.waveTimer = s.wave_timer || 0;
      n.speech = s.speech || '';
      n.needs = s.needs || n.needs;
    }
  }

  // Sync live world object states (Radio ON/OFF, Chest/Door open, and carried Nsambo props!)
  function applyWorldObjects(worldObjs) {
    if (!sceneData || !Array.isArray(worldObjs)) return;
    for (const wo of worldObjs) {
      const ent = sceneData.entities.find((e) => e.id === wo.id);
      if (!ent) continue;
      if (ent.kind === 2 || ent.kind === 8 || ent.kind === 9) {
        if (ent.kind === 9 && ent.state_open !== wo.state_open) {
          setRadioAudio(wo.state_open);
        }
        ent.state_open = wo.state_open;
      }
      // Smoothly move collected/carried Nsambo props into NPC hands and back to tables!
      if (wo.pos && ent.tag === 'nsambo_prop') {
        ent.targetPos = wo.pos;
        ent.targetRotY = wo.rotation_y || 0;
        ent.carrier_actor_id = wo.carrier_actor_id || '';
      }
    }
  }

  function stepNpcs(dt) {
    // Continuous Dead-Reckoning + Critically-Damped Tracking toward C++20 60Hz kinematics!
    // Eliminates ALL HTTP-interval stop-and-go stutter between /api/sync snapshots!
    const now = performance.now();
    const posFollow = 1 - Math.exp(-11.5 * dt);
    const yFollow   = 1 - Math.exp(-14.0 * dt);
    const yawFollow = 1 - Math.exp(-10.5 * dt);

    for (const n of npcs) {
      if (!n.loco) n.loco = createLocomotionController(n.id * 1.9);
      const leadT = (n.seated || n.lying) ? 0 : Math.min(0.24, Math.max(0, (now - (n.srvStamp || now)) / 1000));
      const predX = n.srvX + n.srvVx * leadT;
      const predY = n.srvY + n.srvVy * leadT;
      const predZ = n.srvZ + n.srvVz * leadT;
      const predYaw = n.srvYaw + n.srvAngVel * Math.min(leadT, 0.14);

      const ox = n.x, oz = n.z;
      n.x += (predX - n.x) * posFollow;
      n.y += (predY - n.y) * yFollow;
      n.z += (predZ - n.z) * posFollow;

      let df = predYaw - n.yaw;
      while (df > Math.PI) df -= 2 * Math.PI;
      while (df < -Math.PI) df += 2 * Math.PI;
      n.yaw += df * yawFollow;

      const visVx = (n.x - ox) / Math.max(0.001, dt);
      const visVz = (n.z - oz) / Math.max(0.001, dt);
      n.vx = visVx;
      n.vz = visVz;

      // Blend server authoritative speed with smoothed visual motion so walk speed NEVER drops to 0 between packets!
      const srvSpd = Math.hypot(n.srvVx || 0, n.srvVz || 0);
      const visSpd = Math.hypot(visVx, visVz);
      const animSpeed = (n.seated || n.lying)
        ? 0
        : (srvSpd > 0.08 ? (0.68 * srvSpd + 0.32 * visSpd) : Math.min(visSpd, 0.35));

      // Compute natural gaze look-at toward player when within 6m & mostly in front
      const dxP = player.x - n.x;
      const dzP = player.z - n.z;
      const distP = Math.hypot(dxP, dzP);
      let lookYaw = 0, lookPitch = 0;
      if (distP > 0.25 && distP < 6.0 && !n.lying) {
        const worldAngleToPlayer = Math.atan2(dxP, -dzP);
        let relYaw = worldAngleToPlayer - n.yaw;
        while (relYaw > Math.PI) relYaw -= Math.PI * 2;
        while (relYaw < -Math.PI) relYaw += Math.PI * 2;
        if (Math.abs(relYaw) < 1.35) {
          lookYaw = Math.max(-0.72, Math.min(0.72, -relYaw * 0.78));
          const dyEye = (player.y + player.eyeSmoothY) - (n.y + 1.34);
          lookPitch = Math.max(-0.32, Math.min(0.32, Math.atan2(dyEye, distP) * 0.65));
        }
      }

      stepLocomotionController(n.loco, {
        speed: animSpeed,
        angularVel: n.srvAngVel || 0,
        accelFwd: n.srvAccelFwd || 0,
        groundSlope: n.srvSlope || 0,
        sitting: n.seated && !n.lying,
        lying: n.lying,
        lookYaw,
        lookPitch,
      }, dt);

      n.walkPhase = n.loco.walkPhase;
      n.idlePhase = n.loco.time;
    }

    // Smooth interpolation for carried Nsambo props so they glide cleanly in NPC hands!
    if (sceneData) {
      const propAlpha = 1 - Math.exp(-18.0 * dt);
      for (const e of sceneData.entities) {
        if (e.targetPos) {
          e.pos[0] += (e.targetPos[0] - e.pos[0]) * propAlpha;
          e.pos[1] += (e.targetPos[1] - e.pos[1]) * propAlpha;
          e.pos[2] += (e.targetPos[2] - e.pos[2]) * propAlpha;
          if (e.targetRotY !== undefined) {
            let dr = e.targetRotY - (e.rotation_y || 0);
            while (dr > Math.PI) dr -= 2 * Math.PI;
            while (dr < -Math.PI) dr += 2 * Math.PI;
            e.rotation_y = (e.rotation_y || 0) + dr * propAlpha;
          }
        }
      }
    }
  }

  // ---------- Compound Drawing Helpers (Multi-Part Furniture + Articulated 3D NPCs) ----------
  let activePass = 'main';
  let curVP = null, curLightVP = null;

  function drawVAO(vaoInfo, model, matName, tint, uvScale, uvMode, boxSize, highlight, useTex = true, overrideTex = null, doubleSided = false) {
    if (doubleSided) gl.disable(gl.CULL_FACE);
    if (activePass === 'shadow') {
      gl.uniformMatrix4fv(sLoc.model, false, model);
      gl.bindVertexArray(vaoInfo.vao);
      gl.drawElements(gl.TRIANGLES, vaoInfo.count, vaoInfo.idxType, 0);
      if (doubleSided) gl.enable(gl.CULL_FACE);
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
      const tex = overrideTex || textures.get(matName) || textures.get('concrete');
      if (tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); }
    }
    gl.bindVertexArray(vaoInfo.vao);
    gl.drawElements(gl.TRIANGLES, vaoInfo.count, vaoInfo.idxType, 0);
    if (doubleSided) gl.enable(gl.CULL_FACE);
  }

  function drawPart(parentM, lx, ly, lz, sx, sy, sz, mat, tint, hl = 0, useTex = true) {
    const m = mat4.mul(parentM, mat4.mul(mat4.translate(lx, ly, lz), mat4.scale(sx, sy, sz)));
    drawVAO(unitBoxVAO, m, mat, tint, [0.5, 0.5], 0, [sx, sy, sz], hl, useTex);
  }

  function renderEntity(e) {
    const hl = (e.id === player.focusId) ? 1.0 : 0.0;
    const c = e.color;

    // 1. GLB mesh (Reference cube + 4 Nsambo PSX props with REAL embedded PNG textures [BUG-004]!)
    if (e.mesh_index >= 0 && glbVAOs[e.mesh_index]) {
      const sc = e.glb_scale || 1.0;
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.rotateY(e.rotation_y || 0));
      m = mat4.mul(m, mat4.scale(sc, sc, sc));
      const gTex = glbTextures[e.mesh_index] || null;
      const pbr = glbPbr[e.mesh_index] || null;
      const tint = gTex ? (pbr?.base_color_factor || [1, 1, 1]) : c;
      drawVAO(glbVAOs[e.mesh_index], m, e.material, tint, [1, 1], 1, e.size, hl, true, gTex, Boolean(pbr?.double_sided));
      return;
    }

    // 2. Sloped Ramp (kind = 4 — supports all 4 ramp_dir orientations [BUG-002]!)
    if (e.kind === 4) {
      let m = mat4.mul(mat4.translate(e.pos[0], e.pos[1], e.pos[2]), mat4.scale(e.size[0], e.size[1], e.size[2]));
      const dir = Math.max(0, Math.min(3, e.ramp_dir || 0));
      drawVAO(unitRampVAOs[dir], m, e.material, c, [0.5, 0.5], 0, e.size, hl, true);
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

  function ensureNpcSkinInstance(npc) {
    if (!npc.meshInst) {
      const rig = charRigs[npc.id] || charRigs[1];
      npc.meshInst = createSkinnedCharacterInstance(gl, rig);
    }
    return npc.meshInst;
  }

  let curEyePos = [0, 1.62, 0];

  function updateNpcSkin(npc, dt = 0.016) {
    if (!npc.loco) npc.loco = createLocomotionController(npc.id * 1.9);
    const sitting = Boolean(npc.seated && !npc.lying);
    const lying = Boolean(npc.lying);
    const holding = Boolean(npc.heldEntityId);
    const interacting = (npc.reachTimer || 0) > 0.05;
    const talking = (npc.state === 'socializing' || npc.state === 'react_player');
    const waving = (npc.waveTimer || 0) > 0.05;
    const greeting = (waving || talking) && !sitting && !lying && !holding;

    // 1. Hardware-skinned 19-bone GLB character path (e.g. Ana — ana_rigged.glb)
    const rigModel = riggedNpcModels[npc.id];
    if (rigModel) {
      const target = evaluateNaturalTargetPose({
        loco: npc.loco,
        sitting,
        lying,
        greeting,
        carrying: holding,
        interacting,
      });

      if (!npc.rigPose) {
        npc.rigPose = createZeroPose();
        Object.assign(npc.rigPose, target);
      } else {
        blendPose(npc.rigPose, target, dt, 11.5);
      }
      const res = computeRigSkinMatrices(rigModel.joints, npc.rigPose);
      npc.rigSkinFlat = res.skinFlat;
      npc.rigWorldMats = res.worldMats;
      return;
    }

    // 2. Unified AAA biomechanical locomotion for procedural single-mesh NPCs (Mateus, Kito)
    const inst = ensureNpcSkinInstance(npc);
    const targetPose = evaluateSimpleRigPose(npc.loco, {
      sitting,
      lying,
      greeting,
      carrying: holding,
      interacting,
    });
    if (!npc.simplePose) {
      npc.simplePose = { ...targetPose };
    } else {
      const k = 1 - Math.exp(-Math.max(0.001, dt) * 12.0);
      for (const key of Object.keys(targetPose)) {
        npc.simplePose[key] = (npc.simplePose[key] || 0) + (targetPose[key] - (npc.simplePose[key] || 0)) * k;
      }
    }
    inst.updatePose(npc.simplePose);
  }

  function renderNpc(npc) {
    const hl = (npc.id === player.focusNpcId) ? 1.0 : 0.0;
    const isFemale = (npc.id === 2);

    // Right-handed rotateY(-npc.yaw) aligns local -Z EXACTLY with forward (sin(yaw), 0, -cos(yaw))!
    let root = mat4.mul(mat4.translate(npc.x, npc.y, npc.z), mat4.rotateY(-npc.yaw));

    // Lying posture on Bed_01 (back on mattress y=0.50, face up, head on pillow at -Z, feet at +Z!)
    if (npc.lying) {
      root = mat4.mul(root, mat4.translate(0, 0.59, 0.04));
      root = mat4.mul(root, mat4.rotateY(Math.PI));
      root = mat4.mul(root, mat4.rotateX(Math.PI * 0.5));
      root = mat4.mul(root, mat4.translate(0, -0.92, 0));
    }

    // 1. Hardware-skinned 19-bone GLB character rendering (e.g. Ana — ana_rigged.glb)
    const rigModel = riggedNpcModels[npc.id];
    if (rigModel && npc.rigSkinFlat) {
      if (activePass === 'shadow') {
        gl.useProgram(skinShadowProg);
        gl.uniformMatrix4fv(ssLoc.lightVP, false, curLightVP);
        gl.uniformMatrix4fv(ssLoc.model, false, root);
        gl.uniformMatrix4fv(ssLoc.bones, false, npc.rigSkinFlat);
        gl.bindVertexArray(rigModel.vao);
        gl.drawElements(gl.TRIANGLES, rigModel.indexCount, gl.UNSIGNED_INT, 0);
        gl.useProgram(shadowProg);
        return;
      }

      gl.useProgram(skinMainProg);
      gl.uniformMatrix4fv(smLoc.vp, false, curVP);
      gl.uniformMatrix4fv(smLoc.lightVP, false, curLightVP);
      gl.uniformMatrix4fv(smLoc.model, false, root);
      gl.uniformMatrix4fv(smLoc.bones, false, npc.rigSkinFlat);
      gl.uniform3fv(smLoc.camPos, curEyePos);
      gl.uniform3f(smLoc.tint, 1.0, 1.0, 1.0);
      gl.uniform1f(smLoc.highlight, hl);
      gl.uniform1i(smLoc.psxMode, psxMode ? 1 : 0);
      gl.uniform1i(smLoc.hasShadow, shadowOK ? 1 : 0);
      gl.uniform1i(smLoc.useTex, rigModel.tex ? 1 : 0);
      gl.uniform1i(smLoc.tex, 0);
      gl.uniform1i(smLoc.shadowMap, 1);
      if (rigModel.tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, rigModel.tex);
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);

      gl.bindVertexArray(rigModel.vao);
      gl.drawElements(gl.TRIANGLES, rigModel.indexCount, gl.UNSIGNED_INT, 0);
      gl.useProgram(mainProg);
      return;
    }

    // 2. Fallback procedural single-mesh skinned character
    const inst = ensureNpcSkinInstance(npc);

    if (activePass === 'shadow') {
      gl.uniformMatrix4fv(sLoc.model, false, root);
      gl.bindVertexArray(inst.vao);
      gl.drawElements(gl.TRIANGLES, inst.totalCount, inst.idxType, 0);
      return;
    }

    const palette = {
      [MAT.SKIN]:       npc.skin,
      [MAT.SKIN_SHADE]: [npc.skin[0] * 0.90, npc.skin[1] * 0.88, npc.skin[2] * 0.86],
      [MAT.SHIRT]:      npc.shirt,
      [MAT.SHIRT_DARK]: [npc.shirt[0] * 0.82, npc.shirt[1] * 0.82, npc.shirt[2] * 0.82],
      [MAT.PANTS]:      npc.pants,
      [MAT.BELT]:       [0.18, 0.13, 0.10],
      [MAT.SHOE]:       isFemale ? [0.22, 0.16, 0.15] : [0.15, 0.14, 0.14],
      [MAT.HAIR]:       isFemale ? [0.22, 0.13, 0.10] : [0.12, 0.10, 0.09],
      [MAT.SCLERA]:     [0.97, 0.96, 0.94],
      [MAT.IRIS]:       [0.11, 0.07, 0.05],
      [MAT.LASH]:       [0.08, 0.05, 0.04],
      [MAT.LIPS]:       [Math.min(1, npc.skin[0] * 0.88 + 0.14), npc.skin[1] * 0.60, npc.skin[2] * 0.58],
      [MAT.CAP]:        [0.18, 0.26, 0.42],
      [MAT.CAP_BRIM]:   [0.13, 0.19, 0.32],
    };

    const idxBytes = (inst.idxType === gl.UNSIGNED_INT) ? 4 : 2;
    gl.uniformMatrix4fv(mLoc.model, false, root);
    gl.uniform2f(mLoc.uvScale, 1.0, 1.0);
    gl.uniform1i(mLoc.uvMode, 0);
    gl.uniform3f(mLoc.boxSize, 1.0, 1.0, 1.0);
    gl.uniform1f(mLoc.highlight, hl);
    gl.uniform1i(mLoc.useTex, 0);
    gl.bindVertexArray(inst.vao);
    for (const g of inst.groups) {
      gl.uniform3fv(mLoc.tint, palette[g.mat] || npc.skin);
      gl.drawElements(gl.TRIANGLES, g.count, inst.idxType, g.offset * idxBytes);
    }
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
    glbPbr = (data.meshes || []).map((m) => m.pbr || null);
    glbTextures = (data.meshes || []).map((m) =>
      (m.pbr && m.pbr.has_base_color_tex && m.pbr.base_color_tex_url)
        ? loadGlbTexture(m.pbr.base_color_tex_url)
        : null
    );
    for (const mat of (data.materials || [])) {
      if (!textures.has(mat)) loadMaterialTexture(mat);
    }
    applyAuthoritativeNpcs(data.npcs || []);

    document.getElementById('engine-info').textContent =
      `${data.engine} | ${data.entities.length} entidades | ${data.meshes.length} GLBs PBR | ${npcs.length} NPCs C++20`;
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
    if (serverState && serverState.npcs) applyAuthoritativeNpcs(serverState.npcs);
    if (serverState && serverState.world_objects) applyWorldObjects(serverState.world_objects);
    requestAnimationFrame(frame);
  }

  let syncAccum = 0, syncInFlight = false;
  function syncBackend(dt, sprint) {
    syncAccum += dt;
    if (syncAccum < 0.050 || syncInFlight) return;
    const elapsed = syncAccum; syncAccum = 0;
    const bonus = pendingBonusKz; pendingBonusKz = 0;
    syncInFlight = true;
    fetch('/api/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch,
        sprint, resting: player.posture === 'lying', bonus_kz: bonus, dt: elapsed
      })
    })
      .then((r) => r.json())
      .then((d) => {
        serverState = d;
        if (d && d.npcs) applyAuthoritativeNpcs(d.npcs);
        if (d && d.world_objects) applyWorldObjects(d.world_objects);
      })
      .catch(() => {})
      .finally(() => { syncInFlight = false; });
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
    for (const n of npcs) updateNpcSkin(n, dt);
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
    curEyePos = eye;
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
      `FPS: ${fpsVal} | Física 120Hz | PSX Modernizado: ${psxMode ? 'ON' : 'OFF'} | Rádio: ${radio.isPlaying() ? 'ON' : 'OFF'}`;

    const prompt = document.getElementById('interact-prompt');
    if (player.focusLabel) { prompt.style.display = 'block'; prompt.textContent = player.focusLabel; }
    else prompt.style.display = 'none';
    document.getElementById('event-banner').textContent = player.lastEvent;

    const npcEl = document.getElementById('npc-list');
    npcEl.innerHTML = npcs.map((n) => {
      const heldTag = n.heldEntityId ? ` [🖐 ${n.heldEntityId.replace('nsambo_', '')}]` : '';
      const task = n.taskLabel || (n.lying ? 'A dormir' : n.seated ? 'Sentado' : 'A caminhar');
      return `<div class="npc-row"><span class="npc-tag">${n.name}</span> [${n.mood}]${heldTag} · ${task}<br/><span style="color:#9fc0d8;">"${n.speech}"</span></div>`;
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
