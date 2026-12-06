import assert from 'node:assert/strict';
import * as THREE from '../../engine/viewer/js/three-webgpu.js';
import { createThreeMaterials, loadHouseProps } from '../../engine/viewer/js/webgpu_assets.js';
const materials = createThreeMaterials();
const a = materials.factory({pbrMat:'pbr_grass',color:[1,1,1],kind:0});
const b = materials.factory({pbrMat:'pbr_grass',color:[1,1,1],kind:0});
assert.equal(a,b); assert.equal(a.map.isDataTexture,true); assert.equal(a.map.image.width,64);
assert.equal(a.map.colorSpace,THREE.SRGBColorSpace);
console.log('PASS procedural Cúanda materials are reused and tagged sRGB');
const root = new THREE.Group(), model = new THREE.Group(); model.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial()));
let calls = 0;
const out = await loadHouseProps(root,[
 {model:'tree',pos:[1,2,3],rotY:.5,scale:2},
 {model:'tree',pos:[4,5,6],rotY:0,scale:1},
 {model:'missing',pos:[0,0,0],scale:1},
 {model:'tree',pos:[NaN,0,0]}
], async name => {calls++; if(name==='missing')throw new Error('not found'); return {scene:model};});
assert.equal(calls,2); assert.deepEqual([out.placed,out.omitted,out.errors.length],[2,2,1]);
assert.deepEqual(root.children[0].position.toArray(),[1,2,3]); assert.equal(root.children[0].rotation.y,.5);
assert.equal(root.children[0].scale.x,2); assert.notEqual(root.children[0],root.children[1]);
console.log('PASS GLB assets are cached, cloned, transformed and failures reported');
