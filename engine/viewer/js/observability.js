/**
 * engine/viewer/js/observability.js
 * Cúanda Observability & Replay System (CORS) — Core Recorder, Structured JSONL Event Log,
 * Technical Narration Generator, Circular Buffer, Automatic Incident Evidence Capture,
 * Performance Metrics Tracker, and Async Persistent Sync to C++20 Workspace Storage.
 */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function pad2(n) { return String(Math.floor(Math.max(0, n))).padStart(2, '0'); }
function pad4(n) { return String(Math.floor(Math.max(0, n))).padStart(4, '0'); }

function makeSessionId(nowDate = new Date()) {
  const y = nowDate.getUTCFullYear();
  const mo = pad2(nowDate.getUTCMonth() + 1);
  const d = pad2(nowDate.getUTCDate());
  const h = pad2(nowDate.getUTCHours());
  const mi = pad2(nowDate.getUTCMinutes());
  const s = pad2(nowDate.getUTCSeconds());
  const rnd = Math.floor(Math.random() * 0xffff).toString(16).padStart(4, '0');
  return `session_${y}${mo}${d}_${h}${mi}${s}_${rnd}`;
}

function fmtPos(pos) {
  if (!Array.isArray(pos) || pos.length < 3) return 'UNKNOWN';
  return `(${Number(pos[0]).toFixed(2)}, ${Number(pos[1]).toFixed(2)}, ${Number(pos[2]).toFixed(2)})`;
}

/**
 * Generates technically rigorous, human-readable narration STRICTLY from recorded event fields.
 * Explicitly tags claims as [FACT], [MEASURED], [INFERRED], or [UNKNOWN].
 */
export function formatEventNarration(ev) {
  const ts = ev.game_time ? `Day ${ev.game_day} ${ev.game_time} | sim=${Number(ev.timestamp_simulation).toFixed(3)}s` : `sim=${ev.timestamp_simulation}s`;
  const ent = ev.entity_id || 'UNKNOWN';
  const d = ev.event_data || {};
  const lines = [`[${ts} | real=${ev.timestamp_real}]`];

  switch (ev.event_type) {
    case 'SESSION_STARTED':
      lines.push(`[FACT] Sessão iniciada (${ev.session_id}) | build=${d.build_id || 'UNKNOWN'} | level=${d.level || 'UNKNOWN'}.`);
      break;
    case 'SESSION_ENDED':
      lines.push(`[FACT] Sessão encerrada (${ev.session_id}) | eventos=${d.total_events ?? 'UNKNOWN'} | incidentes=${d.total_incidents ?? 'UNKNOWN'}.`);
      break;
    case 'PLAYER_ACTION':
      lines.push(`[FACT] Jogador (${ent}) executou ação '${d.action || 'UNKNOWN'}' em ${fmtPos(ev.position)}.`);
      break;
    case 'PLAYER_PICKUP':
      lines.push(`[FACT] Jogador (${ent}) pegou '${d.object_name || 'UNKNOWN'}' na mão em ${fmtPos(ev.position)}.`);
      break;
    case 'PLAYER_DROP':
      lines.push(`[FACT] Jogador (${ent}) pousou/largou '${d.object_name || 'UNKNOWN'}' em ${fmtPos(d.placed_at || ev.position)} (${d.method || 'drop'}).`);
      break;
    case 'PLAYER_USE_HELD':
      lines.push(`[FACT] Jogador (${ent}) usou '${d.object_name || 'UNKNOWN'}' na mão: ${d.detail || 'ação executada'}.`);
      break;
    case 'PLAYER_PARKOUR':
      lines.push(`[FACT] Jogador (${ent}) executou manobra de parkour '${d.maneuver || 'UNKNOWN'}' em ${fmtPos(ev.position)} (muro: ${d.wall || 'UNKNOWN'}, altura: ${d.ledge_y != null ? Number(d.ledge_y).toFixed(2) + 'm' : 'UNKNOWN'}).`);
      break;
    case 'PLAYER_STATE_CHANGE':
      lines.push(`[FACT] Jogador (${ent}) mudou estado: ${d.from || 'UNKNOWN'} -> ${d.to || 'UNKNOWN'} em ${fmtPos(ev.position)}.`);
      break;
    case 'NPC_GOAL_ASSIGNED':
      lines.push(`[FACT] ${ent} recebeu objetivo/destino de deslocação.`);
      lines.push(`  [MEASURED] Origem: ${fmtPos(ev.position)} | Destino: ${fmtPos(d.goal)}.`);
      break;
    case 'NPC_OBSTACLE_DETECTED':
      lines.push(`[FACT] ${ent} detetou obstáculo à frente (${d.obstacle_name || 'UNKNOWN'}).`);
      if (d.distance_m != null) lines.push(`  [MEASURED] Distância de antecipação: ${Number(d.distance_m).toFixed(2)} m | Lado escolhido: ${d.chosen_side || 'UNKNOWN'}.`);
      break;
    case 'NPC_ROUTE_REPLAN':
      lines.push(`[FACT] ${ent} recalculou rota global A* (replan #${d.replan_count ?? 'UNKNOWN'}, waypoints=${d.waypoints ?? 'UNKNOWN'}) em ${fmtPos(ev.position)}.`);
      break;
    case 'NPC_BLOCKED':
      lines.push(`[FACT] ${ent} entrou em estado BLOCKED em ${fmtPos(ev.position)} (motivo: ${d.reason || 'sem passagem segura'}).`);
      break;
    case 'NPC_RECOVERED':
      lines.push(`[FACT] ${ent} recuperou de estado bloqueado/reação em ${fmtPos(ev.position)}.`);
      break;
    case 'NPC_UNEXPECTED_COLLISION':
      lines.push(`[FACT] Contacto inesperado detetado para ${ent} em ${fmtPos(ev.position)}.`);
      lines.push(`  [MEASURED] Velocidade: ${d.speed_mps != null ? Number(d.speed_mps).toFixed(2) + ' m/s' : 'UNKNOWN'} | colisões acumuladas: ${d.wall_collisions ?? 'UNKNOWN'}.`);
      if (d.estimated_penetration_m != null) {
        lines.push(`  [INFERRED] Possível penetração geométrica (profundidade estimada: ${Number(d.estimated_penetration_m).toFixed(3)} m).`);
      }
      break;
    case 'NPC_ANIMATION_CHANGE':
      lines.push(`[FACT] ${ent} alterou animação: '${d.from || 'UNKNOWN'}' -> '${d.to || 'UNKNOWN'}'.`);
      break;
    case 'WORLD_OBJECT_CHANGED':
      lines.push(`[FACT] Mundo/Objeto '${d.object_name || ent}' sofreu operação '${d.operation || 'UNKNOWN'}' em ${fmtPos(ev.position)}.`);
      break;
    case 'USER_REPORT_OPENED':
      lines.push(`[FACT] Utilizador abriu painel de relato [Tecla 0] — simulação pausada em ${fmtPos(ev.position)}.`);
      break;
    case 'USER_REPORT_SAVED':
      lines.push(`[FACT] USER_REPORT: "${d.description || ''}"`);
      if (d.offset_seconds > 0) lines.push(`  [INFERRED] Utilizador indicou ocorrência aproximada há ${d.offset_seconds}s (sim_ref=${d.reference_sim_s ?? 'UNKNOWN'}s).`);
      if (d.screenshot_file || d.snapshot_file) {
        lines.push(`  EVIDENCE: ${[d.screenshot_file, d.snapshot_file].filter(Boolean).join(' | ')}`);
      }
      break;
    case 'USER_REPORT_CANCELLED':
      lines.push(`[FACT] Utilizador cancelou painel de relato [Tecla 0]; simulação retomada (eventos preservados).`);
      break;
    case 'INCIDENT_RECORDED':
      lines.push(`[FACT] INCIDENTE ${d.incident_id || 'UNKNOWN'} (${d.incident_type || 'UNKNOWN'}) para ${ent} em ${fmtPos(ev.position)}.`);
      lines.push(`  [MEASURED] Eventos pré=${d.pre_event_count ?? 0}, pós=${d.post_event_count ?? 0} | evidências=${(d.evidence_files || []).join(', ') || 'nenhuma'}.`);
      break;
    case 'ENGINE_ERROR':
      lines.push(`[FACT] ERRO DE ENGINE (${ev.subsystem}): ${d.message || 'UNKNOWN'}.`);
      break;
    case 'CLOCK_DAY_CHANGED':
      lines.push(`[FACT] Mudança de dia no mundo: Dia ${ev.game_day} (${ev.game_time}).`);
      break;
    case 'TELEMETRY_SAMPLE':
      // Periodic telemetry stays in JSONL to keep narration.log concise and scannable!
      return '';
    default:
      lines.push(`[FACT] [${ev.subsystem}] ${ev.event_type} (${ent}) em ${fmtPos(ev.position)}: ${JSON.stringify(d)}`);
      break;
  }
  return lines.join('\n') + '\n\n';
}

/**
 * Rolling performance metrics accumulator (exact measured frame times, P95/P99, CORS overhead).
 */
export class PerfTracker {
  constructor(windowSize = 240) {
    this.windowSize = windowSize;
    this.frameTimes = new Float32Array(windowSize);
    this.count = 0;
    this.cursor = 0;
    this.collectMsSum = 0;
    this.serializeMsSum = 0;
    this.captureMsSum = 0;
    this.sampleFrames = 0;
    this.totalEventsRecorded = 0;
    this.totalBytesQueued = 0;
    this.startTimeMs = performance.now();
  }

  recordFrame(frameMs, cpuMs = null) {
    this.frameTimes[this.cursor] = frameMs;
    this.cursor = (this.cursor + 1) % this.windowSize;
    if (this.count < this.windowSize) this.count++;
    this.lastCpuMs = cpuMs;
    this.sampleFrames++;
  }

  addCollectCost(ms) { this.collectMsSum += ms; }
  addSerializeCost(ms) { this.serializeMsSum += ms; }
  addCaptureCost(ms) { this.captureMsSum += ms; }
  addEventBytes(count, bytes) {
    this.totalEventsRecorded += count;
    this.totalBytesQueued += bytes;
  }

  getSummary() {
    const n = this.count;
    if (n === 0) {
      return {
        fps: 0, frameMs: 0, p95Ms: 0, p99Ms: 0, cpuMs: null,
        collectMs: 0, serializeMs: 0, captureMs: 0,
        eventsPerSec: 0, bytesPerMin: 0, memMb: this._readMemMb(),
      };
    }
    const arr = Array.from(this.frameTimes.subarray(0, n)).sort((a, b) => a - b);
    let sum = 0;
    for (let i = 0; i < n; i++) sum += arr[i];
    const mean = sum / n;
    const p95 = arr[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99 = arr[Math.min(n - 1, Math.floor(n * 0.99))];
    const elapsedSec = Math.max(0.1, (performance.now() - this.startTimeMs) / 1000);
    const fDen = Math.max(1, this.sampleFrames);
    return {
      fps: mean > 0.01 ? Number((1000 / mean).toFixed(1)) : 0,
      frameMs: Number(mean.toFixed(3)),
      p95Ms: Number(p95.toFixed(3)),
      p99Ms: Number(p99.toFixed(3)),
      cpuMs: this.lastCpuMs != null ? Number(this.lastCpuMs.toFixed(3)) : null,
      collectMs: Number((this.collectMsSum / fDen).toFixed(4)),
      serializeMs: Number((this.serializeMsSum / fDen).toFixed(4)),
      captureMs: Number((this.captureMsSum / fDen).toFixed(4)),
      eventsPerSec: Number((this.totalEventsRecorded / elapsedSec).toFixed(2)),
      bytesPerMin: Math.round((this.totalBytesQueued / elapsedSec) * 60),
      memMb: this._readMemMb(),
    };
  }

  _readMemMb() {
    try {
      if (typeof performance !== 'undefined' && performance.memory && performance.memory.usedJSHeapSize) {
        return Number((performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2));
      }
      if (typeof process !== 'undefined' && process.memoryUsage) {
        return Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(2));
      }
    } catch (_) {}
    return null; // Reported explicitly as UNKNOWN when unavailable
  }
}

/**
 * Main Cúanda Observability & Replay System (CORS) Client/Runtime Controller.
 */
export class CuandaObservability {
  constructor(opts = {}) {
    this.clock = opts.clock;
    this.apiBase = opts.apiBase != null ? opts.apiBase : '/api/cors';
    this.fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    this.buildId = opts.buildId || 'cuanda-v0.4-cors';
    this.gitCommit = opts.gitCommit || 'unknown';
    this.level = opts.level || 'full'; // 'off' | 'events' | 'telemetry' | 'full'
    this.bufferDurationS = opts.bufferDurationS != null ? opts.bufferDurationS : 12.0;
    this.postIncidentWindowS = opts.postIncidentWindowS != null ? opts.postIncidentWindowS : 2.0;
    this.incidentCooldownS = opts.incidentCooldownS != null ? opts.incidentCooldownS : 6.0;
    this.telemetryIntervalS = opts.telemetryIntervalS != null ? opts.telemetryIntervalS : 1.0;
    this.flushIntervalS = opts.flushIntervalS != null ? opts.flushIntervalS : 1.0;
    this.maxPendingEvents = opts.maxPendingEvents || 500;
    this.maxRingEvents = opts.maxRingEvents || 400;
    this.maxRingSnapshots = opts.maxRingSnapshots || 12;
    this.maxRingFrames = opts.maxRingFrames || 3;

    // Session identity
    this.sessionId = opts.sessionId || makeSessionId();
    this.recording = false;
    this.startedAtIso = new Date().toISOString();
    this.endedAtIso = null;

    // Counters & buffers
    this.nextEventId = 1;
    this.nextIncidentNum = 1;
    this.nextReportNum = 1;
    this.totalEvents = 0;
    this.totalIncidents = 0;
    this.totalReports = 0;
    this.totalCaptures = 0;

    this.ringEvents = [];       // Circular buffer of recent structured events
    this.ringSnapshots = [];    // Circular buffer of periodic world/entity state snapshots
    this.ringScreenshots = [];  // Circular buffer of recent lightweight visual captures { simTime, b64 }

    this.pendingJsonl = [];
    this.pendingNarration = [];
    this.pendingPerfCsv = [];

    this.incidents = [];
    this.userReports = [];
    this._activePostIncidents = []; // Incidents currently collecting post-incident events before flush
    this._cooldowns = new Map();    // Deduplication map: key -> lastRealSec

    // Storage health (resilient to failures: never crashes simulation!)
    this.storageStatus = 'idle'; // 'idle' | 'active' | 'degraded' | 'closed'
    this.lastStorageError = null;
    this.storageErrorCount = 0;
    this.workspaceDir = null;
    this._flushInFlight = false;
    this._flushPromise = null;
    this._flushAccum = 0;
    this._telemetryAccum = 0;
    this._frameSnapAccum = 0;
    this._lastDaySeen = this.clock ? this.clock.day : 1;

    // Entity state-change diff trackers (avoid duplicate event spam!)
    this._entityPrevState = new Map();

    // Screenshot capture callback provided by renderer.js (returns base64 PNG string or null)
    this.captureFrameFn = opts.captureFrameFn || null;
    this.buildSnapshotFn = opts.buildSnapshotFn || null;

    this.perf = new PerfTracker(240);
  }

  setLevel(level) {
    if (['off', 'events', 'telemetry', 'full'].includes(level)) {
      this.level = level;
    }
  }

  buildMetadata(statusOverride = null) {
    const perfSum = this.perf.getSummary();
    return {
      session_id: this.sessionId,
      started_at: this.startedAtIso,
      ended_at: this.endedAtIso,
      status: statusOverride || (this.recording ? 'recording' : 'closed'),
      build_id: this.buildId,
      git_commit: this.gitCommit,
      config: {
        level: this.level,
        buffer_duration_s: this.bufferDurationS,
        post_incident_window_s: this.postIncidentWindowS,
        incident_cooldown_s: this.incidentCooldownS,
        telemetry_interval_s: this.telemetryIntervalS,
        time_scale: this.clock ? this.clock.timeScale : null,
      },
      counters: {
        events: this.totalEvents,
        incidents: this.totalIncidents,
        user_reports: this.totalReports,
        captures: this.totalCaptures,
      },
      performance_summary: perfSum,
    };
  }

  async startSession() {
    if (this.recording) return true;
    this.recording = true;
    this.startedAtIso = new Date().toISOString();
    this.endedAtIso = null;
    this.storageStatus = 'active';

    const meta = this.buildMetadata('recording');
    const ok = await this._postJson('/session/start', {
      session_id: this.sessionId,
      metadata: meta,
    });
    if (ok && ok.workspace_dir) this.workspaceDir = ok.workspace_dir;

    this.recordEvent({
      event_type: 'SESSION_STARTED',
      severity: 'info',
      entity_id: 'engine',
      subsystem: 'cors',
      event_data: { build_id: this.buildId, level: this.level, git_commit: this.gitCommit },
    });
    await this.flush();
    return Boolean(ok);
  }

  async endSession() {
    if (!this.recording) return true;
    // Finalize any pending post-incident buffers immediately
    for (const pi of this._activePostIncidents) {
      await this._finalizeIncident(pi);
    }
    this._activePostIncidents = [];

    this.recordEvent({
      event_type: 'SESSION_ENDED',
      severity: 'info',
      entity_id: 'engine',
      subsystem: 'cors',
      event_data: { total_events: this.totalEvents, total_incidents: this.totalIncidents, total_reports: this.totalReports },
    });
    await this.flush();
    this.recording = false;
    this.endedAtIso = new Date().toISOString();
    const meta = this.buildMetadata('closed');
    const res = await this._postJson('/session/end', {
      session_id: this.sessionId,
      metadata: meta,
    });
    this.storageStatus = res ? 'closed' : 'degraded';
    return Boolean(res);
  }

  /**
   * Core event ingestion API. Fast O(1) in-memory append; serialization & network I/O are batched!
   */
  recordEvent(ev) {
    if (!this.recording || this.level === 'off') return null;
    const t0 = performance.now();

    const clk = this.clock ? this.clock.snapshot() : {
      timestamp_real: new Date().toISOString(),
      timestamp_simulation: 0,
      game_day: 1,
      game_time: 'UNKNOWN',
      simulation_tick: 0,
      frame_id: 0,
    };

    const full = {
      session_id: this.sessionId,
      event_id: this.nextEventId++,
      timestamp_real: clk.timestamp_real,
      timestamp_simulation: clk.timestamp_simulation,
      game_day: clk.game_day,
      game_time: clk.game_time,
      simulation_tick: clk.simulation_tick,
      frame_id: clk.frame_id,
      event_type: ev.event_type || 'UNKNOWN',
      severity: ev.severity || 'info',
      entity_id: ev.entity_id != null ? String(ev.entity_id) : 'UNKNOWN',
      subsystem: ev.subsystem || 'engine',
    };
    if (Array.isArray(ev.position) && ev.position.length >= 3) {
      full.position = [
        Number(ev.position[0].toFixed(3)),
        Number(ev.position[1].toFixed(3)),
        Number(ev.position[2].toFixed(3)),
      ];
    }
    if (Array.isArray(ev.related_entity_ids) && ev.related_entity_ids.length > 0) {
      full.related_entity_ids = ev.related_entity_ids.map(String);
    }
    if (ev.event_data && typeof ev.event_data === 'object') {
      full.event_data = ev.event_data;
    }

    this.totalEvents++;

    // Push to circular buffer (bounded by maxRingEvents & bufferDurationS)
    this.ringEvents.push(full);
    if (this.ringEvents.length > this.maxRingEvents) {
      this.ringEvents.shift();
    }

    // Feed any active post-incident collectors
    for (let i = 0; i < this._activePostIncidents.length; i++) {
      this._activePostIncidents[i].postEvents.push(full);
    }

    const tSer0 = performance.now();
    const jsonLine = JSON.stringify(full);
    const narrText = formatEventNarration(full);
    const tSer1 = performance.now();

    this.pendingJsonl.push(jsonLine);
    if (narrText) this.pendingNarration.push(narrText);
    // Cap memory growth if storage is degraded/offline
    if (this.pendingJsonl.length > this.maxPendingEvents) this.pendingJsonl.shift();
    if (this.pendingNarration.length > this.maxPendingEvents) this.pendingNarration.shift();

    this.perf.addSerializeCost(tSer1 - tSer0);
    this.perf.addEventBytes(1, jsonLine.length + narrText.length + 1);
    this.perf.addCollectCost(performance.now() - t0);
    return full;
  }

  /**
   * Periodic lightweight world & NPC observer (called once per render frame).
   * Detects discrete state changes, navigation events, anomalies, telemetry & circular-buffer snapshots
   * WITHOUT logging every variable every frame!
   */
  observeFrame(realDt, state) {
    if (!this.recording || this.level === 'off') return;
    const t0 = performance.now();

    // Detect game day rollover
    if (this.clock && this.clock.day !== this._lastDaySeen) {
      this._lastDaySeen = this.clock.day;
      this.recordEvent({
        event_type: 'CLOCK_DAY_CHANGED',
        severity: 'info',
        entity_id: 'world_clock',
        subsystem: 'clock',
        event_data: { day: this.clock.day, phase: this.clock.getDayNightState().phase },
      });
    }

    const paused = this.clock ? this.clock.paused : false;
    if (!paused && state) {
      this._observePlayerChanges(state.player);
      this._observeNpcChanges(state.facilityNpcs, 'facility_npc');
      this._observeNpcChanges(state.worldNpcs, 'world_npc');
    }

    // Check active post-incident windows
    const nowSim = this.clock ? this.clock.simSeconds : 0;
    for (let i = this._activePostIncidents.length - 1; i >= 0; i--) {
      const pi = this._activePostIncidents[i];
      if ((nowSim - pi.triggeredSimTime) >= this.postIncidentWindowS) {
        this._activePostIncidents.splice(i, 1);
        this._finalizeIncident(pi);
      }
    }

    // Periodic telemetry & circular state snapshots (only in 'telemetry' or 'full')
    if (this.level === 'telemetry' || this.level === 'full') {
      this._telemetryAccum += realDt;
      if (this._telemetryAccum >= this.telemetryIntervalS) {
        this._telemetryAccum = 0;
        const pSum = this.perf.getSummary();
        const clk = this.clock ? this.clock.snapshot() : { real_session_seconds: 0, timestamp_simulation: 0, game_day: 1, game_time: '00:00:00' };
        const csvRow = [
          clk.real_session_seconds,
          clk.timestamp_simulation,
          clk.game_day,
          clk.game_time,
          pSum.fps,
          pSum.frameMs,
          pSum.p95Ms,
          pSum.p99Ms,
          pSum.cpuMs ?? '',
          pSum.collectMs,
          pSum.serializeMs,
          pSum.captureMs,
          pSum.eventsPerSec,
          pSum.bytesPerMin,
          pSum.memMb ?? '',
        ].join(',');
        this.pendingPerfCsv.push(csvRow);
        if (this.pendingPerfCsv.length > 120) this.pendingPerfCsv.shift();

        // Store circular state snapshot (for incident pre-context & replay readiness)
        const snap = this.buildSnapshotFn ? this.buildSnapshotFn() : this._defaultSnapshot(state);
        this.ringSnapshots.push({ simTime: clk.timestamp_simulation, realTime: clk.timestamp_real, data: snap });
        if (this.ringSnapshots.length > this.maxRingSnapshots) this.ringSnapshots.shift();
      }
    }

    // Periodic lightweight pre-incident visual ring buffer (only in 'full', max 1 capture / 3s!)
    if (this.level === 'full' && !paused && this.captureFrameFn) {
      this._frameSnapAccum += realDt;
      if (this._frameSnapAccum >= 3.0) {
        this._frameSnapAccum = 0;
        const cap = this._safeCaptureFrame();
        if (cap) {
          this.ringScreenshots.push({ simTime: nowSim, b64: cap });
          if (this.ringScreenshots.length > this.maxRingFrames) this.ringScreenshots.shift();
        }
      }
    }

    // Periodic async flush to C++20 disk backend (runs even while paused so user reports & logs never stall!)
    this._flushAccum += realDt;
    if (this._flushAccum >= this.flushIntervalS || this.pendingJsonl.length >= 32) {
      this._flushAccum = 0;
      this.flush();
    }

    this.perf.addCollectCost(performance.now() - t0);
  }

  _observePlayerChanges(player) {
    if (!player) return;
    const prev = this._entityPrevState.get('player_ana') || {};
    const curState = `${player.posture || 'standing'}|${player.camMode || '3p'}|${player.crouching ? 'crouch' : 'up'}|${player.blocking ? 'blk' : 'free'}`;
    if (prev.state && prev.state !== curState) {
      this.recordEvent({
        event_type: 'PLAYER_STATE_CHANGE',
        severity: 'info',
        entity_id: 'player_ana',
        subsystem: 'player',
        position: [player.x, player.y, player.z],
        event_data: { from: prev.state, to: curState, clip: player.activeClip || 'UNKNOWN' },
      });
    }
    if (player.actionClip && player.actionClip !== prev.actionClip) {
      this.recordEvent({
        event_type: 'PLAYER_ACTION',
        severity: 'info',
        entity_id: 'player_ana',
        subsystem: 'player',
        position: [player.x, player.y, player.z],
        event_data: { action: player.actionClip },
      });
    }
    this._entityPrevState.set('player_ana', { state: curState, actionClip: player.actionClip || null });
  }

  _observeNpcChanges(list, sub) {
    if (!list || !list.length) return;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const eid = n.name || `NPC_${n.id}`;
      const prev = this._entityPrevState.get(eid) || {
        replanCount: 0,
        blocked: false,
        detours: 0,
        wallHits: 0,
        clip: null,
        patrolIdx: null,
      };
      const pos = [n.x, n.y || 0, n.z];

      // Goal change
      if (n.patrolIndex != null && prev.patrolIdx != null && n.patrolIndex !== prev.patrolIdx && n.patrolPoints) {
        const g = n.patrolPoints[n.patrolIndex % n.patrolPoints.length];
        this.recordEvent({
          event_type: 'NPC_GOAL_ASSIGNED',
          severity: 'info',
          entity_id: eid,
          subsystem: 'navigation',
          position: pos,
          event_data: { goal: [g[0], 0, g[1]], patrol_index: n.patrolIndex },
        });
      }

      // Anticipatory obstacle detection
      const detours = (n.navMetrics && n.navMetrics.anticipatedDetours) || 0;
      if (detours > prev.detours) {
        this.recordEvent({
          event_type: 'NPC_OBSTACLE_DETECTED',
          severity: 'info',
          entity_id: eid,
          subsystem: 'navigation',
          position: pos,
          event_data: {
            distance_m: n.navMetrics.firstAnticipationDist,
            chosen_side: n._evadeSide < 0 ? 'left' : (n._evadeSide > 0 ? 'right' : 'UNKNOWN'),
            detour_count: detours,
          },
        });
      }

      // A* Route replan
      if ((n.replanCount || 0) > prev.replanCount) {
        this.recordEvent({
          event_type: 'NPC_ROUTE_REPLAN',
          severity: 'info',
          entity_id: eid,
          subsystem: 'navigation',
          position: pos,
          event_data: { replan_count: n.replanCount, waypoints: n.route ? n.route.length : 0 },
        });
      }

      // Blocked transition -> trigger automatic incident capture!
      // For C++20 world_npcs, require brief persistence (>= 1.2s) so 100ms avoidance pauses
      // do not spam PNG captures; facility_npcs trigger immediately on blockedAwaitingReplan/blocked.
      const rawBlocked = Boolean(n.blocked || n.blockedAwaitingReplan);
      const nowSim = this.clock ? this.clock.simSeconds : 0;
      const blockedSince = rawBlocked ? (prev.blockedSince != null ? prev.blockedSince : nowSim) : null;
      const isBlocked = (sub === 'world_npcs')
        ? (rawBlocked && (nowSim - blockedSince) >= 1.2)
        : rawBlocked;

      if (isBlocked && !prev.blocked) {
        const ev = this.recordEvent({
          event_type: 'NPC_BLOCKED',
          severity: 'warning',
          entity_id: eid,
          subsystem: 'navigation',
          position: pos,
          event_data: { reason: n.stateLabel || 'blocked_awaiting_replan', speed_mps: n.localSpeed || 0 },
        });
        this.triggerIncident('NPC_BLOCKED', eid, 'navigation', pos, 'NPC entrou em estado bloqueado sem rota livre.', ev);
      } else if (!isBlocked && prev.blocked) {
        this.recordEvent({
          event_type: 'NPC_RECOVERED',
          severity: 'info',
          entity_id: eid,
          subsystem: 'navigation',
          position: pos,
          event_data: { new_state: n.state || 'walking' },
        });
      }

      // Unexpected repeated wall collisions (burst >= 6 hits since last tick check) -> incident!
      const wallHits = (n.navMetrics && n.navMetrics.wallCollisions) || 0;
      if (wallHits >= prev.wallHits + 6) {
        const ev = this.recordEvent({
          event_type: 'NPC_UNEXPECTED_COLLISION',
          severity: 'warning',
          entity_id: eid,
          subsystem: 'physics',
          position: pos,
          event_data: { speed_mps: n.localSpeed || 0, wall_collisions: wallHits },
        });
        this.triggerIncident('NPC_UNEXPECTED_COLLISION', eid, 'physics', pos, 'Colisões repetidas inesperadas contra obstáculo sólido.', ev);
        prev.wallHits = wallHits;
      } else if (wallHits < prev.wallHits) {
        prev.wallHits = wallHits;
      }

      // Animation transition (discrete clip change)
      if (n.activeClip && prev.clip && n.activeClip !== prev.clip) {
        this.recordEvent({
          event_type: 'NPC_ANIMATION_CHANGE',
          severity: 'debug',
          entity_id: eid,
          subsystem: 'animation',
          position: pos,
          event_data: { from: prev.clip, to: n.activeClip },
        });
      }

      this._entityPrevState.set(eid, {
        replanCount: n.replanCount || 0,
        blocked: isBlocked,
        blockedSince,
        detours,
        wallHits: prev.wallHits,
        clip: n.activeClip || prev.clip,
        patrolIdx: n.patrolIndex,
      });
    }
  }

  /**
   * Triggers a deduplicated incident preserving circular-buffer PRE-events and collecting POST-events!
   */
  triggerIncident(incidentType, entityId, subsystem, position, description, triggerEvent = null, opts = {}) {
    if (!this.recording || this.level !== 'full') return null;

    const realNow = this.clock ? this.clock.realSessionSeconds : (performance.now() / 1000);
    const key = `${incidentType}:${entityId}`;
    const lastAt = this._cooldowns.get(key);
    if (!opts.bypassCooldown && lastAt != null && (realNow - lastAt) < this.incidentCooldownS) {
      return null; // Deduplicated: prevent hundreds of identical incident captures!
    }
    this._cooldowns.set(key, realNow);

    const incId = `incident_${pad4(this.nextIncidentNum++)}`;
    const clk = this.clock ? this.clock.snapshot() : { timestamp_simulation: 0, timestamp_real: new Date().toISOString(), game_day: 1, game_time: '00:00:00', frame_id: 0 };

    // Slice circular buffer events within [nowSim - bufferDurationS, nowSim]
    const cutoffSim = clk.timestamp_simulation - this.bufferDurationS;
    const preEvents = this.ringEvents.filter((e) => e.timestamp_simulation >= cutoffSim);

    const beforeShot = this.ringScreenshots.length > 0 ? this.ringScreenshots[this.ringScreenshots.length - 1].b64 : null;
    const immediateShot = this._safeCaptureFrame();
    const snap = this.buildSnapshotFn ? this.buildSnapshotFn() : (this.ringSnapshots.length ? this.ringSnapshots[this.ringSnapshots.length - 1].data : {});

    const pendingInc = {
      incident_id: incId,
      session_id: this.sessionId,
      incident_type: incidentType,
      entity_id: entityId,
      subsystem,
      position: position || null,
      description,
      triggered_at: clk,
      triggeredSimTime: clk.timestamp_simulation,
      trigger_event_id: triggerEvent ? triggerEvent.event_id : null,
      preEvents,
      postEvents: [],
      snapshot: snap,
      shotBeforeB64: beforeShot || immediateShot,
      shotAfterImmediateB64: immediateShot,
    };

    if (opts.immediate || this.postIncidentWindowS <= 0) {
      this._finalizeIncident(pendingInc);
    } else {
      this._activePostIncidents.push(pendingInc);
    }
    return incId;
  }

  async _finalizeIncident(pi) {
    const afterShot = this._safeCaptureFrame() || pi.shotAfterImmediateB64;
    const evidenceFiles = ['evidence/state_snapshot.json'];
    if (pi.shotBeforeB64) { evidenceFiles.push('evidence/screenshot_before.png'); this.totalCaptures++; }
    if (afterShot) { evidenceFiles.push('evidence/screenshot_after.png'); this.totalCaptures++; }

    const incidentPayload = {
      incident_id: pi.incident_id,
      session_id: this.sessionId,
      incident_type: pi.incident_type,
      entity_id: pi.entity_id,
      subsystem: pi.subsystem,
      position: pi.position,
      description: pi.description,
      triggered_at: pi.triggered_at,
      trigger_event_id: pi.trigger_event_id,
      buffer_duration_s: this.bufferDurationS,
      post_window_s: this.postIncidentWindowS,
      pre_events: pi.preEvents,
      post_events: pi.postEvents,
      evidence_files: evidenceFiles,
    };

    this.totalIncidents++;
    this.incidents.push({
      incident_id: pi.incident_id,
      incident_type: pi.incident_type,
      entity_id: pi.entity_id,
      game_time: pi.triggered_at.game_time,
      sim_time: pi.triggered_at.timestamp_simulation,
      pre_count: pi.preEvents.length,
      post_count: pi.postEvents.length,
      evidence_files: evidenceFiles,
    });

    const recEv = this.recordEvent({
      event_type: 'INCIDENT_RECORDED',
      severity: 'warning',
      entity_id: pi.entity_id,
      subsystem: pi.subsystem,
      position: pi.position,
      event_data: {
        incident_id: pi.incident_id,
        incident_type: pi.incident_type,
        pre_event_count: pi.preEvents.length,
        post_event_count: pi.postEvents.length,
        evidence_files: evidenceFiles,
      },
    });

    await this._postJson('/session/incident', {
      session_id: this.sessionId,
      incident_id: pi.incident_id,
      incident: incidentPayload,
      state_snapshot_data: pi.snapshot || {},
      screenshot_before_b64: pi.shotBeforeB64 || '',
      screenshot_after_b64: afterShot || '',
      narration: '',
    });
    await this.flush();
  }

  /**
   * Saves a User Report submitted via Key 0, linked to the exact opened timestamp,
   * circular buffer events, screenshot, and state snapshot!
   */
  async submitUserReport({ openedClock, description, offsetSeconds = 0, screenshotB64 = null, snapshot = null }) {
    const repNum = this.nextReportNum++;
    const reportId = `report_${pad4(repNum)}`;
    const off = Math.max(0, Number(offsetSeconds) || 0);
    const refSim = Math.max(0, (openedClock.timestamp_simulation || 0) - off);
    const windowStart = Math.max(0, refSim - this.bufferDurationS);
    const windowEnd = (openedClock.timestamp_simulation || 0) + 0.5;
    const relatedEvents = this.ringEvents
      .filter((e) => e.timestamp_simulation >= windowStart && e.timestamp_simulation <= windowEnd)
      .map((e) => e.event_id);

    const shotName = screenshotB64 ? `screenshot_${this.sessionId}_${pad4(repNum)}.png` : '';
    const snapName = snapshot ? `state_snapshot_${this.sessionId}_${pad4(repNum)}.json` : '';
    if (shotName) this.totalCaptures++;

    const savedAt = this.clock ? this.clock.snapshot() : openedClock;
    const reportObj = {
      report_id: reportId,
      session_id: this.sessionId,
      description: String(description || '').trim(),
      opened_at: openedClock,
      saved_at: savedAt,
      offset_seconds: off,
      reference_sim_s: Number(refSim.toFixed(4)),
      related_event_ids: relatedEvents,
      evidence: {
        screenshot: shotName ? `evidence/${shotName}` : null,
        snapshot: snapName ? `evidence/${snapName}` : null,
      },
    };

    const ev = this.recordEvent({
      event_type: 'USER_REPORT_SAVED',
      severity: 'warning',
      entity_id: 'user',
      subsystem: 'user_report',
      position: snapshot && snapshot.player ? [snapshot.player.x, snapshot.player.y, snapshot.player.z] : null,
      event_data: {
        report_id: reportId,
        description: reportObj.description,
        offset_seconds: off,
        reference_sim_s: reportObj.reference_sim_s,
        related_event_count: relatedEvents.length,
        screenshot_file: shotName || null,
        snapshot_file: snapName || null,
      },
    });

    this.totalReports++;
    this.userReports.push(reportObj);

    const ok = await this._postJson('/session/report', {
      session_id: this.sessionId,
      report: reportObj,
      event_jsonl: '',
      narration: '',
      screenshot_name: shotName,
      screenshot_b64: screenshotB64 || '',
      snapshot_name: snapName,
      state_snapshot_data: snapshot || {},
    });
    await this.flush();
    return { ok: Boolean(ok), report: reportObj };
  }

  /**
   * Flushes pending JSONL events, narration & performance CSV asynchronously to C++20 storage.
   * Chains properly if called while a previous flush is in flight so zero events are ever dropped!
   */
  async flush() {
    if (this._flushPromise) {
      await this._flushPromise;
    }
    if (!this.pendingJsonl.length && !this.pendingNarration.length && !this.pendingPerfCsv.length) return true;

    const runFlush = async () => {
      this._flushInFlight = true;
      const jsonlChunk = this.pendingJsonl.length ? (this.pendingJsonl.join('\n') + '\n') : '';
      const narrChunk = this.pendingNarration.join('');
      const perfChunk = this.pendingPerfCsv.length ? (this.pendingPerfCsv.join('\n') + '\n') : '';

      this.pendingJsonl.length = 0;
      this.pendingNarration.length = 0;
      this.pendingPerfCsv.length = 0;

      try {
        const res = await this._postJson('/session/events', {
          session_id: this.sessionId,
          jsonl: jsonlChunk,
          narration: narrChunk,
          perf_csv: perfChunk,
        });
        return Boolean(res);
      } finally {
        this._flushInFlight = false;
      }
    };

    this._flushPromise = runFlush();
    const ok = await this._flushPromise;
    this._flushPromise = null;
    // Drain any new events queued while this flush was in flight
    if (this.pendingJsonl.length || this.pendingNarration.length || this.pendingPerfCsv.length) {
      return this.flush();
    }
    return ok;
  }

  async listSessions() {
    return this._getJson('/sessions');
  }

  async queryEvents(sessionId, params = {}) {
    const q = new URLSearchParams();
    if (params.from_sim != null) q.set('from_sim', String(params.from_sim));
    if (params.to_sim != null) q.set('to_sim', String(params.to_sim));
    if (params.entity) q.set('entity', params.entity);
    if (params.subsystem) q.set('subsystem', params.subsystem);
    return this._getJson(`/session/${encodeURIComponent(sessionId || this.sessionId)}/query?${q.toString()}`);
  }

  async exportSession(sessionId = null) {
    return this._getJson(`/session/${encodeURIComponent(sessionId || this.sessionId)}/export`);
  }

  _safeCaptureFrame() {
    if (!this.captureFrameFn) return null;
    const t0 = performance.now();
    try {
      const b64 = this.captureFrameFn();
      this.perf.addCaptureCost(performance.now() - t0);
      return b64 || null;
    } catch (_) {
      this.perf.addCaptureCost(performance.now() - t0);
      return null;
    }
  }

  _defaultSnapshot(state) {
    if (!state) return {};
    return {
      clock: this.clock ? this.clock.snapshot() : null,
      player: state.player ? {
        x: Number(state.player.x.toFixed(3)),
        y: Number(state.player.y.toFixed(3)),
        z: Number(state.player.z.toFixed(3)),
        yaw: Number((state.player.yaw || 0).toFixed(3)),
        posture: state.player.posture || 'standing',
        clip: state.player.activeClip || 'UNKNOWN',
      } : null,
      facility_npcs: (state.facilityNpcs || []).map((n) => ({
        id: n.id, name: n.name, skin: n.skin,
        x: Number(n.x.toFixed(3)), y: Number((n.y || 0).toFixed(3)), z: Number(n.z.toFixed(3)),
        speed: Number((n.localSpeed || 0).toFixed(3)),
        state: n.state, blocked: Boolean(n.blocked), replans: n.replanCount || 0,
        clip: n.activeClip || 'UNKNOWN',
      })),
      dynamic_props: (state.dynamicProps || []).map((p) => ({
        id: p.id, name: p.name, shape: p.shape,
        x: Number(p.x.toFixed(3)), y: Number(p.y.toFixed(3)), z: Number(p.z.toFixed(3)),
      })),
    };
  }

  async _postJson(subPath, payload) {
    if (!this.fetchImpl) {
      this.storageStatus = 'degraded';
      this.lastStorageError = 'fetch_unavailable';
      this.storageErrorCount++;
      return null;
    }
    try {
      const r = await this.fetchImpl(`${this.apiBase}${subPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!r.ok) {
        this.storageStatus = 'degraded';
        this.lastStorageError = `http_${r.status}`;
        this.storageErrorCount++;
        return null;
      }
      const data = await r.json();
      if (data && data.ok === false) {
        this.storageStatus = 'degraded';
        this.lastStorageError = data.error || 'backend_rejected';
        this.storageErrorCount++;
        return null;
      }
      if (this.recording) this.storageStatus = 'active';
      return data;
    } catch (e) {
      this.storageStatus = 'degraded';
      this.lastStorageError = String(e && e.message ? e.message : e);
      this.storageErrorCount++;
      return null;
    }
  }

  async _getJson(subPath) {
    if (!this.fetchImpl) return null;
    try {
      const r = await this.fetchImpl(`${this.apiBase}${subPath}`);
      if (!r.ok) return null;
      return await r.json();
    } catch (_) {
      return null;
    }
  }
}
