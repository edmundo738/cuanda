// Read-only projection of server world_objects onto existing Three.js visuals.
// This never writes to the world and does not implement interaction or physics.
export function createWorldMirror(sceneEpoch, entries) {
  return {sceneEpoch, entries, tick: -1, staleScene: false};
}

export function applyWorldSnapshot(mirror, state) {
  if (!state || !Number.isSafeInteger(state.scene_epoch) || !Number.isFinite(state.tick) || !Array.isArray(state.world_objects)) return 'invalid';
  // A scene reload may reuse numeric IDs. Never apply the new epoch to old geometry.
  if (state.scene_epoch !== mirror.sceneEpoch) { mirror.staleScene = true; return 'scene_changed'; }
  if (mirror.staleScene || state.tick <= mirror.tick) return 'stale';
  mirror.tick = state.tick;
  for (const item of state.world_objects) {
    const entry = mirror.entries.get(item.id);
    if (!entry || item.entity_id !== entry.entityId) continue;
    if (entry.type === 'door' && typeof item.state_open === 'boolean') {
      entry.serverOpen = item.state_open;
      if (!entry.localOverride) {
        entry.targetAngle = item.state_open ? 1.54 : 0;
        if (entry.entity) entry.entity.state_open = item.state_open;
      }
    }
    // Match the old client's portable-object policy. Other objects can have
    // visual-only adjustments in composition, so don't snap them to server pos.
    if (!['nsambo_prop', 'domestic', 'furniture'].includes(entry.tag) && !item.carrier_actor_id) continue;
    if (!Array.isArray(item.pos) || item.pos.length < 3 || !item.pos.slice(0,3).every(Number.isFinite) || !Number.isFinite(item.rotation_y)) continue;
    entry.move(item.pos, item.rotation_y);
  }
  return 'applied';
}

export function stepDoorVisuals(entries, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  for (const entry of entries) {
    if (entry.type !== 'door') continue;
    entry.angle += (entry.targetAngle - entry.angle) * Math.min(1, dt * 8.5);
    if (entry.entity?.garageDoor) {
      entry.visual.position.y = (entry.entity.closedY ?? entry.entity.pos[1]) + (entry.angle / 1.54) * Math.max(2.1,entry.entity.size[1]-.15);
    } else entry.visual.rotation.y = entry.swing * entry.angle;
  }
}

export function stepWorldMirror(mirror, dt) {
  if (!mirror.staleScene) stepDoorVisuals(mirror.entries.values(), dt);
}
