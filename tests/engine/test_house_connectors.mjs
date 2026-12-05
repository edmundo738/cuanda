import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWfcModernHouseAndTerrain } from '../../engine/viewer/js/wfc_house_builder.js';
import { buildFacilityExpansion } from '../../engine/viewer/js/facility_world.js';
import { enforceGlobalSceneCoherence } from '../../engine/viewer/js/cuanda_coherence_engine.js';
import { connectSlabToWalls, auditSlabCoverage } from '../../engine/viewer/js/cics_architectural_connectors.js';
import { boxesIntersect, boxVolume } from '../../engine/viewer/js/cics_geometry_kernel.js';
import { solveCoherentWfc3D, generateCoherentWfcCityBlock } from '../../engine/viewer/js/cics_coherent_wfc.js';
let n=0;
function test(name,run){run();console.log(`  PASS ${name}`);n++;}
test('connector carves real solids at a T junction without moving the host',()=>{
 const wall={name:'host',solid:true,pos:[1,0,0],size:[.2,3,4]}, before=JSON.stringify(wall);
 const slab={min:[0,2, -1],max:[2,3,1]}, r=connectSlabToWalls(slab,[wall]);
 assert.equal(r.ok,true); assert.equal(JSON.stringify(wall),before); assert.equal(r.solids.length,2);
 assert.ok(Math.abs(r.solids.reduce((v,b)=>v+boxVolume(b),0)-3.6)<1e-9);
 for(const b of r.solids) assert.equal(boxesIntersect(b,{min:[.9,0,-2],max:[1.1,3,2]}),false);
});
test('coverage detects small missing connector and deliberate shaft is excluded',()=>{
 const entities=[{name:'F2_Slab_A',tag:'floor',solid:true,pos:[.5,0,.5],size:[1,1,1]}, {name:'F2_Slab_B',tag:'floor',solid:true,pos:[1.505,0,.5],size:[.99,1,1]}];
 const params={bounds:{minX:0,maxX:2,minZ:0,maxZ:1},y:.5,shaft:{minX:3,maxX:4,minZ:3,maxZ:4},entities};
 const r=auditSlabCoverage(params);assert.equal(r.valid,false); assert.ok(Math.abs(r.uncoveredArea-.01)<1e-8);
 params.shaft={minX:1,maxX:1.01,minZ:0,maxZ:1};assert.equal(auditSlabCoverage(params).valid,true);
});
test('actual house slab and wall connections survive runtime coherence processing',()=>{
 for (const seed of [1,2026,2049,9001]) {
  const house=buildWfcModernHouseAndTerrain(2600,seed);
  const scene=[...JSON.parse(fs.readFileSync('world/test_world/Test_Grounds.cuanda.json','utf8')).entities,...buildFacilityExpansion(1000).entities,...house.entities];
  house.sics.setSceneEntities(scene);
  assert.equal(house.sics.validate().geometryAudits.house_wall_joints.valid,true);
  assert.equal(house.sics.validate().geometryAudits.house_slab_joints.valid,true);
  enforceGlobalSceneCoherence({name:'house-test',entities:scene},{isNoir:false});
  const r=house.sics.validate();
  assert.equal(r.geometryAudits.house_wall_joints.valid,true,JSON.stringify(r.geometryAudits.house_wall_joints.issues));
  assert.equal(r.geometryAudits.house_slab_joints.valid,true,JSON.stringify(r.geometryAudits.house_slab_joints.issues));
  assert.equal(r.geometryAudits.house_stair.valid,true,JSON.stringify(r.geometryAudits.house_stair.issues));
 }
});
test('downstairs ceilings follow joined slabs with a separate plaster finish',()=>{
 const h=buildWfcModernHouseAndTerrain();
 for(const slab of h.entities.filter(e=>e.name.startsWith('F2_Slab_'))) {
  const lining=h.entities.find(e=>e.name===slab.name.replace('F2_Slab_','GF_Ceiling_'));assert.ok(lining,slab.name);
  assert.equal(lining.pbrMat,'pbr_plaster');assert.equal(lining.solid,false);
  assert.equal(lining.pos[0],slab.pos[0]);assert.equal(lining.pos[2],slab.pos[2]);
  assert.equal(lining.size[0],slab.size[0]);assert.equal(lining.size[2],slab.size[2]);
  assert.ok(Math.abs(lining.pos[1]+lining.size[1]-slab.pos[1])<1e-9);
 }
});
test('actual scene tampering is detected by the validator',()=>{
 const house=buildWfcModernHouseAndTerrain(), slab=house.entities.find(e=>e.name==='F2_Slab_SouthHall'); slab.solid=false;
 let r=house.sics.validate(); assert.equal(r.status,'FAIL'); assert.ok(r.violations.some(v=>v.code==='SLAB_COVERAGE_GAP'));
 slab.solid=true;
 const wall=house.entities.find(e=>e.name==='GF_Ext_West_Bath_R'); assert.ok(wall); wall.solid=false;
 r=house.sics.validate();assert.ok(r.violations.some(v=>v.code==='WALL_JUNCTION_GAP'));
});
test('coherent WFC rejects impossible and malformed mandatory pins',()=>{
 for(const [pins,code] of [
  [[{x:9,y:0,z:0,moduleId:'road_straight'}],'PIN_OUT_OF_BOUNDS'],
  [[{x:1,y:0,z:1,moduleId:'missing'}],'PIN_NO_MATCH'],
  [[{x:1,y:1,z:1,moduleId:'road_straight'}],'PIN_NO_MATCH'],
  [[{x:1,y:0,z:1,category:'road'},{x:1,y:0,z:1,category:'architecture'}],'PIN_NO_MATCH'],
  [[{x:.5,y:0,z:1,moduleId:'road_straight'}],'PIN_INVALID'],
  [{'bad-key':'road_straight'},'PIN_INVALID'],
 ]) {
  const r=solveCoherentWfc3D({pins});assert.equal(r.ok,false);assert.equal(r.error.code,code);assert.equal(r.grid.length,0);
  const generated=generateCoherentWfcCityBlock({pins});assert.equal(generated.ok,false);assert.equal(generated.entities.length,0);
 }
 const r=solveCoherentWfc3D({pins:[{x:1,y:0,z:1,moduleId:'road_straight',rot:0}]}); assert.equal(r.ok,true);assert.equal(r.grid[r.cellIndex(1,0,1)].id,'road_straight');
});
console.log(`\n${n} connector and pin tests passed`);
