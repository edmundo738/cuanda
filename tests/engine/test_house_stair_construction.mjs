import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildFacilityExpansion } from '../../engine/viewer/js/facility_world.js';
import { enforceGlobalSceneCoherence } from '../../engine/viewer/js/cuanda_coherence_engine.js';
import { buildWfcModernHouseAndTerrain } from '../../engine/viewer/js/wfc_house_builder.js';
import { solveStraightStair, auditStraightStair } from '../../engine/viewer/js/cics_stair_construction.js';
import { boxFromEntity, boxesOverlap } from '../../engine/viewer/js/cics_spatial_probe.js';
let count=0;
function test(name, fn) { fn(); count++; console.log(`  PASS ${name}`); }
const opts={bottom:.2,top:3.4,availableRun:5,width:1.8,x:-59.1,startZ:-3.6,seed:2026};
test('finite domains, propagation and constraints govern the built dimensions',()=>{
 const p=solveStraightStair(opts); assert.equal(p.success,true); assert.equal(p.steps,16); assert.ok(p.steps*p.tread<=5); assert.ok(p.rise<=.2+1e-9);
 assert.ok(p.trace.some(e=>e.type==='DOMAIN_INIT' && e.variable==='steps' && e.values.length>1));
 assert.ok(p.trace.some(e=>e.type==='ELIMINATED' && e.byConstraint==='riser'));
 assert.ok(p.trace.some(e=>e.type==='ELIMINATED' && e.byConstraint==='footprint'));
});
test('rejects impossible dimensions instead of silently placing invalid steps',()=>{
 let p=solveStraightStair({...opts,availableRun:2}); assert.equal(p.success,false); assert.ok(p.trace.some(e=>e.type==='CONTRADICTION'));
 assert.equal(solveStraightStair({...opts,width:.8}).success,false);
 assert.equal(solveStraightStair({...opts,top:0}).reason,'invalid_dimensions');
});
test('existing house consumes the chosen flight and geometrically checks real entities across seeds',()=>{
 for (let seed=0; seed<12; seed++) {
  const h=buildWfcModernHouseAndTerrain(2600,seed), stair=h.construction.stair, audit=h.construction.stairGeometryAudit;
  assert.equal(audit.valid,true,JSON.stringify(audit.issues)); assert.equal(h.sicsReport.status,'PASS');
  assert.equal(audit.checkedSteps,stair.steps); assert.equal(audit.landing,'F2_Slab_NorthLanding');
  const steps=h.entities.filter(e=>/^House_Stair_Step_\d+$/.test(e.name));
  assert.equal(steps.length,stair.steps);
  for(let i=1;i<steps.length;i++) assert.equal(boxesOverlap(boxFromEntity(steps[i-1]),boxFromEntity(steps[i])),false);
  const north=h.entities.find(e=>e.name==='F2_Slab_NorthLanding'); assert.ok(Math.abs(north.pos[2]+north.size[2]/2-stair.endZ)<1e-8);
  assert.ok(stair.trace.some(e=>e.type==='GEOMETRY_VALIDATION' && e.result.valid));
 }
});
test('global coherence cannot silently break the real stair landing',()=>{
 const h=buildWfcModernHouseAndTerrain(), base=JSON.parse(fs.readFileSync('world/test_world/Test_Grounds.cuanda.json','utf8'));
 const scene=[...base.entities,...buildFacilityExpansion(1000).entities,...h.entities]; h.sics.setSceneEntities(scene);
 const landing=h.entities.find(e=>e.name==='F2_Slab_NorthLanding'), before=JSON.stringify([landing.pos,landing.size]);
 enforceGlobalSceneCoherence({name:'Main',entities:scene},{isNoir:false});
 assert.equal(JSON.stringify([landing.pos,landing.size]),before);
 assert.equal(h.sics.validate().geometryAudits.house_stair.valid,true);
});
test('scene edits are reaudited by the same SICS validator',()=>{
 const h=buildWfcModernHouseAndTerrain(), s=h.construction.stair;
 h.entities.push({name:'Artificial_Head_Obstacle',tag:'structure',solid:true,pos:[s.x,s.bottom+1.1,s.startZ-.15],size:[.3,.3,.2]});
 let r=h.sics.validate(); assert.equal(r.status,'FAIL'); assert.ok(r.violations.some(v=>v.code==='HEADROOM_BLOCKED' && v.blockingId==='Artificial_Head_Obstacle'));
 h.entities.pop(); assert.equal(h.sics.validate().status,'PASS');
 const landing=h.entities.find(e=>e.name==='F2_Slab_NorthLanding'); landing.solid=false;
 r=h.sics.validate(); assert.ok(r.violations.some(v=>v.code==='UPPER_LANDING_MISSING')); landing.solid=true;
 const step=h.entities.find(e=>e.name==='House_Stair_Step_2'); step.pos[2]+=.1;
 r=h.sics.validate(); assert.ok(r.violations.some(v=>v.code==='STEP_GEOMETRY'));
});
test('geometric audit detects previous 3 cm overlapping treads',()=>{
 let h=buildWfcModernHouseAndTerrain(); for(const e of h.entities.filter(e=>/^House_Stair_Step_\d+$/.test(e.name))) e.size[2]+=.03;
 assert.ok(auditStraightStair(h.construction.stair,h.entities).issues.some(i=>i.code==='STEP_OVERLAP'));
});
console.log(`\n${count} stair construction tests passed`);
