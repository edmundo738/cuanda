/**
 * engine/viewer/js/user_report_ui.js
 * Key [0] — USER REPORT PROBLEM modal for Cúanda Engine (CORS).
 *
 * Strictly freezes simulation (player, NPCs, physics, animations, Game Time, Simulation Time)
 * while keeping Real Session Time, UI, and CORS storage active!
 */

export function initUserReportUI(api) {
  // api: { clock, cors, captureScreenshot, buildSnapshot, onPauseChanged, onReportSaved }
  const overlay = document.createElement('div');
  overlay.id = 'cuanda-user-report';
  overlay.style.cssText = `
    position: fixed; inset: 0; background: rgba(6, 10, 16, 0.72);
    z-index: 60; display: none; align-items: center; justify-content: center;
    backdrop-filter: blur(4px); font-family: system-ui, -apple-system, sans-serif;
  `;

  overlay.innerHTML = `
    <div style="width:min(520px,92vw);background:#121923;border:1px solid #f3b35c;border-radius:12px;padding:18px 20px;color:#edf4fc;box-shadow:0 24px 60px rgba(0,0,0,0.75);">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
        <strong style="color:#f3b35c;font-size:15px;">📝 REPORTAR PROBLEMA [Tecla 0] — SIMULAÇÃO PAUSADA</strong>
        <button id="ur-close-x" style="background:#263344;color:#fff;border:1px solid #49607a;border-radius:5px;padding:3px 9px;cursor:pointer;">✕</button>
      </div>
      <div id="ur-meta" style="background:#0c121a;border:1px solid #263547;border-radius:7px;padding:8px 10px;font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#b8d0e8;line-height:1.55;margin-bottom:12px;"></div>
      <label style="display:block;font-size:12px;color:#d6e4f2;margin-bottom:4px;font-weight:600;">
        Descreve o que observaste (em linguagem simples):
      </label>
      <textarea id="ur-desc" rows="4" placeholder="Ex.: O NPC tentou contornar a caixa, mas atravessou a parede e ficou preso do outro lado." style="width:100%;box-sizing:border-box;background:#0b1017;color:#fff;border:1px solid #45607c;border-radius:7px;padding:9px;font-family:inherit;font-size:13px;resize:vertical;"></textarea>
      <div style="display:flex;align-items:center;gap:10px;margin-top:9px;font-size:12px;color:#b8cee3;">
        <label for="ur-offset">Aconteceu há quantos segundos? (0 = agora):</label>
        <input id="ur-offset" type="number" min="0" max="120" step="1" value="0" style="width:72px;background:#0b1017;color:#fff;border:1px solid #45607c;border-radius:5px;padding:4px 6px;font-family:ui-monospace,monospace;" />
      </div>
      <div id="ur-status" style="font-size:11.5px;color:#8ad8b4;margin-top:8px;min-height:16px;"></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button id="ur-cancel" style="background:#253242;color:#dbe7f3;border:1px solid #475e78;border-radius:6px;padding:7px 14px;cursor:pointer;font-weight:600;">Cancelar (Retomar)</button>
        <button id="ur-save" style="background:#e89b3c;color:#111720;border:none;border-radius:6px;padding:7px 16px;cursor:pointer;font-weight:800;">💾 Guardar Relato &amp; Retomar</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const metaEl = overlay.querySelector('#ur-meta');
  const descEl = overlay.querySelector('#ur-desc');
  const offEl = overlay.querySelector('#ur-offset');
  const statusEl = overlay.querySelector('#ur-status');
  const btnSave = overlay.querySelector('#ur-save');
  const btnCancel = overlay.querySelector('#ur-cancel');
  const btnX = overlay.querySelector('#ur-close-x');

  let open = false;
  let openedClock = null;
  let capturedShotB64 = null;
  let capturedSnapshot = null;
  let liveTimer = null;

  function renderMeta() {
    if (!openedClock) return;
    const liveReal = api.clock ? api.clock.realSessionSeconds : openedClock.real_session_seconds;
    metaEl.innerHTML =
      `<div><strong>Sessão:</strong> ${api.cors.sessionId}</div>` +
      `<div><strong>Dia / Hora do Jogo (Pausado):</strong> Dia ${openedClock.game_day} · ${openedClock.game_time} (${openedClock.day_phase})</div>` +
      `<div><strong>Tempo Simulação (Pausado):</strong> ${openedClock.timestamp_simulation.toFixed(3)} s · tick #${openedClock.simulation_tick} · frame #${openedClock.frame_id}</div>` +
      `<div><strong>Tempo Real da Sessão (Ativo):</strong> ${liveReal.toFixed(1)} s · ${openedClock.timestamp_real}</div>` +
      `<div><strong>Evidência capturada:</strong> ${capturedShotB64 ? 'Screenshot PNG pronto' : 'Sem screenshot'} + State Snapshot + Buffer Circular (${api.cors.ringEvents.length} eventos)</div>`;
  }

  function openPanel() {
    if (open) return;
    open = true;
    // 1. Pause simulation immediately (Game Time + Simulation Time stop; Real Session Time keeps running!)
    if (api.clock) api.clock.setPaused(true);
    if (api.onPauseChanged) api.onPauseChanged(true);
    if (document.pointerLockElement) document.exitPointerLock();

    // 2. Preserve exact open timestamp, snapshot & screenshot before modal covers screen
    openedClock = api.clock ? api.clock.snapshot() : {
      game_day: 1, game_time: '00:00:00', day_phase: 'day',
      timestamp_simulation: 0, simulation_tick: 0, frame_id: 0,
      timestamp_real: new Date().toISOString(), real_session_seconds: 0,
    };
    capturedShotB64 = api.captureScreenshot ? api.captureScreenshot() : null;
    capturedSnapshot = api.buildSnapshot ? api.buildSnapshot() : null;

    // 3. Record USER_REPORT_OPENED immediately
    api.cors.recordEvent({
      event_type: 'USER_REPORT_OPENED',
      severity: 'info',
      entity_id: 'user',
      subsystem: 'user_report',
      position: capturedSnapshot && capturedSnapshot.player
        ? [capturedSnapshot.player.x, capturedSnapshot.player.y, capturedSnapshot.player.z]
        : null,
      event_data: {
        opened_game_time: openedClock.game_time,
        opened_sim_s: openedClock.timestamp_simulation,
        has_screenshot: Boolean(capturedShotB64),
      },
    });

    descEl.value = '';
    offEl.value = '0';
    statusEl.textContent = '';
    renderMeta();
    overlay.style.display = 'flex';
    setTimeout(() => descEl.focus(), 20);

    // Keep live display of Real Session Time ticking while simulation is paused
    liveTimer = setInterval(renderMeta, 250);
  }

  function closePanel(cancelled) {
    if (!open) return;
    open = false;
    if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    overlay.style.display = 'none';
    if (cancelled) {
      api.cors.recordEvent({
        event_type: 'USER_REPORT_CANCELLED',
        severity: 'info',
        entity_id: 'user',
        subsystem: 'user_report',
        event_data: { preserved_events: api.cors.totalEvents },
      });
    }
    if (api.clock) api.clock.setPaused(false);
    if (api.onPauseChanged) api.onPauseChanged(false);
  }

  btnCancel.addEventListener('click', () => closePanel(true));
  btnX.addEventListener('click', () => closePanel(true));

  btnSave.addEventListener('click', async () => {
    const text = descEl.value.trim();
    if (!text) {
      statusEl.style.color = '#ff8b8b';
      statusEl.textContent = 'Escreve uma breve descrição do problema antes de guardar.';
      descEl.focus();
      return;
    }
    btnSave.disabled = true;
    statusEl.style.color = '#8ad8b4';
    statusEl.textContent = 'A guardar relato e evidências no disco do workspace...';
    const res = await api.cors.submitUserReport({
      openedClock,
      description: text,
      offsetSeconds: Number(offEl.value) || 0,
      screenshotB64: capturedShotB64,
      snapshot: capturedSnapshot,
    });
    btnSave.disabled = false;
    if (api.onReportSaved) api.onReportSaved(res);
    closePanel(false);
  });

  // Escape cancels modal cleanly
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.code === 'Escape') closePanel(true);
  });

  return {
    open: openPanel,
    close: () => closePanel(true),
    isOpen: () => open,
  };
}
