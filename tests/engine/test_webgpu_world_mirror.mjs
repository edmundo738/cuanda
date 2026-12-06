import assert from 'node:assert/strict';
import * as THREE from '../../engine/viewer/js/three-webgpu.js';
import {createThreeScene} from '../../engine/viewer/js/webgpu_scene.js';
import {createWorldMirror, applyWorldSnapshot, stepWorldMirror} from '../../engine/viewer/js/webgpu_world_mirror.js';

const entities = [
 {id:1,entity_id:'door',tag:'door',kind:2,pos:[0,0,0],size:[2,2,.1],state_open:false},
 {id:2,entity_id:'chair',tag:'furniture',kind:6,pos:[1,0,0],size:[.5,1,.5]},
 {id:3,entity_id:'prop',tag:'nsambo_prop',kind:1,mesh_index:0,pos:[2,0,0],size:[1,1,1]},
 {id:4,entity_id:'box',tag:'domestic',kind:0,pos:[3,0,0],size:[1,2,1]},
 {id:5,entity_id:'fixed',tag:'ground',kind:0,pos:[5,0,0],size:[1,1,1]},
];
const meshes=[{positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}];
const input=structuredClone(entities);
const original=JSON.stringify(input);
const built=createThreeScene({entities:[...entities,{id:6,entity_id:'generated',kind:2,pos:[0,0,2],size:[1,2,.1]}],meshes}, {authoritativeEntities:input});
const mirror=createWorldMirror(7,built.mirrorEntries);
assert.equal(mirror.entries.has(6),false);
const state={scene_epoch:7,tick:10,world_objects:[
 {id:1,entity_id:'door',state_open:true,pos:[0,0,0],rotation_y:0},
 {id:2,entity_id:'chair',pos:[4,1,2],rotation_y:1},
 {id:3,entity_id:'prop',pos:[6,2,3],rotation_y:2,carrier_actor_id:'npc_ana'},
 {id:4,entity_id:'box',pos:[8,3,4],rotation_y:.3},
 {id:5,entity_id:'fixed',pos:[100,100,100],rotation_y:1},
 {id:6,entity_id:'generated',state_open:true},
]};
const before=JSON.stringify(state);
assert.equal(applyWorldSnapshot(mirror,state),'applied');
assert.equal(JSON.stringify(state),before,'snapshot must remain untouched');
assert.deepEqual(mirror.entries.get(2).visual.position.toArray(),[4,1,2]);
assert.equal(mirror.entries.get(2).visual.rotation.y,-1);
assert.deepEqual(mirror.entries.get(3).visual.position.toArray(),[6,2,3]);
assert.equal(mirror.entries.get(3).visual.rotation.y,2);
let matrix=new THREE.Matrix4();mirror.entries.get(4).visual.getMatrixAt(0,matrix);
let pos=new THREE.Vector3().setFromMatrixPosition(matrix);assert.deepEqual(pos.toArray(),[8,4,4]);
assert.ok(mirror.entries.get(4).visual.boundingSphere.containsPoint(pos));
mirror.entries.get(5).visual.getMatrixAt(mirror.entries.get(5).visual.userData.entityIds.indexOf('fixed'),matrix);pos.setFromMatrixPosition(matrix);assert.deepEqual(pos.toArray(),[5,.5,0]);
stepWorldMirror(mirror,1);assert.equal(mirror.entries.get(1).visual.rotation.y,1.54);
assert.equal(applyWorldSnapshot(mirror,{...state,tick:9,world_objects:[{id:1,entity_id:'door',state_open:false}]}),'stale');
assert.equal(applyWorldSnapshot(mirror,{...state,tick:11,world_objects:[{id:1,entity_id:'wrong',state_open:false},{id:2,entity_id:'chair',pos:[NaN,0,0],rotation_y:0}]}),'applied');
stepWorldMirror(mirror,1);assert.equal(mirror.entries.get(1).visual.rotation.y,1.54);
assert.deepEqual(mirror.entries.get(2).visual.position.toArray(),[4,1,2]);
assert.equal(applyWorldSnapshot(mirror,{...state,scene_epoch:8,tick:1}),'scene_changed');
assert.equal(applyWorldSnapshot(mirror,{...state,tick:12}),'stale');
assert.equal(JSON.stringify(input),original,'original scene is not mutated');
assert.deepEqual(entities[1].pos,[4,1,2], 'local collision scene follows the visual');
assert.equal(entities[0].state_open,true);
console.log('PASS read-only server object transforms, door easing, identity, epochs and stale/invalid snapshots');
