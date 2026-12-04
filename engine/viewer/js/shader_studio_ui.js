/**
 * engine/viewer/js/shader_studio_ui.js
 * Cúanda Engine — Live Anime-Realistic Shader Configuration Studio ([F3])
 *
 * Lets the player / artist tune exposure, sun intensity, ambient shadows, vibrance,
 * contrast, cel-shading strength, anime ink outlines, rim light, terminator warmth,
 * atmospheric fog, sky brightness, and PSX dither in real time (60 FPS), switch
 * between 5 curated presets, persist preferences locally, and copy a compact JSON
 * preset directly to share back and set as the permanent engine default!
 */

export const DEFAULT_SHADER_CONFIG = Object.freeze({
  exposure: 0.90,
  sunIntensity: 0.84,
  ambientIntensity: 0.46,
  vibrance: 0.12,
  contrast: 1.06,
  celStrength: 0.58,
  outlineStrength: 0.72,
  rimStrength: 0.34,
  warmth: 0.42,
  fogStrength: 0.44,
  skyBrightness: 0.86,
  psxDither: false,
});

export const SHADER_PRESETS = {
  anime_balanced: {
    label: '✨ Anime Realista (Padrão)',
    cfg: { ...DEFAULT_SHADER_CONFIG },
  },
  ghibli_soft: {
    label: '🌿 Ghibli Suave',
    cfg: {
      exposure: 0.88, sunIntensity: 0.78, ambientIntensity: 0.52,
      vibrance: 0.08, contrast: 1.02, celStrength: 0.48,
      outlineStrength: 0.60, rimStrength: 0.28, warmth: 0.48,
      fogStrength: 0.52, skyBrightness: 0.84, psxDither: false,
    },
  },
  genshin_vivid: {
    label: '⚔️ Genshin Vibrante',
    cfg: {
      exposure: 0.94, sunIntensity: 0.90, ambientIntensity: 0.48,
      vibrance: 0.22, contrast: 1.10, celStrength: 0.76,
      outlineStrength: 0.88, rimStrength: 0.46, warmth: 0.55,
      fogStrength: 0.38, skyBrightness: 0.90, psxDither: false,
    },
  },
  shinkai_cinema: {
    label: '🌅 Cinema Shinkai',
    cfg: {
      exposure: 0.86, sunIntensity: 0.96, ambientIntensity: 0.38,
      vibrance: 0.18, contrast: 1.16, celStrength: 0.52,
      outlineStrength: 0.65, rimStrength: 0.54, warmth: 0.68,
      fogStrength: 0.58, skyBrightness: 0.88, psxDither: false,
    },
  },
  pbr_calm: {
    label: '🎬 PBR Realista Calmo',
    cfg: {
      exposure: 0.86, sunIntensity: 0.82, ambientIntensity: 0.44,
      vibrance: 0.02, contrast: 1.04, celStrength: 0.15,
      outlineStrength: 0.18, rimStrength: 0.18, warmth: 0.18,
      fogStrength: 0.36, skyBrightness: 0.82, psxDither: false,
    },
  },
};

const STORAGE_KEY = 'cuanda_anime_shader_cfg_v1';

export function loadSavedShaderConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SHADER_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SHADER_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_SHADER_CONFIG };
  }
}

const SLIDER_SPECS = [
  { key: 'exposure',         label: 'Exposição Global (Brilho)', min: 0.40, max: 1.50, step: 0.02 },
  { key: 'sunIntensity',     label: 'Intensidade do Sol',        min: 0.30, max: 1.50, step: 0.02 },
  { key: 'ambientIntensity', label: 'Luz Ambiente / Sombras',    min: 0.15, max: 1.10, step: 0.02 },
  { key: 'skyBrightness',    label: 'Brilho do Céu',             min: 0.45, max: 1.35, step: 0.02 },
  { key: 'vibrance',         label: 'Saturação / Vibrance',      min: -0.40, max: 0.60, step: 0.02 },
  { key: 'contrast',         label: 'Contraste',                 min: 0.75, max: 1.40, step: 0.02 },
  { key: 'celStrength',      label: 'Estilo Cel Anime',          min: 0.00, max: 1.00, step: 0.02 },
  { key: 'outlineStrength',  label: 'Traço / Contorno Desenhado',min: 0.00, max: 1.50, step: 0.02 },
  { key: 'rimStrength',      label: 'Contraluz (Rim Light)',     min: 0.00, max: 1.20, step: 0.02 },
  { key: 'warmth',           label: 'Calor do Terminador',       min: 0.00, max: 1.00, step: 0.02 },
  { key: 'fogStrength',      label: 'Névoa Atmosférica',         min: 0.00, max: 1.00, step: 0.02 },
];

export function initShaderStudioUI({ config, onChange }) {
  const panel = document.createElement('div');
  panel.id = 'shader-studio-panel';
  panel.style.cssText = [
    'position:fixed', 'top:62px', 'right:16px', 'width:336px', 'max-height:calc(100vh - 135px)',
    'overflow-y:auto', 'z-index:45', 'display:none', 'padding:14px 16px',
    'background:rgba(12,18,28,0.92)', 'border:1px solid rgba(125,211,252,0.45)',
    'border-radius:12px', 'box-shadow:0 14px 40px rgba(0,0,0,0.55)',
    'color:#e6f1fb', 'font-family:system-ui,-apple-system,Segoe UI,sans-serif', 'font-size:12px',
    'backdrop-filter:blur(8px)',
  ].join(';');

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;border-bottom:1px solid rgba(255,255,255,0.12);padding-bottom:8px;';
  header.innerHTML = `<strong style="font-size:13px;color:#7dd3fc;">🎨 Estúdio de Shader Anime [F3]</strong>`;
  const closeBtn = document.createElement('button');
  closeBtn.textContent = '✕';
  closeBtn.style.cssText = 'background:#1e293b;color:#cbd5e1;border:1px solid #475569;border-radius:6px;padding:2px 8px;cursor:pointer;';
  header.appendChild(closeBtn);
  panel.appendChild(header);

  // Preset buttons row
  const presetWrap = document.createElement('div');
  presetWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px;';
  for (const [key, preset] of Object.entries(SHADER_PRESETS)) {
    const b = document.createElement('button');
    b.textContent = preset.label;
    b.dataset.preset = key;
    b.style.cssText = 'background:#172536;color:#dbeafe;border:1px solid rgba(96,165,250,0.35);border-radius:6px;padding:4px 7px;font-size:11px;cursor:pointer;';
    b.addEventListener('click', () => {
      Object.assign(config, preset.cfg);
      syncUI();
      if (onChange) onChange(config);
    });
    presetWrap.appendChild(b);
  }
  panel.appendChild(presetWrap);

  // Sliders container
  const controls = new Map();
  for (const spec of SLIDER_SPECS) {
    const row = document.createElement('div');
    row.style.cssText = 'margin-bottom:7px;';
    const top = document.createElement('div');
    top.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:2px;';
    const lbl = document.createElement('span');
    lbl.textContent = spec.label;
    lbl.style.color = '#cbd5e1';
    const valEl = document.createElement('span');
    valEl.style.cssText = 'font-family:monospace;color:#7dd3fc;font-weight:700;';
    top.appendChild(lbl);
    top.appendChild(valEl);

    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = String(spec.min);
    inp.max = String(spec.max);
    inp.step = String(spec.step);
    inp.style.cssText = 'width:100%;accent-color:#38bdf8;cursor:pointer;margin:0;';
    inp.addEventListener('input', () => {
      config[spec.key] = parseFloat(inp.value);
      valEl.textContent = config[spec.key].toFixed(2);
      if (onChange) onChange(config);
    });
    row.appendChild(top);
    row.appendChild(inp);
    panel.appendChild(row);
    controls.set(spec.key, { inp, valEl });
  }

  // PSX Dither toggle
  const ditherRow = document.createElement('label');
  ditherRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin:8px 0 10px;cursor:pointer;color:#cbd5e1;';
  const ditherChk = document.createElement('input');
  ditherChk.type = 'checkbox';
  ditherChk.addEventListener('change', () => {
    config.psxDither = ditherChk.checked;
    if (onChange) onChange(config);
  });
  ditherRow.appendChild(ditherChk);
  ditherRow.appendChild(document.createTextNode('Ativar PSX Retro Dither (5-bit Bayer)'));
  panel.appendChild(ditherRow);

  // Action buttons: Copy JSON for Chat, Save Local, Reset Default
  const actions = document.createElement('div');
  actions.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px;';

  const copyBtn = document.createElement('button');
  copyBtn.textContent = '📋 Copiar Config';
  copyBtn.style.cssText = 'grid-column:1 / span 2;background:#0284c7;color:#fff;border:none;border-radius:7px;padding:7px 10px;font-weight:700;cursor:pointer;';

  const saveBtn = document.createElement('button');
  saveBtn.textContent = '💾 Salvar Local';
  saveBtn.style.cssText = 'background:#166534;color:#dcfce7;border:1px solid #22c55e;border-radius:7px;padding:6px 8px;font-weight:600;cursor:pointer;';

  const resetBtn = document.createElement('button');
  resetBtn.textContent = '↺ Padrão';
  resetBtn.style.cssText = 'background:#334155;color:#f1f5f9;border:1px solid #64748b;border-radius:7px;padding:6px 8px;font-weight:600;cursor:pointer;';

  actions.appendChild(copyBtn);
  actions.appendChild(saveBtn);
  actions.appendChild(resetBtn);
  panel.appendChild(actions);

  const exportBox = document.createElement('textarea');
  exportBox.readOnly = true;
  exportBox.rows = 3;
  exportBox.style.cssText = 'width:100%;box-sizing:border-box;background:#080d16;color:#86efac;border:1px solid #334155;border-radius:6px;padding:6px;font-family:monospace;font-size:10px;resize:none;';
  panel.appendChild(exportBox);

  const statusNote = document.createElement('div');
  statusNote.style.cssText = 'margin-top:4px;font-size:11px;color:#94a3b8;min-height:15px;';
  statusNote.textContent = 'Ajuste em tempo real e clique em Copiar Config para me enviar o teu padrão ideal!';
  panel.appendChild(statusNote);

  function formatConfigJson() {
    const clean = {};
    for (const s of SLIDER_SPECS) clean[s.key] = Number(config[s.key].toFixed(2));
    clean.psxDither = Boolean(config.psxDither);
    return JSON.stringify(clean);
  }

  function syncUI() {
    for (const spec of SLIDER_SPECS) {
      const c = controls.get(spec.key);
      if (c) {
        c.inp.value = String(config[spec.key]);
        c.valEl.textContent = Number(config[spec.key]).toFixed(2);
      }
    }
    ditherChk.checked = Boolean(config.psxDither);
    exportBox.value = formatConfigJson();
  }

  copyBtn.addEventListener('click', async () => {
    const txt = formatConfigJson();
    exportBox.value = txt;
    exportBox.select();
    try {
      await navigator.clipboard.writeText(txt);
      statusNote.style.color = '#86efac';
      statusNote.textContent = '✓ Config copiada! Cola aqui no chat para eu fixar como padrão do motor.';
    } catch {
      statusNote.style.color = '#fde047';
      statusNote.textContent = 'Texto selecionado abaixo — pressione Ctrl+C para copiar e enviar no chat!';
    }
  });

  saveBtn.addEventListener('click', () => {
    try {
      localStorage.setItem(STORAGE_KEY, formatConfigJson());
      statusNote.style.color = '#86efac';
      statusNote.textContent = '✓ Salvo localmente no teu navegador!';
    } catch {
      statusNote.style.color = '#fca5a5';
      statusNote.textContent = 'Não foi possível salvar no localStorage.';
    }
  });

  resetBtn.addEventListener('click', () => {
    Object.assign(config, DEFAULT_SHADER_CONFIG);
    syncUI();
    if (onChange) onChange(config);
    statusNote.style.color = '#cbd5e1';
    statusNote.textContent = 'Padrão Anime Realista equilibrado restaurado.';
  });

  let isOpen = false;
  function setOpen(open) {
    isOpen = Boolean(open);
    panel.style.display = isOpen ? 'block' : 'none';
    if (isOpen) {
      syncUI();
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }
  closeBtn.addEventListener('click', () => setOpen(false));
  document.body.appendChild(panel);
  syncUI();

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!isOpen),
    isOpen: () => isOpen,
    syncUI,
  };
}
