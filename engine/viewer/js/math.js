// Cúanda Engine Viewer — Matrix Math & Geometry Helpers (Extracted verbatim from v0.3 + BUG-003 fix)

export const mat4 = {
  identity() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  },
  mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[0 * 4 + r] * b[c * 4 + 0] +
          a[1 * 4 + r] * b[c * 4 + 1] +
          a[2 * 4 + r] * b[c * 4 + 2] +
          a[3 * 4 + r] * b[c * 4 + 3];
      }
    }
    return out;
  },
  perspective(fovRad, aspect, near, far) {
    const f = 1.0 / Math.tan(fovRad * 0.5);
    const m = new Float32Array(16);
    m[0] = f / aspect; m[5] = f;
    m[10] = (far + near) / (near - far);
    m[11] = -1;
    m[14] = (2 * far * near) / (near - far);
    return m;
  },
  ortho(l, r, b, t, n, f) {
    const m = new Float32Array(16);
    m[0] = 2 / (r - l); m[5] = 2 / (t - b); m[10] = -2 / (f - n);
    m[12] = -(r + l) / (r - l); m[13] = -(t + b) / (t - b); m[14] = -(f + n) / (f - n);
    m[15] = 1;
    return m;
  },
  lookAt(eye, target, up) {
    let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
    let fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    let sx = fy * up[2] - fz * up[1], sy = fz * up[0] - fx * up[2], sz = fx * up[1] - fy * up[0];
    let sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
    const ux = sy * fz - sz * fy, uy = sz * fx - sx * fz, uz = sx * fy - sy * fx;
    const m = mat4.identity();
    m[0] = sx; m[4] = sy; m[8]  = sz;
    m[1] = ux; m[5] = uy; m[9]  = uz;
    m[2] = -fx; m[6] = -fy; m[10] = -fz;
    m[12] = -(sx * eye[0] + sy * eye[1] + sz * eye[2]);
    m[13] = -(ux * eye[0] + uy * eye[1] + uz * eye[2]);
    m[14] =  (fx * eye[0] + fy * eye[1] + fz * eye[2]);
    return m;
  },
  translate(x, y, z) {
    const m = mat4.identity(); m[12] = x; m[13] = y; m[14] = z; return m;
  },
  scale(x, y, z) {
    const m = mat4.identity(); m[0] = x; m[5] = y; m[10] = z; return m;
  },
  rotateY(rad) {
    const m = mat4.identity(), c = Math.cos(rad), s = Math.sin(rad);
    m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m;
  },
  rotateX(rad) {
    const m = mat4.identity(), c = Math.cos(rad), s = Math.sin(rad);
    m[5] = c; m[6] = s; m[9] = -s; m[10] = c; return m;
  },
  rotateZ(rad) {
    const m = mat4.identity(), c = Math.cos(rad), s = Math.sin(rad);
    m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m;
  }
};

// BUG-003 FIX: AABB accounts for rotation_y (matches C++20 Entity::world_aabb() exactly)
export function entityAABB(e) {
  const hx = e.size[0] * 0.5, hz = e.size[2] * 0.5;
  const rot = e.rotation_y || 0;
  const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
  const rx = hx * c + hz * s;
  const rz = hx * s + hz * c;
  return [e.pos[0] - rx, e.pos[1], e.pos[2] - rz, e.pos[0] + rx, e.pos[1] + e.size[1], e.pos[2] + rz];
}

export function rampHeightAt(e, wx, wz) {
  const b = entityAABB(e);
  let t = 0;
  if (e.ramp_dir === 0) t = (b[5] - wz) / Math.max(0.001, e.size[2]);
  else if (e.ramp_dir === 1) t = (wz - b[2]) / Math.max(0.001, e.size[2]);
  else if (e.ramp_dir === 2) t = (wx - b[0]) / Math.max(0.001, e.size[0]);
  else t = (b[3] - wx) / Math.max(0.001, e.size[0]);
  return b[1] + Math.max(0, Math.min(1, t)) * e.size[1];
}

// Maximum ramp surface height across a horizontal character footprint (x ± r, z ± r)
export function rampFootprintHeight(e, wx, wz, r = 0.30) {
  const b = entityAABB(e);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const cx = clamp(wx, b[0], b[3]);
  const cz = clamp(wz, b[2], b[5]);
  return Math.max(
    rampHeightAt(e, cx, cz),
    rampHeightAt(e, clamp(wx - r, b[0], b[3]), cz),
    rampHeightAt(e, clamp(wx + r, b[0], b[3]), cz),
    rampHeightAt(e, cx, clamp(wz - r, b[2], b[5])),
    rampHeightAt(e, cx, clamp(wz + r, b[2], b[5]))
  );
}

// Returns true if a solid character body at (wx, wy, wz) penetrates the solid underside/side wedge of ramp `e`
export function isInsideRampSolid(e, wx, wy, wz, radius = 0.34, height = 1.76, stepH = 0.34) {
  if (!e || e.disabled || !e.solid || e.kind !== 4) return false;
  const b = entityAABB(e);
  if (wx + radius <= b[0] || wx - radius >= b[3] || wz + radius <= b[2] || wz - radius >= b[5]) {
    return false;
  }
  const surfY = rampFootprintHeight(e, wx, wz, Math.min(radius, 0.28));
  // Completely below an elevated ramp deck -> clear to walk underneath
  if (wy + height <= b[1] + 0.04) return false;
  // On top of or smoothly able to step onto the sloped surface -> walkable, not solid side wall!
  if (wy >= surfY - stepH - 0.08) return false;
  // Otherwise, character body is intersecting the solid wedge interior / steep side face of the ramp!
  return true;
}

export function rayAABB(ox, oy, oz, dx, dy, dz, b) {
  let tmin = -1e9, tmax = 1e9;
  const o = [ox, oy, oz], d = [dx, dy, dz];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-6) {
      if (o[i] < b[i] || o[i] > b[i + 3]) return -1;
    } else {
      let t1 = (b[i] - o[i]) / d[i], t2 = (b[i + 3] - o[i]) / d[i];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
      if (tmin > tmax) return -1;
    }
  }
  return tmin >= 0 ? tmin : -1;
}
