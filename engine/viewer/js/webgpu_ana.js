// Read-only Three.js bridge for Cúanda's non-standard 19-bone Ana GLB.
// The file contains JOINTS/WEIGHTS and cuandaRig metadata, but no glTF skin.
// We supply a Three Skeleton and feed it the existing, authoritative animation
// runtime's skin matrices; no gameplay or physics state is written here.
import * as THREE from './three-webgpu.js';
import { createCharacterAnimState, stepRetargetedAnimation, computeGroundedRigSkinMatrices } from './animation_runtime.js';

export function parseCuandaRig(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength < 20 || view.getUint32(0,true) !== 0x46546c67 || view.getUint32(4,true) !== 2 || view.getUint32(8,true) !== view.byteLength) throw new Error('GLB inválido');
  let off=12, json=null, bin=null;
  while (off+8<=view.byteLength) {
    const length=view.getUint32(off,true), type=view.getUint32(off+4,true); off+=8;
    if (off+length>view.byteLength) throw new Error('Chunk GLB truncado');
    if(type===0x4e4f534a)json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,off,length)));
    else if(type===0x004e4942)bin=new DataView(buffer,off,length);
    off+=length;
  }
  const rig=json?.extras?.cuandaRig, primitive=json?.meshes?.[0]?.primitives?.[0];
  if(!bin || !primitive || !rig || rig.joints?.length!==19 || rig.parents?.length!==19)throw new Error('Rig Cúanda de 19 ossos não encontrado');
  const counts={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}, bytes={5121:1,5123:2,5125:4,5126:4};
  const read = index => {
    const a=json.accessors?.[index], bv=json.bufferViews?.[a?.bufferView];
    const components=counts[a?.type], size=bytes[a?.componentType];
    if(!a || !bv || !components || !size || !Number.isSafeInteger(a.count) || a.count<0 || a.sparse)throw new Error('Accessor não suportado');
    const start=(bv.byteOffset||0)+(a.byteOffset||0), stride=bv.byteStride || components*size;
    const end=start+(a.count?((a.count-1)*stride+components*size):0);
    if(stride<components*size || start<0 || end>bin.byteLength || end>(bv.byteOffset||0)+bv.byteLength)throw new Error('Accessor fora do GLB');
    const out=new Float32Array(a.count*components);
    for(let i=0;i<a.count;i++)for(let c=0;c<components;c++){
      const p=start+i*stride+c*size;
      out[i*components+c]=a.componentType===5126?bin.getFloat32(p,true):a.componentType===5125?bin.getUint32(p,true):a.componentType===5123?bin.getUint16(p,true):bin.getUint8(p);
    }
    return out;
  };
  const attrs=primitive.attributes;
  const position=read(attrs.POSITION), normal=read(attrs.NORMAL), uv=read(attrs.TEXCOORD_0), joints=read(attrs.JOINTS_0), weights=read(attrs.WEIGHTS_0), index=read(primitive.indices);
  const vertices=position.length/3;
  if (!Number.isInteger(vertices) || normal.length!==vertices*3 || uv.length!==vertices*2 || joints.length!==vertices*4 || weights.length!==vertices*4 ||
      Array.from(joints).some(v=>!Number.isInteger(v)||v<0||v>=19) || Array.from(index).some(v=>!Number.isInteger(v)||v<0||v>=vertices)) throw new Error('Atributos do rig inconsistentes');
  let image=null;
  const imageDef=json.images?.[0], imageView=json.bufferViews?.[imageDef?.bufferView];
  if(imageView && (imageView.byteOffset||0)+imageView.byteLength<=bin.byteLength) image={bytes:buffer.slice(bin.byteOffset+(imageView.byteOffset||0),bin.byteOffset+(imageView.byteOffset||0)+imageView.byteLength), type:imageDef.mimeType || 'image/jpeg'};
  return {rig,position,normal,uv,joints,weights,index,image};
}

export function createAnaVisual(data, texture=null) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(data.position,3));
  geometry.setAttribute('normal',new THREE.Float32BufferAttribute(data.normal,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(data.uv,2));
  geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(data.joints,4));
  geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(data.weights,4));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(data.index),1));
  const material=new THREE.MeshStandardMaterial({color:0xffffff,roughness:.85,map:texture});
  const mesh=new THREE.SkinnedMesh(geometry,material); mesh.name='Ana (espelho do servidor)'; mesh.frustumCulled=false; mesh.visible=false;
  mesh.bindMode=THREE.DetachedBindMode;
  const bones=Array.from({length:19},()=>new THREE.Bone());
  const skeleton=new THREE.Skeleton(bones, bones.map(()=>new THREE.Matrix4()));
  // Existing runtime produces final skin matrices, not local bone transforms.
  // Prevent Three's default Skeleton.update() from overwriting them each frame.
  skeleton.update=()=>{};
  mesh.bind(skeleton,new THREE.Matrix4());
  for(let i=0;i<19;i++)new THREE.Matrix4().toArray(skeleton.boneMatrices,i*16);
  return {mesh,skeleton,rig:data.rig,anim:createCharacterAnimState(),snapshot:null,epoch:null,tick:-1};
}

export function applyAnaSnapshot(visual, state) {
  if (!state || !Number.isFinite(state.tick) || !Array.isArray(state.npcs)) return false;
  const ana=state.npcs.find(n=>n && n.id===2 && n.actor_id==='npc_ana');
  if (!ana || !Array.isArray(ana.pos) || ana.pos.length<3 || !ana.pos.slice(0,3).every(Number.isFinite) || !Number.isFinite(ana.yaw)) return false;
  if(visual.epoch===state.scene_epoch && state.tick<=visual.tick)return false;
  if (visual.epoch !== state.scene_epoch) visual.anim=createCharacterAnimState();
  visual.epoch=state.scene_epoch; visual.tick=state.tick; visual.snapshot=ana; visual.mesh.visible=true;
  return true;
}

export function stepAnaVisual(visual, pack, dt, sceneData=null) {
  const n=visual.snapshot;
  if(!n || !pack?.clips)return false;
  const velocity=Array.isArray(n.vel) && n.vel.length>=3 && n.vel.slice(0,3).every(Number.isFinite) ? Math.hypot(n.vel[0],n.vel[2]) : 0;
  const sample=stepRetargetedAnimation(visual.anim,pack,{speed:velocity,sitting:!!n.seated,lying:!!n.lying,carrying:!!n.held_entity_id,interacting:(n.reach_timer||0)>0.05,greeting:(n.wave_timer||0)>0.05},dt);
  if(!sample)return false;
  // Reuse the player's ground probes/leg IK only when a local collision scene is
  // available; held-item attachment and hand interactions are not ported.
  const result=computeGroundedRigSkinMatrices(visual.rig.joints,visual.rig.parents,sample,visual.anim,{
    dt,sceneData,x:n.pos[0],y:n.pos[1],z:n.pos[2],yaw:n.yaw,speed:velocity,
    enableIK:!!sceneData,sitting:!!n.seated,lying:!!n.lying,
  });
  visual.ikDiag=result.diag;
  visual.skeleton.boneMatrices.set(result.skinFlat);
  visual.mesh.position.set(n.pos[0], n.pos[1]+(n.lying ? .50 : 0),n.pos[2]);
  visual.mesh.rotation.y=-(n.lying ? Math.PI : n.yaw);
  if(n.lying) { visual.mesh.translateZ(-.10); visual.mesh.position.y-=.34; }
  return true;
}

export async function loadAnaVisual() {
  const [rigRes,packRes]=await Promise.all([fetch('/api/studio/model/ana_rigged.glb'),fetch('/api/anim-pack/ana_animations.json')]);
  if(!rigRes.ok || !packRes.ok)throw new Error(`Ana: GLB HTTP ${rigRes.status}; animação HTTP ${packRes.status}`);
  const data=parseCuandaRig(await rigRes.arrayBuffer()); const pack=await packRes.json();
  let texture=null;
  if(data.image) {
    const url=URL.createObjectURL(new Blob([data.image.bytes],{type:data.image.type}));
    try { texture=await new THREE.TextureLoader().loadAsync(url); texture.colorSpace=THREE.SRGBColorSpace; texture.flipY=false; }
    finally { URL.revokeObjectURL(url); }
  }
  return {visual:createAnaVisual(data,texture),pack};
}
