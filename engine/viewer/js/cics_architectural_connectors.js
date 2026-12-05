/** Axis-aligned slab/wall connectors. All units metres; no mesh/structural claim. */
import { solidSubtractBoxes, boxesIntersect, verifySolidSet, boxVolume } from './cics_geometry_kernel.js?v=9.0';
import { boxFromEntity } from './cics_spatial_probe.js?v=9.0';

/** Subtract actual occupied wall boxes from a slab. Never move existing walls. */
export function connectSlabToWalls(baseBox, wallEntities) {
  const cutters = wallEntities.filter(e => e.solid && e.pos && e.size).map(boxFromEntity).filter(b => boxesIntersect(baseBox,b));
  const solids = solidSubtractBoxes(baseBox, cutters);
  const integrity = verifySolidSet(solids);
  const remainingOverlap = solids.some(s => cutters.some(c => boxesIntersect(s,c)));
  if (!integrity.valid || remainingOverlap || !solids.length) return {ok:false, reason:'SLAB_WALL_CONNECTOR_INVALID', solids, integrity};
  return {ok:true, solids, integrity, cutterCount:cutters.length};
}

/** Exact rectangle coverage using 3D box subtraction on a thin horizontal slice.
 * Walls and the intentional stair shaft count as occupied. This checks only the
 * specified footprint/elevation and AABB solids, not material, load or gameplay. */
export function auditSlabCoverage({ bounds, y, shaft, entities }) {
  const slice={min:[bounds.minX,y,bounds.minZ],max:[bounds.maxX,y+.001,bounds.maxZ]};
  const solids=entities.filter(e=>e.solid && e.pos && e.size && (e.name.startsWith('F2_Slab_') || (e.tag==='wall' && e.name.startsWith('GF_')))).map(boxFromEntity).filter(b=>boxesIntersect(slice,b));
  const intentionalShaft={min:[shaft.minX,y,shaft.minZ],max:[shaft.maxX,y+.001,shaft.maxZ]};
  const uncovered=solidSubtractBoxes(slice,[...solids,intentionalShaft]);
  const holes=uncovered.filter(b=>boxVolume(b)>.00000001).map(b=>({min:b.min,max:b.max,area:(b.max[0]-b.min[0])*(b.max[2]-b.min[2])}));
  const slabs=entities.filter(e=>e.solid && e.pos && e.size && e.name.startsWith('F2_Slab_'));
  const walls=entities.filter(e=>e.solid && e.pos && e.size && e.tag==='wall' && e.name.startsWith('GF_'));
  const collisions=[];
  for (const slab of slabs) for (const wall of walls) if (boxesIntersect(boxFromEntity(slab),boxFromEntity(wall))) collisions.push({code:'SLAB_WALL_OVERLAP',slab:slab.name,obstacle:wall.name});
  for (let i=0;i<slabs.length;i++) for (let j=i+1;j<slabs.length;j++) if (boxesIntersect(boxFromEntity(slabs[i]),boxFromEntity(slabs[j]))) collisions.push({code:'SLAB_OVERLAP',slab:slabs[i].name,obstacle:slabs[j].name});
  const issues=[...holes.map(h=>({code:'SLAB_COVERAGE_GAP',...h})),...collisions];
  return {valid:issues.length===0, issues, uncoveredArea:holes.reduce((n,h)=>n+h.area,0), sliceY:y, scope:'horizontal AABB slab/wall coverage and overlap; stair shaft excluded'};
}

/** Compare the union of physical wall solids against the original wall-piece
 * envelopes (already excluding door/window openings). A joined corner may be
 * owned by either wall, but no intended solid volume may disappear. */
export function auditWallJunctions(specs, entities) {
  const walls=entities.filter(e => e.solid && e.tag==='wall' && /^(?:(?:GF|F2)_(?:Int|Ext)_|F2_Balcony_Wall_)/.test(e.name));
  const boxes=walls.map(boxFromEntity), issues=[];
  for (const spec of specs) {
    const cutters=boxes.filter(box=>boxesIntersect(spec.box,box));
    const gaps=solidSubtractBoxes(spec.box,cutters).filter(b=>boxVolume(b)>1e-7);
    for (const gap of gaps) issues.push({code:'WALL_JUNCTION_GAP',wall:spec.name,volume:boxVolume(gap),min:gap.min,max:gap.max});
  }
  for(let i=0;i<walls.length;i++) for(let j=i+1;j<walls.length;j++) if(boxesIntersect(boxes[i],boxes[j])) issues.push({code:'WALL_JUNCTION_OVERLAP',wall:walls[i].name,obstacle:walls[j].name});
  return {valid:issues.length===0,issues,checkedPieces:specs.length,scope:'AABB wall-piece unions and overlaps; does not assess surfaces or structure'};
}
