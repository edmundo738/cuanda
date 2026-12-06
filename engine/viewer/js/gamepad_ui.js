/**
 * CÚANDA ENGINE — Controller Hub [F7] + Live Stick Radar + On-Screen Virtual Twin-Stick UI
 * ========================================================================================
 * Visual companion to `gamepad_controller.js`:
 *   • [F7] Modal Hub: Live connected controllers (Xbox, PlayStation, Nintendo, Joystick/HOTAS, Generic),
 *     dual-stick deadzone radar, LT/RT trigger meters, 16-button live grid, sensitivity/curve sliders,
 *     Dual-Rumble vibration tester, 1-click live button remapping, and Virtual Twin-Stick toggle.
 *   • On-Screen Virtual Twin-Stick Controller (Touch + Pointer events): Left Move Stick, Right Camera Stick,
 *     and dynamic face/shoulder action buttons (Jump, Interact, Roll, Punch, Sprint, Camera) with active glyphs!
 *   • Connection Toast notification whenever any controller is plugged in or disconnected.
 */

import { CONTROLLER_PROFILES, ACTION_LABELS } from './gamepad_controller.js?v=9.0';

export function initGamepadUI(controller, opts = {}) {
  let open = false;
  let rafId = 0;

  // Inject styles once
  const style = document.createElement('style');
  style.textContent = `
    #gp-panel {
      position: fixed; top: 48px; left: 50%; transform: translateX(-50%);
      width: min(760px, 95vw); max-height: 84vh; overflow-y: auto;
      background: rgba(11, 16, 24, 0.96); color: #e2e8f0;
      border: 1px solid #38bdf8; border-radius: 12px; padding: 14px 16px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px;
      box-shadow: 0 22px 60px rgba(0,0,0,0.72); z-index: 60; display: none;
      backdrop-filter: blur(10px);
    }
    #gp-panel.open { display: block; }
    .gp-hdr { display:flex; align-items:center; justify-content:space-between; border-bottom:1px solid #1e293b; padding-bottom:8px; margin-bottom:10px; }
    .gp-grid { display:grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    @media (max-width: 680px) { .gp-grid { grid-template-columns: 1fr; } }
    .gp-card { background: rgba(20, 29, 43, 0.85); border: 1px solid #26364d; border-radius: 8px; padding: 10px; }
    .gp-card h4 { color: #7dd3fc; font-size: 11.5px; margin-bottom: 7px; letter-spacing: 0.3px; }
    .gp-row { display:flex; align-items:center; justify-content:space-between; gap: 8px; margin-bottom: 6px; }
    .gp-row input[type=range] { flex: 1; accent-color: #38bdf8; }
    .gp-sel { background:#0f172a; color:#f1f5f9; border:1px solid #334155; border-radius:5px; padding:4px 7px; font-family:inherit; font-size:11px; }
    .gp-btn { background:#1e293b; color:#e2e8f0; border:1px solid #475569; border-radius:6px; padding:5px 10px; cursor:pointer; font-family:inherit; font-size:11px; }
    .gp-btn:hover { background:#334155; }
    .gp-btn.pri { background:#0369a1; border-color:#38bdf8; color:#f0f9ff; font-weight:700; }
    .gp-btn.act { background:#15803d; border-color:#4ade80; color:#f0fdf4; font-weight:700; }
    .gp-btn.warn { background:#9a3412; border-color:#fb923c; color:#ffedd5; font-weight:700; }
    .gp-badge { display:inline-block; padding:2px 7px; border-radius:999px; font-size:10px; font-weight:700; }
    .gp-btn-grid { display:grid; grid-template-columns: repeat(4, 1fr); gap:4px; margin-top:6px; }
    .gp-btncell { background:#0f172a; border:1px solid #334155; border-radius:4px; padding:3px 4px; text-align:center; font-size:10px; color:#94a3b8; transition:0.06s; }
    .gp-btncell.on { background:#0ea5e9; color:#04121d; border-color:#7dd3fc; font-weight:800; transform:scale(1.04); }
    .gp-bind-list { max-height: 220px; overflow-y: auto; display:grid; grid-template-columns: 1fr 1fr; gap: 5px; }
    .gp-bind-item { display:flex; align-items:center; justify-content:space-between; background:#0f172a; border:1px solid #26364d; border-radius:5px; padding:4px 7px; font-size:10.5px; }
    #gp-toast {
      position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
      background: rgba(12, 22, 34, 0.95); color: #e0f2fe; border: 1px solid #38bdf8;
      border-radius: 999px; padding: 7px 16px; font-family: ui-monospace, monospace; font-size: 12px;
      font-weight: 700; z-index: 80; display: none; box-shadow: 0 10px 30px rgba(0,0,0,0.5);
      pointer-events: none;
    }
    /* On-Screen Virtual Twin-Stick Touch Overlay */
    #gp-virtual-overlay {
      position: fixed; inset: 0; pointer-events: none; z-index: 35; display: none;
    }
    #gp-virtual-overlay.on { display: block; }
    .vstick-zone {
      position: fixed; bottom: 68px; width: 132px; height: 132px; border-radius: 50%;
      background: rgba(15, 23, 42, 0.45); border: 2px solid rgba(56, 189, 248, 0.55);
      pointer-events: auto; touch-action: none; backdrop-filter: blur(3px);
    }
    #vstick-left { left: 22px; }
    #vstick-right { right: 174px; width: 118px; height: 118px; bottom: 72px; border-color: rgba(245, 158, 11, 0.55); }
    .vstick-knob {
      position: absolute; left: 50%; top: 50%; width: 52px; height: 52px;
      margin: -26px 0 0 -26px; border-radius: 50%;
      background: radial-gradient(circle at 35% 35%, #38bdf8, #0369a1);
      border: 2px solid #e0f2fe; box-shadow: 0 4px 16px rgba(0,0,0,0.5);
      pointer-events: none;
    }
    #vstick-right .vstick-knob { background: radial-gradient(circle at 35% 35%, #fbbf24, #b45309); }
    .vbtn-cluster {
      position: fixed; right: 16px; bottom: 64px; width: 146px; height: 146px;
      pointer-events: none;
    }
    .vbtn {
      position: absolute; width: 48px; height: 48px; border-radius: 50%;
      border: 2px solid rgba(255,255,255,0.65); background: rgba(15, 23, 42, 0.72);
      color: #fff; font-weight: 800; font-size: 11px; font-family: ui-monospace, monospace;
      pointer-events: auto; touch-action: none; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 12px rgba(0,0,0,0.45);
    }
    .vbtn:active, .vbtn.down { transform: scale(0.92); background: rgba(14, 165, 233, 0.9); }
  `;
  document.head.appendChild(style);

  // Toast element
  const toastEl = document.createElement('div');
  toastEl.id = 'gp-toast';
  document.body.appendChild(toastEl);
  let toastTimer = null;
  function showToast(msg, accent = '#38bdf8') {
    toastEl.textContent = msg;
    toastEl.style.borderColor = accent;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 3200);
  }

  // Main [F7] Panel
  const panel = document.createElement('div');
  panel.id = 'gp-panel';
  panel.innerHTML = `
    <div class="gp-hdr">
      <div>
        <strong style="color:#7dd3fc;font-size:13.5px;">🎮 CÚANDA — CENTRAL UNIVERSAL DE CONTROLES &amp; JOYSTICKS [F7]</strong>
        <div style="color:#94a3b8;font-size:10.5px;margin-top:2px;">Xbox · PlayStation (DualSense/DualShock) · Nintendo Switch · Joystick / HOTAS / Arcade · Virtual Touch</div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="gp-btn pri" id="gp-toggle-touch">📱 Joystick Virtual</button>
        <button class="gp-btn" id="gp-close">✕ Fechar</button>
      </div>
    </div>

    <div class="gp-grid">
      <div class="gp-card">
        <h4>🔌 Controles Conectados (até 4 simultâneos)</h4>
        <div id="gp-pad-list" style="margin-bottom:8px;color:#94a3b8;">Nenhum controle físico detectado — conecte via USB/Bluetooth e pressione qualquer botão!</div>
        <div class="gp-row">
          <label>Perfil / Ícones</label>
          <select class="gp-sel" id="gp-profile-sel">
            <option value="auto">Automático (Detectar Hardware)</option>
            <option value="xbox">Xbox (A / B / X / Y / LB / RT)</option>
            <option value="playstation">PlayStation (✕ / ○ / □ / △ / L1 / R2)</option>
            <option value="nintendo">Nintendo Switch (B / A / Y / X)</option>
            <option value="joystick">Joystick / Flight Stick / HOTAS</option>
            <option value="generic">Genérico / 8BitDo / Steam / HID</option>
          </select>
        </div>
        <div class="gp-row">
          <label><input type="checkbox" id="gp-merge-all" checked /> Combinar todos os controles (Multi-Pad)</label>
        </div>
        <div class="gp-row">
          <label><input type="checkbox" id="gp-nin-swap" checked /> Compensar A/B &amp; X/Y no Nintendo Switch</label>
        </div>
        <div class="gp-row" style="margin-top:8px;">
          <button class="gp-btn act" id="gp-rumble-test">📳 Testar Vibração (Dual-Rumble)</button>
          <button class="gp-btn" id="gp-reset-binds">↺ Restaurar Botões</button>
        </div>
      </div>

      <div class="gp-card">
        <h4>🎯 Calibração, Zona Morta &amp; Câmara</h4>
        <div class="gp-row"><span>Zona Morta Esq</span><input type="range" id="gp-dz-l" min="0.04" max="0.35" step="0.01" /><span id="gp-dz-l-v">0.14</span></div>
        <div class="gp-row"><span>Zona Morta Dir</span><input type="range" id="gp-dz-r" min="0.04" max="0.35" step="0.01" /><span id="gp-dz-r-v">0.15</span></div>
        <div class="gp-row"><span>Sens. Câmara X</span><input type="range" id="gp-sx" min="0.8" max="6.0" step="0.1" /><span id="gp-sx-v">2.6</span></div>
        <div class="gp-row"><span>Sens. Câmara Y</span><input type="range" id="gp-sy" min="0.6" max="5.0" step="0.1" /><span id="gp-sy-v">2.0</span></div>
        <div class="gp-row"><span>Curva Analógica</span><input type="range" id="gp-curve" min="1.0" max="2.8" step="0.05" /><span id="gp-curve-v">1.65</span></div>
        <div class="gp-row"><span>Força Vibração</span><input type="range" id="gp-vib" min="0.0" max="1.0" step="0.05" /><span id="gp-vib-v">85%</span></div>
        <div class="gp-row">
          <label><input type="checkbox" id="gp-inv-y" /> Inverter Eixo Y</label>
          <label><input type="checkbox" id="gp-vib-on" checked /> Vibração Háptica</label>
        </div>
      </div>
    </div>

    <div class="gp-grid" style="margin-top:10px;">
      <div class="gp-card">
        <h4>📡 Radar Analógico &amp; Gatilhos em Tempo Real</h4>
        <div style="display:flex;align-items:center;justify-content:space-around;gap:8px;">
          <div style="text-align:center;">
            <canvas id="gp-stick-l" width="110" height="110" style="background:#0a0f18;border:1px solid #334155;border-radius:8px;"></canvas>
            <div style="font-size:10px;color:#94a3b8;margin-top:2px;" id="gp-ls-txt">LS (0.00, 0.00)</div>
          </div>
          <div style="flex:1;">
            <div style="font-size:10px;margin-bottom:2px;">LT / L2 (<span id="gp-lt-v">0%</span>)</div>
            <div style="height:8px;background:#0f172a;border-radius:4px;overflow:hidden;margin-bottom:8px;"><div id="gp-lt-bar" style="height:100%;width:0%;background:#f59e0b;"></div></div>
            <div style="font-size:10px;margin-bottom:2px;">RT / R2 (<span id="gp-rt-v">0%</span>)</div>
            <div style="height:8px;background:#0f172a;border-radius:4px;overflow:hidden;"><div id="gp-rt-bar" style="height:100%;width:0%;background:#22c55e;"></div></div>
          </div>
          <div style="text-align:center;">
            <canvas id="gp-stick-r" width="110" height="110" style="background:#0a0f18;border:1px solid #334155;border-radius:8px;"></canvas>
            <div style="font-size:10px;color:#94a3b8;margin-top:2px;" id="gp-rs-txt">RS (0.00, 0.00)</div>
          </div>
        </div>
        <div class="gp-btn-grid" id="gp-btngrid"></div>
      </div>

      <div class="gp-card">
        <h4>🔧 Remapeamento de Botões (Clique para Alterar)</h4>
        <div id="gp-remap-banner" style="display:none;background:#9a3412;color:#ffedd5;padding:5px 8px;border-radius:5px;margin-bottom:6px;font-weight:700;"></div>
        <div class="gp-bind-list" id="gp-bind-list"></div>
      </div>
    </div>
  `;
  document.body.appendChild(panel);

  // On-Screen Virtual Twin-Stick Overlay (for Touch / Mobile / Tablet / Mouse Testing)
  const vOverlay = document.createElement('div');
  vOverlay.id = 'gp-virtual-overlay';
  vOverlay.innerHTML = `
    <div class="vstick-zone" id="vstick-left"><div class="vstick-knob"></div></div>
    <div class="vstick-zone" id="vstick-right"><div class="vstick-knob"></div></div>
    <div class="vbtn-cluster">
      <button class="vbtn" data-vbtn="0" style="left:49px;bottom:0px;border-color:#22c55e;">Saltar</button>
      <button class="vbtn" data-vbtn="1" style="right:0px;top:49px;border-color:#ef4444;">Rolar</button>
      <button class="vbtn" data-vbtn="2" style="left:0px;top:49px;border-color:#38bdf8;">Usar</button>
      <button class="vbtn" data-vbtn="3" style="left:49px;top:0px;border-color:#f59e0b;">Câm</button>
      <button class="vbtn" data-vbtn="5" style="right:0px;top:-44px;width:58px;height:34px;border-radius:8px;border-color:#fb923c;">Soco</button>
      <button class="vbtn" data-vbtn="7" style="left:0px;top:-44px;width:58px;height:34px;border-radius:8px;border-color:#4ade80;">Correr</button>
    </div>
  `;
  document.body.appendChild(vOverlay);

  // Wire Virtual Sticks (Pointer API -> works seamlessly with Touch AND Mouse!)
  function wireVirtualStick(el, side) {
    const knob = el.querySelector('.vstick-knob');
    let activePtr = null;
    const maxR = el.offsetWidth ? (el.offsetWidth * 0.36) : 44;
    const updateFromEvt = (ev) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const rad = r.width * 0.36;
      let dx = ev.clientX - cx;
      let dy = ev.clientY - cy;
      const d = Math.hypot(dx, dy);
      if (d > rad) { dx = (dx / d) * rad; dy = (dy / d) * rad; }
      knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
      controller.setVirtualStick(side, dx / Math.max(1, rad), dy / Math.max(1, rad));
    };
    const resetStick = () => {
      activePtr = null;
      knob.style.transform = 'translate(0px, 0px)';
      controller.setVirtualStick(side, 0, 0);
    };
    el.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      activePtr = ev.pointerId;
      el.setPointerCapture?.(ev.pointerId);
      updateFromEvt(ev);
    });
    el.addEventListener('pointermove', (ev) => {
      if (activePtr !== ev.pointerId) return;
      ev.stopPropagation();
      updateFromEvt(ev);
    });
    el.addEventListener('pointerup', (ev) => { if (activePtr === ev.pointerId) resetStick(); });
    el.addEventListener('pointercancel', (ev) => { if (activePtr === ev.pointerId) resetStick(); });
    void maxR;
  }
  wireVirtualStick(vOverlay.querySelector('#vstick-left'), 'left');
  wireVirtualStick(vOverlay.querySelector('#vstick-right'), 'right');

  vOverlay.querySelectorAll('.vbtn').forEach((btn) => {
    const idx = Number(btn.dataset.vbtn);
    const setDown = (v, ev) => {
      ev?.stopPropagation();
      btn.classList.toggle('down', v);
      controller.setVirtualButton(idx, v);
    };
    btn.addEventListener('pointerdown', (ev) => { btn.setPointerCapture?.(ev.pointerId); setDown(true, ev); });
    btn.addEventListener('pointerup', (ev) => setDown(false, ev));
    btn.addEventListener('pointercancel', (ev) => setDown(false, ev));
  });

  // Sync Virtual Overlay visibility
  function syncVirtualOverlay() {
    const cfg = controller.getConfig();
    vOverlay.classList.toggle('on', Boolean(cfg.virtualTouchEnabled));
    const tBtn = panel.querySelector('#gp-toggle-touch');
    if (tBtn) {
      tBtn.classList.toggle('act', Boolean(cfg.virtualTouchEnabled));
      tBtn.textContent = cfg.virtualTouchEnabled ? '📱 Joystick Virtual: ON' : '📱 Joystick Virtual: OFF';
    }
  }

  // Sync Panel Inputs from Config
  function syncControlsFromConfig() {
    const cfg = controller.getConfig();
    panel.querySelector('#gp-profile-sel').value = cfg.profileOverride;
    panel.querySelector('#gp-merge-all').checked = cfg.mergeAllPads;
    panel.querySelector('#gp-nin-swap').checked = cfg.nintendoAutoSwap;
    panel.querySelector('#gp-inv-y').checked = cfg.invertY;
    panel.querySelector('#gp-vib-on').checked = cfg.vibrationEnabled;

    const bindSlider = (id, val, fmt = (v) => v.toFixed(2)) => {
      panel.querySelector(`#${id}`).value = val;
      panel.querySelector(`#${id}-v`).textContent = fmt(val);
    };
    bindSlider('gp-dz-l', cfg.deadzoneLeft);
    bindSlider('gp-dz-r', cfg.deadzoneRight);
    bindSlider('gp-sx', cfg.lookSensX, (v) => v.toFixed(1));
    bindSlider('gp-sy', cfg.lookSensY, (v) => v.toFixed(1));
    bindSlider('gp-curve', cfg.lookCurve);
    bindSlider('gp-vib', cfg.vibrationStrength, (v) => `${Math.round(v * 100)}%`);
    syncVirtualOverlay();
    renderBindingsTable();
  }

  function renderBindingsTable() {
    const listEl = panel.querySelector('#gp-bind-list');
    const listening = controller.isListeningRemap();
    const banner = panel.querySelector('#gp-remap-banner');
    if (listening) {
      banner.style.display = 'block';
      banner.textContent = `⏳ Pressione o botão desejado no controle para: ${ACTION_LABELS[listening] || listening} (ESC cancela)`;
    } else {
      banner.style.display = 'none';
    }
    listEl.innerHTML = Object.entries(ACTION_LABELS).map(([act, label]) => {
      const glyph = controller.getActionGlyph(act);
      const isWait = listening === act;
      return `
        <div class="gp-bind-item">
          <span style="color:#cbd5e1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${label}</span>
          <button class="gp-btn ${isWait ? 'warn' : ''}" data-remap="${act}" style="padding:2px 7px;font-size:10px;min-width:44px;">
            ${isWait ? '...' : glyph}
          </button>
        </div>
      `;
    }).join('');
    listEl.querySelectorAll('button[data-remap]').forEach((btn) => {
      btn.onclick = () => {
        controller.startRemap(btn.dataset.remap, (act, bIdx) => {
          showToast(`🔧 ${ACTION_LABELS[act]} remapeado para Botão ${bIdx}!`, '#4ade80');
          renderBindingsTable();
        });
        renderBindingsTable();
      };
    });
  }

  // Create 16-button diagnostic grid
  const btnGrid = panel.querySelector('#gp-btngrid');
  const btnCells = [];
  for (let i = 0; i < 16; i++) {
    const d = document.createElement('div');
    d.className = 'gp-btncell';
    d.textContent = `B${i}`;
    btnGrid.appendChild(d);
    btnCells.push(d);
  }

  function drawStickRadar(canvas, rawX, rawY, filtX, filtY, dz) {
    const g = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height, cx = W / 2, cy = H / 2, R = W * 0.42;
    g.clearRect(0, 0, W, H);
    // Outer ring
    g.strokeStyle = '#334155'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke();
    // Crosshair
    g.strokeStyle = '#1e293b'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    // Deadzone ring
    g.fillStyle = 'rgba(239, 68, 68, 0.14)'; g.strokeStyle = 'rgba(239, 68, 68, 0.55)';
    g.beginPath(); g.arc(cx, cy, R * dz, 0, Math.PI * 2); g.fill(); g.stroke();
    // Raw dot
    g.fillStyle = 'rgba(148, 163, 184, 0.65)';
    g.beginPath(); g.arc(cx + rawX * R, cy + rawY * R, 3.5, 0, Math.PI * 2); g.fill();
    // Filtered dot
    g.fillStyle = '#38bdf8';
    g.beginPath(); g.arc(cx + filtX * R, cy + filtY * R, 5.5, 0, Math.PI * 2); g.fill();
  }

  function refreshLiveDiagnostics() {
    if (!open) return;
    const cfg = controller.getConfig();
    const pads = controller.getConnectedPads();
    const padListEl = panel.querySelector('#gp-pad-list');
    if (pads.length === 0) {
      padListEl.innerHTML = `<div style="color:#94a3b8;">Nenhum controle físico detectado. Conecte <strong>Xbox, PlayStation, Switch ou Joystick</strong> (USB/Bluetooth) e pressione qualquer botão, ou ative o <strong>Joystick Virtual</strong> acima!</div>`;
    } else {
      padListEl.innerHTML = pads.map((p) => `
        <div style="display:flex;align-items:center;justify-content:space-between;background:#0f172a;border:1px solid ${p.profile.accent};border-radius:6px;padding:5px 8px;margin-bottom:4px;">
          <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70%;">
            <span class="gp-badge" style="background:${p.profile.accent};color:#050b12;">${p.profile.shortLabel}</span>
            <strong style="margin-left:5px;">#${p.index + 1}</strong> ${p.id.slice(0, 36)}
          </div>
          <span style="font-size:10px;color:#94a3b8;">${p.buttonsCount}B/${p.axesCount}A ${p.hasRumble ? '📳' : ''}</span>
        </div>
      `).join('');
    }

    const t = controller.getTelemetry();
    drawStickRadar(panel.querySelector('#gp-stick-l'), t.rawLx, t.rawLy, t.lx, t.ly, cfg.deadzoneLeft);
    drawStickRadar(panel.querySelector('#gp-stick-r'), t.rawRx, t.rawRy, t.rx, t.ry, cfg.deadzoneRight);
    panel.querySelector('#gp-ls-txt').textContent = `LS (${t.lx.toFixed(2)}, ${t.ly.toFixed(2)})`;
    panel.querySelector('#gp-rs-txt').textContent = `RS (${t.rx.toFixed(2)}, ${t.ry.toFixed(2)})`;
    panel.querySelector('#gp-lt-v').textContent = `${Math.round(t.lt * 100)}%`;
    panel.querySelector('#gp-rt-v').textContent = `${Math.round(t.rt * 100)}%`;
    panel.querySelector('#gp-lt-bar').style.width = `${Math.round(t.lt * 100)}%`;
    panel.querySelector('#gp-rt-bar').style.width = `${Math.round(t.rt * 100)}%`;

    const prof = controller.getActiveProfile();
    const slotOrder = ['south','east','west','north','lb','rb','lt','rt','select','start','l3','r3','dpadUp','dpadDown','dpadLeft','dpadRight'];
    for (let i = 0; i < 16; i++) {
      btnCells[i].textContent = prof.glyphs[slotOrder[i]] || `B${i}`;
      btnCells[i].classList.toggle('on', t.buttons[i] > 0.35);
    }
    rafId = requestAnimationFrame(refreshLiveDiagnostics);
  }

  // Event bindings on panel controls
  panel.querySelector('#gp-close').onclick = () => setOpen(false);
  panel.querySelector('#gp-toggle-touch').onclick = () => {
    const cur = controller.getConfig().virtualTouchEnabled;
    controller.updateConfig({ virtualTouchEnabled: !cur });
    syncVirtualOverlay();
    showToast(!cur ? '📱 Joystick Virtual ativado na tela!' : '📱 Joystick Virtual ocultado.', '#14b8a6');
  };
  panel.querySelector('#gp-profile-sel').onchange = (ev) => {
    controller.updateConfig({ profileOverride: ev.target.value });
    renderBindingsTable();
    opts.onProfileChange?.();
  };
  panel.querySelector('#gp-merge-all').onchange = (ev) => controller.updateConfig({ mergeAllPads: ev.target.checked });
  panel.querySelector('#gp-nin-swap').onchange = (ev) => controller.updateConfig({ nintendoAutoSwap: ev.target.checked });
  panel.querySelector('#gp-inv-y').onchange = (ev) => controller.updateConfig({ invertY: ev.target.checked });
  panel.querySelector('#gp-vib-on').onchange = (ev) => controller.updateConfig({ vibrationEnabled: ev.target.checked });
  panel.querySelector('#gp-rumble-test').onclick = () => {
    const ok = controller.rumble('test', 1.0);
    showToast(ok ? '📳 Vibração Dual-Rumble disparada!' : 'ℹ️ Nenhum controle físico com motor de vibração conectado.', ok ? '#4ade80' : '#f59e0b');
  };
  panel.querySelector('#gp-reset-binds').onclick = () => {
    controller.resetBindings();
    renderBindingsTable();
    showToast('↺ Mapeamento padrão restaurado!', '#7dd3fc');
  };

  const hookSlider = (id, key, fmt = (v) => v.toFixed(2)) => {
    const el = panel.querySelector(`#${id}`);
    el.oninput = () => {
      const val = Number(el.value);
      panel.querySelector(`#${id}-v`).textContent = fmt(val);
      controller.updateConfig({ [key]: val });
    };
  };
  hookSlider('gp-dz-l', 'deadzoneLeft');
  hookSlider('gp-dz-r', 'deadzoneRight');
  hookSlider('gp-sx', 'lookSensX', (v) => v.toFixed(1));
  hookSlider('gp-sy', 'lookSensY', (v) => v.toFixed(1));
  hookSlider('gp-curve', 'lookCurve');
  hookSlider('gp-vib', 'vibrationStrength', (v) => `${Math.round(v * 100)}%`);

  // Subscribe to hardware connect/disconnect & mode switch events
  controller.subscribe((evType, detail) => {
    if (evType === 'connected') {
      const p = detail.profile || CONTROLLER_PROFILES.generic;
      showToast(`🎮 Controle Conectado: ${p.label} (#${detail.index + 1})`, p.accent);
      if (open) renderBindingsTable();
      opts.onProfileChange?.();
    } else if (evType === 'disconnected') {
      showToast(`🔌 Controle #${detail.index + 1} desconectado.`, '#94a3b8');
      opts.onProfileChange?.();
    } else if (evType === 'mode') {
      opts.onProfileChange?.();
    }
  });

  // Auto-enable Virtual Touch stick on mobile/tablet touch-primary devices
  if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
    controller.updateConfig({ virtualTouchEnabled: true });
  }

  function setOpen(next) {
    open = Boolean(next);
    panel.classList.toggle('open', open);
    if (open) {
      if (document.pointerLockElement) document.exitPointerLock?.();
      syncControlsFromConfig();
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(refreshLiveDiagnostics);
    } else {
      cancelAnimationFrame(rafId);
      controller.cancelRemap();
    }
  }

  syncControlsFromConfig();

  return {
    toggle: () => setOpen(!open),
    open: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => open,
    showToast,
  };
}
