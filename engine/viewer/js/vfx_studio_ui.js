/**
 * engine/viewer/js/vfx_studio_ui.js
 * Cúanda Engine — Live [F6] CuandaVFX Pro Studio UI (AetherFX / Fire Pro inspired!)
 * Lets the developer & player trigger any of the 8 AAA 3D Volumetric/GPU VFX presets
 * live in front of Ana, tweak Scale / HDR Intensity / Curl Turbulence / Time Scale,
 * and inspect live GPU particle & volumetric counts.
 */
import { VFX_PRESETS } from '/js/vfx_engine.js?v=7.7';

export function initVfxStudioUI({ vfx, onSpawnPreset, onClearPersistent }) {
  if (typeof document === 'undefined') {
    return { toggle: () => {}, setVisible: () => {}, updateStats: () => {} };
  }

  let visible = false;

  const panel = document.createElement('div');
  panel.id = 'vfx-studio-panel';
  panel.style.cssText = [
    'position:fixed;right:14px;top:52px;width:310px;max-height:calc(100vh - 80px);overflow-y:auto;',
    'background:rgba(10,13,20,0.94);border:1px solid rgba(255,150,55,0.42);border-radius:12px;',
    'padding:14px 15px;color:#edf2f7;font-family:system-ui,-apple-system,sans-serif;font-size:12px;',
    'box-shadow:0 16px 44px rgba(0,0,0,0.72);backdrop-filter:blur(10px);z-index:9990;display:none;',
  ].join('');

  panel.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;">
      <div>
        <div style="font-size:10px;letter-spacing:2px;color:#fb923c;font-weight:800;">CUANDAVFX PRO · WEBGL2</div>
        <div style="font-size:15px;font-weight:800;color:#fff;">⚡ VFX 3D Studio <span style="opacity:.5;font-size:11px;">[F6]</span></div>
      </div>
      <button id="vfx-close" style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.16);color:#fff;border-radius:6px;padding:4px 9px;cursor:pointer;font-weight:700;">✕</button>
    </div>
    <div id="vfx-stats" style="font-size:11px;color:#93c5fd;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:7px;padding:6px 8px;margin-bottom:10px;font-variant-numeric:tabular-nums;">
      Vol: 0 · Partículas GPU: 0 · Raios: 0 · Luzes: 0
    </div>
    <div style="font-size:10px;letter-spacing:1.4px;color:#cbd5e1;font-weight:700;margin-bottom:6px;">INVOCAR EFEITO 3D À FRENTE DA ANA</div>
    <div id="vfx-preset-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:12px;"></div>
    <div style="font-size:10px;letter-spacing:1.4px;color:#cbd5e1;font-weight:700;margin-bottom:6px;">PARÂMETROS VOLUMÉTRICOS & GPU</div>
    <div style="display:flex;flex-direction:column;gap:7px;margin-bottom:10px;">
      <label style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span>Escala <b id="vfx-val-scale">1.00×</b></span>
        <input id="vfx-sl-scale" type="range" min="0.4" max="2.4" step="0.05" value="1.0" style="width:140px;accent-color:#fb923c;" />
      </label>
      <label style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span>Intensidade <b id="vfx-val-inten">1.15</b></span>
        <input id="vfx-sl-inten" type="range" min="0.4" max="2.5" step="0.05" value="1.15" style="width:140px;accent-color:#fb923c;" />
      </label>
      <label style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span>Turbulência <b id="vfx-val-turb">1.00</b></span>
        <input id="vfx-sl-turb" type="range" min="0.3" max="2.2" step="0.05" value="1.0" style="width:140px;accent-color:#fb923c;" />
      </label>
      <label style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span>Velocidade <b id="vfx-val-spd">1.00×</b></span>
        <input id="vfx-sl-spd" type="range" min="0.15" max="2.0" step="0.05" value="1.0" style="width:140px;accent-color:#fb923c;" />
      </label>
    </div>
    <div style="display:flex;gap:6px;">
      <button id="vfx-clear" style="flex:1;background:rgba(239,68,68,0.20);border:1px solid rgba(239,68,68,0.45);color:#fecaca;border-radius:7px;padding:7px;font-weight:700;cursor:pointer;font-size:11px;">🧹 Limpar VFX</button>
      <button id="vfx-combo" style="flex:1;background:linear-gradient(135deg,rgba(249,115,22,0.35),rgba(139,92,246,0.35));border:1px solid rgba(251,146,60,0.55);color:#fff;border-radius:7px;padding:7px;font-weight:700;cursor:pointer;font-size:11px;">✨ Showcase Combo</button>
    </div>
    <div style="margin-top:8px;font-size:10px;opacity:.6;line-height:1.4;">
      Baseado em arquitecturas MIT: <b>threejs-fire-pro</b> (Raymarching 3D Blackbody), <b>AetherFX</b> (Raios/Magia), <b>GODOT-VFX-LIBRARY</b> & <b>Babylon Quarks</b>.
    </div>
  `;
  document.body.appendChild(panel);

  const grid = panel.querySelector('#vfx-preset-grid');
  for (const preset of VFX_PRESETS) {
    const btn = document.createElement('button');
    btn.title = preset.desc;
    btn.textContent = preset.label;
    btn.style.cssText = [
      'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.14);color:#f8fafc;',
      'border-radius:8px;padding:8px 6px;font-size:11px;font-weight:700;cursor:pointer;text-align:left;',
      'transition:transform .1s,background .15s;',
    ].join('');
    btn.onmouseenter = () => { btn.style.background = 'rgba(251,146,60,0.22)'; btn.style.borderColor = 'rgba(251,146,60,0.6)'; };
    btn.onmouseleave = () => { btn.style.background = 'rgba(255,255,255,0.06)'; btn.style.borderColor = 'rgba(255,255,255,0.14)'; };
    btn.onclick = () => { if (onSpawnPreset) onSpawnPreset(preset.id); };
    grid.appendChild(btn);
  }

  const bindSlider = (id, valId, key, suffix = '') => {
    const sl = panel.querySelector(id);
    const vl = panel.querySelector(valId);
    sl.addEventListener('input', () => {
      const val = parseFloat(sl.value);
      vfx.config[key] = val;
      vl.textContent = val.toFixed(2) + suffix;
    });
  };
  bindSlider('#vfx-sl-scale', '#vfx-val-scale', 'globalScale', '×');
  bindSlider('#vfx-sl-inten', '#vfx-val-inten', 'globalIntensity', '');
  bindSlider('#vfx-sl-turb',  '#vfx-val-turb',  'turbulence', '');
  bindSlider('#vfx-sl-spd',   '#vfx-val-spd',   'timeScale', '×');

  panel.querySelector('#vfx-close').onclick = () => setVisible(false);
  panel.querySelector('#vfx-clear').onclick = () => { if (onClearPersistent) onClearPersistent(); };
  panel.querySelector('#vfx-combo').onclick = () => {
    if (!onSpawnPreset) return;
    onSpawnPreset('explosion');
    setTimeout(() => onSpawnPreset('lightning'), 240);
    setTimeout(() => onSpawnPreset('force_field'), 480);
  };

  function setVisible(v) {
    visible = Boolean(v);
    panel.style.display = visible ? 'block' : 'none';
  }
  function toggle() { setVisible(!visible); }
  function updateStats() {
    if (!visible) return;
    const st = vfx.getStats();
    const el = panel.querySelector('#vfx-stats');
    if (el) el.textContent = `Vol 3D: ${st.volumes} · Partículas GPU: ${st.particles} · Raios: ${st.bolts} · Luzes HDR: ${st.lights}`;
  }

  return { toggle, setVisible, isVisible: () => visible, updateStats };
}
