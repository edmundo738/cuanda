/**
 * engine/viewer/js/cuanda_editor.js
 * CÚANDA EDITOR v1.0 — Intelligent World Creation & Game Development Engine Workspace
 *
 * Unifies Blender (Direct 3D Manipulation & Gizmos), Unreal (World Outliner, Details, PostFX),
 * Godot (Scene Tree & Live Runtime Sharing), and Unity (Asset Browser & Prefabs) with
 * CICS (Cúanda Intelligent Construction System — WFC + Parametric + SICS v2.0) directly
 * inside the live WebGL2 viewport!
 */

import { ENGINE_VALID_PBR_MATS, enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js?v=9.0';
import {
  CICS_STYLES,
  URBAN_CULTURES,
  DEFAULT_WFC3D_TILESET,
  generateCicsStructure,
  cutOpeningInEntity,
  expandExistingCity,
  applyTerrainBrush,
  placeAndAutoConnect,
  generateCoherentWfcCityBlock,
} from './cics_procedural_creator.js?v=9.0';
import { exportToGLB, exportToOBJ, triggerDownload } from './cics_exporters.js?v=9.0';
import { POSTFX_PRESETS } from './postfx_pipeline.js?v=9.0';
import { NOIR_GLB_METRICS, seatOnFloorY } from './noir_sics_wfc.js';

function hexToRgb01(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [0.8, 0.8, 0.8];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function rgb01ToHex(c) {
  if (!c) return '#cccccc';
  const f = (v) => Math.max(0, Math.min(255, Math.round((v || 0) * 255))).toString(16).padStart(2, '0');
  return `#${f(c[0])}${f(c[1])}${f(c[2])}`;
}
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 4x4 matrix inversion for exact screen-to-world 3D ray unprojection
function invertMat4(m) {
  const inv = new Float32Array(16);
  inv[0] = m[5]*m[10]*m[15] - m[5]*m[11]*m[14] - m[9]*m[6]*m[15] + m[9]*m[7]*m[14] + m[13]*m[6]*m[11] - m[13]*m[7]*m[10];
  inv[4] = -m[4]*m[10]*m[15] + m[4]*m[11]*m[14] + m[8]*m[6]*m[15] - m[8]*m[7]*m[14] - m[12]*m[6]*m[11] + m[12]*m[7]*m[10];
  inv[8] = m[4]*m[9]*m[15] - m[4]*m[11]*m[13] - m[8]*m[5]*m[15] + m[8]*m[7]*m[13] + m[12]*m[5]*m[11] - m[12]*m[7]*m[9];
  inv[12] = -m[4]*m[9]*m[14] + m[4]*m[10]*m[13] + m[8]*m[5]*m[14] - m[8]*m[6]*m[13] - m[12]*m[5]*m[10] + m[12]*m[6]*m[9];
  inv[1] = -m[1]*m[10]*m[15] + m[1]*m[11]*m[14] + m[9]*m[2]*m[15] - m[9]*m[3]*m[14] - m[13]*m[2]*m[11] + m[13]*m[3]*m[10];
  inv[5] = m[0]*m[10]*m[15] - m[0]*m[11]*m[14] - m[8]*m[2]*m[15] + m[8]*m[3]*m[14] + m[12]*m[2]*m[11] - m[12]*m[3]*m[10];
  inv[9] = -m[0]*m[9]*m[15] + m[0]*m[11]*m[13] + m[8]*m[1]*m[15] - m[8]*m[3]*m[13] - m[12]*m[1]*m[11] + m[12]*m[3]*m[9];
  inv[13] = m[0]*m[9]*m[14] - m[0]*m[10]*m[13] - m[8]*m[1]*m[14] + m[8]*m[2]*m[13] + m[12]*m[1]*m[10] - m[12]*m[2]*m[9];
  inv[2] = m[1]*m[6]*m[15] - m[1]*m[7]*m[14] - m[5]*m[2]*m[15] + m[5]*m[3]*m[14] + m[13]*m[2]*m[7] - m[13]*m[3]*m[6];
  inv[6] = -m[0]*m[6]*m[15] + m[0]*m[7]*m[14] + m[4]*m[2]*m[15] - m[4]*m[3]*m[14] - m[12]*m[2]*m[7] + m[12]*m[3]*m[6];
  inv[10] = m[0]*m[5]*m[15] - m[0]*m[7]*m[13] - m[4]*m[1]*m[15] + m[4]*m[3]*m[13] + m[12]*m[1]*m[7] - m[12]*m[3]*m[5];
  inv[14] = -m[0]*m[5]*m[14] + m[0]*m[6]*m[13] + m[4]*m[1]*m[14] - m[4]*m[2]*m[13] - m[12]*m[1]*m[6] + m[12]*m[2]*m[5];
  inv[3] = -m[1]*m[6]*m[11] + m[1]*m[7]*m[10] + m[5]*m[2]*m[11] - m[5]*m[3]*m[10] - m[9]*m[2]*m[7] + m[9]*m[3]*m[6];
  inv[7] = m[0]*m[6]*m[11] - m[0]*m[7]*m[10] - m[4]*m[2]*m[11] + m[4]*m[3]*m[10] + m[8]*m[2]*m[7] - m[8]*m[3]*m[6];
  inv[11] = -m[0]*m[5]*m[11] + m[0]*m[7]*m[9] + m[4]*m[1]*m[11] - m[4]*m[3]*m[9] - m[8]*m[1]*m[7] + m[8]*m[3]*m[5];
  inv[15] = m[0]*m[5]*m[10] - m[0]*m[6]*m[9] - m[4]*m[1]*m[10] + m[4]*m[2]*m[9] + m[8]*m[1]*m[6] - m[8]*m[2]*m[5];
  let det = m[0]*inv[0] + m[1]*inv[4] + m[2]*inv[8] + m[3]*inv[12];
  if (Math.abs(det) < 1e-10) return null;
  det = 1.0 / det;
  for (let i = 0; i < 16; i++) inv[i] *= det;
  return inv;
}

function projectPoint(vp, p, w, h) {
  const x = vp[0]*p[0] + vp[4]*p[1] + vp[8]*p[2] + vp[12];
  const y = vp[1]*p[0] + vp[5]*p[1] + vp[9]*p[2] + vp[13];
  const z = vp[2]*p[0] + vp[6]*p[1] + vp[10]*p[2] + vp[14];
  const rw = vp[3]*p[0] + vp[7]*p[1] + vp[11]*p[2] + vp[15];
  if (rw <= 0.05) return null;
  const nx = x / rw, ny = y / rw, nz = z / rw;
  if (nz < -1.1 || nz > 1.1) return null;
  return [(nx * 0.5 + 0.5) * w, (1.0 - (ny * 0.5 + 0.5)) * h, rw];
}

function rayHitsAabb(ro, rd, bmin, bmax) {
  let tmin = 0.05, tmax = 220.0;
  for (let i = 0; i < 3; i++) {
    const invD = Math.abs(rd[i]) > 1e-7 ? 1.0 / rd[i] : 1e9;
    let t0 = (bmin[i] - ro[i]) * invD;
    let t1 = (bmax[i] - ro[i]) * invD;
    if (t0 > t1) { const tmp = t0; t0 = t1; t1 = tmp; }
    if (t0 > tmin) tmin = t0;
    if (t1 < tmax) tmax = t1;
    if (tmax < tmin) return null;
  }
  return tmin;
}

export function initCuandaEditor(ctx) {
  // ctx: getCanvas, getSceneData, getEditorGlbProps, getPlayer, getCameraVP, getCameraEyeDir,
  //      getPostFx, getVfxEngine, isNoirActive, rebuildScene, loadGlbAsset(key, url),
  //      focusCameraOn(x,y,z), setEditMode(bool), loadCustomSceneData(data)
  let editorOpen = false;
  let editMode = false; // true = Editor Free-Cam + Gizmos; false = Play in Editor!
  let tool = 'move'; // 'select' | 'move' | 'rotate' | 'scale'
  let snapStep = 0.25; // 0 = off, 0.25, 0.5, 1.0
  let selected = null; // { kind: 'entity'|'glb', ref: object }
  let rightTab = 'inspector'; // 'inspector' | 'cics' | 'postfx'
  let assetTab = 'models'; // 'models' | 'primitives'
  let hierFilter = 'all';
  let hierSearch = '';
  let nextEditorId = 8000;
  let activeWorldState = null;
  let activeBrushMode = 'none';
  let activeFieldLayer = 'biome';
  let wfcLiveBuilder = {
    dims: { width: 5, height: 3, depth: 5 },
    pins: {},
    intent: 'road',
    groupId: 'CICS_WFC_LiveGrid',
    origin: [0, 0, 0],
    seed: 2026,
    lastSolved: null,
  };
  let discoveredModels = [];

  // Undo/Redo Command Stack (Command Pattern!)
  const undoStack = [];
  const redoStack = [];
  function executeCmd(cmd) {
    cmd.do();
    undoStack.push(cmd);
    if (undoStack.length > 80) undoStack.shift();
    redoStack.length = 0;
    ctx.rebuildScene?.();
    refreshAllPanels();
  }
  function undo() {
    const cmd = undoStack.pop();
    if (!cmd) return;
    cmd.undo();
    redoStack.push(cmd);
    ctx.rebuildScene?.();
    refreshAllPanels();
    toast(`↩ Desfeito: ${cmd.label}`);
  }
  function redo() {
    const cmd = redoStack.pop();
    if (!cmd) return;
    cmd.do();
    undoStack.push(cmd);
    ctx.rebuildScene?.();
    refreshAllPanels();
    toast(`↪ Refeito: ${cmd.label}`);
  }

  // Gizmo Drag State
  let gizmoHandles = []; // [{ axis: 'x'|'y'|'z', sx, sy, ex, ey }]
  let activeDrag = null;

  // Compute spawn point cleanly 5m in front of camera on the ground
  function getSpawnOrigin() {
    const cam = ctx.getCameraEyeDir?.();
    if (!cam) return [0, 0, 0];
    const [ex, ey, ez] = cam.eye;
    const [dx, dy, dz] = cam.dir;
    let tx, tz;
    if (dy < -0.08) {
      const t = Math.min(18, Math.max(2.5, -ey / dy));
      tx = ex + dx * t;
      tz = ez + dz * t;
    } else {
      tx = ex + dx * 6.0;
      tz = ez + dz * 6.0;
    }
    if (snapStep > 0) {
      tx = Math.round(tx / snapStep) * snapStep;
      tz = Math.round(tz / snapStep) * snapStep;
    }
    return [Number(tx.toFixed(2)), 0.0, Number(tz.toFixed(2))];
  }

  // Discover all real GLB models from C++20 server
  async function loadAssetCatalog() {
    try {
      const res = await fetch('/api/editor/assets');
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && Array.isArray(data.models)) {
          discoveredModels = data.models.sort((a, b) => a.key.localeCompare(b.key));
        }
      }
    } catch { /* ignore */ }
    if (editorOpen) renderAssetBrowser();
  }
  loadAssetCatalog();

  // ==================== BUILD EDITOR DOM & GIZMO CANVAS ====================
  const style = document.createElement('style');
  style.textContent = `
    #ce-gizmo-canvas {
      position: fixed; inset: 0; pointer-events: none; z-index: 880; display: none;
    }
    #ce-gizmo-canvas.on { display: block; }
    #ce-root { position: fixed; inset: 0; pointer-events: none; z-index: 910; display: none; font-family: system-ui, -apple-system, sans-serif; font-size: 11.5px; color: #e2e8f0; }
    #ce-root.open { display: block; }
    .ce-bar, .ce-left, .ce-right, .ce-bottom {
      pointer-events: auto; background: rgba(11, 15, 24, 0.94); border: 1px solid rgba(56, 189, 248, 0.34);
      backdrop-filter: blur(10px); box-shadow: 0 10px 30px rgba(0,0,0,0.62);
    }
    .ce-bar {
      position: fixed; top: 44px; left: 8px; right: 8px; height: 38px; border-radius: 8px;
      display: flex; align-items: center; gap: 5px; padding: 0 10px; overflow-x: auto;
    }
    .ce-left {
      position: fixed; top: 88px; left: 8px; bottom: 162px; width: 252px; border-radius: 8px;
      display: flex; flex-direction: column; overflow: hidden;
    }
    .ce-right {
      position: fixed; top: 88px; right: 8px; bottom: 162px; width: 312px; border-radius: 8px;
      display: flex; flex-direction: column; overflow: hidden;
    }
    .ce-bottom {
      position: fixed; left: 8px; right: 8px; bottom: 8px; height: 148px; border-radius: 8px;
      display: flex; flex-direction: column; overflow: hidden;
    }
    .ce-hdr {
      display: flex; align-items: center; justify-content: space-between; padding: 6px 10px;
      background: rgba(15, 23, 42, 0.85); border-bottom: 1px solid rgba(148,163,184,0.18);
      font-weight: 800; font-size: 11px; color: #7dd3fc; letter-spacing: 0.4px;
    }
    .ce-btn {
      background: rgba(30, 41, 59, 0.95); color: #e2e8f0; border: 1px solid rgba(148,163,184,0.32);
      border-radius: 5px; padding: 4px 8px; font-size: 11px; font-weight: 600; cursor: pointer; white-space: nowrap;
    }
    .ce-btn:hover { background: rgba(51, 65, 85, 0.95); border-color: #38bdf8; }
    .ce-btn.act { background: rgba(14, 116, 144, 0.85); border-color: #38bdf8; color: #fff; }
    .ce-btn.play { background: rgba(21, 128, 61, 0.88); border-color: #4ade80; color: #fff; }
    .ce-btn.edit { background: rgba(180, 83, 9, 0.88); border-color: #fbbf24; color: #fff; }
    .ce-btn.danger { background: rgba(153, 27, 27, 0.72); border-color: #f87171; color: #fee2e2; }
    .ce-sep { width: 1px; height: 20px; background: rgba(148,163,184,0.25); margin: 0 2px; }
    .ce-scroll { overflow-y: auto; flex: 1; padding: 6px 8px; }
    .ce-item {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      padding: 4px 7px; border-radius: 5px; cursor: pointer; margin-bottom: 2px;
      border: 1px solid transparent;
    }
    .ce-item:hover { background: rgba(30, 41, 59, 0.85); }
    .ce-item.sel { background: rgba(14, 116, 144, 0.35); border-color: #38bdf8; color: #fff; }
    .ce-row { display: flex; gap: 5px; align-items: center; margin-bottom: 6px; }
    .ce-row label { width: 78px; color: #94a3b8; font-size: 10.5px; flex-shrink: 0; }
    .ce-in, .ce-sel {
      flex: 1; min-width: 0; background: rgba(2, 6, 23, 0.88); color: #f8fafc;
      border: 1px solid rgba(148,163,184,0.32); border-radius: 5px; padding: 4px 6px; font-size: 11px;
    }
    .ce-num { width: 64px; flex: 1; }
    .ce-tabs { display: flex; gap: 4px; padding: 5px 8px; background: rgba(15, 23, 42, 0.65); border-bottom: 1px solid rgba(148,163,184,0.16); }
    .ce-tab { background: transparent; border: 1px solid transparent; color: #94a3b8; border-radius: 5px; padding: 3px 8px; font-size: 11px; font-weight: 700; cursor: pointer; }
    .ce-tab.act { background: rgba(56,189,248,0.2); border-color: rgba(56,189,248,0.5); color: #7dd3fc; }
    .ce-assets { display: flex; gap: 7px; overflow-x: auto; padding: 8px 10px; align-items: stretch; flex: 1; }
    .ce-asset-card {
      min-width: 112px; max-width: 118px; background: rgba(15, 23, 42, 0.92);
      border: 1px solid rgba(148,163,184,0.26); border-radius: 7px; padding: 7px;
      display: flex; flex-direction: column; justify-content: space-between; cursor: pointer; flex-shrink: 0;
    }
    .ce-asset-card:hover { border-color: #38bdf8; background: rgba(14, 116, 144, 0.25); transform: translateY(-1px); }
    .ce-asset-ico { font-size: 20px; margin-bottom: 3px; }
    .ce-asset-name { font-weight: 700; font-size: 10.5px; color: #f1f5f9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ce-asset-cat { font-size: 9.5px; color: #94a3b8; }
    .ce-toast {
      position: fixed; bottom: 166px; left: 50%; transform: translateX(-50%);
      background: rgba(14, 116, 144, 0.94); color: #fff; padding: 6px 14px; border-radius: 99px;
      font-weight: 700; font-size: 11.5px; display: none; z-index: 995; pointer-events: none;
      box-shadow: 0 8px 24px rgba(0,0,0,0.55);
    }
  `;
  document.head.appendChild(style);

  const gizmoCanvas = document.createElement('canvas');
  gizmoCanvas.id = 'ce-gizmo-canvas';
  document.body.appendChild(gizmoCanvas);
  const gctx = gizmoCanvas.getContext('2d');

  const root = document.createElement('div');
  root.id = 'ce-root';
  root.innerHTML = `
    <div class="ce-bar" id="ce-bar">
      <strong style="color:#38bdf8;letter-spacing:0.5px;margin-right:4px;">CÚANDA EDITOR</strong>
      <button class="ce-btn edit" id="ce-mode-btn">⏹ EDITAR (Câmara Livre)</button>
      <div class="ce-sep"></div>
      <button class="ce-btn" data-tool="select">↖ Select [Q]</button>
      <button class="ce-btn act" data-tool="move">✥ Move [W]</button>
      <button class="ce-btn" data-tool="rotate">⟳ Rotate [E]</button>
      <button class="ce-btn" data-tool="scale">⤢ Scale [R]</button>
      <button class="ce-btn act" id="ce-snap-btn">⊞ Snap: 0.25m</button>
      <div class="ce-sep"></div>
      <button class="ce-btn" id="ce-dup-btn">⧉ Duplicar</button>
      <button class="ce-btn danger" id="ce-del-btn">🗑 Apagar</button>
      <button class="ce-btn" id="ce-focus-btn">🎯 Focar [F]</button>
      <div class="ce-sep"></div>
      <button class="ce-btn" id="ce-undo-btn">↩ Undo</button>
      <button class="ce-btn" id="ce-redo-btn">↪ Redo</button>
      <div class="ce-sep"></div>
      <button class="ce-btn" id="ce-save-btn">💾 Guardar</button>
      <button class="ce-btn" id="ce-load-btn">📂 Carregar</button>
      <button class="ce-btn" id="ce-sics-btn">🛡️ Coerência SICS</button>
      <button class="ce-btn" id="ce-close-btn" style="margin-left:auto;">✕ Fechar [F1]</button>
    </div>

    <div class="ce-left">
      <div class="ce-hdr"><span>🌳 HIERARCHY (SCENE TREE)</span><span id="ce-hier-count">0</span></div>
      <div style="padding:6px 8px;display:flex;gap:4px;border-bottom:1px solid rgba(148,163,184,0.14);">
        <input class="ce-in" id="ce-hier-search" placeholder="Procurar objeto..." />
        <select class="ce-sel" id="ce-hier-filter" style="max-width:84px;">
          <option value="all">Todos</option>
          <option value="editor">Criados</option>
          <option value="glb">GLBs 3D</option>
          <option value="door">Portas</option>
          <option value="wall">Paredes</option>
        </select>
      </div>
      <div class="ce-scroll" id="ce-hier-list"></div>
    </div>

    <div class="ce-right">
      <div class="ce-tabs" id="ce-right-tabs">
        <button class="ce-tab act" data-rtab="inspector">🔧 Inspector</button>
        <button class="ce-tab" data-rtab="cics">🏗️ CICS WFC</button>
        <button class="ce-tab" data-rtab="postfx">🎬 Post FX</button>
      </div>
      <div class="ce-scroll" id="ce-right-body"></div>
    </div>

    <div class="ce-bottom">
      <div class="ce-hdr">
        <div style="display:flex;align-items:center;gap:6px;">
          <span>📦 ASSET BROWSER (CLICA PARA SPAWNAR NO CENÁRIO)</span>
          <button class="ce-tab act" data-atab="models">Modelos 3D (.glb)</button>
          <button class="ce-tab" data-atab="primitives">Primitivas & VFX</button>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <input type="file" id="ce-glb-upload" accept=".glb" style="display:none;" />
          <button class="ce-btn act" id="ce-import-glb-btn">📤 Importar .GLB</button>
        </div>
      </div>
      <div class="ce-assets" id="ce-assets-strip"></div>
    </div>

    <div class="ce-toast" id="ce-toast"></div>
  `;
  document.body.appendChild(root);

  const toastEl = root.querySelector('#ce-toast');
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.style.display = 'block';
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => { toastEl.style.display = 'none'; }, 3000);
  }

  // ==================== SPAWN HELPERS (UNDO-SAFE!) ====================
  function spawnEntity(def) {
    const sd = ctx.getSceneData?.();
    if (!sd) return;
    const origin = getSpawnOrigin();
    const id = nextEditorId++;
    const ent = {
      id,
      entity_id: `editor_${def.tag}_${id}`,
      name: `${def.name}_${id - 7999}`,
      tag: def.tag,
      kind: def.kind ?? 1,
      pos: [origin[0], origin[1] + (def.yOff || 0), origin[2]],
      size: [...def.size],
      color: [...(def.color || [0.82, 0.84, 0.86])],
      solid: def.solid !== undefined ? def.solid : true,
      disabled: false,
      emissive: def.emissive || 0,
      pbrMat: def.pbrMat || 'pbr_concrete',
      isGlass: Boolean(def.isGlass),
      alpha: def.alpha ?? 1.0,
      dynamic: Boolean(def.dynamic || def.kind === 2),
      rotation_y: 0,
      ramp_dir: def.ramp_dir ?? 0,
      state_open: false,
      openFrac: 0,
      animAngle: 0,
      hingeSide: -1,
      swingSign: 1,
      interactable: def.kind === 2,
      editorCreated: true,
    };
    executeCmd({
      label: `Spawn ${ent.name}`,
      do: () => { sd.entities.push(ent); selected = { kind: 'entity', ref: ent }; },
      undo: () => {
        const idx = sd.entities.indexOf(ent);
        if (idx >= 0) sd.entities.splice(idx, 1);
        if (selected?.ref === ent) selected = null;
      },
    });
    toast(`✨ Spawnado ${ent.name} em (${ent.pos.map((v) => v.toFixed(1)).join(', ')})`);
  }

  function spawnGlbModel(modelInfo) {
    const list = ctx.getEditorGlbProps?.();
    if (!list) return;
    ctx.loadGlbAsset?.(modelInfo.key, modelInfo.url);
    const origin = getSpawnOrigin();
    const sc = 1.0;
    const y = NOIR_GLB_METRICS[modelInfo.key] ? seatOnFloorY(modelInfo.key, sc, 0.0) : 0.02;
    const prop = {
      id: nextEditorId++,
      name: `${modelInfo.key}_${nextEditorId - 8000}`,
      modelKey: modelInfo.key,
      modelUrl: modelInfo.url,
      pos: [origin[0], y, origin[2]],
      scale: sc,
      rotY: 0,
      tint: [0.92, 0.92, 0.92],
      editorCreated: true,
    };
    executeCmd({
      label: `Spawn GLB ${modelInfo.key}`,
      do: () => { list.push(prop); selected = { kind: 'glb', ref: prop }; },
      undo: () => {
        const idx = list.indexOf(prop);
        if (idx >= 0) list.splice(idx, 1);
        if (selected?.ref === prop) selected = null;
      },
    });
    toast(`🧊 Modelo 3D ${modelInfo.key} colocado no cenário!`);
  }

  function duplicateSelected() {
    if (!selected) return;
    const sd = ctx.getSceneData?.();
    const glbList = ctx.getEditorGlbProps?.();
    if (selected.kind === 'entity' && sd) {
      const copy = JSON.parse(JSON.stringify(selected.ref));
      copy.id = nextEditorId++;
      copy.name = `${copy.name}_copy`;
      copy.pos[0] += 1.2;
      copy.editorCreated = true;
      executeCmd({
        label: `Duplicate ${copy.name}`,
        do: () => { sd.entities.push(copy); selected = { kind: 'entity', ref: copy }; },
        undo: () => { const i = sd.entities.indexOf(copy); if (i >= 0) sd.entities.splice(i, 1); selected = null; },
      });
    } else if (selected.kind === 'glb' && glbList) {
      const copy = JSON.parse(JSON.stringify(selected.ref));
      copy.id = nextEditorId++;
      copy.name = `${copy.name || copy.modelKey}_copy`;
      copy.pos[0] += 1.2;
      executeCmd({
        label: `Duplicate GLB ${copy.modelKey}`,
        do: () => { glbList.push(copy); selected = { kind: 'glb', ref: copy }; },
        undo: () => { const i = glbList.indexOf(copy); if (i >= 0) glbList.splice(i, 1); selected = null; },
      });
    }
  }

  function deleteSelected() {
    if (!selected) return;
    const sd = ctx.getSceneData?.();
    const glbList = ctx.getEditorGlbProps?.();
    if (selected.kind === 'entity' && sd) {
      const target = selected.ref;
      const idx = sd.entities.indexOf(target);
      if (idx < 0) return;
      executeCmd({
        label: `Delete ${target.name}`,
        do: () => { const i = sd.entities.indexOf(target); if (i >= 0) sd.entities.splice(i, 1); selected = null; },
        undo: () => { sd.entities.splice(Math.min(idx, sd.entities.length), 0, target); selected = { kind: 'entity', ref: target }; },
      });
    } else if (selected.kind === 'glb' && glbList) {
      const target = selected.ref;
      const idx = glbList.indexOf(target);
      if (idx < 0) return;
      executeCmd({
        label: `Delete GLB ${target.modelKey}`,
        do: () => { const i = glbList.indexOf(target); if (i >= 0) glbList.splice(i, 1); selected = null; },
        undo: () => { glbList.splice(Math.min(idx, glbList.length), 0, target); selected = { kind: 'glb', ref: target }; },
      });
    }
  }

  // ==================== HIERARCHY RENDERER ====================
  function renderHierarchy() {
    const listEl = root.querySelector('#ce-hier-list');
    const countEl = root.querySelector('#ce-hier-count');
    const sd = ctx.getSceneData?.();
    const glbList = ctx.getEditorGlbProps?.() || [];
    const items = [];

    for (const e of (sd?.entities || [])) {
      if (e.disabled) continue;
      if (hierFilter === 'editor' && !e.editorCreated && !e.cicsGroup) continue;
      if (hierFilter === 'glb') continue;
      if (hierFilter === 'door' && e.tag !== 'door' && e.kind !== 2) continue;
      if (hierFilter === 'wall' && e.tag !== 'wall') continue;
      if (hierSearch && !`${e.name} ${e.tag} ${e.pbrMat}`.toLowerCase().includes(hierSearch)) continue;
      items.push({ kind: 'entity', ref: e, label: e.name, badge: e.kind === 2 ? '🚪' : (e.cicsGroup ? '🏗️' : '▪') });
    }
    if (hierFilter === 'all' || hierFilter === 'glb' || hierFilter === 'editor') {
      for (let i = 0; i < glbList.length; i++) {
        const g = glbList[i];
        const nm = g.name || `${g.modelKey} #${i + 1}`;
        if (hierFilter === 'editor' && !g.editorCreated && !g.cicsGroup) continue;
        if (hierSearch && !`${nm} ${g.modelKey}`.toLowerCase().includes(hierSearch)) continue;
        items.push({ kind: 'glb', ref: g, label: nm, badge: '🧊' });
      }
    }

    countEl.textContent = String(items.length);
    const shown = items.slice(0, 160);
    listEl.innerHTML = shown.map((it, idx) => {
      const isSel = selected && selected.ref === it.ref;
      return `<div class="ce-item ${isSel ? 'sel' : ''}" data-hidx="${idx}">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${it.badge} ${esc(it.label)}</span>
        <span style="font-size:9.5px;color:#64748b;">${it.kind === 'glb' ? 'GLB' : esc(it.ref.tag || '')}</span>
      </div>`;
    }).join('') + (items.length > 160 ? `<div style="padding:6px;color:#64748b;text-align:center;">+ ${items.length - 160} itens (usa a pesquisa acima)</div>` : '');

    listEl.querySelectorAll('.ce-item').forEach((el) => {
      const it = shown[Number(el.dataset.hidx)];
      el.onclick = () => { selected = { kind: it.kind, ref: it.ref }; renderHierarchy(); renderRightPanel(); };
      el.ondblclick = () => {
        selected = { kind: it.kind, ref: it.ref };
        const p = it.ref.pos || [0, 0, 0];
        ctx.focusCameraOn?.(p[0], p[1] + ((it.ref.size?.[1] || 1) * 0.5), p[2]);
      };
    });
  }

  // ==================== RIGHT STUDIO PANEL (INSPECTOR / CICS WFC / POST FX) ====================
  function renderRightPanel() {
    const body = root.querySelector('#ce-right-body');
    if (rightTab === 'inspector') {
      if (!selected) {
        body.innerHTML = `<div style="color:#94a3b8;line-height:1.5;padding:6px;">
          <b>Nenhum objeto selecionado.</b><br/><br/>
          • Clica com o <b>botão esquerdo</b> em qualquer objeto 3D no viewport ou escolhe um na <b>Hierarchy</b>.<br/>
          • Usa o <b>botão direito + WASD</b> para voar no Modo Editor.<br/>
          • Arrasta as setas <b>X / Y / Z</b> do Gizmo 3D para mover/escalar.<br/>
          • Clica em qualquer modelo no <b>Asset Browser</b> embaixo para spawnar!
        </div>`;
        return;
      }
      const r = selected.ref;
      const isGlb = selected.kind === 'glb';
      const pbrOpts = [...ENGINE_VALID_PBR_MATS].sort().map((k) =>
        `<option value="${k}" ${r.pbrMat === k ? 'selected' : ''}>${k}</option>`
      ).join('');

      body.innerHTML = `
        <div style="font-weight:800;color:#f8fafc;margin-bottom:8px;">${isGlb ? '🧊 Modelo 3D (GLB)' : '📦 Entidade 3D'}</div>
        <div class="ce-row"><label>Nome</label><input class="ce-in" id="ins-name" value="${esc(r.name || r.modelKey || '')}" /></div>
        ${!isGlb ? `<div class="ce-row"><label>Tipo/Kind</label>
          <select class="ce-sel" id="ins-kind">
            <option value="1" ${r.kind === 1 ? 'selected' : ''}>Box / Arquitetura (1)</option>
            <option value="2" ${r.kind === 2 ? 'selected' : ''}>Porta Funcional (2)</option>
            <option value="4" ${r.kind === 4 ? 'selected' : ''}>Rampa Inclinada (4)</option>
            <option value="13" ${r.kind === 13 ? 'selected' : ''}>Caixa Empurrável (13)</option>
          </select></div>` : ''}
        <div class="ce-row"><label>Pos X / Y / Z</label>
          <input class="ce-in ce-num" type="number" step="0.1" id="ins-px" value="${(r.pos[0] || 0).toFixed(2)}" />
          <input class="ce-in ce-num" type="number" step="0.1" id="ins-py" value="${(r.pos[1] || 0).toFixed(2)}" />
          <input class="ce-in ce-num" type="number" step="0.1" id="ins-pz" value="${(r.pos[2] || 0).toFixed(2)}" />
        </div>
        ${isGlb ? `
          <div class="ce-row"><label>Escala / RotY</label>
            <input class="ce-in ce-num" type="number" step="0.05" id="ins-sc" value="${(r.scale || 1).toFixed(2)}" />
            <input class="ce-in ce-num" type="number" step="0.1" id="ins-ry" value="${(r.rotY || 0).toFixed(2)}" />
          </div>
          <div class="ce-row"><label>Tonalidade</label><input class="ce-in" type="color" id="ins-col" value="${rgb01ToHex(r.tint)}" /></div>
        ` : `
          <div class="ce-row"><label>Tam W / H / D</label>
            <input class="ce-in ce-num" type="number" step="0.1" id="ins-sx" value="${(r.size[0] || 1).toFixed(2)}" />
            <input class="ce-in ce-num" type="number" step="0.1" id="ins-sy" value="${(r.size[1] || 1).toFixed(2)}" />
            <input class="ce-in ce-num" type="number" step="0.1" id="ins-sz" value="${(r.size[2] || 1).toFixed(2)}" />
          </div>
          <div class="ce-row"><label>Rotação Yaw</label><input class="ce-in" type="number" step="0.1" id="ins-ry" value="${(r.rotation_y || 0).toFixed(2)}" /></div>
          <div class="ce-row"><label>Material PBR</label><select class="ce-sel" id="ins-pbr">${pbrOpts}</select></div>
          <div class="ce-row"><label>Cor / Emissivo</label>
            <input class="ce-in" type="color" id="ins-col" value="${rgb01ToHex(r.color)}" style="max-width:58px;" />
            <input class="ce-in" type="number" step="0.1" min="0" max="4" id="ins-em" value="${(r.emissive || 0).toFixed(2)}" />
          </div>
          <div class="ce-row"><label>Colisão / Vidro</label>
            <label style="width:auto;color:#e2e8f0;"><input type="checkbox" id="ins-solid" ${r.solid ? 'checked' : ''}/> Sólido</label>
            <label style="width:auto;color:#e2e8f0;"><input type="checkbox" id="ins-glass" ${r.isGlass ? 'checked' : ''}/> Vidro</label>
          </div>
        `}
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:8px;">
          <button class="ce-btn act" id="ins-snap-floor">⬇ Assentar no Chão</button>
          ${!isGlb && r.kind === 0 ? `<button class="ce-btn" id="ins-csg-door" title="OpenGeometry + Aedifex CSG Subtract">🚪 Cortar Porta CSG</button>` : ''}
          ${!isGlb && r.kind === 0 ? `<button class="ce-btn" id="ins-csg-win" title="OpenGeometry + Aedifex CSG Subtract">🪟 Cortar Janela CSG</button>` : ''}
          ${r.kind === 2 ? `<button class="ce-btn" id="ins-toggle-door">🚪 ${r.state_open ? 'Fechar' : 'Abrir'} Porta</button>` : ''}
          ${r.cicsGroup ? `<button class="ce-btn edit" id="ins-regen-group">🔄 Regenerar Grupo CICS</button>` : ''}
        </div>
      `;

      const applyField = (label, mutator) => {
        const snapBefore = JSON.stringify(r);
        mutator();
        const snapAfter = JSON.stringify(r);
        if (snapBefore === snapAfter) return;
        undoStack.push({
          label,
          do: () => Object.assign(r, JSON.parse(snapAfter)),
          undo: () => Object.assign(r, JSON.parse(snapBefore)),
        });
        redoStack.length = 0;
        ctx.rebuildScene?.();
        renderHierarchy();
      };

      body.querySelector('#ins-name').onchange = (ev) => applyField('Rename', () => { r.name = ev.target.value; });
      ['px', 'py', 'pz'].forEach((id, i) => {
        body.querySelector(`#ins-${id}`).onchange = (ev) => applyField('Move', () => { r.pos[i] = Number(ev.target.value) || 0; });
      });
      if (isGlb) {
        body.querySelector('#ins-sc').onchange = (ev) => applyField('Scale GLB', () => { r.scale = Math.max(0.05, Number(ev.target.value) || 1); });
        body.querySelector('#ins-ry').onchange = (ev) => applyField('Rotate GLB', () => { r.rotY = Number(ev.target.value) || 0; });
        body.querySelector('#ins-col').onchange = (ev) => applyField('Tint GLB', () => { r.tint = hexToRgb01(ev.target.value); });
      } else {
        body.querySelector('#ins-kind').onchange = (ev) => applyField('Change Kind', () => {
          r.kind = Number(ev.target.value);
          if (r.kind === 2) { r.tag = 'door'; r.pbrMat = 'pbr_doorwood'; r.dynamic = true; r.interactable = true; }
          if (r.kind === 4) { r.tag = 'ramp'; }
        });
        ['sx', 'sy', 'sz'].forEach((id, i) => {
          body.querySelector(`#ins-${id}`).onchange = (ev) => applyField('Resize', () => { r.size[i] = Math.max(0.05, Number(ev.target.value) || 0.5); });
        });
        body.querySelector('#ins-ry').onchange = (ev) => applyField('Rotate', () => { r.rotation_y = Number(ev.target.value) || 0; });
        body.querySelector('#ins-pbr').onchange = (ev) => applyField('Material PBR', () => { r.pbrMat = ev.target.value; });
        body.querySelector('#ins-col').onchange = (ev) => applyField('Color', () => { r.color = hexToRgb01(ev.target.value); });
        body.querySelector('#ins-em').onchange = (ev) => applyField('Emissive', () => { r.emissive = Math.max(0, Number(ev.target.value) || 0); });
        body.querySelector('#ins-solid').onchange = (ev) => applyField('Solid', () => { r.solid = ev.target.checked; });
        body.querySelector('#ins-glass').onchange = (ev) => applyField('Glass', () => {
          r.isGlass = ev.target.checked;
          r.alpha = r.isGlass ? 0.45 : 1.0;
          if (r.isGlass) r.pbrMat = 'pbr_glass';
        });
      }

      body.querySelector('#ins-snap-floor').onclick = () => {
        applyField('Snap to Floor', () => {
          r.pos[1] = isGlb && NOIR_GLB_METRICS[r.modelKey] ? seatOnFloorY(r.modelKey, r.scale || 1, 0.0) : 0.0;
        });
        renderRightPanel();
        toast('⬇ Assentado com precisão no chão!');
      };
      const doorBtn = body.querySelector('#ins-toggle-door');
      if (doorBtn) doorBtn.onclick = () => { r.state_open = !r.state_open; renderRightPanel(); };
      const bindCsgCut = (btnId, type) => {
        const btn = body.querySelector(btnId);
        if (!btn) return;
        btn.onclick = () => {
          const sd = ctx.getSceneData?.();
          if (!sd) return;
          const res = cutOpeningInEntity(r, { type }, nextEditorId);
          if (!res) { toast('⚠️ Parede demasiado pequena para abrir vão.'); return; }
          nextEditorId = res.nextId + 4;
          const origRef = r;
          executeCmd({
            label: `CSG Cut ${type} in ${origRef.name}`,
            do: () => {
              const idx = sd.entities.indexOf(origRef);
              if (idx >= 0) sd.entities.splice(idx, 1, ...res.entities);
              selected = { kind: 'entity', ref: res.entities[res.entities.length - 1] };
            },
            undo: () => {
              const ids = new Set(res.entities.map((e) => e.id));
              sd.entities = sd.entities.filter((e) => !ids.has(e.id));
              sd.entities.push(origRef);
              selected = { kind: 'entity', ref: origRef };
            },
          });
          toast(`✂️ CSG ${type === 'door' ? 'Porta' : 'Janela'}: ${res.entities.length} sólidos (vol err=${res.verification.volumeError})!`);
        };
      };
      bindCsgCut('#ins-csg-door', 'door');
      bindCsgCut('#ins-csg-win', 'window');

      const regenBtn = body.querySelector('#ins-regen-group');
      if (regenBtn) {
        regenBtn.onclick = () => {
          const p = { ...(r.cicsParams || { type: 'building', origin: [r.pos[0], 0, r.pos[2]], width: 8, depth: 7, floors: 2, style: 'modern_luanda' }) };
          p.seed = Math.floor(Math.random() * 9999);
          regenerateCicsGroup(r.cicsGroup, p);
        };
      }
      return;
    }

    if (rightTab === 'cics') {
      const styleOpts = Object.entries(CICS_STYLES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
      const cultOpts = Object.entries(URBAN_CULTURES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
      body.innerHTML = `
        <div style="font-weight:800;color:#7dd3fc;margin-bottom:4px;">🏗️ CICS v2.5 — Estúdio Procedural Completo (13/13 Repos)</div>
        <div style="color:#94a3b8;font-size:10px;margin-bottom:8px;line-height:1.35;">
          DAG + DataField2D (TopoTopo/Ymir) · Malha GPU Splatting (Symbios) · CSG & Mitering (OpenGeometry/Aedifex) · Cavernas SDF · WFC 3D 6-Dir (three-collapse/arpentry/evesfect) · Export .GLB/.OBJ/.PNG!
        </div>
        <div class="ce-row"><label>Motor / Tipo</label>
          <select class="ce-sel" id="cics-type">
            <option value="coherent_city">🏘️ Cidade Coerente WFC 3D (Estradas + Portas + Salas + Escadas · ZERO Overlap)</option>
            <option value="wfc_museum">🏛️ Museu de Módulos WFC 3D (Inspecionar Sockets 6-Dir)</option>
            <option value="causal_world">🌍 Mundo Causal (Erosão + Rios + Estradas + Casas + Floresta)</option>
            <option value="smart_house">🏛️ Casa Semântica CSG (Mitering + Vãos Reais + Auto-Salas)</option>
            <option value="sdf_cave">🕳️ Caverna Natural 3D SDF (TopoTopo Implicit Field)</option>
            <option value="wfc3d">🧩 Complexo WFC 3D Clássico</option>
            <option value="building">🏢 Edifício Multi-Pisos Rápido</option>
            <option value="room">🚪 Divisão / Sala c/ Porta Real</option>
            <option value="terrain">⛰️ Terraço / Colina c/ Rampas</option>
          </select>
        </div>
        <div class="ce-row"><label>Estilo / Cultura</label>
          <select class="ce-sel" id="cics-style">${styleOpts}</select>
          <select class="ce-sel" id="cics-culture">${cultOpts}</select>
        </div>
        <div class="ce-row"><label>Geologia</label>
          <select class="ce-sel" id="cics-algo">
            <option value="tectonic_fbm">Tectónica + fBm (Cartographer/davudk)</option>
            <option value="ridged">Cordilheira Ridged (Symbios)</option>
            <option value="voronoi_terrace">Terraços Voronoi (Symbios)</option>
            <option value="archipelago">🏝️ Arquipélago / Ilhas (davudk)</option>
            <option value="crater">☄️ Cratera de Impacto (davudk)</option>
            <option value="glacial_fjord">🏔️ Fiorde Glacial U-Valley (davudk)</option>
          </select>
        </div>
        <div class="ce-row"><label>Larg / Prof (m)</label>
          <input class="ce-in ce-num" type="number" id="cics-w" value="10" min="4" max="48" step="1" />
          <input class="ce-in ce-num" type="number" id="cics-d" value="8" min="4" max="48" step="1" />
        </div>
        <div class="ce-row"><label>Pisos / Seed</label>
          <input class="ce-in ce-num" type="number" id="cics-f" value="3" min="1" max="5" />
          <input class="ce-in ce-num" type="number" id="cics-seed" value="2049" />
        </div>
        <div class="ce-row"><label>Gotículas / Casas</label>
          <input class="ce-in ce-num" type="number" id="cics-drops" value="800" min="0" max="5000" step="100" />
          <input class="ce-in ce-num" type="number" id="cics-houses" value="2" min="1" max="6" />
        </div>
        <div class="ce-row">
          <label style="width:auto;color:#e2e8f0;"><input type="checkbox" id="cics-smooth-gpu" checked /> Malha Contínua GPU Splatting (Symbios WebGL2)</label>
        </div>
        <div style="display:flex;gap:4px;margin-top:6px;">
          <button class="ce-btn act" id="cics-gen-btn" style="flex:1;padding:7px;">✨ Gerar no Mundo Vivo</button>
          <button class="ce-btn edit" id="cics-expand-btn" title="Cartographer grow.ts: expande cidade sem destruir casas existentes">➕ Expandir Cidade</button>
        </div>
        <div id="cics-status" style="margin-top:6px;color:#86efac;font-size:10.5px;line-height:1.4;"></div>

        <div id="cics-wfc-live-wrap" style="margin-top:6px;border-top:1px solid #1e293b;padding-top:6px;">
          <div style="font-size:10.5px;color:#38bdf8;font-weight:700;margin-bottom:4px;">🧩 Construtor Dinâmico WFC Auto-Connect (Grid 5×5)</div>
          <div style="color:#94a3b8;font-size:9.5px;margin-bottom:4px;line-height:1.3;">
            Clique nas células: estradas formam curvas/T/X sozinhas, portas viram para a rua, paredes nunca se sobrepõem!
          </div>
          <div style="display:flex;gap:3px;flex-wrap:wrap;margin-bottom:5px;" id="cics-wfc-intent-btns">
            <button class="ce-btn ${wfcLiveBuilder.intent === 'road' ? 'act' : ''}" data-intent="road">🛣 Estrada</button>
            <button class="ce-btn ${wfcLiveBuilder.intent === 'entrance' ? 'act' : ''}" data-intent="entrance">🚪 Entrada</button>
            <button class="ce-btn ${wfcLiveBuilder.intent === 'room' ? 'act' : ''}" data-intent="room">🧱 Sala</button>
            <button class="ce-btn ${wfcLiveBuilder.intent === 'stair' ? 'act' : ''}" data-intent="stair">🪜 Escada</button>
            <button class="ce-btn ${wfcLiveBuilder.intent === 'plaza' ? 'act' : ''}" data-intent="plaza">🌿 Praça</button>
            <button class="ce-btn ${wfcLiveBuilder.intent === 'erase' ? 'act' : ''}" data-intent="erase">🧹 Livre</button>
          </div>
          <div id="cics-wfc-grid" style="display:grid;grid-template-columns:repeat(5,1fr);gap:3px;margin-bottom:4px;"></div>
          <div id="cics-wfc-live-status" style="font-size:9.5px;color:#86efac;line-height:1.3;"></div>
        </div>

        <div id="cics-dag-wrap" style="display:${activeWorldState ? 'block' : 'none'};margin-top:6px;border-top:1px solid #1e293b;padding-top:6px;">
          <div style="font-size:10.5px;color:#c084fc;font-weight:700;margin-bottom:4px;">🔗 Grafo de Nós DAG (TopoTopo / Ymir)</div>
          <div id="cics-dag-nodes" style="display:flex;flex-wrap:wrap;gap:3px;font-size:9.5px;"></div>
        </div>

        <div id="cics-field-wrap" style="display:${activeWorldState?.field ? 'block' : 'none'};margin-top:6px;border-top:1px solid #1e293b;padding-top:6px;">
          <div style="font-size:10.5px;color:#7dd3fc;font-weight:700;margin-bottom:4px;">🗺️ DataField2D + Escultura Live (Ymir / Symbios)</div>
          <div style="display:flex;gap:3px;flex-wrap:wrap;margin-bottom:4px;" id="cics-layer-btns">
            <button class="ce-btn" data-layer="biome">Bioma</button>
            <button class="ce-btn" data-layer="height">Altura</button>
            <button class="ce-btn" data-layer="slope">Declive</button>
            <button class="ce-btn" data-layer="waterFlow">Rios</button>
            <button class="ce-btn" data-layer="roadMask">Estradas</button>
          </div>
          <div style="display:flex;gap:3px;flex-wrap:wrap;margin-bottom:4px;" id="cics-brush-btns">
            <button class="ce-btn ${activeBrushMode === 'none' ? 'act' : ''}" data-brush="none">👁 Ver</button>
            <button class="ce-btn ${activeBrushMode === 'raise' ? 'act' : ''}" data-brush="raise">⬆ Elevar</button>
            <button class="ce-btn ${activeBrushMode === 'lower' ? 'act' : ''}" data-brush="lower">⬇ Cavar</button>
            <button class="ce-btn ${activeBrushMode === 'smooth' ? 'act' : ''}" data-brush="smooth">〰 Suavizar</button>
            <button class="ce-btn ${activeBrushMode === 'road' ? 'act' : ''}" data-brush="road">🛣 Estrada</button>
            <button class="ce-btn ${activeBrushMode === 'river' ? 'act' : ''}" data-brush="river">💧 Rio</button>
          </div>
          <canvas id="cics-field-canvas" width="180" height="180" style="width:180px;height:180px;border:1px solid #334155;border-radius:4px;image-rendering:pixelated;cursor:crosshair;"></canvas>
        </div>

        <details style="margin-top:6px;border-top:1px solid #1e293b;padding-top:5px;">
          <summary style="cursor:pointer;color:#93c5fd;font-size:10.5px;font-weight:700;">⚙️ Regras JSON WFC 3D (arpentry / three-collapse)</summary>
          <textarea id="cics-wfc-json" style="width:100%;height:92px;margin-top:4px;background:#0f172a;color:#cbd5e1;border:1px solid #334155;border-radius:4px;font-family:monospace;font-size:9.5px;padding:4px;">${JSON.stringify(DEFAULT_WFC3D_TILESET, null, 1)}</textarea>
        </details>

        <div style="margin-top:8px;border-top:1px solid #1e293b;padding-top:6px;">
          <div style="font-size:10.5px;color:#fcd34d;font-weight:700;margin-bottom:4px;">📦 Exportar Mundo / Arquitetura (Aedifex / AuraLite / OpenGeometry)</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            <button class="ce-btn" id="cics-exp-glb">⬇ .GLB (glTF 2.0)</button>
            <button class="ce-btn" id="cics-exp-obj">⬇ .OBJ (3D Mesh)</button>
            <button class="ce-btn" id="cics-exp-png">⬇ Heightmap .PNG</button>
          </div>
        </div>
      `;

      const renderDagChips = (report) => {
        const el = body.querySelector('#cics-dag-nodes');
        const wrap = body.querySelector('#cics-dag-wrap');
        if (!el || !report) return;
        if (wrap) wrap.style.display = 'block';
        el.innerHTML = report.map((n, idx) => `
          <span style="background:${n.cached ? '#14532d' : '#1e3a5f'};border:1px solid ${n.cached ? '#22c55e' : '#38bdf8'};color:#e2e8f0;padding:2px 5px;border-radius:4px;">
            ${idx + 1}. ${n.id} (${n.cached ? 'CACHE' : `${n.ms}ms`})
          </span>
        `).join('<span style="color:#64748b;">→</span>');
      };

      const drawFieldLayer = (layerName = activeFieldLayer) => {
        activeFieldLayer = layerName;
        const fld = activeWorldState?.field;
        if (!fld) return;
        const cv = body.querySelector('#cics-field-canvas');
        if (!cv) return;
        const g = cv.getContext('2d');
        const W = fld.width, H = fld.height;
        const arr = fld.getLayer(layerName);
        if (!arr) return;
        let minV = Infinity, maxV = -Infinity;
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] < minV) minV = arr[i];
          if (arr[i] > maxV) maxV = arr[i];
        }
        const span = Math.max(1e-5, maxV - minV);
        const img = g.createImageData(cv.width, cv.height);
        const biomeCols = [[25,112,178],[220,196,138],[145,176,92],[62,138,68],[136,132,126],[232,238,246]];
        for (let py = 0; py < cv.height; py++) {
          const gz = Math.min(H - 1, Math.floor((py / cv.height) * H));
          for (let px = 0; px < cv.width; px++) {
            const gx = Math.min(W - 1, Math.floor((px / cv.width) * W));
            const v = arr[gz * W + gx];
            const t = (v - minV) / span;
            let r = 0, gr = 0, b = 0;
            if (layerName === 'biome') {
              const c = biomeCols[Math.round(v)] || biomeCols[2];
              r = c[0]; gr = c[1]; b = c[2];
            } else if (layerName === 'waterFlow') {
              const lf = Math.min(1, Math.log1p(v) / Math.log1p(Math.max(2, maxV)));
              r = Math.round(18 + lf * 40); gr = Math.round(35 + lf * 165); b = Math.round(70 + lf * 185);
            } else if (layerName === 'roadMask') {
              r = v > 0.5 ? 250 : 28; gr = v > 0.5 ? 196 : 36; b = v > 0.5 ? 58 : 48;
            } else if (layerName === 'slope') {
              r = Math.round(t * 245); gr = Math.round((1 - t) * 180); b = 45;
            } else {
              r = Math.round(35 + t * 210); gr = Math.round(55 + t * 185); b = Math.round(45 + t * 150);
            }
            const o = (py * cv.width + px) * 4;
            img.data[o] = r; img.data[o + 1] = gr; img.data[o + 2] = b; img.data[o + 3] = 255;
          }
        }
        g.putImageData(img, 0, 0);
      };

      if (activeWorldState?.dagReport) renderDagChips(activeWorldState.dagReport);
      if (activeWorldState?.field) drawFieldLayer(activeFieldLayer);

      body.querySelectorAll('#cics-layer-btns button').forEach((btn) => {
        btn.onclick = () => drawFieldLayer(btn.dataset.layer);
      });
      body.querySelectorAll('#cics-brush-btns button').forEach((btn) => {
        btn.onclick = () => {
          activeBrushMode = btn.dataset.brush;
          body.querySelectorAll('#cics-brush-btns button').forEach((b) => b.classList.toggle('act', b === btn));
        };
      });

      // Live Ymir-style Interactive Sculpt/Paint on DataField2D canvas -> updates WebGL2 Smooth Mesh instantly!
      const fieldCv = body.querySelector('#cics-field-canvas');
      if (fieldCv) {
        let painting = false;
        const paintAtEvent = (ev) => {
          if (!activeWorldState?.field || activeBrushMode === 'none') return;
          const rect = fieldCv.getBoundingClientRect();
          const u = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
          const v = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
          const fld = activeWorldState.field;
          const wx = fld.region.minX + u * (fld.region.maxX - fld.region.minX);
          const wz = fld.region.minZ + v * (fld.region.maxZ - fld.region.minZ);
          if (applyTerrainBrush(fld, wx, wz, { mode: activeBrushMode, radius: 4.8, strength: 0.42 })) {
            drawFieldLayer(activeFieldLayer);
            const ts = ctx.getTerrainSplat?.();
            if (ts) ts.upsertField(activeWorldState.groupId, fld, activeWorldState.params?.origin?.[1] || 0);
          }
        };
        fieldCv.addEventListener('mousedown', (ev) => { painting = true; paintAtEvent(ev); });
        fieldCv.addEventListener('mousemove', (ev) => { if (painting) paintAtEvent(ev); });
        window.addEventListener('mouseup', () => { painting = false; });
      }

      body.querySelector('#cics-gen-btn').onclick = () => {
        const type = body.querySelector('#cics-type').value;
        const wVal = Number(body.querySelector('#cics-w').value) || 10;
        const dVal = Number(body.querySelector('#cics-d').value) || 8;
        const fVal = Number(body.querySelector('#cics-f').value) || 3;
        const seedVal = Number(body.querySelector('#cics-seed').value) || 2049;
        const useSmoothGpu = Boolean(body.querySelector('#cics-smooth-gpu')?.checked);
        let customTileset = null;
        if (type === 'wfc3d') {
          try {
            const parsed = JSON.parse(body.querySelector('#cics-wfc-json')?.value || '');
            if (Array.isArray(parsed) && parsed.length > 0) customTileset = parsed;
          } catch (_e) { toast('⚠️ JSON WFC inválido; usando tileset padrão.'); }
        }
        const params = {
          type,
          style: body.querySelector('#cics-style').value,
          algorithm: body.querySelector('#cics-algo').value,
          width: (type === 'wfc3d' || type === 'coherent_city') ? Math.max(3, Math.min(6, Math.round(wVal * 0.5))) : wVal,
          depth: (type === 'wfc3d' || type === 'coherent_city') ? Math.max(3, Math.min(6, Math.round(dVal * 0.5))) : dVal,
          height: type === 'coherent_city' ? Math.max(2, Math.min(4, fVal)) : fVal,
          floors: fVal,
          worldSize: Math.max(24, Math.min(54, Math.max(wVal, dVal) * 2.8)),
          droplets: Number(body.querySelector('#cics-drops').value) || 800,
          maxBuildings: Number(body.querySelector('#cics-houses').value) || 2,
          tileset: customTileset || undefined,
          seed: seedVal,
          origin: getSpawnOrigin(),
          startId: nextEditorId,
        };
        const res = generateCicsStructure(params);
        nextEditorId = res.nextId + 10;
        const sd = ctx.getSceneData?.();
        const glbList = ctx.getEditorGlbProps?.();
        const ts = ctx.getTerrainSplat?.();

        // When Smooth GPU Splatting is enabled for Causal World, render continuous smooth WebGL2 terrain mesh
        // instead of boxy terrain cells — while keeping all Smart Houses, Doors, Windows & Trees!
        const entsToAdd = (type === 'causal_world' && useSmoothGpu && ts && res.field)
          ? res.entities.filter((e) => !e.name.includes('_Cell_'))
          : res.entities;

        executeCmd({
          label: `CICS Generate ${res.groupId}`,
          do: () => {
            for (const e of entsToAdd) sd.entities.push(e);
            for (const g of (res.glbProps || [])) {
              ctx.loadGlbAsset?.(g.modelKey, `/assets/house_pack/models/${g.modelKey}.glb`);
              glbList.push(g);
            }
            if (type === 'causal_world' && useSmoothGpu && ts && res.field) {
              ts.upsertField(res.groupId, res.field, params.origin[1] || 0);
            }
            selected = entsToAdd[0] ? { kind: 'entity', ref: entsToAdd[0] } : null;
          },
          undo: () => {
            sd.entities = sd.entities.filter((e) => e.cicsGroup !== res.groupId);
            if (glbList) {
              for (let i = glbList.length - 1; i >= 0; i--) {
                if (glbList[i].cicsGroup === res.groupId) glbList.splice(i, 1);
              }
            }
            if (ts && type === 'causal_world') ts.removeField(res.groupId);
            selected = null;
          },
        });
        const stEl = body.querySelector('#cics-status');
        let extraInfo = '';
        if (res.rooms) extraInfo += ` · 🏠 ${res.rooms.length} divisões (mitering + CSG OK)`;
        if (res.rockVoxels) extraInfo += ` · 🕳️ SDF Caverna (${res.rockVoxels} rochas / ${res.openVoxels} ar)`;
        if (res.coexistence) {
          const cx = res.coexistence;
          extraInfo += ` · 🏘️ WFC Coerente (${res.solved.dims.width}×${res.solved.dims.height}×${res.solved.dims.depth} · ${res.stats.roads} estradas · ${res.stats.entrances} portas · ${res.stats.stairs} escadas · Overlaps=${cx.overlapPairs} · SocketsErr=${cx.socketMismatches})`;
        } else if (res.moduleCount) {
          extraInfo += ` · 🏛️ Museu WFC (${res.moduleCount} módulos c/ marcadores de sockets 6-Dir)`;
        } else if (res.solved) {
          extraInfo += ` · 🧩 WFC 3D (${res.solved.dims.width}×${res.solved.dims.height}×${res.solved.dims.depth}, ${res.doorCount} portas)`;
        }
        if (res.dagReport) {
          const totalMs = res.dagReport.reduce((a, n) => a + n.ms, 0).toFixed(1);
          extraInfo += ` · 🌍 DAG ${res.dagReport.length} nós (${totalMs}ms) · ${res.buildingsBuilt} casas · ${res.trees?.length || 0} árvores`;
        }
        if (stEl) stEl.textContent = `✅ ${res.groupId}: ${entsToAdd.length} peças${extraInfo} · SICS ${res.report.passedCount}/${res.report.totalCount} PASS!`;
        if (res.field) {
          activeWorldState = res;
          const wrap = body.querySelector('#cics-field-wrap');
          if (wrap) wrap.style.display = 'block';
          renderDagChips(res.dagReport);
          drawFieldLayer(activeFieldLayer);
        }
        toast(`🏗️ ${res.groupId} construído com Coexistência 0-Overlap!`);
      };

      // Interactive 5x5 WFC Auto-Connect Live Builder Grid (Townscaper / Wawa School of Magic style!)
      const renderWfcLiveGrid = () => {
        const gridEl = body.querySelector('#cics-wfc-grid');
        const stLive = body.querySelector('#cics-wfc-live-status');
        if (!gridEl) return;
        const { width, depth } = wfcLiveBuilder.dims;
        const icons = {
          road: '🛣', entrance: '🚪', room: '🧱', stair: '🪜', plaza: '🌿',
        };
        const catCol = {
          road: '#1e293b', building: '#7c2d12', outdoor: '#14532d', empty: '#0f172a',
        };
        let html = '';
        for (let z = 0; z < depth; z++) {
          for (let x = 0; x < width; x++) {
            const pinKey = `${x},0,${z}`;
            const proto = wfcLiveBuilder.lastSolved ? wfcLiveBuilder.lastSolved.grid[wfcLiveBuilder.lastSolved.idx(x, 0, z)] : null;
            const bg = proto ? (catCol[proto.category] || '#1e293b') : '#0f172a';
            const pinned = Array.isArray(wfcLiveBuilder.pins)
              ? wfcLiveBuilder.pins.some((p) => p.x === x && p.y === 0 && p.z === z)
              : Boolean(wfcLiveBuilder.pins[pinKey]);
            let label = '·';
            if (proto) {
              if (proto.baseId.startsWith('road')) label = '🛣';
              else if (proto.baseId.includes('entrance')) label = '🚪';
              else if (proto.baseId.includes('stair')) label = '🪜';
              else if (proto.category === 'building') label = '🧱';
              else if (proto.baseId === 'grass_plaza') label = '🌿';
            }
            html += `<button class="ce-btn" data-wx="${x}" data-wz="${z}" title="(${x},0,${z}) ${proto ? proto.baseId + ' rot' + proto.rot : 'livre'}" style="height:26px;padding:0;background:${bg};border:1px solid ${pinned ? '#38bdf8' : '#334155'};font-size:12px;">${label}</button>`;
          }
        }
        gridEl.innerHTML = html;
        gridEl.querySelectorAll('button[data-wx]').forEach((btn) => {
          btn.onclick = () => {
            const gx = Number(btn.dataset.wx);
            const gz = Number(btn.dataset.wz);
            const resAuto = placeAndAutoConnect(
              wfcLiveBuilder.pins,
              wfcLiveBuilder.dims,
              gx, 0, gz,
              wfcLiveBuilder.intent,
              wfcLiveBuilder.seed,
            );
            if (!resAuto.solved?.success) {
              if (stLive) stLive.textContent = `⚠️ Conflito WFC em (${gx},${gz}) para "${wfcLiveBuilder.intent}": ${resAuto.solved?.error?.code || resAuto.solved?.reason || "vizinhos incompatíveis"}`;
              toast('⚠️ Conflito de sockets WFC nesta célula!');
              return;
            }
            wfcLiveBuilder.pins = resAuto.pins;
            wfcLiveBuilder.lastSolved = resAuto.solved;
            const built = generateCoherentWfcCityBlock({
              width: wfcLiveBuilder.dims.width,
              height: wfcLiveBuilder.dims.height,
              depth: wfcLiveBuilder.dims.depth,
              pins: wfcLiveBuilder.pins,
              seed: wfcLiveBuilder.seed,
              style: body.querySelector('#cics-style')?.value || 'modern_luanda',
              origin: wfcLiveBuilder.origin,
              groupId: wfcLiveBuilder.groupId,
              startId: nextEditorId,
              autoPins: false,
            });
            nextEditorId = built.nextId + 10;
            const sd = ctx.getSceneData?.();
            const prevEnts = sd.entities.filter((e) => e.cicsGroup === wfcLiveBuilder.groupId);
            executeCmd({
              label: `WFC Auto-Connect (${gx},${gz})=${wfcLiveBuilder.intent}`,
              do: () => {
                sd.entities = sd.entities.filter((e) => e.cicsGroup !== wfcLiveBuilder.groupId);
                for (const e of built.entities) sd.entities.push(e);
              },
              undo: () => {
                sd.entities = sd.entities.filter((e) => e.cicsGroup !== wfcLiveBuilder.groupId);
                for (const e of prevEnts) sd.entities.push(e);
              },
            });
            if (stLive) {
              stLive.textContent = `✅ Auto-Connect (${gx},${gz})=${icons[wfcLiveBuilder.intent] || '🧹'} · Overlaps=${built.coexistence.overlapPairs} · SocketsErr=${built.coexistence.socketMismatches} · PortasOK=${built.coexistence.disconnectedDoors === 0 ? 'SIM' : 'NÃO'}`;
            }
            renderWfcLiveGrid();
          };
        });
      };
      body.querySelectorAll('#cics-wfc-intent-btns [data-intent]').forEach((b) => {
        b.onclick = () => {
          wfcLiveBuilder.intent = b.dataset.intent;
          body.querySelectorAll('#cics-wfc-intent-btns [data-intent]').forEach((o) => o.classList.toggle('act', o === b));
        };
      });
      renderWfcLiveGrid();

      // Cartographer Non-Destructive City Expansion button!
      body.querySelector('#cics-expand-btn').onclick = () => {
        if (!activeWorldState?.field) {
          toast('⚠️ Gere primeiro um Mundo Causal para expandir a cidade!');
          return;
        }
        const cult = body.querySelector('#cics-culture')?.value || 'luanda_modern';
        const exp = expandExistingCity(activeWorldState, { addBuildings: 2, culture: cult, startId: nextEditorId });
        if (!exp || exp.addedLots.length === 0) {
          toast('ℹ️ Sem novos lotes planos disponíveis neste terreno.');
          return;
        }
        nextEditorId = exp.nextId + 10;
        const sd = ctx.getSceneData?.();
        const ts = ctx.getTerrainSplat?.();
        executeCmd({
          label: `Expand City (+${exp.addedLots.length} houses)`,
          do: () => {
            for (const e of exp.entities) sd.entities.push(e);
            if (ts) ts.upsertField(activeWorldState.groupId, activeWorldState.field, activeWorldState.params?.origin?.[1] || 0);
          },
          undo: () => {
            const ids = new Set(exp.entities.map((e) => e.id));
            sd.entities = sd.entities.filter((e) => !ids.has(e.id));
          },
        });
        drawFieldLayer(activeFieldLayer);
        toast(`🏙️ Cidade expandida (+${exp.addedLots.length} casas, +${exp.addedRoads} estradas A*) preservando ${exp.preservedLots} lotes!`);
      };

      // Real 3D Exporters (.GLB, .OBJ, Heightmap .PNG)
      body.querySelector('#cics-exp-glb').onclick = () => {
        const sd = ctx.getSceneData?.();
        const ents = selected?.kind === 'entity' && selected.ref?.cicsGroup
          ? sd.entities.filter((e) => e.cicsGroup === selected.ref.cicsGroup)
          : (sd?.entities || []).filter((e) => e.editorCreated);
        const bytes = exportToGLB(ents.length > 0 ? ents : (sd?.entities || []).slice(0, 80), activeWorldState?.field || null, { name: 'Cuanda_Export' });
        triggerDownload('cuanda_world.glb', bytes, 'model/gltf-binary');
        toast(`📦 Exportado cuanda_world.glb (${(bytes.byteLength / 1024).toFixed(1)} KB glTF 2.0)!`);
      };
      body.querySelector('#cics-exp-obj').onclick = () => {
        const sd = ctx.getSceneData?.();
        const ents = selected?.kind === 'entity' && selected.ref?.cicsGroup
          ? sd.entities.filter((e) => e.cicsGroup === selected.ref.cicsGroup)
          : (sd?.entities || []).filter((e) => e.editorCreated);
        const objTxt = exportToOBJ(ents.length > 0 ? ents : (sd?.entities || []).slice(0, 80), activeWorldState?.field || null, { name: 'Cuanda_Export' });
        triggerDownload('cuanda_world.obj', objTxt, 'text/plain');
        toast(`📦 Exportado cuanda_world.obj (${(objTxt.length / 1024).toFixed(1)} KB Wavefront OBJ)!`);
      };
      body.querySelector('#cics-exp-png').onclick = () => {
        const cv = body.querySelector('#cics-field-canvas');
        if (!cv || !activeWorldState?.field) { toast('⚠️ Gere um Mundo Causal primeiro para exportar o Heightmap.'); return; }
        drawFieldLayer('height');
        cv.toBlob((blob) => {
          if (blob) triggerDownload('cuanda_heightmap.png', blob, 'image/png');
          toast('🗺️ Exportado cuanda_heightmap.png!');
        }, 'image/png');
      };
      return;
    }

    if (rightTab === 'postfx') {
      const pfx = ctx.getPostFx?.();
      const cfg = pfx?.config;
      if (!cfg) { body.innerHTML = '<div style="color:#94a3b8;">PostFX indisponível.</div>'; return; }
      const presetBtns = Object.entries(POSTFX_PRESETS).map(([k, p]) =>
        `<button class="ce-btn" data-pfp="${k}" style="flex:1 1 44%;">${esc(p.label)}</button>`
      ).join('');
      const sliders = [
        ['bloomIntensity', 'Bloom Int.', 0, 1.4, 0.02],
        ['bloomThreshold', 'Bloom Limiar', 0.2, 0.98, 0.02],
        ['bloomRadius', 'Bloom Raio', 1.0, 6.0, 0.2],
        ['glareIntensity', 'Lens Glare', 0, 0.9, 0.02],
        ['exposure', 'Exposure', 0.5, 1.8, 0.02],
        ['contrast', 'Contrast', 0.7, 1.6, 0.02],
        ['saturation', 'Saturation', 0.0, 1.8, 0.02],
        ['temperature', 'White Bal.', -0.5, 0.5, 0.02],
        ['tint', 'Tint G/M', -0.4, 0.4, 0.02],
        ['vignetteIntensity', 'Vignette', 0, 0.85, 0.02],
        ['chromaticAberration', 'Chrom. Ab.', 0, 0.8, 0.02],
        ['filmGrain', 'Film Grain', 0, 0.3, 0.01],
        ['sharpening', 'Sharpening', 0, 0.8, 0.02],
        ['dofStrength', 'Edge DoF', 0, 0.5, 0.02],
      ];

      body.innerHTML = `
        <div class="ce-row" style="justify-content:space-between;">
          <strong style="color:#fbbf24;">🎬 Arsenal Post FX (WebGL2 FBO)</strong>
          <label style="width:auto;color:#fff;font-weight:700;"><input type="checkbox" id="pfx-en" ${cfg.enabled ? 'checked' : ''} /> ATIVO</label>
        </div>
        <div style="font-size:10px;color:#94a3b8;margin-bottom:6px;">Custo GPU pass: ${pfx.getLastPassMs()} ms · Presets de Cinema:</div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;">${presetBtns}</div>
        ${sliders.map(([k, lbl, min, max, st]) => `
          <div class="ce-row">
            <label>${lbl}</label>
            <input type="range" min="${min}" max="${max}" step="${st}" value="${cfg[k]}" data-pfk="${k}" style="flex:1;" />
            <span style="width:34px;text-align:right;font-size:10px;color:#cbd5e1;" id="pfv-${k}">${Number(cfg[k]).toFixed(2)}</span>
          </div>
        `).join('')}
      `;

      body.querySelector('#pfx-en').onchange = (ev) => { cfg.enabled = ev.target.checked; toast(cfg.enabled ? '🎬 Post FX WebGL2 ATIVADO' : '🎬 Post FX Desativado'); };
      body.querySelectorAll('button[data-pfp]').forEach((b) => {
        b.onclick = () => { pfx.applyPreset(b.dataset.pfp); renderRightPanel(); toast(`🎬 Preset: ${POSTFX_PRESETS[b.dataset.pfp].label}`); };
      });
      body.querySelectorAll('input[data-pfk]').forEach((inp) => {
        inp.oninput = () => {
          const k = inp.dataset.pfk;
          cfg[k] = Number(inp.value);
          cfg.enabled = true;
          const vEl = body.querySelector(`#pfv-${k}`);
          if (vEl) vEl.textContent = cfg[k].toFixed(2);
          const en = body.querySelector('#pfx-en');
          if (en) en.checked = true;
        };
      });
    }
  }

  function regenerateCicsGroup(groupId, newParams) {
    const sd = ctx.getSceneData?.();
    const glbList = ctx.getEditorGlbProps?.();
    if (!sd) return;
    const oldEnts = sd.entities.filter((e) => e.cicsGroup === groupId);
    const oldGlbs = (glbList || []).filter((g) => g.cicsGroup === groupId);
    const res = generateCicsStructure({ ...newParams, groupId, startId: nextEditorId });
    nextEditorId = res.nextId + 10;
    executeCmd({
      label: `Regenerate ${groupId}`,
      do: () => {
        sd.entities = sd.entities.filter((e) => e.cicsGroup !== groupId);
        for (const e of res.entities) sd.entities.push(e);
        if (glbList) {
          for (let i = glbList.length - 1; i >= 0; i--) if (glbList[i].cicsGroup === groupId) glbList.splice(i, 1);
          for (const g of res.glbProps) glbList.push(g);
        }
        selected = { kind: 'entity', ref: res.entities[0] };
      },
      undo: () => {
        sd.entities = sd.entities.filter((e) => e.cicsGroup !== groupId);
        for (const e of oldEnts) sd.entities.push(e);
        if (glbList) {
          for (let i = glbList.length - 1; i >= 0; i--) if (glbList[i].cicsGroup === groupId) glbList.splice(i, 1);
          for (const g of oldGlbs) glbList.push(g);
        }
        selected = oldEnts[0] ? { kind: 'entity', ref: oldEnts[0] } : null;
      },
    });
    toast(`🔄 Região ${groupId} regenerada (Seed ${newParams.seed})!`);
  }

  // ==================== BOTTOM ASSET BROWSER ====================
  const PRIMITIVE_ASSETS = [
    { ico: '🧱', name: 'Parede', tag: 'wall', kind: 1, size: [4.0, 3.0, 0.28], pbrMat: 'pbr_plaster', color: [0.88, 0.85, 0.80] },
    { ico: '⬜', name: 'Piso_Laje', tag: 'stairs_top', kind: 1, size: [4.0, 0.20, 4.0], pbrMat: 'pbr_parquet', color: [0.76, 0.64, 0.50] },
    { ico: '🚪', name: 'Porta_Real', tag: 'door', kind: 2, size: [1.05, 2.12, 0.09], pbrMat: 'pbr_doorwood', color: [0.56, 0.40, 0.26], dynamic: true },
    { ico: '📐', name: 'Rampa', tag: 'ramp', kind: 4, size: [2.6, 1.25, 2.8], pbrMat: 'pbr_concrete', color: [0.78, 0.78, 0.76], ramp_dir: 0 },
    { ico: '🏛️', name: 'Pilar', tag: 'wall', kind: 1, size: [0.55, 3.4, 0.55], pbrMat: 'pbr_stone', color: [0.74, 0.72, 0.68] },
    { ico: '🪟', name: 'Janela_Vidro', tag: 'window', kind: 1, size: [1.8, 1.6, 0.08], pbrMat: 'pbr_glass', color: [0.52, 0.74, 0.88], isGlass: true, alpha: 0.42, solid: false },
    { ico: '📦', name: 'Caixa_Push', tag: 'sokoban_box', kind: 13, size: [1.15, 1.15, 1.15], pbrMat: 'pbr_cedar', color: [0.76, 0.58, 0.38], dynamic: true },
    { ico: '🔥', name: 'VFX_Fogo_3D', vfxType: 'fire' },
    { ico: '💨', name: 'VFX_Vapor_3D', vfxType: 'steam' },
    { ico: '⚡', name: 'VFX_Raio_3D', vfxType: 'lightning' },
  ];

  function renderAssetBrowser() {
    const strip = root.querySelector('#ce-assets-strip');
    if (assetTab === 'models') {
      if (discoveredModels.length === 0) {
        strip.innerHTML = `<div style="color:#94a3b8;padding:12px;">A descobrir modelos .glb no servidor...</div>`;
        return;
      }
      strip.innerHTML = discoveredModels.map((m, idx) => `
        <div class="ce-asset-card" data-midx="${idx}" title="Clica para spawnar ${esc(m.key)} no cenário">
          <div class="ce-asset-ico">${m.category === 'noir_urban' ? '🏮' : (m.category === 'angola_props' ? '🪘' : '🪑')}</div>
          <div class="ce-asset-name">${esc(m.key)}</div>
          <div class="ce-asset-cat">${esc(m.category)} · ${Math.round((m.bytes || 0) / 1024)}KB</div>
        </div>
      `).join('');
      strip.querySelectorAll('.ce-asset-card').forEach((el) => {
        el.onclick = () => spawnGlbModel(discoveredModels[Number(el.dataset.midx)]);
      });
    } else {
      strip.innerHTML = PRIMITIVE_ASSETS.map((p, idx) => `
        <div class="ce-asset-card" data-pidx="${idx}">
          <div class="ce-asset-ico">${p.ico}</div>
          <div class="ce-asset-name">${esc(p.name)}</div>
          <div class="ce-asset-cat">${p.vfxType ? 'CuandaVFX 3D' : esc(p.pbrMat)}</div>
        </div>
      `).join('');
      strip.querySelectorAll('.ce-asset-card').forEach((el) => {
        const def = PRIMITIVE_ASSETS[Number(el.dataset.pidx)];
        el.onclick = () => {
          if (def.vfxType) {
            const vfx = ctx.getVfxEngine?.();
            const o = getSpawnOrigin();
            if (vfx) {
              if (def.vfxType === 'lightning') vfx.spawnVfx('lightning', [o[0], 5.5, o[2]], { target: [o[0], 0.1, o[2]], scale: 1.0 });
              else vfx.spawnVfx(def.vfxType, [o[0], 0.1, o[2]], { scale: 1.1, persistent: true });
              toast(`✨ VFX ${def.name} colocado em (${o[0]}, ${o[2]})!`);
            }
          } else {
            spawnEntity(def);
          }
        };
      });
    }
  }

  function refreshAllPanels() {
    if (!editorOpen) return;
    renderHierarchy();
    renderRightPanel();
    renderAssetBrowser();
  }

  // ==================== 3D RAY-PICKING & GIZMO OVERLAY ====================
  function pickAtClientPos(clientX, clientY) {
    const canvas = ctx.getCanvas?.();
    const vp = ctx.getCameraVP?.();
    if (!canvas || !vp) return null;
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const inv = invertMat4(vp);
    if (!inv) return null;

    const unproj = (zNdc) => {
      const x = inv[0]*nx + inv[4]*ny + inv[8]*zNdc + inv[12];
      const y = inv[1]*nx + inv[5]*ny + inv[9]*zNdc + inv[13];
      const z = inv[2]*nx + inv[6]*ny + inv[10]*zNdc + inv[14];
      const w = inv[3]*nx + inv[7]*ny + inv[11]*zNdc + inv[15];
      return [x / w, y / w, z / w];
    };
    const pNear = unproj(-1);
    const pFar = unproj(1);
    const dir = [pFar[0] - pNear[0], pFar[1] - pNear[1], pFar[2] - pNear[2]];
    const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const rd = [dir[0] / len, dir[1] / len, dir[2] / len];

    let best = null, bestT = Infinity;
    const sd = ctx.getSceneData?.();
    for (const e of (sd?.entities || [])) {
      if (e.disabled || e.tag === 'ground' || !e.pos || !e.size) continue;
      const bmin = [e.pos[0] - e.size[0]*0.5, e.pos[1], e.pos[2] - e.size[2]*0.5];
      const bmax = [e.pos[0] + e.size[0]*0.5, e.pos[1] + e.size[1], e.pos[2] + e.size[2]*0.5];
      const t = rayHitsAabb(pNear, rd, bmin, bmax);
      if (t !== null && t < bestT) { bestT = t; best = { kind: 'entity', ref: e }; }
    }
    for (const g of (ctx.getEditorGlbProps?.() || [])) {
      const sc = g.scale || 1;
      const m = NOIR_GLB_METRICS[g.modelKey];
      const r = m ? Math.max(0.45, (m.max[0] - m.min[0]) * sc * 0.65) : 0.65 * sc;
      const h = m ? Math.max(0.6, (m.max[1] - m.min[1]) * sc) : 1.4 * sc;
      const t = rayHitsAabb(pNear, rd, [g.pos[0] - r, g.pos[1], g.pos[2] - r], [g.pos[0] + r, g.pos[1] + h, g.pos[2] + r]);
      if (t !== null && t < bestT) { bestT = t; best = { kind: 'glb', ref: g }; }
    }
    return best;
  }

  function renderGizmoOverlay() {
    if (!editorOpen || !editMode) {
      gizmoCanvas.classList.remove('on');
      return;
    }
    gizmoCanvas.classList.add('on');
    if (gizmoCanvas.width !== window.innerWidth || gizmoCanvas.height !== window.innerHeight) {
      gizmoCanvas.width = window.innerWidth;
      gizmoCanvas.height = window.innerHeight;
    }
    gctx.clearRect(0, 0, gizmoCanvas.width, gizmoCanvas.height);
    gizmoHandles = [];
    if (!selected) return;

    const vp = ctx.getCameraVP?.();
    if (!vp) return;
    const r = selected.ref;
    const cy = selected.kind === 'entity' ? r.pos[1] + (r.size?.[1] || 1) * 0.5 : r.pos[1] + 0.6;
    const center = [r.pos[0], cy, r.pos[2]];
    const c2d = projectPoint(vp, center, gizmoCanvas.width, gizmoCanvas.height);
    if (!c2d) return;

    const arm = Math.max(0.8, Math.min(2.6, c2d[2] * 0.14));
    const axes = [
      { axis: 'x', vec: [arm, 0, 0], col: '#ef4444', lbl: 'X' },
      { axis: 'y', vec: [0, arm, 0], col: '#22c55e', lbl: 'Y' },
      { axis: 'z', vec: [0, 0, arm], col: '#3b82f6', lbl: 'Z' },
    ];
    for (const a of axes) {
      const tip = projectPoint(vp, [center[0] + a.vec[0], center[1] + a.vec[1], center[2] + a.vec[2]], gizmoCanvas.width, gizmoCanvas.height);
      if (!tip) continue;
      gctx.strokeStyle = activeDrag?.axis === a.axis ? '#fef08a' : a.col;
      gctx.lineWidth = activeDrag?.axis === a.axis ? 4 : 3;
      gctx.beginPath();
      gctx.moveTo(c2d[0], c2d[1]);
      gctx.lineTo(tip[0], tip[1]);
      gctx.stroke();
      gctx.fillStyle = a.col;
      gctx.beginPath();
      gctx.arc(tip[0], tip[1], 7, 0, Math.PI * 2);
      gctx.fill();
      gctx.fillStyle = '#fff';
      gctx.font = 'bold 10px system-ui';
      gctx.textAlign = 'center';
      gctx.textBaseline = 'middle';
      gctx.fillText(a.lbl, tip[0], tip[1]);
      gizmoHandles.push({ axis: a.axis, sx: c2d[0], sy: c2d[1], ex: tip[0], ey: tip[1] });
    }
    // Selection tag badge
    gctx.fillStyle = 'rgba(14,116,144,0.88)';
    gctx.fillRect(c2d[0] - 58, c2d[1] + 14, 116, 18);
    gctx.fillStyle = '#fff';
    gctx.font = 'bold 10px system-ui';
    gctx.fillText((r.name || r.modelKey || 'Selected').slice(0, 18), c2d[0], c2d[1] + 23);
  }

  // Pointer interaction on WebGL canvas while in Edit Mode (left click pick / gizmo drag)
  const webglCanvas = ctx.getCanvas?.();
  if (webglCanvas) {
    webglCanvas.addEventListener('mousedown', (e) => {
      if (!editorOpen || !editMode || e.button !== 0) return;
      // Check gizmo handle hit first
      for (const h of gizmoHandles) {
        if (Math.hypot(e.clientX - h.ex, e.clientY - h.ey) <= 15) {
          const r = selected.ref;
          activeDrag = {
            axis: h.axis,
            startX: e.clientX, startY: e.clientY,
            dx: h.ex - h.sx, dy: h.ey - h.sy,
            beforeSnap: JSON.stringify(r),
            origPos: [...r.pos],
            origSize: r.size ? [...r.size] : null,
            origScale: r.scale || 1,
            origRot: selected.kind === 'glb' ? (r.rotY || 0) : (r.rotation_y || 0),
          };
          e.stopPropagation();
          return;
        }
      }
      // Otherwise ray-pick 3D object
      const hit = pickAtClientPos(e.clientX, e.clientY);
      selected = hit;
      renderHierarchy();
      renderRightPanel();
    });

    window.addEventListener('mousemove', (e) => {
      if (!activeDrag || !selected) return;
      const r = selected.ref;
      const mx = e.clientX - activeDrag.startX;
      const my = e.clientY - activeDrag.startY;
      const dLen = Math.hypot(activeDrag.dx, activeDrag.dy) || 1;
      const proj = (mx * activeDrag.dx + my * activeDrag.dy) / (dLen * dLen);
      const axisIdx = activeDrag.axis === 'x' ? 0 : (activeDrag.axis === 'y' ? 1 : 2);
      const step = (v) => snapStep > 0 ? Math.round(v / snapStep) * snapStep : v;

      if (tool === 'move' || tool === 'select') {
        r.pos[axisIdx] = Number(step(activeDrag.origPos[axisIdx] + proj * 2.2).toFixed(3));
      } else if (tool === 'scale') {
        if (selected.kind === 'glb') r.scale = Math.max(0.1, Number((activeDrag.origScale + proj * 0.8).toFixed(2)));
        else r.size[axisIdx] = Math.max(0.1, Number(step(activeDrag.origSize[axisIdx] + proj * 2.0).toFixed(3)));
      } else if (tool === 'rotate') {
        const ang = Number((activeDrag.origRot + proj * 1.8).toFixed(2));
        if (selected.kind === 'glb') r.rotY = ang;
        else r.rotation_y = ang;
      }
      ctx.rebuildScene?.();
    });

    window.addEventListener('mouseup', () => {
      if (!activeDrag || !selected) return;
      const r = selected.ref;
      const afterSnap = JSON.stringify(r);
      const beforeSnap = activeDrag.beforeSnap;
      if (afterSnap !== beforeSnap) {
        undoStack.push({
          label: `Transform ${r.name || r.modelKey}`,
          do: () => Object.assign(r, JSON.parse(afterSnap)),
          undo: () => Object.assign(r, JSON.parse(beforeSnap)),
        });
        redoStack.length = 0;
        renderRightPanel();
      }
      activeDrag = null;
    });
  }

  // ==================== TOOLBAR & SHORTCUT BINDINGS ====================
  const modeBtn = root.querySelector('#ce-mode-btn');
  function setEditModeInternal(on) {
    editMode = Boolean(on);
    ctx.setEditMode?.(editMode);
    modeBtn.className = `ce-btn ${editMode ? 'play' : 'edit'}`;
    modeBtn.textContent = editMode ? '▶ PLAY (Jogar como Ana)' : '⏹ EDITAR (Câmara Livre)';
    if (editMode && document.pointerLockElement) document.exitPointerLock();
    toast(editMode ? '🛠️ Modo Editor ATIVO — Clica em objetos para selecionar/mover · Botão Direito + WASD voa' : '▶ PLAY IN EDITOR — Ana em controlo direto da cena!');
  }
  modeBtn.onclick = () => setEditModeInternal(!editMode);

  root.querySelectorAll('button[data-tool]').forEach((b) => {
    b.onclick = () => {
      tool = b.dataset.tool;
      root.querySelectorAll('button[data-tool]').forEach((x) => x.classList.toggle('act', x === b));
    };
  });

  const snapBtn = root.querySelector('#ce-snap-btn');
  const snapSteps = [0.25, 0.5, 1.0, 0];
  snapBtn.onclick = () => {
    const i = (snapSteps.indexOf(snapStep) + 1) % snapSteps.length;
    snapStep = snapSteps[i];
    snapBtn.textContent = snapStep > 0 ? `⊞ Snap: ${snapStep}m` : '⊞ Snap: OFF';
    snapBtn.classList.toggle('act', snapStep > 0);
  };

  root.querySelector('#ce-dup-btn').onclick = duplicateSelected;
  root.querySelector('#ce-del-btn').onclick = deleteSelected;
  root.querySelector('#ce-undo-btn').onclick = undo;
  root.querySelector('#ce-redo-btn').onclick = redo;
  root.querySelector('#ce-focus-btn').onclick = () => {
    if (!selected) return;
    const p = selected.ref.pos || [0, 0, 0];
    ctx.focusCameraOn?.(p[0], p[1] + 1.0, p[2]);
  };
  root.querySelector('#ce-close-btn').onclick = () => setOpen(false);

  root.querySelector('#ce-sics-btn').onclick = () => {
    const sd = ctx.getSceneData?.();
    const rep = enforceGlobalSceneCoherence(sd, { isNoir: ctx.isNoirActive?.(), glbProps: ctx.getEditorGlbProps?.() });
    ctx.rebuildScene?.();
    refreshAllPanels();
    toast(`🛡️ SICS Coerência Global: ${rep.passedCount}/${rep.totalCount} PASS · Corrigidos: ${rep.autoHealed.materialsFixed} mats, ${rep.autoHealed.zFightFixes} Z-fights!`);
  };

  // Save & Load Editor Scenes via C++20 Server!
  root.querySelector('#ce-save-btn').onclick = async () => {
    const name = window.prompt('Nome da cena para guardar em world/editor_scenes/:', 'meu_cenario_01');
    if (!name) return;
    const sd = ctx.getSceneData?.();
    const payload = {
      name,
      savedAt: new Date().toISOString(),
      entities: sd?.entities || [],
      editorGlbProps: ctx.getEditorGlbProps?.() || [],
      postFx: ctx.getPostFx?.()?.config || null,
    };
    try {
      const res = await fetch('/api/editor/scene/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data?.ok) toast(`💾 Cena guardada em ${data.path}!`);
      else toast('⚠️ Erro ao guardar cena no servidor.');
    } catch (err) {
      toast(`⚠️ Erro: ${err.message}`);
    }
  };

  root.querySelector('#ce-load-btn').onclick = async () => {
    try {
      const res = await fetch('/api/editor/scenes');
      const data = await res.json();
      const files = (data?.scenes || []).map((s) => s.name);
      if (files.length === 0) { toast('📂 Nenhuma cena guardada ainda em world/editor_scenes/.'); return; }
      const pick = window.prompt(`Escolhe a cena para carregar:\n${files.join('\n')}`, files[0]);
      if (!pick) return;
      const r2 = await fetch(`/api/editor/scene/${encodeURIComponent(pick)}`);
      if (!r2.ok) { toast('⚠️ Cena não encontrada.'); return; }
      const loaded = await r2.json();
      ctx.loadCustomSceneData?.(loaded);
      selected = null;
      refreshAllPanels();
      toast(`📂 Cena ${pick} carregada no Editor & Runtime!`);
    } catch (err) {
      toast(`⚠️ Erro ao carregar: ${err.message}`);
    }
  };

  // Import custom .GLB from user computer!
  const glbInput = root.querySelector('#ce-glb-upload');
  root.querySelector('#ce-import-glb-btn').onclick = () => glbInput.click();
  glbInput.onchange = async () => {
    const file = glbInput.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch(`/api/studio/upload?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: buf,
      });
      const data = await res.json();
      if (data?.ok && data.model_url) {
        const key = file.name.replace(/\.glb$/i, '');
        const info = { key, url: data.model_url, category: 'imported', bytes: file.size };
        discoveredModels.unshift(info);
        spawnGlbModel(info);
        renderAssetBrowser();
      } else {
        toast('⚠️ Falha ao importar .glb.');
      }
    } catch (err) {
      toast(`⚠️ Erro importação GLB: ${err.message}`);
    }
    glbInput.value = '';
  };

  root.querySelector('#ce-hier-search').oninput = (ev) => { hierSearch = ev.target.value.toLowerCase(); renderHierarchy(); };
  root.querySelector('#ce-hier-filter').onchange = (ev) => { hierFilter = ev.target.value; renderHierarchy(); };
  root.querySelectorAll('#ce-right-tabs .ce-tab').forEach((b) => {
    b.onclick = () => {
      rightTab = b.dataset.rtab;
      root.querySelectorAll('#ce-right-tabs .ce-tab').forEach((x) => x.classList.toggle('act', x === b));
      renderRightPanel();
    };
  });
  root.querySelectorAll('.ce-bottom .ce-tab').forEach((b) => {
    b.onclick = () => {
      assetTab = b.dataset.atab;
      root.querySelectorAll('.ce-bottom .ce-tab').forEach((x) => x.classList.toggle('act', x === b));
      renderAssetBrowser();
    };
  });

  // Editor Keyboard Shortcuts (Ctrl+Z, Ctrl+Y, Shift+D, Delete, F, Q/W/E/R in Edit Mode)
  window.addEventListener('keydown', (e) => {
    if (!editorOpen) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
    if (e.shiftKey && e.code === 'KeyD') { e.preventDefault(); duplicateSelected(); return; }
    if (e.code === 'Delete' || e.code === 'Backspace') { if (editMode && selected) { e.preventDefault(); deleteSelected(); } return; }
    if (e.code === 'KeyF' && editMode && selected) {
      e.preventDefault();
      const p = selected.ref.pos || [0, 0, 0];
      ctx.focusCameraOn?.(p[0], p[1] + 1.0, p[2]);
    }
  });

  function setOpen(v) {
    editorOpen = Boolean(v);
    root.classList.toggle('open', editorOpen);
    if (editorOpen) {
      setEditModeInternal(true);
      refreshAllPanels();
    } else {
      setEditModeInternal(false);
      gizmoCanvas.classList.remove('on');
    }
  }

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!editorOpen),
    isOpen: () => editorOpen,
    isEditMode: () => editorOpen && editMode,
    renderGizmoOverlay,
    refresh: refreshAllPanels,
    undo,
    redo,
  };
}
