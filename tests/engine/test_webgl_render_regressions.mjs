import assert from 'node:assert/strict';
import { FrustumCuller, GPUInstancedBoxRenderer, selectShadowViewProjection } from '../../engine/viewer/js/render_optimizer.js';

// Command-capture mock: checks submitted buffers/draws, not actual GPU pixels.
function mockGL() {
  const gl = {
    ARRAY_BUFFER: 1, ELEMENT_ARRAY_BUFFER: 2, DYNAMIC_DRAW: 3, FLOAT: 4,
    TRIANGLES: 5, TEXTURE_2D: 6, TEXTURE0: 7, TEXTURE2: 8, TEXTURE3: 9,
    draws: [], uploads: [], texture: null,
    createBuffer: () => ({}), createVertexArray: () => ({}),
    bindBuffer() {}, bufferData() {}, bindVertexArray() {}, enableVertexAttribArray() {},
    vertexAttribPointer() {}, vertexAttribDivisor() {}, useProgram() {}, uniformMatrix4fv() {},
    uniform1i() {}, uniform1f() {}, activeTexture() {},
    bindTexture(_target, texture) { this.texture = texture; },
    bufferSubData(_target, _offset, data) { this.uploads.push(Array.from(data)); },
    drawElementsInstanced(_mode, _indexCount, _type, _offset, count) {
      this.draws.push({ count, texture: this.texture, data: this.uploads.at(-1) });
    },
  };
  return gl;
}
const buffers = {count: 36, idxType: 10, posBuf: {}, normBuf: {}, uvBuf: {}, idxBuf: {}};
const culler = {testAABB: () => true};
const textures = new Map([['concrete', 'concreteTexture'], ['wood', 'woodTexture']]);
const common = { culler, camPos: [0, 0, 0], maxDist: 1000, focusId: null, pbrLib: {}, textures,
  instProg: {}, instLoc: {}, instShadowProg: {}, instShadowLoc: {}, lightVP: new Float32Array(16) };
const box = (id, x, material = 'concrete') => ({id, kind: 0, pos: [x,0,0], size: [2,2,2], material});
const gl = mockGL();
const renderer = new GPUInstancedBoxRenderer(gl, buffers, 2);
const entities = [box('a',1), box('b',2), box('c',3), box('d',4), box('e',5), box('f',6,'wood'), box('g',7,'wood'), box('h',8,'wood')];
renderer.rebuildFromEntities(entities);
let result = renderer.renderPass({...common, pass:'main', focusId:'e'});
assert.equal(result.instancesDrawn, 7);
assert.deepEqual(result.focusedFallback.map(x => x.id), ['e']); // focus lies after first full chunk
assert.deepEqual(gl.draws.map(d => d.count), [2,2,2,1]);
assert.deepEqual(gl.draws.map(d => d.texture), ['concreteTexture','concreteTexture','woodTexture','woodTexture']);
assert.deepEqual(gl.draws.flatMap(d => Array.from({length: d.count}, (_, i) => d.data[i*24+12])), [1,2,3,4,6,7,8]);
assert.equal(result.drawCalls, 4);
console.log('PASS main pass streams all visible instances and preserves material/focus');

gl.draws.length = gl.uploads.length = 0;
result = renderer.renderPass({...common, pass:'shadow'});
assert.equal(result.instancesDrawn, 8);
assert.equal(result.drawCalls, 4);
assert.deepEqual(gl.draws.map(d => d.count), [2,2,2,2]);
assert.deepEqual(gl.draws.flatMap(d => Array.from({length: d.count}, (_, i) => d.data[i*24+12])), [1,2,3,4,5,6,7,8]);
console.log('PASS shadow pass streams all instances across material groups');

gl.draws.length = gl.uploads.length = 0;
const noId = box(undefined, 9); renderer.rebuildFromEntities([noId]);
result = renderer.renderPass({...common, pass:'main', focusId:undefined});
assert.equal(result.instancesDrawn, 1);
assert.equal(result.focusedFallback.length, 0);
assert.throws(() => new GPUInstancedBoxRenderer(mockGL(), buffers, 0), RangeError);
console.log('PASS no implicit focus for missing IDs and invalid capacity rejected');

gl.draws.length = gl.uploads.length = 0;
const nearEdge = {...box('wall', 15), size: [12,2,2]};
const beyond = {...box('far', 17), size: [12,2,2]};
renderer.rebuildFromEntities([nearEdge, beyond]);
result = renderer.renderPass({...common, pass:'main', maxDist:10});
assert.equal(result.instancesDrawn, 1);
assert.equal(result.instancesCulled, 1);
assert.equal(gl.draws[0].data[12], 15);
console.log('PASS distance culling preserves walls with a nearby edge');

const previous = new Float32Array([1,2,3]); const next = new Float32Array([4,5,6]);
assert.equal(selectShadowViewProjection(previous, next, false), previous);
assert.equal(selectShadowViewProjection(previous, next, true), next);
assert.equal(selectShadowViewProjection(null, next, false), next);
console.log('PASS cached shadow map uses its original light matrix');

const f = new FrustumCuller();
f.setFromViewProjection(new Float32Array(16));
assert.equal(f.valid, false);
assert.equal(f.testAABB(100,100,100,101,101,101), true);
f.setFromViewProjection(new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]));
assert.equal(f.valid, true);
assert.equal(f.testAABB(100,100,100,101,101,101), false);
const bad = new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,NaN,0,0,1]);
f.setFromViewProjection(bad);
assert.equal(f.valid, false);
assert.equal(f.testAABB(100,100,100,101,101,101), true);
console.log('PASS invalid frustums fail open rather than incorrectly hiding geometry');
