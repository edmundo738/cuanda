/**
 * Cúanda Unified Player Interaction & Carry System (`carry_system.js`)
 *
 * Allows the playable main character (Ana) to pick up, carry in her real
 * rigged Right Hand bone (`rHand`), use while held, place smoothly on tables
 * or ground, and throw ANY non-structural world entity or dynamic physics prop:
 *   - Nsambo props (Note/Letter, Flashlight, Cassette, House Key)
 *   - Radio_01 (can be toggled ON/OFF on table OR carried while playing!)
 *   - Dynamic physics props (Zone E crates, cubes, spheres)
 *   - Movable furniture & domestic props (Chairs, Chest, Bedside Table, etc.)
 *
 * Also enforces strict physical proximity guards so NPCs never teleport props
 * from across the map into their hands.
 */

import { entityAABB, rayAABB } from './math.js';
import { probeGroundAt } from './animation_runtime.js';

const IMMOVABLE_TAGS = new Set([
  'ground', 'road', 'sidewalk', 'boundary', 'ramp',
  'stairs', 'stairs_top', 'climb_pad', 'building', 'wall',
  'sign', 'gallery', 'architecture', 'track', 'platform',
]);

/**
 * Returns true if a world entity in `sceneData.entities` can be picked up
 * and carried by the main character (Ana).
 */
export function isEntityCarryable(ent) {
  if (!ent || ent.disabled) return false;
  if (ent.signSpec) return false;
  const tag = String(ent.tag || '').toLowerCase();
  if (IMMOVABLE_TAGS.has(tag)) return false;
  // Hinged doors (kind=2) and sloped ramps (kind=4) are structural
  if (ent.kind === 2 || ent.kind === 4) return false;
  // Facility interactable furniture anchored to Zone E floor markers
  if (ent.interact_type === 'lie') return false;

  // Explicitly portable props
  if (tag === 'nsambo_prop' || tag === 'domestic' || tag === 'prop' || tag === 'pickup') return true;
  if (ent.kind === 9 || ent.kind === 3 || ent.kind === 1) return true; // Radio, Pickup, GLB prop

  // Movable furniture (Chairs, Chest, Small Tables — exclude huge beds/tables > 2.0m)
  const sz = ent.size || [0.5, 0.5, 0.5];
  const maxDim = Math.max(sz[0] || 0, sz[1] || 0, sz[2] || 0);
  if (ent.kind === 6 || ent.kind === 8) return true; // Chair, Chest
  if (ent.kind === 5 && maxDim <= 1.35) return true; // Small side tables (e.g. Table_02)
  if (tag === 'furniture' && maxDim <= 1.65) return true;

  return false;
}

/**
 * Returns true if pressing [E] on this entity should directly pick it up into
 * Ana's hand (as opposed to a primary use like sitting on a chair or toggling
 * the radio, where [E] uses and [G] picks up/carries).
 */
export function isDirectPickupEntity(ent) {
  if (!ent) return false;
  if (ent.tag === 'nsambo_prop' || ent.tag === 'pickup' || ent.kind === 3) return true;
  // Non-interactive small movable furniture (e.g. Table_02) can also be picked up with [E] or [G]
  if (!ent.interactable && isEntityCarryable(ent)) return true;
  return false;
}

/**
 * Returns true if an entity is a heavy/two-handed movable object (furniture/chest)
 * vs a one-handed hand-held item (letter, flashlight, cassette, key, radio).
 */
export function isHeavyCarryEntity(ent) {
  if (!ent) return false;
  if (ent.tag === 'nsambo_prop' || ent.kind === 9) return false;
  const sz = ent.size || [0.3, 0.3, 0.3];
  return Math.max(sz[0] || 0, sz[1] || 0, sz[2] || 0) > 0.52;
}

/**
 * Per-item anatomical hand socket offsets (in Ana's local space: +X right, +Y up, -Z forward).
 */
export function getCarrySocketSpec(ent) {
  const eid = String(ent.entity_id || ent.name || '').toLowerCase();
  if (eid.includes('notepage') || eid.includes('note') || eid.includes('carta')) {
    return { mode: 'rhand', right: 0.02, up: 0.02, forward: 0.09, rotOffsetY: 0.0 };
  }
  if (eid.includes('flashlight') || eid.includes('lanterna')) {
    return { mode: 'rhand', right: 0.01, up: -0.02, forward: 0.11, rotOffsetY: 0.0 };
  }
  if (eid.includes('cassette')) {
    return { mode: 'rhand', right: 0.01, up: 0.0, forward: 0.07, rotOffsetY: 0.0 };
  }
  if (eid.includes('key') || eid.includes('chave')) {
    return { mode: 'rhand', right: 0.01, up: -0.01, forward: 0.07, rotOffsetY: 0.0 };
  }
  if (ent.kind === 9 || eid.includes('radio')) {
    // Radio carried neatly from its top/side by the right hand
    return { mode: 'rhand', right: 0.06, up: -0.18, forward: 0.12, rotOffsetY: Math.PI * 0.5 };
  }
  if (isHeavyCarryEntity(ent)) {
    const sz = ent.size || [0.6, 0.6, 0.6];
    const halfD = (sz[2] || 0.6) * 0.5;
    return { mode: 'twohand', right: 0.0, up: 0.56, forward: 0.48 + halfD * 0.72, rotOffsetY: 0.0 };
  }
  return { mode: 'rhand', right: 0.02, up: -0.02, forward: 0.08, rotOffsetY: 0.0 };
}

/**
 * Computes exact world-space position & Y rotation for an entity currently held by Ana.
 * Uses Ana's real rigged Right Hand bone (`player.handWorldPos`) for hand-held items!
 */
export function computeEntityCarryTransform(ent, player) {
  const spec = getCarrySocketSpec(ent);
  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  // Cúanda forward is (sinY, 0, -cosY); right is (cosY, 0, sinY)
  const fwdX = sinY, fwdZ = -cosY;
  const rgtX = cosY, rgtZ = sinY;

  if (spec.mode === 'rhand' && player.handWorldPos && player.handWorldPos.length === 3) {
    const [hx, hy, hz] = player.handWorldPos;
    return {
      x: hx + rgtX * spec.right + fwdX * spec.forward,
      y: hy + spec.up,
      z: hz + rgtZ * spec.right + fwdZ * spec.forward,
      rotation_y: -player.yaw + spec.rotOffsetY,
    };
  }

  // Two-handed front carry (chairs, chests, small tables) or fallback when hand bone unavailable
  const baseY = (player.y || 0) + (player.stepSmooth || 0);
  const bob = Math.sin((player.walkPhase || 0) * 2) * 0.015 * Math.min(1, player.horizSpeed || 0);
  return {
    x: player.x + rgtX * spec.right + fwdX * spec.forward,
    y: baseY + spec.up + bob,
    z: player.z + rgtZ * spec.right + fwdZ * spec.forward,
    rotation_y: -player.yaw + spec.rotOffsetY,
  };
}

/**
 * Probes the highest solid supporting surface at `(wx, wz)` (including tabletops
 * like Table_01 at y=0.78 and Table_02 at y=0.62, decks, ramps, or floor y=0.0)
 * so dropped items rest cleanly on tables or ground instead of floating or sinking!
 */
export function probePlacementHeight(wx, wz, playerY, sceneData, ignoreEntityId = 0, probeGroundFn = probeGroundAt) {
  let bestY = 0.0;
  if (probeGroundFn) {
    const res = probeGroundFn(sceneData, wx, wz, playerY + 0.5);
    const val = (res && typeof res === 'object') ? res.y : res;
    if (Number.isFinite(val)) bestY = val;
  }
  if (!sceneData || !Array.isArray(sceneData.entities)) return bestY;

  for (const e of sceneData.entities) {
    if (!e || e.disabled || e.id === ignoreEntityId) continue;
    if (!e.solid) continue;
    if (e.carrier_actor_id) continue;
    if (e.kind === 4) continue; // handled by probeGroundFn
    const b = entityAABB(e);
    if (wx >= b[0] - 0.05 && wx <= b[3] + 0.05 && wz >= b[2] - 0.05 && wz <= b[5] + 0.05) {
      // Allow placing on tables, chests, benches, counters up to chest height above player feet
      if (b[4] <= playerY + 1.35 && b[4] > bestY) {
        bestY = b[4];
      }
    }
  }
  return bestY;
}

/**
 * Computes a clean drop/placement spot directly in front of Ana.
 */
export function computePlacementSpot(ent, player, sceneData, probeGroundFn = probeGroundAt) {
  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  const sz = ent.size || [0.3, 0.3, 0.3];
  const reach = isHeavyCarryEntity(ent) ? (0.72 + Math.max(sz[0], sz[2]) * 0.45) : 0.78;

  const tx = Math.max(-19.0, Math.min(96.0, player.x + sinY * reach));
  const tz = Math.max(-34.0, Math.min(36.0, player.z - cosY * reach));
  const ty = probePlacementHeight(tx, tz, player.y || 0, sceneData, ent.id, probeGroundFn);

  return {
    x: tx,
    y: ty,
    z: tz,
    rotation_y: -player.yaw,
  };
}

/**
 * Steps entities thrown by the player with smooth gravity arc, solid-wall bounce,
 * and clean surface landing (never tunnels through walls or rubber-bands!).
 */
export function stepThrownEntities(thrownList, dt, sceneData, onLand = null) {
  if (!thrownList || !thrownList.length) return;
  for (let i = thrownList.length - 1; i >= 0; i--) {
    const t = thrownList[i];
    const ent = t.entity;
    if (!ent || ent.carrier_actor_id) {
      thrownList.splice(i, 1);
      continue;
    }
    t.vy -= 14.5 * dt;
    const prevX = ent.pos[0];
    const prevZ = ent.pos[2];
    let nextX = Math.max(-19.2, Math.min(96.0, prevX + t.vx * dt));
    let nextZ = Math.max(-34.0, Math.min(36.0, prevZ + t.vz * dt));
    const nextY = ent.pos[1] + t.vy * dt;

    // Horizontal solid-wall bounce check so thrown objects never clip through walls!
    if (sceneData && Array.isArray(sceneData.entities)) {
      const r = 0.14;
      for (const wall of sceneData.entities) {
        if (!wall || wall.disabled || !wall.solid || wall.id === ent.id) continue;
        if (wall.kind === 4 || (wall.kind === 2 && wall.state_open)) continue;
        if (wall.tag === 'ground' || wall.tag === 'road' || wall.tag === 'sidewalk') continue;
        const b = entityAABB(wall);
        if (nextY + 0.16 <= b[1] || nextY >= b[4] - 0.04) continue;
        if (nextX + r > b[0] && nextX - r < b[3] && nextZ + r > b[2] && nextZ - r < b[5]) {
          const hitX = !(prevX + r > b[0] && prevX - r < b[3]);
          if (hitX) {
            nextX = prevX;
            t.vx *= -0.35;
            t.vz *= 0.65;
          } else {
            nextZ = prevZ;
            t.vz *= -0.35;
            t.vx *= 0.65;
          }
          break;
        }
      }
    }

    ent.pos[0] = nextX;
    ent.pos[1] = nextY;
    ent.pos[2] = nextZ;
    ent.targetPos = null; // Never let old server targetPos pull a thrown object backward!
    ent.rotation_y = (ent.rotation_y || 0) + t.spin * dt;

    const surfaceY = probePlacementHeight(ent.pos[0], ent.pos[2], ent.pos[1], sceneData, ent.id);
    if (ent.pos[1] <= surfaceY) {
      ent.pos[1] = surfaceY;
      ent.targetPos = null;
      ent.targetRotY = undefined;
      if (t.restoreSolid) ent.solid = true;
      thrownList.splice(i, 1);
      if (onLand) onLand(ent);
    }
  }
}

/**
 * Guard deciding whether an incoming server `world_objects` snapshot should update
 * a client entity's position/carrier. Prevents throw/drop rubber-banding (object flying
 * back to player's hand and out again due to in-flight `/api/sync` snapshots!).
 */
export function shouldAcceptServerObjectSync(ent, wo, player, thrownList, nowMs) {
  if (!ent || !wo) return false;
  if (player && player.heldEntity === ent) return false;
  if (thrownList && thrownList.some((t) => t.entity === ent)) return false;
  if (ent._localControlUntil && nowMs < ent._localControlUntil) return false;
  // Never accept a stale snapshot claiming player_001 still holds an entity the player already released!
  if (wo.carrier_actor_id === 'player_001') return false;
  return true;
}

/**
 * Selects the best interactable or carryable world entity using:
 *   1. Camera look raycast (exact aiming)
 *   2. Forgiving proximity + forward-cone fallback (makes small tabletop props like
 *      the letter, key, cassette, flashlight and radio effortless to pick up in 3P/1P!).
 */
export function findBestWorldEntityTarget(player, sceneData, maxRange = 3.0) {
  if (!sceneData || !Array.isArray(sceneData.entities)) return null;

  const ex = player.x;
  const ey = player.y + (player.eyeSmoothY || 1.45) + (player.stepSmooth || 0);
  const ez = player.z;
  const cp = Math.cos(player.camPitch || 0);
  const ldx = Math.sin(player.camYaw || player.yaw) * cp;
  const ldy = Math.sin(player.camPitch || 0);
  const ldz = -Math.cos(player.camYaw || player.yaw) * cp;

  // Pass 1: Direct raycast (with generous padding on tiny handheld props!)
  let bestRayT = maxRange;
  let bestRayEnt = null;
  for (const e of sceneData.entities) {
    if (!e || e.disabled || e.interact_type) continue;
    const carryable = isEntityCarryable(e);
    if (!e.interactable && !carryable) continue;
    if (e.carrier_actor_id && e.carrier_actor_id !== 'player_001') continue; // currently in an NPC's hand
    const b = entityAABB(e);
    const extraPad = (e.tag === 'nsambo_prop' || e.kind === 9) ? 0.20 : 0.08;
    const pad = [b[0] - extraPad, b[1] - extraPad, b[2] - extraPad, b[3] + extraPad, b[4] + extraPad, b[5] + extraPad];
    const t = rayAABB(ex, ey, ez, ldx, ldy, ldz, pad);
    if (t >= 0 && t < bestRayT) {
      bestRayT = t;
      bestRayEnt = e;
    }
  }
  if (bestRayEnt) return bestRayEnt;

  // Pass 2: Forward proximity cone (critical in 3rd-person view for tabletop items like letter/flashlight/radio!)
  const fwdX = Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  let bestScore = Infinity;
  let bestNearEnt = null;

  for (const e of sceneData.entities) {
    if (!e || e.disabled || e.interact_type) continue;
    const carryable = isEntityCarryable(e);
    if (!e.interactable && !carryable) continue;
    if (e.carrier_actor_id && e.carrier_actor_id !== 'player_001') continue;

    const dx = e.pos[0] - player.x;
    const dy = (e.pos[1] + (e.size ? e.size[1] * 0.5 : 0.1)) - (player.y + 0.9);
    const dz = e.pos[2] - player.z;
    const distXZ = Math.hypot(dx, dz);
    const reach = (e.tag === 'nsambo_prop' || e.kind === 9) ? 2.35 : 2.10;
    if (distXZ > reach || Math.abs(dy) > 1.45) continue;

    // Must be roughly in front of the player (dot >= 0.20, ~78° cone) or very close (<0.95m)
    const dot = distXZ > 0.01 ? (dx * fwdX + dz * fwdZ) / distXZ : 1.0;
    if (dot < 0.20 && distXZ > 0.95) continue;

    // Prefer small portable props slightly over large tables/chairs behind them
    const priorityBias = (e.tag === 'nsambo_prop' || e.kind === 9) ? -0.35 : 0.0;
    const score = distXZ - dot * 0.55 + priorityBias;
    if (score < bestScore) {
      bestScore = score;
      bestNearEnt = e;
    }
  }

  return bestNearEnt;
}

/**
 * Formats the HUD focus prompt for a targeted world entity.
 */
export function formatEntityPrompt(ent) {
  if (!ent) return '';
  const carryable = isEntityCarryable(ent);
  if (ent.kind === 2) return `${ent.name} ${ent.state_open ? '[E: Fechar]' : '[E: Abrir]'}`;
  if (ent.kind === 6) return `${ent.name} [E: Sentar]${carryable ? ' · [G: Carregar]' : ''}`;
  if (ent.kind === 7) return `${ent.name} [E: Deitar / Descansar]`;
  if (ent.kind === 8) return `${ent.name} ${ent.state_open ? '[E: Fechar baú]' : '[E: Abrir baú]'}${carryable ? ' · [G: Carregar]' : ''}`;
  if (ent.kind === 9) return `${ent.name} ${ent.state_open ? '[E: Desligar rádio]' : '[E: Ligar rádio]'} · [G: Pegar na mão]`;
  if (isDirectPickupEntity(ent)) return `${ent.name} [E / G: Pegar na mão]`;
  if (carryable) return `${ent.name} [E: Examinar] · [G: Carregar]`;
  return `${ent.name} [E: Examinar]`;
}

/**
 * Formats the HUD prompt while Ana is carrying a world entity.
 */
export function formatHeldEntityPrompt(ent) {
  if (!ent) return '';
  const eid = String(ent.entity_id || ent.name || '').toLowerCase();
  if (ent.kind === 9 || eid.includes('radio')) {
    return `Na mão: ${ent.name} — [E: ${ent.state_open ? 'Desligar' : 'Ligar'} rádio] · [G: Pousar] · [Q: Atirar]`;
  }
  if (eid.includes('flashlight') || eid.includes('lanterna')) {
    return `Na mão: ${ent.name} — [E: ${ent.state_open ? 'Apagar' : 'Acender'} lanterna] · [G: Pousar] · [Q: Atirar]`;
  }
  if (eid.includes('notepage') || eid.includes('note') || eid.includes('carta')) {
    return `Na mão: ${ent.name} — [E: Ler nota] · [G: Pousar] · [Q: Atirar]`;
  }
  if (eid.includes('cassette')) {
    return `Na mão: ${ent.name} — [E: Usar no Rádio / Ver] · [G: Pousar] · [Q: Atirar]`;
  }
  if (eid.includes('key') || eid.includes('chave')) {
    return `Na mão: ${ent.name} — [E: Usar no Baú/Porta / Ver] · [G: Pousar] · [Q: Atirar]`;
  }
  return `A carregar: ${ent.name} — [E / G: Pousar] · [Q: Atirar]`;
}

/**
 * Uses an entity currently held in Ana's hand when the user presses [E].
 * Returns `{ handled: boolean, shouldDrop: boolean, message: string, toggledEntity?: object }`.
 */
export function useHeldWorldEntity(ent, player, sceneData) {
  if (!ent) return { handled: false, shouldDrop: false, message: '' };
  const eid = String(ent.entity_id || ent.name || '').toLowerCase();

  // 1. Radio in hand -> toggle music ON/OFF while carrying!
  if (ent.kind === 9 || eid.includes('radio')) {
    ent.state_open = !ent.state_open;
    return {
      handled: true,
      shouldDrop: false,
      toggledEntity: ent,
      message: ent.state_open
        ? 'Rádio Cúanda FM 98.4 ligado na mão (áudio acompanha a Ana)!'
        : 'Rádio desligado na mão.',
    };
  }

  // 2. Flashlight in hand -> toggle beam/light state!
  if (eid.includes('flashlight') || eid.includes('lanterna')) {
    ent.state_open = !ent.state_open;
    return {
      handled: true,
      shouldDrop: false,
      toggledEntity: ent,
      message: ent.state_open
        ? 'Lanterna acesa na mão direita! (feixe ativo)'
        : 'Lanterna apagada.',
    };
  }

  // 3. Torn Note / Letter in hand -> read text!
  if (eid.includes('notepage') || eid.includes('note') || eid.includes('carta')) {
    return {
      handled: true,
      shouldDrop: false,
      message: ent.interact_text || 'Nota lida na mão.',
    };
  }

  // 4. Cassette in hand -> if near Radio_01, toggle Radio ON!
  if (eid.includes('cassette') && sceneData && Array.isArray(sceneData.entities)) {
    const rad = sceneData.entities.find((o) => o.kind === 9);
    if (rad && Math.hypot(rad.pos[0] - player.x, rad.pos[2] - player.z) < 2.6) {
      rad.state_open = true;
      return {
        handled: true,
        shouldDrop: false,
        toggledEntity: rad,
        message: 'Colocaste a cassete no Rádio Cúanda FM — música ligada!',
      };
    }
    return {
      handled: true,
      shouldDrop: false,
      message: ent.interact_text || 'Cassete na mão — aproxima-te do Rádio e carrega [E] para tocar!',
    };
  }

  // 5. House Key in hand -> if near Chest_01 or Test_Door_01, toggle it!
  if ((eid.includes('key') || eid.includes('chave')) && sceneData && Array.isArray(sceneData.entities)) {
    let nearLock = null, bestD = 2.6;
    for (const o of sceneData.entities) {
      if (o.kind !== 2 && o.kind !== 8) continue;
      const d = Math.hypot(o.pos[0] - player.x, o.pos[2] - player.z);
      if (d < bestD) { bestD = d; nearLock = o; }
    }
    if (nearLock) {
      nearLock.state_open = !nearLock.state_open;
      return {
        handled: true,
        shouldDrop: false,
        toggledEntity: nearLock,
        message: `Usaste a chave em ${nearLock.name} (${nearLock.state_open ? 'aberto' : 'fechado'})!`,
      };
    }
    return {
      handled: true,
      shouldDrop: false,
      message: ent.interact_text || 'Chave na mão — aproxima-te do Baú ou da Porta e carrega [E]!',
    };
  }

  // 6. Other carried items (furniture, boxes) -> [E] drops cleanly in front
  return { handled: true, shouldDrop: true, message: '' };
}

/**
 * Client-side anti-teleport guard for NPC-carried props:
 * Returns true ONLY if the NPC is physically close enough to the prop (or was already
 * holding it on the previous frame) so props never visually fly across the map during catch-up!
 */
export function canNpcVisuallyHoldEntity(ent, carrierNpc, maxInitialGrabDist = 2.6) {
  if (!ent || !carrierNpc) return false;
  if (ent._lastVisualCarrier === carrierNpc.actor_id) return true;
  const dx = (ent.pos[0] || 0) - (carrierNpc.x || 0);
  const dz = (ent.pos[2] || 0) - (carrierNpc.z || 0);
  return Math.hypot(dx, dz) <= maxInitialGrabDist;
}
