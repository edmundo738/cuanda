// Read-only Three.js adaptation of the existing Mateus/Kito 12-bone meshes.
// Geometry, material groups, animation pack and skin matrices are the same
// source as the WebGL viewer; Three.js performs vertex skinning on the GPU.
import * as THREE from './three-webgpu.js';
import {createSingleMeshCharacter, computeBoneSkinMatrices, MAT} from './character_mesh.js';
import {createLocomotionController, stepLocomotionController} from './character_animator.js';
import {createCharacterAnimState, evaluateSimpleRigFromPack} from './animation_runtime.js';

const IDENTITIES = new Map([[1, ['npc_mateus','male_short']], [3, ['npc_kito','male_cap']]]);
const validVec = value => Array.isArray(value) && value.length >= 3 && value.slice(0,3).every(Number.isFinite);
const defaultColors = {skin:[.42,.26,.16],shirt:[.7,.45,.22],pants:[.18,.2,.25]};

function palette(n) {
  const skin=validVec(n.skin)?n.skin:defaultColors.skin;
  const shirt=validVec(n.shirt)?n.shirt:defaultColors.shirt;
  const pants=validVec(n.pants)?n.pants:defaultColors.pants;
  return {
    [MAT.SKIN]:skin, [MAT.SKIN_SHADE]:[skin[0]*.9,skin[1]*.88,skin[2]*.86],
    [MAT.SHIRT]:shirt, [MAT.SHIRT_DARK]:shirt.map(v=>v*.82), [MAT.PANTS]:pants,
    [MAT.BELT]:[.18,.13,.10], [MAT.SHOE]:[.15,.14,.14], [MAT.HAIR]:[.12,.10,.09],
    [MAT.SCLERA]:[.97,.96,.94], [MAT.IRIS]:[.11,.07,.05], [MAT.LASH]:[.08,.05,.04],
    [MAT.LIPS]:[Math.min(1,skin[0]*.88+.14),skin[1]*.6,skin[2]*.58],
    [MAT.CAP]:[.18,.26,.42], [MAT.CAP_BRIM]:[.13,.19,.32],
  };
}

export function createSimpleNpcVisual(snapshot) {
  const identity=IDENTITIES.get(snapshot?.id);
  if (!identity || identity[0]!==snapshot.actor_id) throw new Error('NPC não reconhecido');
  const rig=createSingleMeshCharacter(identity[1]);
  const positions=[], colors=[], indices=[], weights=[];
  const p=palette(snapshot), color=new THREE.Color();
  for (const tri of rig.tris) {
    const rgb=p[tri.mat] || p[MAT.SKIN];
    color.setRGB(...rgb,THREE.SRGBColorSpace);
    for (const index of [tri.a,tri.b,tri.c]) {
      const v=rig.restVerts[index];
      positions.push(v.x,v.y,v.z); colors.push(color.r,color.g,color.b);
      indices.push(v.b0,v.b1,0,0); weights.push(v.w0,v.w1,0,0);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));
  geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  geometry.computeVertexNormals();
  const mesh=new THREE.SkinnedMesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.85}));
  mesh.name=identity[0]; mesh.visible=false; mesh.frustumCulled=false; mesh.bindMode=THREE.DetachedBindMode;
  const bones=Array.from({length:12},()=>new THREE.Bone());
  const skeleton=new THREE.Skeleton(bones,bones.map(()=>new THREE.Matrix4()));
  skeleton.update=()=>{}; mesh.bind(skeleton,new THREE.Matrix4());
  for(let i=0;i<12;i++)new THREE.Matrix4().toArray(skeleton.boneMatrices,i*16);
  mesh.matrixAutoUpdate=false;
  return {mesh,skeleton,rig,snapshot:null,epoch:null,tick:-1,loco:createLocomotionController(snapshot.id*1.9),anim:createCharacterAnimState(),pose:null};
}

export function applySimpleNpcSnapshot(visual, state) {
  if (!state || !Number.isSafeInteger(state.scene_epoch) || !Number.isFinite(state.tick) || !Array.isArray(state.npcs)) return false;
  const n=state.npcs.find(item=>item && item.actor_id===visual.mesh.name && IDENTITIES.get(item.id)?.[0]===item.actor_id);
  if (!n || !validVec(n.pos) || !Number.isFinite(n.yaw)) return false;
  if (visual.epoch===state.scene_epoch && state.tick<=visual.tick) return false;
  if (visual.epoch!==state.scene_epoch) {visual.anim=createCharacterAnimState();visual.loco=createLocomotionController(n.id*1.9);visual.pose=null;}
  visual.epoch=state.scene_epoch;visual.tick=state.tick;visual.snapshot=n;visual.mesh.visible=true;
  return true;
}

export function stepSimpleNpcVisual(visual, pack, dt) {
  const n=visual.snapshot;
  if (!n || !pack?.clips?.idle || !pack.clips.walk || !Number.isFinite(dt) || dt<=0) return false;
  const speed=validVec(n.vel)?Math.hypot(n.vel[0],n.vel[2]):0;
  stepLocomotionController(visual.loco,{speed,angularVel:n.angular_vel||0,accelFwd:n.accel_fwd||0,groundSlope:n.ground_slope||0,sitting:!!n.seated,lying:!!n.lying},dt);
  const target=evaluateSimpleRigFromPack(visual.anim,pack,visual.loco,{sitting:!!n.seated&&!n.lying,lying:!!n.lying,
    greeting:(n.wave_timer||0)>.05,carrying:!!n.held_entity_id,interacting:(n.reach_timer||0)>.05},dt);
  if (!visual.pose) visual.pose={...target};
  else {const k=1-Math.exp(-Math.max(.001,dt)*12);for(const key of Object.keys(target))visual.pose[key]=(visual.pose[key]||0)+(target[key]-(visual.pose[key]||0))*k;}
  const matrices=computeBoneSkinMatrices(visual.rig,visual.pose);
  for(let i=0;i<12;i++)visual.skeleton.boneMatrices.set(matrices[i],i*16);
  const root=new THREE.Matrix4().makeTranslation(...n.pos).multiply(new THREE.Matrix4().makeRotationY(-n.yaw));
  if(n.lying) root.multiply(new THREE.Matrix4().makeTranslation(0,.59,.04))
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI)).multiply(new THREE.Matrix4().makeRotationX(Math.PI*.5))
    .multiply(new THREE.Matrix4().makeTranslation(0,-.92,0));
  visual.mesh.matrix.copy(root); visual.mesh.matrixWorldNeedsUpdate=true;
  return true;
}

export async function loadSimpleNpcPack() {
  const response=await fetch('/api/anim-pack/simple_rig_animations.json');
  if(!response.ok)throw new Error(`Pack NPC HTTP ${response.status}`);
  const pack=await response.json();
  if (!pack?.clips?.idle || !pack.clips.walk)throw new Error('Pack NPC sem clips obrigatórios');
  return pack;
}
