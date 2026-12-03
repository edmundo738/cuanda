// Cúanda 3D Model Studio & AI-Refinement Editor — WebGL2 Viewport, 3D Marking, Live Mesh Surgery & Agent Bridge
import {
  createFromBaseMannequin,
  parseGLB,
  parseOBJ,
  exportGLB,
  cloneMesh,
  recomputeNormals,
  raycastMesh,
  selectVertsInSphere,
  selectConnectedIsland,
  deleteSelectedVerts,
  smoothSelectedVerts,
  transformSelectedVerts,
  groundAndNormalize,
  rotateWholeMesh,
  computeMeshStats,
} from './studio_mesh.js?v=1.1';
import { mat4 } from './math.js?v=3.8';

const ACTION_TYPES = {
  delete:    { label: 'Apagar esta parte',       short: 'APAGAR',     hex: '#ff3b5c', rgb: [1.00, 0.23, 0.36] },
  smooth:    { label: 'Suavizar / Alisar',       short: 'SUAVIZAR',   hex: '#38bdf8', rgb: [0.22, 0.74, 0.97] },
  transform: { label: 'Mover / Escalar / Forma', short: 'TRANSFORMAR',hex: '#facc15', rgb: [0.98, 0.80, 0.08] },
  mirror:    { label: 'Espelhar Simetria (L↔R)', short: 'ESPELHAR',   hex: '#c084fc', rgb: [0.75, 0.52, 0.99] },
  refine:    { label: 'Refinar / Esculpir',      short: 'REFINAR',    hex: '#4ade80', rgb: [0.29, 0.87, 0.50] },
};

// =========================================================================
// WEBGL2 SHADERS (Studio Clay / PBR / Normals / Vertex Highlight / Wireframe)
// =========================================================================
const MESH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aCol;
layout(location=4) in vec4 aMark; // rgb = highlight color, a = highlight strength 0..1

uniform mat4 uViewProj;
out vec3 vPos;
out vec3 vNorm;
out vec2 vUv;
out vec3 vCol;
out vec4 vMark;

void main() {
  vPos = aPos;
  vNorm = aNorm;
  vUv = aUv;
  vCol = aCol;
  vMark = aMark;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const MESH_FS = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vNorm;
in vec2 vUv;
in vec3 vCol;
in vec4 vMark;

uniform vec3 uCamPos;
uniform int uMode; // 0=clay, 1=color/tex, 2=normals, 3=wire-overlay-tint
uniform int uHasTex;
uniform sampler2D uTex;
uniform vec3 uHoverPos;
uniform float uHoverRadius;
uniform vec3 uHoverColor;

out vec4 oColor;

void main() {
  vec3 N = normalize(vNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vPos);

  vec3 base = vec3(0.76, 0.75, 0.73);
  if (uMode == 1) {
    base = vCol;
    if (uHasTex == 1) base *= texture(uTex, vUv).rgb;
  }

  vec3 col;
  if (uMode == 2) {
    // Diagnostic normals view (purple/cyan = outward, red tint on backfaces!)
    col = N * 0.5 + 0.5;
    if (!gl_FrontFacing) col = mix(col, vec3(1.0, 0.1, 0.1), 0.65);
  } else {
    vec3 K = normalize(vec3(0.45, 0.78, 0.58));
    vec3 F = normalize(vec3(-0.65, 0.25, 0.70));
    float kd = max(dot(N, K), 0.0);
    float fd = max(dot(N, F), 0.0);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.8) * 0.16;
    float amb = 0.25 + 0.12 * (N.y * 0.5 + 0.5);
    col = base * (amb + kd * 0.66 + fd * 0.24) + vec3(rim * 0.75, rim * 0.85, rim);
    if (!gl_FrontFacing) col = mix(col, vec3(0.75, 0.12, 0.18), 0.45);
  }

  // Painted / circled AI-mark highlight overlay!
  if (vMark.a > 0.01) {
    col = mix(col, vMark.rgb, clamp(vMark.a * 0.68, 0.0, 0.80));
  }

  // Live 3D brush / sphere aiming ring right on mesh surface!
  if (uHoverRadius > 0.0005) {
    float d = distance(vPos, uHoverPos);
    if (d < uHoverRadius) {
      float ring = smoothstep(uHoverRadius * 0.84, uHoverRadius, d);
      col = mix(col, uHoverColor, 0.18 + ring * 0.65);
    }
  }

  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.15));
  oColor = vec4(col, 1.0);
}`;

const LINE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aCol;
uniform mat4 uViewProj;
out vec3 vCol;
void main() {
  vCol = aCol;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const LINE_FS = `#version 300 es
precision highp float;
in vec3 vCol;
uniform float uAlpha;
out vec4 oColor;
void main() { oColor = vec4(vCol, uAlpha); }`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

function linkProgram(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

// =========================================================================
// MAIN STUDIO STATE & CONTROLLER
// =========================================================================
export function initStudio() {
  const canvas = document.getElementById('glCanvas');
  const overlay = document.getElementById('overlayCanvas');
  const octx = overlay.getContext('2d');
  const gl = canvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: true });
  if (!gl) {
    alert('WebGL2 não suportado neste navegador.');
    return;
  }

  const meshProg = linkProgram(gl, MESH_VS, MESH_FS);
  const lineProg = linkProgram(gl, LINE_VS, LINE_FS);

  const state = {
    mesh: null,
    meshSource: 'builtin',
    meshDirty: false,
    undoStack: [],
    lastHoverTime: 0,
    marks: [], // { id, type:'sphere'|'paint'|'pin'|'island', action, colorHex, rgb, center, radius, normal, verts:[], triIndex, note }
    nextMarkId: 1,
    activeTool: 'sphere', // 'orbit' | 'sphere' | 'paint' | 'pin' | 'island'
    activeAction: 'delete',
    brushRadius: 0.11,
    shadeMode: 0, // 0=clay, 1=color/tex, 2=normals
    showWire: false,
    showGrid: true,
    showLabels: true,
    activeMarkId: null,
    hoverHit: null,
    // Camera orbit
    camYaw: Math.PI * 0.84,
    camPitch: 0.14,
    camDist: 2.85,
    camTarget: [0, 0.88, 0],
    // Pointer state
    dragging: null, // 'orbit' | 'pan' | 'paint'
    lastX: 0,
    lastY: 0,
    activePaintMark: null,
    // Cached GPU buffers
    vao: null,
    vboPos: null, vboNorm: null, vboUv: null, vboCol: null, vboMark: null, ebo: null,
    wireVao: null, wireVbo: null, wireCount: 0,
    gridVao: null, gridVbo: null, gridCount: 0,
    texObj: null, hasTex: false,
    lastViewProj: null,
    lastCamPos: [0, 1, 3],
  };

  // Create static floor grid + RGB axes
  function buildGrid() {
    const verts = [];
    const pushLine = (a, b, col) => { verts.push(a[0],a[1],a[2],col[0],col[1],col[2], b[0],b[1],b[2],col[0],col[1],col[2]); };
    for (let i = -5; i <= 5; i++) {
      const k = i * 0.5;
      const c = i === 0 ? [0.35, 0.40, 0.48] : [0.22, 0.26, 0.32];
      pushLine([k, 0, -2.5], [k, 0, 2.5], c);
      pushLine([-2.5, 0, k], [2.5, 0, k], c);
    }
    pushLine([0, 0.002, 0], [0.65, 0.002, 0], [0.95, 0.25, 0.30]); // +X Red
    pushLine([0, 0.002, 0], [0, 0.65, 0],     [0.25, 0.90, 0.45]); // +Y Green
    pushLine([0, 0.002, 0], [0, 0.002, -0.65],[0.30, 0.65, 1.00]); // -Z Front Blue

    state.gridVao = gl.createVertexArray();
    state.gridVbo = gl.createBuffer();
    gl.bindVertexArray(state.gridVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.gridVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindVertexArray(null);
    state.gridCount = verts.length / 6;
  }
  buildGrid();

  // Dynamic line buffer for 3D selection spheres & wireframe
  const dynLineVao = gl.createVertexArray();
  const dynLineVbo = gl.createBuffer();
  gl.bindVertexArray(dynLineVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, dynLineVbo);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindVertexArray(null);

  function setStatus(msg, tone = 'info') {
    const el = document.getElementById('statusToast');
    el.textContent = msg;
    el.dataset.tone = tone;
  }

  function pushUndo() {
    if (!state.mesh) return;
    state.meshDirty = true;
    state.undoStack.push(cloneMesh(state.mesh));
    if (state.undoStack.length > 20) state.undoStack.shift();
  }

  function rebuildMarkBuffer() {
    if (!state.mesh || !state.vboMark) return;
    const nV = state.mesh.positions.length / 3;
    const buf = new Float32Array(nV * 4);
    for (const m of state.marks) {
      const boost = (m.id === state.activeMarkId) ? 1.0 : 0.78;
      for (const v of m.verts) {
        if (v >= 0 && v < nV) {
          buf[v*4]     = m.rgb[0];
          buf[v*4 + 1] = m.rgb[1];
          buf[v*4 + 2] = m.rgb[2];
          buf[v*4 + 3] = Math.max(buf[v*4 + 3], boost);
        }
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, state.vboMark);
    gl.bufferData(gl.ARRAY_BUFFER, buf, gl.DYNAMIC_DRAW);
  }

  function uploadMeshToGPU(mesh, resetCamera = false) {
    state.mesh = mesh;
    const nV = mesh.positions.length / 3;

    if (!state.vao) {
      state.vao = gl.createVertexArray();
      state.vboPos = gl.createBuffer();
      state.vboNorm = gl.createBuffer();
      state.vboUv = gl.createBuffer();
      state.vboCol = gl.createBuffer();
      state.vboMark = gl.createBuffer();
      state.ebo = gl.createBuffer();
    }

    gl.bindVertexArray(state.vao);
    const bindAttr = (loc, vbo, data, size) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    };
    bindAttr(0, state.vboPos,  mesh.positions, 3);
    bindAttr(1, state.vboNorm, mesh.normals,   3);
    bindAttr(2, state.vboUv,   mesh.uvs,       2);
    bindAttr(3, state.vboCol,  mesh.colors,    3);
    bindAttr(4, state.vboMark, new Float32Array(nV * 4), 4);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, state.ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);

    // Wireframe edge buffer (capped cleanly for fast performance on dense AI meshes)
    const idx = mesh.indices;
    const nT = idx.length / 3;
    const wireStride = nT > 25000 ? Math.ceil(nT / 25000) : 1;
    const wArr = [];
    for (let t = 0; t < nT; t += wireStride) {
      const a = idx[t*3]*3, b = idx[t*3+1]*3, c = idx[t*3+2]*3;
      const p = mesh.positions;
      const e = [0.08, 0.11, 0.15];
      wArr.push(
        p[a],p[a+1],p[a+2], ...e, p[b],p[b+1],p[b+2], ...e,
        p[b],p[b+1],p[b+2], ...e, p[c],p[c+1],p[c+2], ...e,
        p[c],p[c+1],p[c+2], ...e, p[a],p[a+1],p[a+2], ...e
      );
    }
    if (!state.wireVao) {
      state.wireVao = gl.createVertexArray();
      state.wireVbo = gl.createBuffer();
    }
    gl.bindVertexArray(state.wireVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, state.wireVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wArr), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindVertexArray(null);
    state.wireCount = wArr.length / 6;

    // Load embedded texture if present
    state.hasTex = false;
    if (mesh.textureUrl) {
      const img = new Image();
      img.onload = () => {
        if (!state.texObj) state.texObj = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, state.texObj);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        state.hasTex = true;
      };
      img.src = mesh.textureUrl;
    }

    const stats = computeMeshStats(mesh);
    if (resetCamera) {
      const maxDim = Math.max(stats.size[0], stats.size[1], stats.size[2], 0.5);
      state.camTarget = [...stats.center];
      state.camDist = maxDim * 1.85;
      state.camYaw = Math.PI * 0.85;
      state.camPitch = 0.14;
      // Scale default brush nicely to model height
      state.brushRadius = Number(Math.max(0.02, Math.min(0.45, maxDim * 0.065)).toFixed(3));
      const rSlider = document.getElementById('radiusSlider');
      if (rSlider) {
        rSlider.value = state.brushRadius;
        document.getElementById('radiusVal').textContent = `${state.brushRadius.toFixed(2)} m`;
      }
    }

    rebuildMarkBuffer();
    updateStatsUI(stats);
    renderMarksList();
  }

  function updateStatsUI(stats) {
    document.getElementById('statModel').textContent = state.mesh?.name || '-';
    document.getElementById('statVerts').textContent = stats.verts.toLocaleString();
    document.getElementById('statTris').textContent = stats.tris.toLocaleString();
    document.getElementById('statDims').textContent =
      `${stats.size[0].toFixed(2)}×${stats.size[1].toFixed(2)}×${stats.size[2].toFixed(2)} m`;
    document.getElementById('statGround').textContent =
      stats.min[1].toFixed(3) + ' m';
    const bEl = document.getElementById('statOpen');
    bEl.textContent = stats.boundaryEdges === 0 ? '0 (Estanque)' : `${stats.boundaryEdges} abertas`;
    bEl.style.color = stats.boundaryEdges === 0 ? '#4ade80' : '#facc15';
  }

  // =========================================================================
  // CAMERA MATRICES & SCREEN-TO-RAY PROJECTION
  // =========================================================================
  function getCameraMatrices() {
    const aspect = canvas.width / Math.max(1, canvas.height);
    const cp = Math.cos(state.camPitch), sp = Math.sin(state.camPitch);
    const cy = Math.cos(state.camYaw), sy = Math.sin(state.camYaw);
    const camPos = [
      state.camTarget[0] + state.camDist * cp * sy,
      state.camTarget[1] + state.camDist * sp,
      state.camTarget[2] + state.camDist * cp * cy,
    ];
    const proj = mat4.perspective(42 * Math.PI / 180, aspect, 0.02, 120);
    const view = mat4.lookAt(camPos, state.camTarget, [0, 1, 0]);
    const vp = mat4.mul(proj, view);
    return { camPos, proj, view, vp };
  }

  function screenToRay(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const { camPos, view } = getCameraMatrices();

    // Extract camera basis directly from lookAt view matrix rows (fast & exact!)
    const right = [view[0], view[4], view[8]];
    const up    = [view[1], view[5], view[9]];
    const fwd   = [-view[2], -view[6], -view[10]];
    const tanHalf = Math.tan((42 * Math.PI / 180) * 0.5);
    const aspect = rect.width / Math.max(1, rect.height);
    const dx = fwd[0] + right[0] * (nx * tanHalf * aspect) + up[0] * (ny * tanHalf);
    const dy = fwd[1] + right[1] * (nx * tanHalf * aspect) + up[1] * (ny * tanHalf);
    const dz = fwd[2] + right[2] * (nx * tanHalf * aspect) + up[2] * (ny * tanHalf);
    const dl = Math.hypot(dx, dy, dz) || 1;
    return { ro: camPos, rd: [dx/dl, dy/dl, dz/dl] };
  }

  function projectToScreen(pt, vp) {
    const x = vp[0]*pt[0] + vp[4]*pt[1] + vp[8]*pt[2] + vp[12];
    const y = vp[1]*pt[0] + vp[5]*pt[1] + vp[9]*pt[2] + vp[13];
    const z = vp[2]*pt[0] + vp[6]*pt[1] + vp[10]*pt[2] + vp[14];
    const w = vp[3]*pt[0] + vp[7]*pt[1] + vp[11]*pt[2] + vp[15];
    if (w <= 0.001) return null;
    return {
      x: ((x / w) * 0.5 + 0.5) * overlay.width,
      y: (0.5 - (y / w) * 0.5) * overlay.height,
      z: z / w,
    };
  }

  // =========================================================================
  // ANNOTATIONS / MARKS MANAGEMENT & AI AGENT SYNC
  // =========================================================================
  function getSelectedVertSet() {
    const set = new Set();
    if (state.activeMarkId !== null) {
      const m = state.marks.find(x => x.id === state.activeMarkId);
      if (m) for (const v of m.verts) set.add(v);
      return set;
    }
    for (const m of state.marks) for (const v of m.verts) set.add(v);
    return set;
  }

  function addMark(type, hit, verts) {
    const act = ACTION_TYPES[state.activeAction];
    const id = state.nextMarkId++;
    const mark = {
      id,
      type,
      action: state.activeAction,
      actionLabel: act.label,
      colorHex: act.hex,
      rgb: [...act.rgb],
      center: hit.point.map(v => Number(v.toFixed(4))),
      normal: hit.normal.map(v => Number(v.toFixed(3))),
      radius: type === 'sphere' ? Number(state.brushRadius.toFixed(3)) : (type === 'pin' ? 0.04 : Number(state.brushRadius.toFixed(3))),
      triIndex: hit.triIndex,
      verts: Array.from(new Set(verts)),
      note: act.label,
    };
    state.marks.push(mark);
    state.activeMarkId = id;
    rebuildMarkBuffer();
    renderMarksList();
    setStatus(`Marcação #${id} (${act.short}) criada — ${mark.verts.length} vértices marcados.`, 'ok');
    return mark;
  }

  function renderMarksList() {
    const list = document.getElementById('marksList');
    document.getElementById('marksCount').textContent = state.marks.length;
    if (state.marks.length === 0) {
      list.innerHTML = `<div class="empty-marks">Nenhuma marcação ainda.<br/>Usa <b>⭕ Círculo 3D</b>, <b>🖌️ Pincel</b> ou <b>🎯 Mirar</b> e clica diretamente no modelo 3D para me mostrar o que corrigir!</div>`;
      return;
    }
    list.innerHTML = state.marks.map((m) => `
      <div class="mark-card ${m.id === state.activeMarkId ? 'active' : ''}" data-id="${m.id}">
        <div class="mark-head">
          <span class="mark-badge" style="background:${m.colorHex}">#${m.id} ${ACTION_TYPES[m.action].short}</span>
          <span class="mark-meta">${m.verts.length}v · (${m.center[0].toFixed(2)}, ${m.center[1].toFixed(2)}, ${m.center[2].toFixed(2)})</span>
          <div class="mark-btns">
            <button class="mini-btn" data-focus="${m.id}" title="Focar Câmara">🎯</button>
            <button class="mini-btn danger" data-del="${m.id}" title="Remover Marcação">✖</button>
          </div>
        </div>
        <input class="mark-note" data-note="${m.id}" value="${m.note.replace(/"/g, '&quot;')}" placeholder="Ex: apaga esta parte / alisa o ombro..." />
      </div>
    `).join('');

    list.querySelectorAll('.mark-card').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT') return;
        state.activeMarkId = Number(el.dataset.id);
        rebuildMarkBuffer();
        renderMarksList();
      });
    });
    list.querySelectorAll('[data-focus]').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = state.marks.find(x => x.id === Number(btn.dataset.focus));
        if (m) {
          state.activeMarkId = m.id;
          state.camTarget = [...m.center];
          state.camDist = Math.max(0.55, (m.radius || 0.12) * 5.2);
          rebuildMarkBuffer();
          renderMarksList();
        }
      });
    });
    list.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.del);
        state.marks = state.marks.filter(x => x.id !== id);
        if (state.activeMarkId === id) state.activeMarkId = state.marks[0]?.id ?? null;
        rebuildMarkBuffer();
        renderMarksList();
      });
    });
    list.querySelectorAll('[data-note]').forEach(inp => {
      inp.addEventListener('input', () => {
        const m = state.marks.find(x => x.id === Number(inp.dataset.note));
        if (m) m.note = inp.value;
      });
    });
  }

  function buildAnnotationsPayload() {
    const stats = state.mesh ? computeMeshStats(state.mesh) : null;
    return {
      updated_at: new Date().toISOString(),
      model_name: state.mesh?.name || null,
      model_source: state.meshSource,
      workspace_path: state.meshSource === 'studio' ? `assets/studio_models/${state.mesh.name}` : state.mesh?.name,
      mesh_stats: stats,
      camera: {
        yaw: Number(state.camYaw.toFixed(3)),
        pitch: Number(state.camPitch.toFixed(3)),
        dist: Number(state.camDist.toFixed(3)),
        target: state.camTarget.map(v => Number(v.toFixed(3))),
      },
      marks: state.marks.map(m => ({
        id: m.id,
        type: m.type,
        action: m.action,
        color: m.colorHex,
        center: m.center,
        normal: m.normal,
        radius: m.radius,
        triIndex: m.triIndex,
        vertCount: m.verts.length,
        verts: m.verts.slice(0, 6000),
        note: m.note,
      })),
    };
  }

  async function syncToAgentAndCopy() {
    if (!state.mesh) return;
    setStatus('A guardar marcações + captura para o Agente AI...', 'info');

    // 1. Only upload GLB if not yet on disk or modified in browser (preserves pristine original GLB!)
    const safeName = (state.mesh.name || 'modelo.glb').replace(/[^a-zA-Z0-9_.-]/g, '_');
    const glbName = safeName.toLowerCase().endsWith('.glb') ? safeName : `${safeName}.glb`;
    if (state.meshSource !== 'studio' || state.meshDirty) {
      const glbBytes = exportGLB(state.mesh);
      await fetch(`/api/studio/upload?name=${encodeURIComponent(glbName)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: glbBytes,
      });
      state.mesh.name = glbName;
      state.meshSource = 'studio';
      state.meshDirty = false;
    }

    // 2. Save exact 3D annotations JSON (coordinates, spheres, vertex IDs, colors, notes!)
    const payload = buildAnnotationsPayload();
    await fetch('/api/studio/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload, null, 2),
    });

    // 3. Composite WebGL + 2D numbered circles/pins overlay into PNG and upload to workspace!
    const comp = document.createElement('canvas');
    comp.width = canvas.width;
    comp.height = canvas.height;
    const cctx = comp.getContext('2d');
    cctx.drawImage(canvas, 0, 0);
    cctx.drawImage(overlay, 0, 0);
    const pngBlob = await new Promise(res => comp.toBlob(res, 'image/png'));
    if (pngBlob) {
      await fetch('/api/studio/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: pngBlob,
      });
    }

    // 4. Generate concise human+AI prompt & copy to clipboard!
    const lines = [
      `Refina o modelo 3D em assets/studio_models/${glbName} seguindo assets/studio_models/annotations.json e assets/studio_models/latest_annotated_view.png:`,
      ...state.marks.map(m =>
        `- #${m.id} [${ACTION_TYPES[m.action].short}] em (${m.center.join(', ')}) raio ${m.radius}m (${m.verts.length}v): "${m.note}"`
      ),
    ];
    const promptText = lines.join('\n');
    try { await navigator.clipboard.writeText(promptText); } catch (_) {}
    document.getElementById('agentPromptOut').value = promptText;
    refreshServerModels();
    setStatus(`✅ Enviado para o Agente! (${state.marks.length} marcações + print guardados e copiados)`, 'ok');
  }

  // =========================================================================
  // SERVER WORKSPACE MODEL LIST & FILE UPLOAD
  // =========================================================================
  async function refreshServerModels() {
    try {
      const r = await fetch('/api/studio/list');
      const data = await r.json();
      const sel = document.getElementById('modelPicker');
      const curVal = sel.value;
      const builtins = [
        `<option value="builtin:female">🧍 Base Cúanda — Female Clay</option>`,
        `<option value="builtin:male">🧍 Base Cúanda — Male Clay</option>`,
      ];
      const serverOpts = (data.models || []).map(m =>
        `<option value="server:${m.name}">${m.source === 'studio' ? '📁 Studio' : '📦 Nsambo'}: ${m.name} (${Math.round(m.size/1024)} KB)</option>`
      );
      sel.innerHTML = builtins.concat(serverOpts).join('');
      if (curVal) sel.value = curVal;
    } catch (_) {}
  }

  async function loadServerModel(filename) {
    setStatus(`A carregar ${filename}...`, 'info');
    const resp = await fetch(`/api/studio/model/${encodeURIComponent(filename)}`);
    if (!resp.ok) throw new Error(`Erro HTTP ${resp.status}`);
    let mesh;
    if (filename.toLowerCase().endsWith('.obj')) {
      mesh = parseOBJ(await resp.text(), filename);
    } else {
      mesh = parseGLB(await resp.arrayBuffer(), filename);
    }
    state.meshSource = 'studio';
    state.meshDirty = false;
    state.marks = [];
    state.activeMarkId = null;
    state.undoStack = [];
    uploadMeshToGPU(mesh, true);
    if (mesh.textureUrl) {
      state.shadeMode = 1;
      ['modeClay', 'modeColor', 'modeNorm'].forEach(k => document.getElementById(k).classList.toggle('active', k === 'modeColor'));
      // glTF models conventionally face +Z -> orient camera to front 3/4 (+Z)
      state.camYaw = 0.24;
      state.camPitch = 0.08;
    }
    setStatus(`Modelo ${filename} carregado (${(mesh.indices.length/3).toLocaleString()} tris).`, 'ok');
  }

  async function handleLocalFile(file) {
    if (!file) return;
    const safeName = file.name.replace(/[^a-zA-Z0-9_.-]/g, '_');
    const low = safeName.toLowerCase();
    if (!low.endsWith('.glb') && !low.endsWith('.obj')) {
      setStatus('Formato não suportado. Usa .GLB ou .OBJ!', 'err');
      return;
    }
    try {
      setStatus(`A importar e enviar ${safeName} para o workspace...`, 'info');
      const buf = await file.arrayBuffer();
      const mesh = low.endsWith('.obj')
        ? parseOBJ(new TextDecoder().decode(buf), safeName)
        : parseGLB(buf, safeName);

      // Upload immediately to workspace assets/studio_models/ so AI agent can also read/edit it!
      await fetch(`/api/studio/upload?name=${encodeURIComponent(safeName)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
      });

      state.meshSource = 'studio';
      state.marks = [];
      state.activeMarkId = null;
      state.undoStack = [];
      uploadMeshToGPU(mesh, true);
      await refreshServerModels();
      document.getElementById('modelPicker').value = `server:${safeName}`;
      setStatus(`✅ ${safeName} importado e guardado em assets/studio_models/${safeName}!`, 'ok');
    } catch (err) {
      setStatus(`Erro ao carregar: ${err.message}`, 'err');
    }
  }

  // =========================================================================
  // POINTER & KEYBOARD INTERACTION (Orbit, Sphere Mark, Brush Paint, Pin, Island)
  // =========================================================================
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    state.lastX = e.clientX;
    state.lastY = e.clientY;

    // Right click or middle click or Orbit tool or Alt+click ALWAYS orbits/pans!
    if (e.button === 2 || e.button === 1 || state.activeTool === 'orbit' || e.altKey) {
      state.dragging = (e.button === 2 || e.shiftKey) ? 'pan' : 'orbit';
      return;
    }

    if (!state.mesh) return;
    const { ro, rd } = screenToRay(e.clientX, e.clientY);
    const hit = raycastMesh(state.mesh, ro, rd);
    if (!hit) {
      state.dragging = 'orbit'; // Clicked empty background -> orbit naturally!
      return;
    }

    if (state.activeTool === 'sphere') {
      const verts = selectVertsInSphere(state.mesh, hit.point, state.brushRadius);
      addMark('sphere', hit, verts.length ? verts : hit.verts);
    } else if (state.activeTool === 'pin') {
      addMark('pin', hit, hit.verts);
    } else if (state.activeTool === 'island') {
      const verts = selectConnectedIsland(state.mesh, hit.triIndex);
      addMark('island', hit, verts);
    } else if (state.activeTool === 'paint') {
      const verts = selectVertsInSphere(state.mesh, hit.point, state.brushRadius);
      state.activePaintMark = addMark('paint', hit, verts.length ? verts : hit.verts);
      state.dragging = 'paint';
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const dx = e.clientX - state.lastX;
    const dy = e.clientY - state.lastY;
    state.lastX = e.clientX;
    state.lastY = e.clientY;

    if (state.dragging === 'orbit') {
      state.camYaw -= dx * 0.008;
      state.camPitch = Math.max(-1.45, Math.min(1.45, state.camPitch + dy * 0.008));
      return;
    }
    if (state.dragging === 'pan') {
      const { view } = getCameraMatrices();
      const s = state.camDist * 0.0014;
      state.camTarget[0] -= (view[0] * dx - view[1] * dy) * s;
      state.camTarget[1] -= (view[4] * dx - view[5] * dy) * s;
      state.camTarget[2] -= (view[8] * dx - view[9] * dy) * s;
      return;
    }
    if (!state.mesh) return;
    const now = performance.now();
    const isDense = state.mesh.indices.length > 24000;
    if (isDense && state.dragging !== 'paint' && now - state.lastHoverTime < 35) return;
    state.lastHoverTime = now;
    const { ro, rd } = screenToRay(e.clientX, e.clientY);
    const hit = raycastMesh(state.mesh, ro, rd);
    state.hoverHit = hit;

    if (state.dragging === 'paint' && hit && state.activePaintMark) {
      const added = selectVertsInSphere(state.mesh, hit.point, state.brushRadius);
      const merged = new Set(state.activePaintMark.verts);
      for (const v of added) merged.add(v);
      state.activePaintMark.verts = Array.from(merged);
      rebuildMarkBuffer();
      renderMarksList();
    }
  });

  window.addEventListener('pointerup', () => {
    state.dragging = null;
    state.activePaintMark = null;
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.shiftKey) {
      state.brushRadius = Math.max(0.015, Math.min(0.80, state.brushRadius * (e.deltaY > 0 ? 0.9 : 1.11)));
      document.getElementById('radiusSlider').value = state.brushRadius;
      document.getElementById('radiusVal').textContent = `${state.brushRadius.toFixed(2)} m`;
    } else {
      state.camDist = Math.max(0.25, Math.min(25, state.camDist * (e.deltaY > 0 ? 1.1 : 0.91)));
    }
  }, { passive: false });

  // Drag & drop .GLB / .OBJ anywhere onto window
  window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag-over'); });
  window.addEventListener('dragleave', () => document.body.classList.remove('drag-over'));
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    document.body.classList.remove('drag-over');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) handleLocalFile(e.dataTransfer.files[0]);
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); return; }
    if (e.key === '1') setTool('orbit');
    if (e.key === '2') setTool('sphere');
    if (e.key === '3') setTool('paint');
    if (e.key === '4') setTool('pin');
    if (e.key === '5') setTool('island');
    if (e.key === '[') { state.brushRadius = Math.max(0.015, state.brushRadius * 0.85); syncRadiusUI(); }
    if (e.key === ']') { state.brushRadius = Math.min(0.80, state.brushRadius * 1.18); syncRadiusUI(); }
    if (e.key.toLowerCase() === 'w') { state.showWire = !state.showWire; document.getElementById('btnWire').classList.toggle('active', state.showWire); }
  });

  function syncRadiusUI() {
    document.getElementById('radiusSlider').value = state.brushRadius;
    document.getElementById('radiusVal').textContent = `${state.brushRadius.toFixed(2)} m`;
  }

  function setTool(tool) {
    state.activeTool = tool;
    document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  }

  function doUndo() {
    if (state.undoStack.length === 0) { setStatus('Nada para desfazer.', 'info'); return; }
    const prev = state.undoStack.pop();
    state.marks = [];
    state.activeMarkId = null;
    uploadMeshToGPU(prev, false);
    setStatus('↩️ Edição desfeita.', 'info');
  }

  // =========================================================================
  // WIRE UP ALL UI CONTROLS
  // =========================================================================
  document.querySelectorAll('[data-tool]').forEach(btn =>
    btn.addEventListener('click', () => setTool(btn.dataset.tool))
  );

  document.querySelectorAll('[data-action]').forEach(btn =>
    btn.addEventListener('click', () => {
      state.activeAction = btn.dataset.action;
      document.querySelectorAll('[data-action]').forEach(b => b.classList.toggle('active', b.dataset.action === state.activeAction));
    })
  );

  document.getElementById('radiusSlider').addEventListener('input', (e) => {
    state.brushRadius = parseFloat(e.target.value);
    document.getElementById('radiusVal').textContent = `${state.brushRadius.toFixed(2)} m`;
    // Also live-update active sphere mark radius!
    if (state.activeMarkId !== null && state.mesh) {
      const m = state.marks.find(x => x.id === state.activeMarkId);
      if (m && m.type === 'sphere') {
        m.radius = Number(state.brushRadius.toFixed(3));
        m.verts = selectVertsInSphere(state.mesh, m.center, m.radius);
        rebuildMarkBuffer();
        renderMarksList();
      }
    }
  });

  document.getElementById('fileInput').addEventListener('change', (e) => handleLocalFile(e.target.files[0]));
  document.getElementById('modelPicker').addEventListener('change', async (e) => {
    const val = e.target.value;
    if (val === 'builtin:female') {
      state.meshSource = 'builtin'; state.marks = []; state.activeMarkId = null; state.undoStack = [];
      uploadMeshToGPU(createFromBaseMannequin('female'), true);
      setStatus('Base Cúanda Female carregada.', 'ok');
    } else if (val === 'builtin:male') {
      state.meshSource = 'builtin'; state.marks = []; state.activeMarkId = null; state.undoStack = [];
      uploadMeshToGPU(createFromBaseMannequin('male'), true);
      setStatus('Base Cúanda Male carregada.', 'ok');
    } else if (val.startsWith('server:')) {
      await loadServerModel(val.slice(7));
    }
  });

  // Camera presets
  const setCam = (yaw, pitch) => { state.camYaw = yaw; state.camPitch = pitch; };
  document.getElementById('camFront').onclick = () => setCam(Math.PI, 0.04);
  document.getElementById('camSideR').onclick = () => setCam(Math.PI * 0.5, 0.04);
  document.getElementById('camBack').onclick  = () => setCam(0, 0.04);
  document.getElementById('camSideL').onclick = () => setCam(-Math.PI * 0.5, 0.04);
  document.getElementById('camTop').onclick   = () => setCam(Math.PI, 1.38);
  document.getElementById('cam34').onclick    = () => setCam(Math.PI * 0.82, 0.16);
  document.getElementById('camFit').onclick   = () => { if (state.mesh) uploadMeshToGPU(state.mesh, true); };

  // Display modes
  document.getElementById('modeClay').onclick  = () => { state.shadeMode = 0; highlightMode('modeClay'); };
  document.getElementById('modeColor').onclick = () => { state.shadeMode = 1; highlightMode('modeColor'); };
  document.getElementById('modeNorm').onclick  = () => { state.shadeMode = 2; highlightMode('modeNorm'); };
  function highlightMode(id) {
    ['modeClay', 'modeColor', 'modeNorm'].forEach(k => document.getElementById(k).classList.toggle('active', k === id));
  }
  document.getElementById('btnWire').onclick = (e) => { state.showWire = !state.showWire; e.target.classList.toggle('active', state.showWire); };
  document.getElementById('btnGrid').onclick = (e) => { state.showGrid = !state.showGrid; e.target.classList.toggle('active', state.showGrid); };

  // Live Mesh Surgery Buttons!
  document.getElementById('btnDeleteSel').onclick = () => {
    const sel = getSelectedVertSet();
    if (sel.size === 0) { setStatus('Seleciona ou marca primeiro uma área para apagar!', 'err'); return; }
    pushUndo();
    deleteSelectedVerts(state.mesh, sel);
    state.marks = state.marks.filter(m => m.id !== state.activeMarkId);
    state.activeMarkId = state.marks[0]?.id ?? null;
    uploadMeshToGPU(state.mesh, false);
    setStatus(`🗑️ Apagados triângulos da seleção (${sel.size} vértices). Usa Ctrl+Z se precisares!`, 'ok');
  };

  document.getElementById('btnSmoothSel').onclick = () => {
    const sel = getSelectedVertSet();
    if (sel.size === 0) { setStatus('Seleciona ou marca primeiro uma área para suavizar!', 'err'); return; }
    pushUndo();
    smoothSelectedVerts(state.mesh, sel, 3, 0.45, -0.47);
    uploadMeshToGPU(state.mesh, false);
    setStatus(`✨ Seleção suavizada (${sel.size} vértices).`, 'ok');
  };

  document.getElementById('btnApplyXform').onclick = () => {
    if (!state.mesh) return;
    const dx = parseFloat(document.getElementById('txX').value) || 0;
    const dy = parseFloat(document.getElementById('txY').value) || 0;
    const dz = parseFloat(document.getElementById('txZ').value) || 0;
    const sc = parseFloat(document.getElementById('txScale').value) || 1;
    const sel = getSelectedVertSet();
    pushUndo();
    transformSelectedVerts(state.mesh, sel, { dx, dy, dz, scale: sc });
    document.getElementById('txX').value = '0';
    document.getElementById('txY').value = '0';
    document.getElementById('txZ').value = '0';
    document.getElementById('txScale').value = '1.00';
    uploadMeshToGPU(state.mesh, false);
    setStatus(`📐 Transformação aplicada (${sel.size > 0 ? sel.size + 'v selecionados' : 'modelo inteiro'}).`, 'ok');
  };

  document.getElementById('btnGroundNorm').onclick = () => {
    if (!state.mesh) return;
    pushUndo();
    groundAndNormalize(state.mesh, 1.70);
    state.marks = []; state.activeMarkId = null;
    uploadMeshToGPU(state.mesh, true);
    setStatus('🧲 Modelo centralizado, assente em Y=0 e normalizado para 1.70m!', 'ok');
  };

  document.getElementById('btnRotX').onclick = () => {
    if (!state.mesh) return;
    pushUndo();
    rotateWholeMesh(state.mesh, 90, 0, 0);
    state.marks = []; state.activeMarkId = null;
    uploadMeshToGPU(state.mesh, true);
    setStatus('↻ Rodado +90° em X.', 'ok');
  };

  document.getElementById('btnRotY').onclick = () => {
    if (!state.mesh) return;
    pushUndo();
    rotateWholeMesh(state.mesh, 0, 90, 0);
    state.marks = []; state.activeMarkId = null;
    uploadMeshToGPU(state.mesh, true);
    setStatus('↻ Rodado +90° em Y.', 'ok');
  };

  document.getElementById('btnUndo').onclick = doUndo;
  document.getElementById('btnClearMarks').onclick = () => {
    state.marks = []; state.activeMarkId = null;
    rebuildMarkBuffer(); renderMarksList();
    setStatus('Marcações limpas.', 'info');
  };

  document.getElementById('btnSaveWorkspace').onclick = async () => {
    if (!state.mesh) return;
    const safeName = (state.mesh.name || 'edited_model.glb').replace(/[^a-zA-Z0-9_.-]/g, '_');
    const glbName = safeName.toLowerCase().endsWith('.glb') ? safeName : `${safeName}.glb`;
    const bytes = exportGLB(state.mesh);
    const resp = await fetch(`/api/studio/upload?name=${encodeURIComponent(glbName)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes,
    });
    if (resp.ok) {
      state.mesh.name = glbName; state.meshSource = 'studio';
      await refreshServerModels();
      setStatus(`💾 Guardado no workspace: assets/studio_models/${glbName}`, 'ok');
    } else setStatus('Erro ao guardar no servidor.', 'err');
  };

  document.getElementById('btnDownloadGLB').onclick = () => {
    if (!state.mesh) return;
    const bytes = exportGLB(state.mesh);
    const blob = new Blob([bytes], { type: 'model/gltf-binary' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = state.mesh.name.toLowerCase().endsWith('.glb') ? state.mesh.name : `${state.mesh.name}.glb`;
    a.click();
    setStatus('⬇️ Download do .GLB iniciado.', 'ok');
  };

  document.getElementById('btnReloadModel').onclick = async () => {
    if (state.mesh && state.meshSource === 'studio') {
      await loadServerModel(state.mesh.name);
      setStatus(`🔄 Recarregado do disco: ${state.mesh.name}`, 'ok');
    } else {
      await refreshServerModels();
      setStatus('🔄 Lista de modelos atualizada.', 'info');
    }
  };

  document.getElementById('btnSendToAgent').onclick = syncToAgentAndCopy;

  // =========================================================================
  // RENDER LOOP (3D WebGL2 + 3D Sphere Wire Rings + 2D Numbered Overlay)
  // =========================================================================
  function buildSphereLines(center, radius, rgb) {
    const out = [];
    const segs = 28;
    const addCircle = (axis) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0)*radius, s0 = Math.sin(a0)*radius;
        const c1 = Math.cos(a1)*radius, s1 = Math.sin(a1)*radius;
        const p0 = axis === 0 ? [center[0]+c0, center[1]+s0, center[2]]
                 : axis === 1 ? [center[0]+c0, center[1], center[2]+s0]
                 :              [center[0], center[1]+c0, center[2]+s0];
        const p1 = axis === 0 ? [center[0]+c1, center[1]+s1, center[2]]
                 : axis === 1 ? [center[0]+c1, center[1], center[2]+s1]
                 :              [center[0], center[1]+c1, center[2]+s1];
        out.push(p0[0],p0[1],p0[2], rgb[0],rgb[1],rgb[2], p1[0],p1[1],p1[2], rgb[0],rgb[1],rgb[2]);
      }
    };
    addCircle(0); addCircle(1); addCircle(2);
    return out;
  }

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const w = Math.max(2, Math.floor(rect.width * devicePixelRatio));
    const h = Math.max(2, Math.floor(rect.height * devicePixelRatio));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      overlay.width = w; overlay.height = h;
    }
  }

  function renderFrame() {
    resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.145, 0.165, 0.195, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const { camPos, vp } = getCameraMatrices();
    state.lastViewProj = vp;
    state.lastCamPos = camPos;

    // 1. Floor Grid
    if (state.showGrid) {
      gl.useProgram(lineProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uViewProj'), false, vp);
      gl.uniform1f(gl.getUniformLocation(lineProg, 'uAlpha'), 0.65);
      gl.bindVertexArray(state.gridVao);
      gl.drawArrays(gl.LINES, 0, state.gridCount);
    }

    // 2. Main 3D Mesh
    if (state.mesh && state.vao) {
      gl.useProgram(meshProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(meshProg, 'uViewProj'), false, vp);
      gl.uniform3fv(gl.getUniformLocation(meshProg, 'uCamPos'), camPos);
      gl.uniform1i(gl.getUniformLocation(meshProg, 'uMode'), state.shadeMode);
      gl.uniform1i(gl.getUniformLocation(meshProg, 'uHasTex'), state.hasTex ? 1 : 0);
      if (state.hasTex && state.texObj) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, state.texObj);
        gl.uniform1i(gl.getUniformLocation(meshProg, 'uTex'), 0);
      }

      const showHover = state.hoverHit && (state.activeTool === 'sphere' || state.activeTool === 'paint' || state.activeTool === 'pin');
      const act = ACTION_TYPES[state.activeAction];
      gl.uniform3fv(gl.getUniformLocation(meshProg, 'uHoverPos'), showHover ? state.hoverHit.point : [0, -999, 0]);
      gl.uniform1f(gl.getUniformLocation(meshProg, 'uHoverRadius'), showHover ? (state.activeTool === 'pin' ? 0.025 : state.brushRadius) : 0);
      gl.uniform3fv(gl.getUniformLocation(meshProg, 'uHoverColor'), act.rgb);

      gl.bindVertexArray(state.vao);
      gl.drawElements(gl.TRIANGLES, state.mesh.indices.length, gl.UNSIGNED_INT, 0);

      // Optional wireframe overlay
      if (state.showWire && state.wireVao) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.useProgram(lineProg);
        gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uViewProj'), false, vp);
        gl.uniform1f(gl.getUniformLocation(lineProg, 'uAlpha'), 0.35);
        gl.bindVertexArray(state.wireVao);
        gl.drawArrays(gl.LINES, 0, state.wireCount);
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }
    }

    // 3. 3D Wireframe Spheres for all Sphere Marks (X-ray visible!)
    const sphLines = [];
    for (const m of state.marks) {
      if (m.type === 'sphere' || m.type === 'pin') {
        sphLines.push(...buildSphereLines(m.center, m.type === 'pin' ? 0.025 : m.radius, m.rgb));
      }
    }
    if (sphLines.length > 0) {
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(lineProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(lineProg, 'uViewProj'), false, vp);
      gl.uniform1f(gl.getUniformLocation(lineProg, 'uAlpha'), 0.92);
      gl.bindVertexArray(dynLineVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, dynLineVbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(sphLines), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.LINES, 0, sphLines.length / 6);
      gl.enable(gl.DEPTH_TEST);
    }

    // 4. 2D Crisp Numbered Pin Badges + Callouts on Overlay Canvas!
    octx.clearRect(0, 0, overlay.width, overlay.height);
    if (state.showLabels && state.marks.length > 0) {
      const dpr = devicePixelRatio || 1;
      for (const m of state.marks) {
        const sp = projectToScreen(m.center, vp);
        if (!sp) continue;
        const isSel = m.id === state.activeMarkId;
        const r = (isSel ? 15 : 12) * dpr;

        octx.beginPath();
        octx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
        octx.fillStyle = m.colorHex;
        octx.fill();
        octx.lineWidth = (isSel ? 3 : 2) * dpr;
        octx.strokeStyle = '#0f172a';
        octx.stroke();

        octx.fillStyle = '#0f172a';
        octx.font = `800 ${11 * dpr}px system-ui, sans-serif`;
        octx.textAlign = 'center';
        octx.textBaseline = 'middle';
        octx.fillText(`#${m.id}`, sp.x, sp.y);

        // Short floating label next to pin
        const txt = `${ACTION_TYPES[m.action].short}: ${m.note}`.slice(0, 34);
        octx.font = `600 ${11 * dpr}px system-ui, sans-serif`;
        const tw = octx.measureText(txt).width + 12 * dpr;
        const lx = sp.x + r + 6 * dpr;
        const ly = sp.y - 11 * dpr;
        octx.fillStyle = 'rgba(15, 23, 42, 0.86)';
        octx.fillRect(lx, ly, tw, 22 * dpr);
        octx.strokeStyle = m.colorHex;
        octx.lineWidth = 1.5 * dpr;
        octx.strokeRect(lx, ly, tw, 22 * dpr);
        octx.fillStyle = '#f8fafc';
        octx.textAlign = 'left';
        octx.fillText(txt, lx + 6 * dpr, sp.y);
      }
    }

    requestAnimationFrame(renderFrame);
  }

  // Boot: auto-open first uploaded studio model (e.g. textured_mesh.glb) if available, otherwise Female Base Clay!
  (async () => {
    await refreshServerModels();
    try {
      const r = await fetch('/api/studio/list');
      const data = await r.json();
      const firstStudio = (data.models || []).find(m => m.source === 'studio');
      if (firstStudio) {
        await loadServerModel(firstStudio.name);
        document.getElementById('modelPicker').value = `server:${firstStudio.name}`;
        setStatus(`✅ ${firstStudio.name} aberto pronto para inspecionar e marcar! Usa ⭕ Círculo 3D / 🖌️ Pincel / 🎯 Mirar.`, 'ok');
        return;
      }
    } catch (_) {}
    uploadMeshToGPU(createFromBaseMannequin('female'), true);
    setStatus('Arrasta um .GLB/.OBJ ou usa ⭕ Círculo 3D / 🖌️ Pincel / 🎯 Mirar para marcar zonas a corrigir!', 'ok');
  })();
  requestAnimationFrame(renderFrame);
}
