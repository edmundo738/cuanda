/** Finite-domain construction CSP: weighted WFC-style decisions and generalized
 * arc consistency. HARD and FUNCTIONAL constraints are mandatory; SOFT
 * constraints are recorded but never used to justify an invalid solution.
 * Continuous geometry and optimization are separate responsibilities. */
export const CONSTRAINT_CLASS = Object.freeze({ HARD: 'HARD', FUNCTIONAL: 'FUNCTIONAL', SOFT: 'SOFT' });

export function shannonEntropy(values, weights = values.map(() => 1)) {
  if (!values.length) return Infinity;
  if (weights.length !== values.length || weights.some(w => !Number.isFinite(w) || w <= 0)) throw new Error('Weights must be finite and positive');
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.reduce((h, w) => { const p = w / sum; return h - p * Math.log2(p); }, 0);
}

export function qualityScore(components, weights = {}) {
  const w = { C: 1, A: 1, U: 1, V: 1, ...weights };
  const total = ['C', 'A', 'U', 'V'].reduce((sum, k) => sum + w[k], 0);
  if (!Number.isFinite(total) || total <= 0 || Object.values(w).some(n => !Number.isFinite(n) || n < 0)) throw new Error('Invalid quality weights');
  return ['C', 'A', 'U', 'V'].reduce((sum, k) => sum + w[k] * (components[k] ?? 0), 0) / total;
}

function seeded(seed) {
  let state = seed >>> 0;
  return () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export class ConstraintSolver {
  constructor({ name = 'construction', seed = 2026 } = {}) {
    this.name = name; this.seed = seed; this.rng = seeded(seed);
    this.variables = new Map(); this.constraints = []; this.domains = new Map();
    this.assignment = new Map(); this.trace = []; this.stats = { collapses: 0, propagations: 0, eliminated: 0, contradictions: 0, backtracks: 0 };
  }
  _log(type, data = {}) { this.trace.push({ seq: this.trace.length, type, ...data }); }
  addVariable(id, values, { weights = values.map(() => 1), meta = {} } = {}) {
    if (this.variables.has(id) || !Array.isArray(values) || !values.length) throw new Error(`Invalid variable ${id}`);
    shannonEntropy(values, weights);
    this.variables.set(id, { id, values: [...values], weights: [...weights], meta });
    this.domains.set(id, new Set(values.map((_, i) => i)));
    this._log('DOMAIN_INIT', { variable: id, values: [...values], weights: [...weights], entropyBits: this.entropyOf(id), meta });
    return this;
  }
  addConstraint({ id, vars, cls = CONSTRAINT_CLASS.HARD, check, description = id }) {
    if (!id || this.constraints.some(c => c.id === id) || !Object.values(CONSTRAINT_CLASS).includes(cls) || !Array.isArray(vars) || !vars.length || new Set(vars).size !== vars.length || vars.some(v => !this.variables.has(v)) || typeof check !== 'function') throw new Error(`Invalid constraint ${id}`);
    this.constraints.push({ id, vars: [...vars], cls, check, description });
    this._log('CONSTRAINT_APPLIED', { constraint: id, class: cls, vars: [...vars], description });
    return this;
  }
  domainOf(id) { const v = this.variables.get(id); return v ? [...this.domains.get(id)].map(i => v.values[i]) : []; }
  domainSize(id) { return this.domains.get(id)?.size ?? 0; }
  entropyOf(id) { const v = this.variables.get(id), d = this.domains.get(id); if (!v || !d) return Infinity; const indices = [...d]; return shannonEntropy(indices.map(i => v.values[i]), indices.map(i => v.weights[i])); }
  valueOf(id) { const index = this.assignment.get(id); return index === undefined ? undefined : this.variables.get(id).values[index]; }
  isCollapsed(id) { return this.assignment.has(id); }
  dependencyClosure(ids) {
    const found = new Set(ids); let changed = true;
    while (changed) { changed = false; for (const c of this.constraints) if (c.cls !== 'SOFT' && c.vars.some(v => found.has(v))) for (const v of c.vars) if (!found.has(v)) { found.add(v); changed = true; } }
    return found;
  }
  _snapshot() { return new Map([...this.domains].map(([k, v]) => [k, new Set(v)])); }
  _restore(snapshot) { this.domains = new Map([...snapshot].map(([k, v]) => [k, new Set(v)])); this._sync(); }
  _sync() { this.assignment.clear(); for (const [id, domain] of this.domains) if (domain.size === 1) this.assignment.set(id, domain.values().next().value); }
  _support(c, fixedVar, fixedValue) {
    const assignment = {};
    const walk = n => {
      if (n === c.vars.length) return c.check(assignment) === true;
      const id = c.vars[n], v = this.variables.get(id);
      const choices = id === fixedVar ? [fixedValue] : this.domains.get(id);
      for (const index of choices) { assignment[id] = v.values[index]; if (walk(n + 1)) return true; }
      return false;
    };
    return walk(0);
  }
  // Generalized arc consistency; re-enqueue on every domain change, including
  // constraints previously visited. Never silently suppress errors in rule code.
  _propagate() {
    const queue = this.constraints.filter(c => c.cls !== CONSTRAINT_CLASS.SOFT);
    const queued = new Set(queue);
    while (queue.length) {
      const c = queue.shift(); queued.delete(c); this.stats.propagations++;
      this._log('PROPAGATION', { constraint: c.id, class: c.cls });
      for (const id of c.vars) {
        const domain = this.domains.get(id), before = this.entropyOf(id), sizeBefore = domain.size;
        for (const index of [...domain]) if (!this._support(c, id, index)) {
          const entropyBeforeBits = this.entropyOf(id);
          domain.delete(index); this.stats.eliminated++;
          this._log('ELIMINATED', { variable: id, value: this.variables.get(id).values[index], byConstraint: c.id, class: c.cls, remaining: domain.size, entropyBeforeBits, entropyAfterBits: this.entropyOf(id) });
        }
        if (!domain.size) { this.stats.contradictions++; this._log('CONTRADICTION', { variable: id, byConstraint: c.id }); this._sync(); return false; }
        if (domain.size !== sizeBefore) for (const other of this.constraints) if (other.cls !== 'SOFT' && other.vars.includes(id) && !queued.has(other)) { queue.push(other); queued.add(other); }
      }
    }
    this._sync(); return true;
  }
  _choose(id, indices) {
    const weights = this.variables.get(id).weights;
    let r = this.rng() * indices.reduce((s, i) => s + weights[i], 0);
    for (const i of indices) { r -= weights[i]; if (r < 0) return i; }
    return indices[indices.length - 1];
  }
  solve({ pinned = {}, maxBacktracks = 10000 } = {}) {
    if (!Number.isInteger(maxBacktracks) || maxBacktracks < 0) throw new Error('Invalid maxBacktracks');
    for (const [id, index] of Object.entries(pinned)) {
      if (!this.variables.has(id) || !Number.isInteger(index) || !this.domains.get(id).has(index)) {
        this._log('FAILURE', { reason: 'invalid_pin', variable: id }); return { success: false, reason: 'invalid_pin', variable: id, trace: this.trace };
      }
      const before = this.entropyOf(id);
      this.domains.set(id, new Set([index])); this._log('COLLAPSE', { variable: id, value: this.variables.get(id).values[index], pinned: true, entropyBeforeBits: before, entropyAfterBits: 0 });
    }
    if (!this._propagate()) { this._log('FAILURE', { reason: 'contradiction' }); return { success: false, reason: 'contradiction', trace: this.trace, stats: { ...this.stats } }; }
    let limited = false;
    const search = () => {
      let best = null, entropy = Infinity;
      for (const [id, d] of this.domains) if (d.size > 1 && this.entropyOf(id) < entropy) { best = id; entropy = this.entropyOf(id); }
      if (best === null) return true;
      const snapshot = this._snapshot(), remaining = [...this.domains.get(best)];
      while (remaining.length) {
        const index = this._choose(best, remaining); remaining.splice(remaining.indexOf(index), 1);
        this._restore(snapshot); this.domains.set(best, new Set([index])); this.stats.collapses++;
        this._log('COLLAPSE', { variable: best, value: this.variables.get(best).values[index], entropyBeforeBits: entropy, entropyAfterBits: 0, domainSizeBefore: snapshot.get(best).size });
        if (this._propagate() && search()) return true;
        this._restore(snapshot);
        if (limited || this.stats.backtracks >= maxBacktracks) { limited = true; return false; }
        this.stats.backtracks++; this._log('BACKTRACK', { variable: best, value: this.variables.get(best).values[index] });
      }
      return false;
    };
    const success = search();
    if (!success) { const reason = limited ? 'backtrack_limit' : 'no_solution'; this._log('FAILURE', { reason }); return { success, reason, trace: this.trace, stats: { ...this.stats } }; }
    this._sync();
    const assignment = Object.fromEntries([...this.assignment].map(([id, i]) => [id, this.variables.get(id).values[i]]));
    this._log('SOLUTION', { assignment });
    return { success, assignment, trace: this.trace, stats: { ...this.stats }, backtracks: this.stats.backtracks };
  }
  traceSummary() { return this.trace.reduce((counts, event) => { counts[event.type] = (counts[event.type] || 0) + 1; return counts; }, {}); }
}
