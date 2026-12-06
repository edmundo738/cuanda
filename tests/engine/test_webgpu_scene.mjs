import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../../engine/viewer/js/three-webgpu.js';
import { composePreviewScene, createThreeScene, createRampGeometry, createDoorVisual, createFurnitureVisual } from '../../engine/viewer/js/webgpu_scene.js';

assert.equal(THREE.REVISION, '187');
assert.equal(typeof THREE.WebGPURenderer, 'function');
const base = JSON.parse(fs.readFileSync('world/test_world/Test_Grounds.cuanda.json', 'utf8'));
const before = JSON.stringify(base);
const combined = composePreviewScene(base);
assert.equal(JSON.stringify(base), before, 'composition must not mutate authoritative source');
assert.ok(combined.scene.entities.length > 600);
assert.ok(combined.scene.entities.some(e => e.houseZone));
assert.ok(combined.missingStaticProps > 0);
const converted = createThreeScene(combined.scene);
assert.ok(converted.report.boxes > 500);
assert.ok(converted.report.omitted > 0, 'unsupported geometry must be reported');
assert.equal(converted.report.boxes + converted.report.ramps + converted.report.doors + converted.report.furniture + converted.report.meshes + converted.report.invisible + converted.report.omitted, combined.scene.entities.length);
console.log('PASS composite house and facility are read-only and all visible/omitted entities are accounted for');

const fixture = {entities: [
  {id:1, entity_id:'wall', kind:0, pos:[10,2,20], size:[4,3,2], rotation_y:Math.PI/2, color:[1,.5,.25]},
  {id:2, entity_id:'glass', kind:11, isGlass:true, alpha:0.4, pos:[0,1,0],size:[1,2,.1]},
  {id:3, kind:4, pos:[0,0,0],size:[1,1,1]},
  {id:4, kind:0, pos:[0,0,0],size:[0,1,1]},
  {id:5, kind:0, invisibleCollider:true, pos:[0,0,0],size:[1,1,1]},
  {id:6, kind:0, mesh_index:0, pos:[3,4,5],size:[1,1,1],glb_scale:2}
], meshes:[{positions:[0,0,0,1,0,0,0,1,0], indices:[0,1,2], uvs:[0,0,1,0,0,1]}]};
const result = createThreeScene(fixture);
assert.deepEqual([result.report.boxes,result.report.ramps,result.report.meshes,result.report.invisible,result.report.omitted], [2,1,1,1,1]);
const instanced = result.root.children.find(o => o.userData.entityIds?.includes('wall'));
const matrix = new THREE.Matrix4(); instanced.getMatrixAt(0,matrix);
const p = new THREE.Vector3(); const q = new THREE.Quaternion(); const scale = new THREE.Vector3(); matrix.decompose(p,q,scale);
assert.deepEqual(p.toArray(),[10,3.5,20]);
assert.deepEqual(scale.toArray().map(v=>Math.round(v)),[4,3,2]);
assert.ok(Math.abs(new THREE.Euler().setFromQuaternion(q,'YXZ').y - Math.PI/2) < 1e-6);
const glass = result.root.children.find(o => o.userData.entityIds?.includes('glass'));
assert.equal(glass.material.transparent,true); assert.equal(glass.material.depthWrite,false);
assert.equal(glass.material.opacity,.4);
const mesh = result.root.children.find(o => o.isMesh && !o.isInstancedMesh && o.position.x === 3);
assert.deepEqual(mesh.position.toArray(),[3,4,5]); assert.deepEqual(mesh.scale.toArray(),[2,2,2]);
assert.ok(mesh.geometry.getAttribute('normal'));
console.log('PASS transforms, glass, server mesh and unsupported-kind accounting');

for (let dir=0; dir<4; dir++) {
  const g = createRampGeometry(dir), a = g.getAttribute('position');
  assert.equal(a.count,14);
  // High end points toward -Z, +Z, +X, -X, matching the physics convention.
  let highX=0, highZ=0, count=0;
  for(let i=0;i<a.count;i++) if(a.getY(i)>.99){highX+=a.getX(i);highZ+=a.getZ(i);count++;}
  assert.ok(count>0);
  if(dir===0) assert.ok(highZ/count<-.49);
  if(dir===1) assert.ok(highZ/count>.49);
  if(dir===2) assert.ok(highX/count>.49);
  if(dir===3) assert.ok(highX/count<-.49);
}
console.log('PASS all four ramp directions match the physics convention');

const door = createDoorVisual({kind:2,pos:[10,0,20],size:[2,2,.1],hingeSide:1,swingSign:-1,animAngle:.4,hasGlassPanel:true});
assert.deepEqual(door.position.toArray(),[11,0,20]);
assert.ok(Math.abs(door.rotation.y+.4)<1e-9);
assert.equal(door.children[0].children.length, 5, 'framed leaf must retain a separate transparent insert');
assert.equal(door.children[0].children[4].material.transparent, true);
console.log('PASS static hinged door preserves pivot, swing sign and glass insert');

const chair = createFurnitureVisual({kind:6,houseZone:true,seatStyle:'chair',pos:[3,0,1],size:[.5,.45,.5],seatSurfaceY:.45,rotation_y:1});
assert.equal(chair.children.length,6); assert.equal(chair.rotation.y,-1);
assert.ok(chair.children.slice(0,4).every(m=>m.scale.x < .05));
const table = createFurnitureVisual({kind:5,pos:[0,0,0],size:[2,.8,1],rotation_y:0});
assert.equal(table.children.length,6);
const bed = createFurnitureVisual({kind:7,houseZone:true,pos:[0,0,0],size:[2,.55,2],rotation_y:0});
assert.equal(bed.children.length,5);
console.log('PASS static furniture keeps separate legs, cushions and headboard');
