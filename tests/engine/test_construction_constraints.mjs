import assert from 'node:assert/strict';
import { solidSubtractBoxes, verifySolidSet, boxIntersection } from '../../engine/viewer/js/cics_geometry_kernel.js';
import { ConstraintSolver, CONSTRAINT_CLASS, shannonEntropy, qualityScore } from '../../engine/viewer/js/cics_constraint_core.js';
import { raycastScene, shapeCastAABB, sweptDoorVolume, testSweptVolumeClearance, circulationPathClear, chairUsabilityCheck, makeBox, boxFromEntity } from '../../engine/viewer/js/cics_spatial_probe.js';

let passed = 0;
function test(name, fn) { fn(); console.log(`  PASS ${name}`); passed++; }
function variable(s, id, values = [0,1]) { s.addVariable(id, values); }
function rule(s, id, vars, check, cls = CONSTRAINT_CLASS.HARD) { s.addConstraint({ id, vars, check, cls }); }

test('Shannon and invalid weights', () => {
  assert.equal(shannonEntropy([0,1,2,3]), 2); assert.equal(shannonEntropy([0]), 0);
  assert.ok(Math.abs(shannonEntropy([0,1], [3,1]) - 0.8112781244591328) < 1e-12);
  assert.throws(() => shannonEntropy([0,1], [0,1]));
  assert.equal(qualityScore({C:1,A:1,U:1,V:1}), 1);
});
test('AC propagation chain and trace', () => {
  const s = new ConstraintSolver(); for (const id of ['a','b','c']) variable(s,id);
  rule(s,'ab',['a','b'], x => x.a === x.b); rule(s,'bc',['b','c'], x => x.b === x.c);
  const r = s.solve({ pinned: { a: 1 } }); assert.deepEqual(r.assignment, { a:1,b:1,c:1 });
  assert.ok(r.trace.some(e => e.type === 'ELIMINATED' && e.variable === 'c' && e.byConstraint === 'bc'));
  assert.equal(r.trace.find(e => e.type === 'DOMAIN_INIT').values.length,2);
  assert.ok(r.trace.some(e => e.type === 'PROPAGATION'));
});
test('contradictory pins cannot be accepted, including complete assignment', () => {
  const s = new ConstraintSolver(); variable(s,'a'); variable(s,'b'); rule(s,'eq',['a','b'], x=>x.a===x.b);
  const r = s.solve({pinned:{a:0,b:1}}); assert.equal(r.success,false); assert.ok(r.trace.some(e=>e.type==='CONTRADICTION'));
  const s2 = new ConstraintSolver(); variable(s2,'a'); assert.equal(s2.solve({pinned:{a:7}}).reason,'invalid_pin');
});
test('backtracking restores domains and finds alternative', () => {
  const s = new ConstraintSolver({seed: 1}); s.addVariable('a',[0,1],{weights:[9999,1]});
  for (const id of ['b','c','d']) variable(s,id,[0,1,2]);
  for (const id of ['b','c','d']) rule(s,'limit_'+id,['a',id], x=>x.a===1 || x[id]!==2);
  for (const [x,y] of [['b','c'],['c','d'],['d','b']]) rule(s,x+y,[x,y], a=>a[x]!==a[y]);
  const r=s.solve(); assert.equal(r.success,true); assert.equal(r.assignment.a,1); assert.ok(r.stats.backtracks>0); assert.ok(r.trace.some(e=>e.type==='CONTRADICTION')); assert.ok(r.trace.some(e=>e.type==='BACKTRACK'));
});
test('unsatisfiable cycle and soft cannot override hard', () => {
  const s = new ConstraintSolver(); for (const id of ['a','b','c']) variable(s,id);
  for (const [x,y] of [['a','b'],['b','c'],['a','c']]) rule(s,x+y,[x,y],a=>a[x]!==a[y]);
  rule(s,'beauty',['a'],()=>true,CONSTRAINT_CLASS.SOFT);
  const r=s.solve(); assert.equal(r.success,false); assert.equal(r.reason,'no_solution'); assert.ok(r.stats.backtracks>0);
});
test('rules raising errors do not silently become incompatibilities', () => {
  const s=new ConstraintSolver(); variable(s,'a'); rule(s,'bad',['a'],()=>{throw Error('rule bug')}); assert.throws(()=>s.solve(),/rule bug/);
});
test('seeded weighted decisions are reproducible and biased', () => {
  let zeros=0;
  for(let seed=0; seed<100; seed++){ const make=()=>{let s=new ConstraintSolver({seed});s.addVariable('x',[0,1],{weights:[9,1]});return s.solve().assignment.x;}; const a=make(); assert.equal(a,make()); if(a===0) zeros++; }
  assert.ok(zeros>75 && zeros<100, `zero choices ${zeros}`);
});
test('solver agrees with exhaustive search on random finite binary CSPs', () => {
  let x=42; const rnd=()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/2**32};
  for(let k=0;k<80;k++){
    const s=new ConstraintSolver({seed:k}); for(let i=0;i<4;i++) variable(s,''+i,[0,1,2]); const rules=[];
    for(let i=0;i<5;i++){const a=Math.floor(rnd()*4), b=(a+1+Math.floor(rnd()*3))%4; const table=Array.from({length:9},()=>rnd()<.55); rules.push({a,b,table}); rule(s,'r'+i,[''+a,''+b],v=>table[v[a]*3+v[b]]);}
    let exists=false; for(let n=0;n<81;n++){let v=[n%3,Math.floor(n/3)%3,Math.floor(n/9)%3,Math.floor(n/27)%3];if(rules.every(r=>r.table[v[r.a]*3+v[r.b]])){exists=true;break;}}
    const result=s.solve(); assert.equal(result.success,exists,`case ${k}`);
    if(result.success) assert.ok(rules.every(r=>r.table[result.assignment[r.a]*3+result.assignment[r.b]]));
  }
});
test('CSG cuts three real openings and conserves wall volume', () => {
  const wall={min:[0,0,0], max:[5,3,.24]};
  const openings=[{min:[.3,0,0],max:[1.3,2.2,.24]},{min:[2,.9,0],max:[2.9,2.1,.24]},{min:[3.7,.9,0],max:[4.6,2.1,.24]}];
  const solids=solidSubtractBoxes(wall,openings);
  assert.equal(verifySolidSet(solids,wall,openings).valid,true);
  for (const o of openings) for (const solid of solids) assert.equal(boxIntersection(o,solid),null);
  assert.ok(solids.some(b=>b.min[1]===0 && b.max[1]===.9));
});
test('raycast and shape cast find first obstacle', () => {
  const boxes=[{id:'far',box:makeBox(6,1,0,2,2,2)},{id:'near',box:makeBox(3,1,0,2,2,2)}];
  const hit=raycastScene([0,1,0],[1,0,0],boxes); assert.equal(hit.id,'near'); assert.equal(hit.t,2); assert.deepEqual(hit.normal,[-1,0,0]);
  const cast=shapeCastAABB(makeBox(0,1,0,1,1,1),[1,0,0],10,boxes); assert.equal(cast.hitId,'near'); assert.equal(cast.distance,1.5);
  assert.deepEqual(boxFromEntity({pos:[5,2,8],size:[2,3,4]}),{min:[4,2,6],max:[6,5,10]});
  const rotated=boxFromEntity({pos:[0,0,0],size:[4,2,1],rotation_y:Math.PI/2});
  assert.ok(Math.abs(rotated.max[0]-.5)<1e-10 && Math.abs(rotated.max[2]-2)<1e-10);
});
test('door sweep conservatively covers angles between samples', () => {
  const obstacle={id:'small',box:makeBox(.92,1,.19,.02,1,.02)};
  const samples=sweptDoorVolume([0,0,0],[1,0,0],1,2,.02,90,4);
  assert.equal(testSweptVolumeClearance(samples,[obstacle]).clear,false);
  assert.equal(testSweptVolumeClearance(samples,[{id:'far',box:makeBox(5,1,5,.2,1,.2)}]).clear,true);
});
test('circulation and chair pull-out detect obstacles in both directions', () => {
  assert.equal(circulationPathClear([0,0],[2,0],0,.2,[{id:'ob',box:makeBox(1,.5,0,.2,1,.2)}]).clear,false);
  assert.equal(circulationPathClear([0,0],[2,0],0,.2,[]).clear,true);
  const chair=makeBox(0,.45,0,.4,.9,.4);
  for (const direction of [[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]]) {
    const block={id:'wall',box:makeBox(-direction[0]*.65,.45,-direction[2]*.65,.2,.9,.2)};
    assert.equal(chairUsabilityCheck(chair,direction,[block]).usable,false);
    assert.equal(chairUsabilityCheck(chair,direction,[]).usable,true);
  }
});
console.log(`\n${passed} construction constraint/probe tests passed`);
