/**
 * engine/viewer/js/perf_profiler_ui.js
 * Cúanda Engine — Live [F5] Performance Telemetry & Adaptive Performance Architecture (APA) Panel
 */

export function initPerfProfilerUI({ apa, spatialGrid, getBatchStats }) {
  let visible = false;

  const panel = document.createElement('div');
  panel.id = 'perf-apa-panel';
  panel.style.cssText = `
    position: fixed; left: 12px; bottom: 58px; width: 345px;
    background: rgba(12, 17, 24, 0.92);
    border: 1px solid rgba(110, 224, 178, 0.50);
    border-radius: 10px; padding: 12px 14px;
    color: #e6f2ec; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 11px; line-height: 1.5; z-index: 40;
    backdrop-filter: blur(8px); display: none;
    box-shadow: 0 10px 28px rgba(0,0,0,0.55);
  `;

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;border-bottom:1px solid rgba(110,224,178,0.22);padding-bottom:6px;">
      <span style="color:#7ae9b1;font-weight:700;font-size:12px;">⚡ APA Performance Profiler [F5]</span>
      <button id="apa-close-btn" style="background:#233240;color:#d6e4ee;border:1px solid #486178;border-radius:4px;padding:1px 7px;cursor:pointer;font-size:11px;">✕</button>
    </div>
    <div style="display:flex;gap:4px;margin-bottom:8px;">
      <button class="apa-mode-btn" data-mode="AUTO" style="flex:1;padding:4px 0;border-radius:4px;border:1px solid #53708a;background:#1f3042;color:#e8f4ff;cursor:pointer;font-size:10px;font-weight:700;">AUTO</button>
      <button class="apa-mode-btn" data-mode="ULTRA" style="flex:1;padding:4px 0;border-radius:4px;border:1px solid #53708a;background:#1f3042;color:#e8f4ff;cursor:pointer;font-size:10px;font-weight:700;">ULTRA</button>
      <button class="apa-mode-btn" data-mode="BALANCED" style="flex:1;padding:4px 0;border-radius:4px;border:1px solid #53708a;background:#1f3042;color:#e8f4ff;cursor:pointer;font-size:10px;font-weight:700;">BAL</button>
      <button class="apa-mode-btn" data-mode="PERFORMANCE" style="flex:1;padding:4px 0;border-radius:4px;border:1px solid #53708a;background:#1f3042;color:#e8f4ff;cursor:pointer;font-size:10px;font-weight:700;">PERF</button>
    </div>
    <div id="apa-metrics" style="white-space:pre-line;color:#cfe2ed;"></div>
  `;
  document.body.appendChild(panel);

  const metricsEl = panel.querySelector('#apa-metrics');
  const buttons = Array.from(panel.querySelectorAll('.apa-mode-btn'));

  function syncButtons() {
    const active = apa.autoMode ? 'AUTO' : apa.tierName;
    for (const b of buttons) {
      const on = b.dataset.mode === active;
      b.style.background = on ? '#28664e' : '#1f3042';
      b.style.borderColor = on ? '#7ae9b1' : '#53708a';
      b.style.color = on ? '#ffffff' : '#c6d8e6';
    }
  }

  for (const b of buttons) {
    b.addEventListener('click', () => {
      apa.setMode(b.dataset.mode);
      syncButtons();
      refresh();
    });
  }
  panel.querySelector('#apa-close-btn').addEventListener('click', () => toggle(false));

  function refresh() {
    if (!visible) return;
    const s = apa.frameStats;
    const p = apa.profile;
    const sp = spatialGrid ? spatialGrid.stats : null;
    const bs = getBatchStats ? getBatchStats() : null;
    const totalDraws = s.drawCallsMain + s.drawCallsShadow;
    const totalEnt = s.entitiesDrawn + s.entitiesCulled;
    const cullPct = totalEnt > 0 ? Math.round((s.entitiesCulled / totalEnt) * 100) : 0;
    const avgCand = (sp && sp.queries > 0) ? (sp.totalCandidatesReturned / sp.queries).toFixed(1) : '0.0';
    const pcfLabel = p.shadowQuality === 2 ? '9-tap' : (p.shadowQuality === 1 ? '5-tap' : '1-tap');

    syncButtons();
    metricsEl.textContent =
      `Perfil Ativo : ${apa.autoMode ? 'AUTO → ' : ''}${p.name} (DPR≤${p.maxDpr}, Scale ${Math.round(p.renderScale * 100)}%)\n` +
      `FPS / Frame  : ${s.fps} FPS | P50 ${s.p50Ms.toFixed(1)}ms | P95 ${s.p95Ms.toFixed(1)}ms | P99 ${s.p99Ms.toFixed(1)}ms\n` +
      `CPU Frame    : ${s.cpuMs.toFixed(2)} ms | Sombras: PCF ${pcfLabel} (stride ${p.shadowUpdateStride})\n` +
      `Draw Calls   : ${totalDraws} total (Main ${s.drawCallsMain} · Shadow ${s.drawCallsShadow} · Inst ${s.drawCallsInstanced})\n` +
      `GPU Instanc. : ${s.instancesDrawn} caixas em ${s.drawCallsInstanced} batches (${bs ? bs.batchCount : 0} mats)\n` +
      `Frustum Cull : ${s.entitiesCulled} ocultos (${cullPct}%) | Skinned Draws: ${s.skinnedDraws}\n` +
      `Spatial Hash : ${sp ? sp.cellCount : 0} células · ${sp ? sp.staticCount : 0} estáticos · ~${avgCand} cand/query`;
  }

  function toggle(force) {
    visible = (typeof force === 'boolean') ? force : !visible;
    panel.style.display = visible ? 'block' : 'none';
    if (visible) refresh();
  }

  return { toggle, refresh, isVisible: () => visible };
}
