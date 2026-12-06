// Isolated local play test. It reuses the WebGL viewer's collision core; no
// simulation commands are sent to the shared server from this module.
import {createPlayerControllerState, updatePlayerCamera, updatePlayerAnaAnimation} from './player_controller.js';
import {createLocalPlayerPhysics} from './local_player_physics.js';
import {stepPlayerParkour} from './parkour_system.js';

export function createPreviewPlayer(world, keys = new Set(), getNpcs = () => []) {
  const spawn = world.spawn || [0, 0, 8.8];
  const p = Object.assign(createPlayerControllerState(spawn, world.spawn_yaw || 0), {
    coyote: 0, jbuf: 0, stepSmooth: 0,
  });
  const physics = createLocalPlayerPhysics({getScene: () => world, player:p, keys});
  return {p, physics, world, keys, getNpcs};
}

export function stepPreviewPlayer(play, dt, {forward=0, right=0, sprint=false, jump=false, jumpHeld=false, crouch=false} = {}) {
  const {p, physics} = play;
  p.stepSmooth *= Math.exp(-18 * dt);
  const fx = Math.sin(p.camYaw), fz = -Math.cos(p.camYaw);
  const rx = Math.cos(p.camYaw), rz = Math.sin(p.camYaw);
  let wx = fx*forward + rx*right, wz = fz*forward + rz*right;
  const wl = Math.hypot(wx,wz);
  if (wl > 1) { wx /= wl; wz /= wl; }
  const parkour=stepPlayerParkour(p, play.world, {fIn:forward,rIn:right,jumpPressed:jump,
    jumpHeld,crouchPressed:crouch,moveDirX:wx,moveDirZ:wz},dt);
  if (parkour.handled) {
    if (parkour.event === 'PARKOUR_CLIMB_COMPLETE' || parkour.event === 'PARKOUR_VAULT_COMPLETE') physics.depenetrateHorizontal();
    p.focusLabel = parkour.prompt || '';
    return;
  }
  physics.stepMovement(dt, wx, wz, wl, sprint, jump);
  physics.separateFromNpcs(play.getNpcs());
}

// Closing is refused when the
// player's body would overlap; changes are deliberately local and reversible.
export function interactPreviewDoor(play, doors) {
  const {p, physics} = play;
  let closest = null, best = 1.35;
  for (const entry of doors) {
    const e=entry.entity;
    if (!e || e.disabled || !e.interactable) continue;
    if (Math.abs(e.pos[1]-p.y)>2.45) continue;
    const dx = Math.max(0, Math.abs(p.x-e.pos[0])-e.size[0]/2);
    const dz = Math.max(0, Math.abs(p.z-e.pos[2])-e.size[2]/2);
    const distance = Math.hypot(dx,dz);
    if (distance < best) { best=distance; closest=entry; }
  }
  if (!closest) return 'Nenhuma porta ao alcance.';
  const e=closest.entity, open=!e.state_open;
  e.state_open=open;
  if (!open && physics.collidesAt(p.x,p.y,p.z)) {
    e.state_open=true;
    return 'Não é possível fechar: o jogador obstrui a porta.';
  }
  closest.localOverride=true;
  closest.targetAngle=open ? 1.54 : 0;
  return `${e.name || 'Porta'} ${open ? 'aberta' : 'fechada'} apenas nesta prévia.`;
}

// Discard sandbox changes, restoring the most recent server state (or the
// generated door's initial state). This only changes the local scene clone.
export function resetPreviewDoors(doors) {
  for (const entry of doors) {
    if (!entry.localOverride) continue;
    entry.localOverride=false;
    entry.entity.state_open=entry.serverOpen;
    entry.targetAngle=entry.serverOpen ? 1.54 : 0;
  }
}

export function updatePreviewPlayerVisual(play, visual, pack, dt) {
  const p=play.p;
  updatePlayerAnaAnimation(p,pack,visual.rig,play.world,dt);
  if (p.rigSkinFlat) visual.skeleton.boneMatrices.set(p.rigSkinFlat);
  visual.mesh.position.set(p.x,p.y+p.stepSmooth,p.z);
  visual.mesh.rotation.y=-p.yaw;
  visual.mesh.visible=true;
}

export function updatePreviewCamera(play, camera, dt) {
  const {eye,target}=updatePlayerCamera(play.p,play.world,dt);
  camera.position.set(...eye); camera.lookAt(...target);
}
