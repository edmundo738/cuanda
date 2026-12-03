/**
 * tests/engine/test_cors_observability.mjs
 * Autonomous Verification Suite (Tests A through G) for the
 * Cúanda Observability & Replay System (CORS), World Clock, Key [0] User Report,
 * Circular Buffer Incident Capture, Live C++20 Workspace Storage, and 4-Mode Performance Benchmark.
 */

import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { WorldClock } from '../../engine/viewer/js/world_clock.js';
import { CuandaObservability } from '../../engine/viewer/js/observability.js';
import { FacilityNavGrid, createFacilityNpc, stepFacilityNpcs } from '../../engine/viewer/js/facility_npcs.js';

const API_BASE = 'http://127.0.0.1:8080/api/cors';
const simplePack = JSON.parse(fs.readFileSync('assets/animation_library/integrated/simple_rig_animations.json', 'utf8'));

// Real valid 1x1 PNG encoded as base64 data URL (used as deterministic headless visual evidence!)
const SAMPLE_PNG_B64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let passed = 0, failed = 0;
function check(id, name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  [PASS] ${id} ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`  [FAIL] ${id} ${name} — ${detail}`);
  }
}

console.log('=== Cúanda Observability & Replay System (CORS) — Autonomous Suite (Tests A-G) ===\n');

let persistedSessionId = null;

// ---------------------------------------------------------------------------
// TEST A — Normal Session Lifecycle & Real Disk Persistence
// ---------------------------------------------------------------------------
{
  const clock = new WorldClock({ startDay: 1, startHour: 10, startMinute: 0, timeScale: 60 });
  const cors = new CuandaObservability({
    clock,
    apiBase: API_BASE,
    buildId: 'cuanda-test-a',
    gitCommit: 'cors-verify',
    level: 'full',
    captureFrameFn: () => SAMPLE_PNG_B64,
  });

  const started = await cors.startSession();
  persistedSessionId = cors.sessionId;
  const player = { x: 0, y: 0, z: 0, yaw: 0, posture: 'standing', camMode: 'third_person', crouching: false, blocking: false, activeClip: 'idle' };

  for (let i = 0; i < 90; i++) {
    clock.step(1 / 60, 2);
    player.x += 0.03;
    if (i === 20) { player.crouching = true; player.activeClip = 'crouch_walk'; }
    if (i === 40) { player.actionClip = 'punch_jab'; }
    if (i === 60) { player.actionClip = null; player.crouching = false; }
    cors.observeFrame(1 / 60, { player, facilityNpcs: [], worldNpcs: [], dynamicProps: [] });
  }
  await cors.endSession();

  const sDir = path.join('sessions', cors.sessionId);
  const metaPath = path.join(sDir, 'session_metadata.json');
  const evPath = path.join(sDir, 'events.jsonl');
  const narrPath = path.join(sDir, 'narration.log');
  const csvPath = path.join(sDir, 'performance.csv');

  const filesExist = [metaPath, evPath, narrPath, csvPath].every((p) => fs.existsSync(p));
  const meta = filesExist ? JSON.parse(fs.readFileSync(metaPath, 'utf8')) : null;
  const lines = filesExist ? fs.readFileSync(evPath, 'utf8').trim().split('\n').filter(Boolean) : [];
  const parsed = lines.map((l) => JSON.parse(l));
  const chronological = parsed.every((ev, idx) => idx === 0 || ev.event_id > parsed[idx - 1].event_id);
  const narr = filesExist ? fs.readFileSync(narrPath, 'utf8') : '';

  check(
    'TEST-A',
    'Normal session lifecycle: automatic start/record/end + verified disk files in workspace sessions/',
    started && filesExist && meta && meta.status === 'closed' && parsed.length >= 4 && chronological && narr.includes('[FACT]'),
    `session=${cors.sessionId}, status=${meta?.status}, events=${parsed.length}, ordered=${chronological}, dir=${sDir}`
  );
}

// ---------------------------------------------------------------------------
// TEST B — Key [0] User Report, Pause Isolation & Persistence
// ---------------------------------------------------------------------------
{
  const clock = new WorldClock({ startDay: 1, startHour: 14, startMinute: 30, timeScale: 60 });
  const cors = new CuandaObservability({
    clock,
    apiBase: API_BASE,
    level: 'full',
    captureFrameFn: () => SAMPLE_PNG_B64,
  });
  await cors.startSession();

  // Simulate 1.5s of active play
  for (let i = 0; i < 90; i++) {
    clock.step(1 / 60, 2);
    cors.observeFrame(1 / 60, { player: { x: i * 0.04, y: 0, z: 0, posture: 'standing' }, facilityNpcs: [], worldNpcs: [], dynamicProps: [] });
  }

  // Press Key [0] -> PAUSE simulation, capture exact open timestamp!
  clock.setPaused(true);
  const openedClock = clock.snapshot();
  cors.recordEvent({
    event_type: 'USER_REPORT_OPENED',
    severity: 'info',
    entity_id: 'user',
    subsystem: 'user_report',
    position: [3.6, 0, 0],
    event_data: { opened_sim_s: openedClock.timestamp_simulation },
  });

  // 2.5 real seconds pass while user types the report!
  for (let i = 0; i < 150; i++) {
    clock.step(1 / 60, 0);
    cors.observeFrame(1 / 60, null);
  }
  const duringPause = clock.snapshot();
  const simFrozen = duringPause.timestamp_simulation === openedClock.timestamp_simulation &&
                    duringPause.simulation_tick === openedClock.simulation_tick &&
                    duringPause.game_time === openedClock.game_time;
  const realAdvanced = (duringPause.real_session_seconds - openedClock.real_session_seconds) >= 2.4;

  // Save report with screenshot & snapshot
  const repRes = await cors.submitUserReport({
    openedClock,
    description: 'O NPC tentou contornar a caixa mas encostou na parede.',
    offsetSeconds: 1,
    screenshotB64: SAMPLE_PNG_B64,
    snapshot: { player: { x: 3.6, y: 0, z: 0 }, note: 'test_b_snapshot' },
  });

  // Resume simulation and confirm clocks resume!
  clock.setPaused(false);
  for (let i = 0; i < 30; i++) clock.step(1 / 60, 2);
  const afterResume = clock.snapshot();
  const resumedOk = afterResume.timestamp_simulation > openedClock.timestamp_simulation &&
                    afterResume.simulation_tick > openedClock.simulation_tick;
  await cors.endSession();

  const sDir = path.join('sessions', cors.sessionId);
  const reports = JSON.parse(fs.readFileSync(path.join(sDir, 'user_reports.json'), 'utf8'));
  const shotPath = path.join(sDir, reports[0].evidence.screenshot);
  const snapPath = path.join(sDir, reports[0].evidence.snapshot);
  const shotBytes = fs.existsSync(shotPath) ? fs.readFileSync(shotPath) : Buffer.alloc(0);
  const isValidPng = shotBytes.length > 8 && shotBytes[0] === 0x89 && shotBytes[1] === 0x50 && shotBytes[2] === 0x4e && shotBytes[3] === 0x47;
  const narr = fs.readFileSync(path.join(sDir, 'narration.log'), 'utf8');

  check(
    'TEST-B',
    'Key [0] User Report: freezes sim/game clocks, keeps real clock active, persists report + PNG + snapshot, resumes cleanly',
    simFrozen && realAdvanced && repRes.ok && resumedOk && reports.length === 1 && isValidPng && fs.existsSync(snapPath) && narr.includes('USER_REPORT:'),
    `simFrozen=${simFrozen}, realDelta=+${(duringPause.real_session_seconds - openedClock.real_session_seconds).toFixed(2)}s, pngValid=${isValidPng} (${shotBytes.length}B), resumed=${resumedOk}`
  );
}

// ---------------------------------------------------------------------------
// TEST C — Navigation Issue Recording (Dynamic Obstacle + NPC Blocked + Auto Evidence)
// ---------------------------------------------------------------------------
{
  const clock = new WorldClock({ startDay: 1, startHour: 11, timeScale: 60 });
  const cors = new CuandaObservability({
    clock,
    apiBase: API_BASE,
    level: 'full',
    postIncidentWindowS: 0.5,
    captureFrameFn: () => SAMPLE_PNG_B64,
  });
  await cors.startSession();

  // Build sealed room around destination (55, 0) so NPC triggers detour/replan -> NPC_BLOCKED incident!
  const box = (id, name, cx, cy, cz, sx, sy, sz) => ({ id, name, tag: 'obstacle', kind: 0, pos: [cx, cy, cz], size: [sx, sy, sz], solid: true, disabled: false });
  const scene = {
    entities: [
      { id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1, 0], size: [220, 1, 220], solid: true },
      box(10, 'CageN', 55, 0, -2.0, 4.4, 2.5, 0.5),
      box(11, 'CageS', 55, 0,  2.0, 4.4, 2.5, 0.5),
      box(12, 'CageE', 57, 0,  0.0, 0.5, 2.5, 4.4),
    ],
  };
  const dynamicProps = [];
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -10, maxZ: 10, cell: 0.5 });
  nav.rebuild(scene);
  const npc = createFacilityNpc({
    id: 501, name: 'NavObs_NPC', skin: 'mateus',
    pos: [43, 0, 0], speed: 2.2, useAStar: true,
    patrolPoints: [[55, 0]],
  });

  const dt = 1 / 60;
  for (let i = 0; i < 240; i++) {
    if (i === 40) {
      // Drop dynamic obstacle sealing the West entrance of the cage!
      dynamicProps.push({ id: 9001, name: 'Sealing_Crate', shape: 'box', x: 53.0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: [0.8, 2.0, 4.2], heldBy: null });
      cors.recordEvent({
        event_type: 'WORLD_OBJECT_CHANGED', severity: 'info', entity_id: 'Sealing_Crate', subsystem: 'world',
        position: [53, 0, 0], event_data: { object_name: 'Sealing_Crate', operation: 'spawn_dynamic_prop' },
      });
    }
    stepFacilityNpcs([npc], nav, scene, null, simplePack, null, null, dt, i * dt, { dynamicProps });
    clock.step(dt, 2);
    cors.observeFrame(dt, { player: null, facilityNpcs: [npc], worldNpcs: [], dynamicProps });
  }
  await cors.endSession();

  const evLines = fs.readFileSync(path.join('sessions', cors.sessionId, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const types = new Set(evLines.map((e) => e.event_type));
  const incDir = path.join('sessions', cors.sessionId, 'incidents', 'incident_0001');
  const hasInc = fs.existsSync(path.join(incDir, 'incident.json'));

  check(
    'TEST-C',
    'Navigation issue: records dynamic obstacle spawn, route replan, NPC_BLOCKED & automatic incident evidence',
    types.has('WORLD_OBJECT_CHANGED') && types.has('NPC_ROUTE_REPLAN') && types.has('NPC_BLOCKED') && hasInc,
    `types=[${[...types].filter((t) => t.startsWith('NPC_') || t === 'WORLD_OBJECT_CHANGED' || t === 'INCIDENT_RECORDED').join(', ')}], incidentCaptured=${hasInc}`
  );
}

// ---------------------------------------------------------------------------
// TEST D — Circular Buffer Incident (Pre-Events + Post-Events + Deduplication + Screenshots)
// ---------------------------------------------------------------------------
{
  const clock = new WorldClock({ startDay: 1, startHour: 15, timeScale: 60 });
  const cors = new CuandaObservability({
    clock,
    apiBase: API_BASE,
    level: 'full',
    bufferDurationS: 10.0,
    postIncidentWindowS: 1.0,
    incidentCooldownS: 8.0,
    captureFrameFn: () => SAMPLE_PNG_B64,
    buildSnapshotFn: () => ({ test_d: true, tick: clock.simulationTick }),
  });
  await cors.startSession();

  // Emit 8 pre-incident events
  for (let i = 0; i < 8; i++) {
    clock.step(0.25, 15);
    cors.recordEvent({ event_type: 'PLAYER_ACTION', severity: 'info', entity_id: 'player_ana', subsystem: 'player', position: [i, 0, 0], event_data: { action: `pre_step_${i}` } });
    cors.observeFrame(0.25, null);
  }

  // Trigger incident + attempt 5 rapid duplicates (cooldown MUST deduplicate them!)
  const incId1 = cors.triggerIncident('POSSIBLE_GEOMETRY_PENETRATION', 'NPC_03', 'physics', [5, 0, 2], 'Penetração geométrica simulada (0.18m)');
  let dupAccepted = 0;
  for (let d = 0; d < 5; d++) {
    if (cors.triggerIncident('POSSIBLE_GEOMETRY_PENETRATION', 'NPC_03', 'physics', [5, 0, 2], 'Duplicate')) dupAccepted++;
  }

  // Emit 4 post-incident events over 1.2s so post-incident window completes!
  for (let j = 0; j < 6; j++) {
    clock.step(0.25, 15);
    if (j < 4) {
      cors.recordEvent({ event_type: 'NPC_RECOVERED', severity: 'info', entity_id: 'NPC_03', subsystem: 'navigation', position: [5 + j * 0.2, 0, 2], event_data: { step: j } });
    }
    cors.observeFrame(0.25, null);
  }
  await cors.endSession();

  const incDir = path.join('sessions', cors.sessionId, 'incidents', incId1);
  const incJson = JSON.parse(fs.readFileSync(path.join(incDir, 'incident.json'), 'utf8'));
  const hasBefore = fs.existsSync(path.join(incDir, 'evidence', 'screenshot_before.png'));
  const hasAfter = fs.existsSync(path.join(incDir, 'evidence', 'screenshot_after.png'));
  const hasSnap = fs.existsSync(path.join(incDir, 'evidence', 'state_snapshot.json'));

  check(
    'TEST-D',
    'Circular buffer incident: preserves PRE events, collects POST events, saves before/after PNGs + snapshot, deduplicates spam',
    incJson.pre_events.length >= 8 && incJson.post_events.length >= 4 && dupAccepted === 0 && hasBefore && hasAfter && hasSnap,
    `preEvents=${incJson.pre_events.length}, postEvents=${incJson.post_events.length}, duplicatesBlocked=5/5, beforePng=${hasBefore}, afterPng=${hasAfter}, snap=${hasSnap}`
  );
}

// ---------------------------------------------------------------------------
// TEST E — World Clock (HH:MM:SS, Day Rollover, Day/Night Cycle, Pause Isolation)
// ---------------------------------------------------------------------------
{
  const clock = new WorldClock({ startDay: 1, startHour: 23, startMinute: 59, startSecond: 50, timeScale: 10.0 });
  const phasesSeen = new Set();
  // Step 2 real seconds at 10x -> +20 game seconds -> crosses midnight into Day 2 00:00:10!
  for (let i = 0; i < 40; i++) clock.step(0.05, 3);
  const afterMidnight = clock.snapshot();
  const rolledToDay2 = afterMidnight.game_day === 2 && afterMidnight.game_time === '00:00:10';

  // Sample all 4 day/night phases
  for (const h of [6.2, 12.0, 18.2, 22.5]) {
    clock.setGameTime(2, Math.floor(h), Math.round((h % 1) * 60), 0);
    phasesSeen.add(clock.getDayNightState().phase);
  }

  // Pause check
  clock.setPaused(true);
  const snapBefore = clock.snapshot();
  for (let i = 0; i < 20; i++) clock.step(0.05, 0);
  const snapAfter = clock.snapshot();
  const pauseExact = snapAfter.game_time === snapBefore.game_time &&
                     snapAfter.timestamp_simulation === snapBefore.timestamp_simulation &&
                     (snapAfter.real_session_seconds - snapBefore.real_session_seconds) >= 0.99;

  check(
    'TEST-E',
    'World Clock & Day/Night: exact HH:MM:SS, midnight day rollover, 4 lighting phases, strict pause isolation',
    rolledToDay2 && phasesSeen.size === 4 && pauseExact,
    `midnightRollover=Day ${afterMidnight.game_day} ${afterMidnight.game_time}, phases=[${[...phasesSeen].join(',')}], pauseRealDelta=+${(snapAfter.real_session_seconds - snapBefore.real_session_seconds).toFixed(2)}s`
  );
}

// ---------------------------------------------------------------------------
// TEST F — Data Integrity Across Restart, Query/Export API & Storage Failure Resilience
// ---------------------------------------------------------------------------
{
  // Brand-new CORS instance simulating Preview reopen -> query persisted session from TEST-A!
  const reader = new CuandaObservability({ clock: new WorldClock(), apiBase: API_BASE });
  const listRes = await reader.listSessions();
  const foundPrev = Boolean(listRes && listRes.sessions && listRes.sessions.some((s) => s.session_id === persistedSessionId));

  const queryRes = await reader.queryEvents(persistedSessionId, { subsystem: 'player' });
  const exportRes = await reader.exportSession(persistedSessionId);
  const ordered = exportRes && exportRes.events && exportRes.events.every((e, i) => i === 0 || e.event_id > exportRes.events[i - 1].event_id);

  // Simulate storage backend failure (unreachable port) -> MUST degrade gracefully without throwing!
  const brokenCors = new CuandaObservability({
    clock: new WorldClock(),
    apiBase: 'http://127.0.0.1:1/api/cors',
    level: 'full',
  });
  let threw = false;
  try {
    await brokenCors.startSession();
    brokenCors.recordEvent({ event_type: 'PLAYER_ACTION', entity_id: 'player_ana', subsystem: 'player', event_data: { action: 'jump' } });
    await brokenCors.flush();
  } catch (_) {
    threw = true;
  }

  check(
    'TEST-F',
    'Cross-restart session query/export integrity + graceful storage failure resilience (zero simulation crash)',
    foundPrev && queryRes && queryRes.ok && queryRes.matched >= 2 && exportRes && exportRes.ok && ordered && !threw && brokenCors.storageStatus === 'degraded' && brokenCors.storageErrorCount > 0,
    `pastSessions=${listRes?.sessions?.length}, playerQueryMatched=${queryRes?.matched}, exportEvents=${exportRes?.event_count}, failureDegraded=${brokenCors.storageStatus} (threw=${threw})`
  );
}

// ---------------------------------------------------------------------------
// TEST G — 4-Mode Performance Comparison (OFF vs EVENTS vs TELEMETRY vs FULL)
// ---------------------------------------------------------------------------
{
  const scene = {
    entities: [
      { id: 1, name: 'Ground', tag: 'ground', kind: 0, pos: [0, -1, 0], size: [220, 1, 220], solid: true },
      { id: 2, name: 'Pillar', tag: 'obstacle', kind: 0, pos: [50, 0, 0], size: [1.4, 2.2, 1.4], solid: true },
    ],
  };
  const nav = new FacilityNavGrid({ minX: 35, maxX: 65, minZ: -12, maxZ: 12, cell: 0.5 });
  nav.rebuild(scene);
  const dt = 1 / 60;

  const modes = ['off', 'events', 'telemetry', 'full'];
  const perfTable = {};

  // Warmup V8 JIT before measuring all 4 modes fairly!
  {
    const wNpc = [createFacilityNpc({ id: 599, pos: [40, 0, 0], speed: 2, useAStar: true, patrolPoints: [[60, 0]] })];
    for (let w = 0; w < 200; w++) stepFacilityNpcs(wNpc, nav, scene, null, simplePack, null, null, dt, w * dt);
  }

  for (const mode of modes) {
    const clock = new WorldClock({ timeScale: 60 });
    // Use no-op async fetch stub so benchmark measures pure local runtime CPU & serialization cost (not loopback socket wait)
    const noopFetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
    const cors = new CuandaObservability({
      clock,
      fetchImpl: noopFetch,
      level: mode,
      captureFrameFn: mode === 'full' ? () => SAMPLE_PNG_B64 : null,
    });
    if (mode !== 'off') await cors.startSession();

    const npcs = [];
    for (let k = 0; k < 7; k++) {
      npcs.push(createFacilityNpc({
        id: 600 + k, name: `Bench_${k}`, skin: k % 2 ? 'kito' : 'mateus',
        pos: [40, 0, -4.5 + k * 1.5], speed: 2.0, useAStar: true,
        patrolPoints: [[60, -4.5 + k * 1.5], [40, -4.5 + k * 1.5]],
      }));
    }
    const player = { x: 50, y: 0, z: -6, vx: 0, vz: 0, posture: 'standing', activeClip: 'walk' };

    // Warmup
    for (let w = 0; w < 10; w++) stepFacilityNpcs(npcs, nav, scene, null, simplePack, null, player, dt, w * dt);

    const frames = 300;
    const frameTimes = [];
    for (let f = 0; f < frames; f++) {
      const f0 = performance.now();
      stepFacilityNpcs(npcs, nav, scene, null, simplePack, null, player, dt, (10 + f) * dt);
      clock.step(dt, 2);
      cors.observeFrame(dt, { player, facilityNpcs: npcs, worldNpcs: [], dynamicProps: [] });
      const fMs = performance.now() - f0;
      frameTimes.push(fMs);
      cors.perf.recordFrame(fMs, fMs);
    }
    frameTimes.sort((a, b) => a - b);
    const mean = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
    const p95 = frameTimes[Math.floor(frames * 0.95)];
    const p99 = frameTimes[Math.floor(frames * 0.99)];
    const sum = cors.perf.getSummary();
    perfTable[mode] = {
      meanMs: mean, p95Ms: p95, p99Ms: p99,
      fpsEquiv: Math.round(1000 / Math.max(0.01, mean)),
      collectMs: sum.collectMs, serializeMs: sum.serializeMs, captureMs: sum.captureMs,
      eventsPerSec: sum.eventsPerSec, kbPerMin: Number((sum.bytesPerMin / 1024).toFixed(2)),
      memMb: sum.memMb,
    };
  }

  console.log('\n  [PERF-G] 4-Mode Observability Benchmark (7 Intelligent NPCs, 300 frames):');
  for (const m of modes) {
    const r = perfTable[m];
    console.log(`           mode=${m.padEnd(9)} | mean=${r.meanMs.toFixed(3)}ms | P95=${r.p95Ms.toFixed(3)}ms | P99=${r.p99Ms.toFixed(3)}ms | collect=${r.collectMs.toFixed(4)}ms | ser=${r.serializeMs.toFixed(4)}ms | ev/s=${r.eventsPerSec} | KB/min=${r.kbPerMin} | mem=${r.memMb}MB`);
  }

  const overheadFullMs = perfTable.full.meanMs - perfTable.off.meanMs;
  check(
    'TEST-G',
    '4-Mode performance comparison: full CORS overhead stays well below 60 FPS budget (< 1.5 ms/frame added)',
    perfTable.full.meanMs < 4.0 && perfTable.full.p99Ms < 8.0 && overheadFullMs < 1.5,
    `off=${perfTable.off.meanMs.toFixed(3)}ms -> full=${perfTable.full.meanMs.toFixed(3)}ms (delta=+${overheadFullMs.toFixed(3)}ms/frame, P99=${perfTable.full.p99Ms.toFixed(3)}ms)`
  );
}

console.log(`\n=== Resumo CORS Observability Suite: ${passed} PASSOU | ${failed} FALHOU ===`);
if (failed > 0) process.exit(1);
