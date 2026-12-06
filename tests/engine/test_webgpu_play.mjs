import assert from 'node:assert/strict';
import {createPreviewPlayer, stepPreviewPlayer, interactPreviewDoor, resetPreviewDoors, updatePreviewPlayerVisual} from '../../engine/viewer/js/webgpu_play.js';
import {createThreeScene} from '../../engine/viewer/js/webgpu_scene.js';
import {createWorldMirror,applyWorldSnapshot,stepDoorVisuals} from '../../engine/viewer/js/webgpu_world_mirror.js';
import {createAnaVisual,parseCuandaRig} from '../../engine/viewer/js/webgpu_ana.js';
import fs from 'node:fs';
const dt=1/60;
const door={id:2,entity_id:'door',name:'Porta',kind:2,tag:'door',solid:true,interactable:true,pos:[0,0,-2],size:[2,2,.2],state_open:false};
const world={scene_epoch:1,spawn:[0,0,0],spawn_yaw:0,entities:[
 {id:1,entity_id:'floor',kind:0,solid:true,pos:[0,-.2,0],size:[12,.2,12]},door,
]};
const original=structuredClone(world);
const built=createThreeScene(world,{authoritativeEntities:original.entities});
const mirror=createWorldMirror(1,built.mirrorEntries);
const play=createPreviewPlayer(world);
for(let i=0;i<120;i++)stepPreviewPlayer(play,dt,{forward:1});
assert.ok(play.p.z > -1.57 && play.p.z < -1.45, 'closed door blocks player');
assert.match(interactPreviewDoor(play,built.doorEntries),/aberta/);
assert.equal(door.state_open,true);stepDoorVisuals(built.doorEntries,1);
assert.equal(built.doorEntries[0].visual.rotation.y,1.54);
applyWorldSnapshot(mirror,{scene_epoch:1,tick:1,world_objects:[{id:2,entity_id:'door',state_open:false}]});
assert.equal(door.state_open,true,'local override is not overwritten by read-only snapshots');
for(let i=0;i<25;i++)stepPreviewPlayer(play,dt,{forward:1});
assert.ok(play.p.z < -1.9,'open door allows passage');
assert.match(interactPreviewDoor(play,built.doorEntries),/obstrui/);
assert.equal(door.state_open,true,'cannot close on player');
for(let i=0;i<60;i++)stepPreviewPlayer(play,dt,{forward:1});
assert.match(interactPreviewDoor(play,built.doorEntries),/fechada|alcance/);
resetPreviewDoors(built.doorEntries);
assert.equal(door.state_open,false,'exit restores latest server door state');
assert.equal(original.entities[1].state_open,false,'server source never modified');
const jump=createPreviewPlayer({spawn:[5,0,0],spawn_yaw:0,entities:[world.entities[0]]});
stepPreviewPlayer(jump,dt,{jump:true});
assert.ok(jump.p.y>0 && jump.p.vy>0,'jump rises');
for(let i=0;i<80;i++)stepPreviewPlayer(jump,dt,{});
assert.ok(jump.p.grounded && Math.abs(jump.p.y)<.001,'jump lands on floor');
const bodies=[{x:0,y:0,z:-1.5,lying:false}];
const npcWorld={spawn:[0,0,0],entities:[world.entities[0]]};
const npcPlayer=createPreviewPlayer(npcWorld,new Set(),()=>bodies);
for(let i=0;i<120;i++)stepPreviewPlayer(npcPlayer,dt,{forward:1});
assert.ok(npcPlayer.p.z > -.83,'player is separated from standing NPC at reported position');
assert.deepEqual(bodies,[{x:0,y:0,z:-1.5,lying:false}],'NPC is not modified');
bodies[0].lying=true;
for(let i=0;i<90;i++)stepPreviewPlayer(npcPlayer,dt,{forward:1});
assert.ok(npcPlayer.p.z < -1.5,'lying NPC is not treated as standing collider');
const wallWorld={spawn:[-.058,0,0],entities:[world.entities[0],{kind:0,solid:true,pos:[-.5,0,0],size:[.2,2,2]}]};
const wallPlayer=createPreviewPlayer(wallWorld);
wallPlayer.physics.separateFromNpcs([{x:.2,y:0,z:0}]);
assert.ok(Math.abs(wallPlayer.p.x+.058)<1e-9,'NPC separation cannot push the player into a wall');
const rampWorld={spawn:[0,0,.5],entities:[world.entities[0],{kind:4,solid:true,pos:[0,0,-2],size:[2,1,4],ramp_dir:0}]};
const rampPlayer=createPreviewPlayer(rampWorld);let maxHeight=0;
for(let i=0;i<150;i++){stepPreviewPlayer(rampPlayer,dt,{forward:1});maxHeight=Math.max(maxHeight,rampPlayer.p.y);}
assert.ok(maxHeight>.7 && rampPlayer.p.grounded, 'shared collision follows real ramp surface');
const parkourWorld={spawn:[10.95,0,11.2],spawn_yaw:Math.PI/2,entities:[
 {id:10,tag:'ground',kind:0,solid:true,pos:[11,-1,11],size:[20,1,20]},
 {id:11,name:'Muro baixo',tag:'parkour_wall',kind:0,solid:true,pos:[11.8,0,11.2],size:[.45,1.05,3.6]},
]};
const parkourPlayer=createPreviewPlayer(parkourWorld);let parkourActive=false, peak=0;
for(let i=0;i<70;i++){
  stepPreviewPlayer(parkourPlayer,dt,{forward:1,jump:i===0,jumpHeld:i<5});
  parkourActive ||= parkourPlayer.p.parkour.state==='vault';peak=Math.max(peak,parkourPlayer.p.y);
}
assert.ok(parkourActive && peak>1.05 && parkourPlayer.p.x>12.35,'real parkour state machine vaults a wall');
const buffer=fs.readFileSync('assets/studio_models/ana_rigged.glb');
const rig=parseCuandaRig(buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength));
const visual=createAnaVisual(rig);
const pack=JSON.parse(fs.readFileSync('assets/animation_library/integrated/ana_animations.json'));
updatePreviewPlayerVisual(jump,visual,pack,dt);
assert.ok(jump.p.rigSkinFlat?.length === 19*16 && visual.mesh.visible, 'real animated player and IK runtime');
const garage={id:7,entity_id:'garage',name:'Garagem',kind:2,solid:true,interactable:true,garageDoor:true,pos:[0,0,-2],size:[3,2.4,.2],state_open:false};
const gw={spawn:[0,0,-.7],entities:[world.entities[0],garage]};
const gb=createThreeScene(gw);const gp=createPreviewPlayer(gw);
assert.match(interactPreviewDoor(gp,gb.doorEntries),/aberta/);stepDoorVisuals(gb.doorEntries,1);
assert.equal(gb.doorEntries[0].visual.rotation.y,0);
assert.ok(Math.abs(gb.doorEntries[0].visual.position.y - 2.25)<1e-6,'garage rises instead of swinging');
console.log('PASS shared client physics, wall/door collision, safe interaction, snapshot override, jump, actual animated rig');
