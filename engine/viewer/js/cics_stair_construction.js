/** Constraint-driven straight stair construction for the existing house.
 * Coordinates: X/Z horizontal, Y vertical, walking toward negative Z.
 * This is not a structural or building-code certification. */
import { ConstraintSolver, CONSTRAINT_CLASS } from './cics_constraint_core.js?v=9.0';
import { boxFromEntity, boxesOverlap } from './cics_spatial_probe.js?v=9.0';

export function solveStraightStair({ bottom, top, availableRun, width, x, startZ, seed = 2026 }) {
  if (![bottom, top, availableRun, width, x, startZ].every(Number.isFinite) || top <= bottom || availableRun <= 0 || width <= 0) return { success: false, reason: 'invalid_dimensions', trace: [] };
  const solver = new ConstraintSolver({ name: 'House stair', seed });
  // Explicit finite domains, not a claim to solve arbitrary continuous geometry.
  solver.addVariable('steps', Array.from({length: 25}, (_, i) => i + 4));
  solver.addVariable('tread', [0.30, 0.31, 0.32]);
  solver.addVariable('width', [width]);
  solver.addConstraint({ id: 'riser', vars: ['steps'], cls: CONSTRAINT_CLASS.FUNCTIONAL, description: 'Espelho entre 15 e 20 cm', check: a => (top-bottom)/a.steps >= .15-1e-9 && (top-bottom)/a.steps <= .20+1e-9 });
  solver.addConstraint({ id: 'footprint', vars: ['steps','tread'], cls: CONSTRAINT_CLASS.HARD, description: 'Lance cabe no espaço disponível', check: a => a.steps*a.tread <= availableRun+1e-9 });
  solver.addConstraint({ id: 'width', vars: ['width'], cls: CONSTRAINT_CLASS.FUNCTIONAL, description: 'Largura útil mínima de 1,15 m', check: a => a.width >= 1.15 });
  const result = solver.solve();
  if (!result.success) return { ...result, trace: solver.trace };
  const { steps, tread } = result.assignment;
  const rise = (top-bottom)/steps;
  const endZ = startZ - steps*tread;
  return { success: true, x, bottom, top, startZ, endZ, width, steps, tread, rise, trace: solver.trace, stats: result.stats };
}

/** Audit the actual emitted boxes. AABB checks are conservative and do not
 * prove traversal by a simulated player or structural safety. */
export function auditStraightStair(plan, entities, { headroom = 2.05, landingDepth = 0.5 } = {}) {
  const issues = [];
  const steps = entities.filter(e => /^House_Stair_Step_\d+$/.test(e.name)).sort((a,b) => Number(a.name.split('_').at(-1))-Number(b.name.split('_').at(-1)));
  if (steps.length !== plan.steps) issues.push({code:'STEP_COUNT', expected:plan.steps, actual:steps.length});
  const blockers = entities.filter(e => e.solid && !/^House_Stair_Step_\d+$/.test(e.name));
  const eps = 1e-5;
  for (let i=0; i<steps.length; i++) {
    const e = steps[i], box = boxFromEntity(e), expectedY = plan.bottom+(i+1)*plan.rise;
    const expectedZ = plan.startZ-(i+.5)*plan.tread;
    if (Math.abs(e.pos[1]+e.size[1]-expectedY)>eps || Math.abs(e.pos[2]-expectedZ)>eps || Math.abs(e.size[2]-plan.tread)>eps || Math.abs(e.pos[0]-plan.x)>eps || Math.abs(e.size[0]-plan.width)>eps) issues.push({code:'STEP_GEOMETRY', step:e.name});
    // Probe from tread to 2.05m above, over its complete usable width and depth.
    const probe = { min:[box.min[0]+.01,expectedY+.001,box.min[2]+.001], max:[box.max[0]-.01,expectedY+headroom,box.max[2]-.001] };
    for (const ob of blockers) if (boxesOverlap(probe,boxFromEntity(ob))) issues.push({code:'HEADROOM_BLOCKED', step:e.name, obstacle:ob.name});
    for (const ob of blockers) if (boxesOverlap(box,boxFromEntity(ob))) issues.push({code:'STAIR_SOLID_OVERLAP',step:e.name, obstacle:ob.name});
    if (i>0 && boxesOverlap(box,boxFromEntity(steps[i-1]))) issues.push({code:'STEP_OVERLAP',step:e.name});
  }
  // Probe below the expected upper landing surface; at least one floor slab
  // must cover the width and required depth, not just a semantic room portal.
  const landing = blockers.find(e => {
    if (e.tag !== 'floor') return false;
    const b=boxFromEntity(e);
    return Math.abs(b.max[1]-plan.top)<eps && b.min[0] <= plan.x-plan.width/2+eps && b.max[0] >= plan.x+plan.width/2-eps && b.min[2] <= plan.endZ-landingDepth+eps && b.max[2] >= plan.endZ-eps;
  });
  if (!landing) issues.push({code:'UPPER_LANDING_MISSING', depth:landingDepth});
  else {
    const probe = {min:[plan.x-plan.width/2+.01, plan.top+.001, plan.endZ-landingDepth+.001], max:[plan.x+plan.width/2-.01, plan.top+headroom, plan.endZ-.001]};
    for (const ob of blockers) if (ob !== landing && boxesOverlap(probe,boxFromEntity(ob))) issues.push({code:'LANDING_BLOCKED', obstacle:ob.name});
  }
  return { valid: issues.length===0, issues, checkedSteps:steps.length, requiredHeadroom:headroom, landing:landing?.name ?? null, scope:'AABB straight stair; no avatar traversal or structural analysis' };
}
