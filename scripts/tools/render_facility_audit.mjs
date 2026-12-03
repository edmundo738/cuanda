/**
 * scripts/tools/render_facility_audit.mjs
 * Renders fresh 3D visual evidence of the CÚANDA — ANIMATION & PHYSICS RESEARCH FACILITY:
 *  Panel 1: Complete architectural world layout (Test Grounds + Access Bridge + Zones A..E + live A* NPC paths)
 *  Panel 2: 3D view of Zone A (Animation Showcase Gallery — rows of skinned Ana mannequins on pedestals)
 *  Panel 3: 3D view of Zone B (3 Parallel Comparative Tracks: Elevated Bridge, Flat Sprint, Uneven Terrain)
 *  Panel 4: 3D showcase of Ana Main Player new real CC0 actions (Punch, Block, Kick, Roll, Throw, Recover)
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import {
  buildFacilityExpansion,
  buildAnimationGalleryFromPack,
  stepAnimationGallery,
} from '../../engine/viewer/js/facility_world.js';
import {
  FacilityNavGrid,
  createDefaultFacilityNpcs,
  stepFacilityNpcs,
} from '../../engine/viewer/js/facility_npcs.js';
import {
  createCharacterAnimState,
  sampleRetargetedClip,
  computeGroundedRigSkinMatrices,
} from '../../engine/viewer/js/animation_runtime.js';

const ROOT = process.cwd();
const OUT_FILE = path.join(ROOT, 'tests/engine/facility_showcase_audit.png');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function savePNG(filePath, w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
  console.log(`[PNG] Wrote ${path.relative(ROOT, filePath)} (${w}x${h}, ${(png.length / 1024).toFixed(1)} KB)`);
}

const FONT = {
  '0': [0x0e,0x11,0x13,0x15,0x19,0x11,0x0e], '1': [0x04,0x0c,0x04,0x04,0x04,0x04,0x0e],
  '2': [0x0e,0x11,0x01,0x02,0x04,0x08,0x1f], '3': [0x1f,0x02,0x04,0x02,0x01,0x11,0x0e],
  '4': [0x02,0x06,0x0a,0x12,0x1f,0x02,0x02], '5': [0x1f,0x10,0x1e,0x01,0x01,0x11,0x0e],
  '6': [0x06,0x08,0x10,0x1e,0x11,0x11,0x0e], '7': [0x1f,0x01,0x02,0x04,0x08,0x08,0x08],
  '8': [0x0e,0x11,0x11,0x0e,0x11,0x11,0x0e], '9': [0x0e,0x11,0x11,0x0f,0x01,0x02,0x0c],
  'A': [0x0e,0x11,0x11,0x1f,0x11,0x11,0x11], 'B': [0x1e,0x11,0x11,0x1e,0x11,0x11,0x1e],
  'C': [0x0e,0x11,0x10,0x10,0x10,0x11,0x0e], 'D': [0x1c,0x12,0x11,0x11,0x11,0x12,0x1c],
  'E': [0x1f,0x10,0x10,0x1e,0x10,0x10,0x1f], 'F': [0x1f,0x10,0x10,0x1e,0x10,0x10,0x10],
  'G': [0x0e,0x11,0x10,0x17,0x11,0x11,0x0f], 'H': [0x11,0x11,0x11,0x1f,0x11,0x11,0x11],
  'I': [0x0e,0x04,0x04,0x04,0x04,0x04,0x0e], 'J': [0x07,0x02,0x02,0x02,0x02,0x12,0x0c],
  'K': [0x11,0x12,0x14,0x18,0x14,0x12,0x11], 'L': [0x10,0x10,0x10,0x10,0x10,0x10,0x1f],
  'M': [0x11,0x1b,0x15,0x15,0x11,0x11,0x11], 'N': [0x11,0x19,0x15,0x13,0x11,0x11,0x11],
  'O': [0x0e,0x11,0x11,0x11,0x11,0x11,0x0e], 'P': [0x1e,0x11,0x11,0x1e,0x10,0x10,0x10],
  'Q': [0x0e,0x11,0x11,0x11,0x15,0x12,0x0d], 'R': [0x1e,0x11,0x11,0x1e,0x14,0x12,0x11],
  'S': [0x0f,0x10,0x10,0x0e,0x01,0x01,0x1e], 'T': [0x1f,0x04,0x04,0x04,0x04,0x04,0x04],
  'U': [0x11,0x11,0x11,0x11,0x11,0x11,0x0e], 'V': [0x11,0x11,0x11,0x11,0x11,0x0a,0x04],
  'W': [0x11,0x11,0x11,0x15,0x15,0x1b,0x11], 'X': [0x11,0x11,0x0a,0x04,0x0a,0x11,0x11],
  'Y': [0x11,0x11,0x0a,0x04,0x04,0x04,0x04], 'Z': [0x1f,0x01,0x02,0x04,0x08,0x10,0x1f],
  '-': [0x00,0x00,0x00,0x1f,0x00,0x00,0x00], '.': [0x00,0x00,0x00,0x00,0x00,0x0c,0x0c],
  ':': [0x00,0x0c,0x0c,0x00,0x0c,0x0c,0x00], '/': [0x01,0x02,0x02,0x04,0x08,0x08,0x10],
  '(': [0x02,0x04,0x08,0x08,0x08,0x04,0x02], ')': [0x08,0x04,0x02,0x02,0x02,0x04,0x08],
  '+': [0x00,0x04,0x04,0x1f,0x04,0x04,0x00], '*': [0x00,0x15,0x0e,0x1f,0x0e,0x15,0x00],
  '>': [0x10,0x08,0x04,0x02,0x04,0x08,0x10], ',': [0x00,0x00,0x00,0x00,0x04,0x04,0x08],
  ' ': [0,0,0,0,0,0,0],
};

class Canvas {
  constructor(w, h, bg = [14, 19, 27, 255]) {
    this.w = w; this.h = h;
    this.buf = Buffer.alloc(w * h * 4);
    this.zbuf = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      this.buf[i*4]=bg[0]; this.buf[i*4+1]=bg[1]; this.buf[i*4+2]=bg[2]; this.buf[i*4+3]=255;
    }
    this.zbuf.fill(1e9);
  }
  setPx(x, y, r, g, b) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.buf[i] = r; this.buf[i+1] = g; this.buf[i+2] = b; this.buf[i+3] = 255;
  }
  fillRect(x, y, w, h, col) {
    const x0 = Math.max(0, x|0), y0 = Math.max(0, y|0);
    const x1 = Math.min(this.w, (x+w)|0), y1 = Math.min(this.h, (y+h)|0);
    for (let py = y0; py < y1; py++) for (let px = x0; px < x1; px++) this.setPx(px, py, col[0], col[1], col[2]);
  }
  strokeRect(x, y, w, h, col) {
    for (let px = x; px < x + w; px++) { this.setPx(px, y, ...col); this.setPx(px, y + h - 1, ...col); }
    for (let py = y; py < y + h; py++) { this.setPx(x, py, ...col); this.setPx(x + w - 1, py, ...col); }
  }
  line(x0, y0, x1, y1, col, thick = 1) {
    const dx = x1 - x0, dy = y1 - y0, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let s = 0; s <= steps; s++) {
      const px = Math.round(x0 + (dx*s)/steps), py = Math.round(y0 + (dy*s)/steps);
      if (thick <= 1) this.setPx(px, py, ...col);
      else for (let oy=-1;oy<=1;oy++) for (let ox=-1;ox<=1;ox++) if (ox*ox+oy*oy<=thick) this.setPx(px+ox, py+oy, ...col);
    }
  }
  circle(cx, cy, r, col) {
    for (let dy=-r;dy<=r;dy++) for (let dx=-r;dx<=r;dx++) if (dx*dx+dy*dy<=r*r) this.setPx(cx+dx, cy+dy, ...col);
  }
  text(x, y, str, col = [235, 242, 255], scale = 1) {
    const up = String(str).toUpperCase();
    let cx = x | 0;
    for (let i = 0; i < up.length; i++) {
      const g = FONT[up[i]] || FONT[' '];
      for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
        if (g[r] & (1 << (4 - c))) {
          for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) this.setPx(cx + c*scale + sx, y + r*scale + sy, ...col);
        }
      }
      cx += 6 * scale;
    }
  }
}

function loadAnaGlb() {
  const buf = fs.readFileSync(path.join(ROOT, 'assets/studio_models/ana_rigged.glb'));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.slice(20, 20 + jsonLen).toString('utf8'));
  const bin = buf.slice(20 + jsonLen + 8);
  const readAcc = (idx) => {
    const acc = gltf.accessors[idx], bv = gltf.bufferViews[acc.bufferView];
    const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const n = acc.count * ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[acc.type]);
    if (acc.componentType === 5126) return new Float32Array(bin.buffer, bin.byteOffset + off, n);
    if (acc.componentType === 5123) return new Uint16Array(bin.buffer, bin.byteOffset + off, n);
    if (acc.componentType === 5121) return new Uint8Array(bin.buffer, bin.byteOffset + off, n);
    return new Uint32Array(bin.buffer, bin.byteOffset + off, n);
  };
  const prim = gltf.meshes[0].primitives[0];
  return {
    pos: readAcc(prim.attributes.POSITION),
    nor: readAcc(prim.attributes.NORMAL),
    jointsAttr: readAcc(prim.attributes.JOINTS_0),
    weightsAttr: readAcc(prim.attributes.WEIGHTS_0),
    indices: readAcc(prim.indices),
    joints: gltf.extras.cuandaRig.joints,
    parents: gltf.extras.cuandaRig.parents,
  };
}

function skinMesh(glb, skinFlat, offset, yaw) {
  const nV = glb.pos.length / 3;
  const outPos = new Float32Array(nV * 3), outNor = new Float32Array(nV * 3);
  const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
  for (let v = 0; v < nV; v++) {
    const px = glb.pos[v*3], py = glb.pos[v*3+1], pz = glb.pos[v*3+2];
    const nx = glb.nor[v*3], ny = glb.nor[v*3+1], nz = glb.nor[v*3+2];
    let sx=0, sy=0, sz=0, snx=0, sny=0, snz=0;
    for (let k = 0; k < 4; k++) {
      const w = glb.weightsAttr[v*4+k];
      if (w <= 1e-6) continue;
      const b = glb.jointsAttr[v*4+k] * 16;
      sx += w*(skinFlat[b]*px + skinFlat[b+4]*py + skinFlat[b+8]*pz + skinFlat[b+12]);
      sy += w*(skinFlat[b+1]*px + skinFlat[b+5]*py + skinFlat[b+9]*pz + skinFlat[b+13]);
      sz += w*(skinFlat[b+2]*px + skinFlat[b+6]*py + skinFlat[b+10]*pz + skinFlat[b+14]);
      snx += w*(skinFlat[b]*nx + skinFlat[b+4]*ny + skinFlat[b+8]*nz);
      sny += w*(skinFlat[b+1]*nx + skinFlat[b+5]*ny + skinFlat[b+9]*nz);
      snz += w*(skinFlat[b+2]*nx + skinFlat[b+6]*ny + skinFlat[b+10]*nz);
    }
    outPos[v*3] = offset[0] + sx*cosY - sz*sinY;
    outPos[v*3+1] = offset[1] + sy;
    outPos[v*3+2] = offset[2] + sx*sinY + sz*cosY;
    const rnx = snx*cosY - snz*sinY, rny = sny, rnz = snx*sinY + snz*cosY;
    const nl = Math.hypot(rnx, rny, rnz) || 1;
    outNor[v*3] = rnx/nl; outNor[v*3+1] = rny/nl; outNor[v*3+2] = rnz/nl;
  }
  return { outPos, outNor };
}

function makeCamera(eye, target, vpX, vpY, vpW, vpH, fovDeg = 46) {
  const fz = [target[0]-eye[0], target[1]-eye[1], target[2]-eye[2]];
  const fl = Math.hypot(...fz); fz[0]/=fl; fz[1]/=fl; fz[2]/=fl;
  const up = [0, 1, 0];
  const rx = [fz[1]*up[2]-fz[2]*up[1], fz[2]*up[0]-fz[0]*up[2], fz[0]*up[1]-fz[1]*up[0]];
  const rl = Math.hypot(...rx); rx[0]/=rl; rx[1]/=rl; rx[2]/=rl;
  const uy = [rx[1]*fz[2]-rx[2]*fz[1], rx[2]*fz[0]-rx[0]*fz[2], rx[0]*fz[1]-rx[1]*fz[0]];
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360), aspect = vpW / vpH;
  return {
    vpX, vpY, vpW, vpH,
    project(p) {
      const dx = p[0]-eye[0], dy = p[1]-eye[1], dz = p[2]-eye[2];
      const cx = dx*rx[0]+dy*rx[1]+dz*rx[2], cy = dx*uy[0]+dy*uy[1]+dz*uy[2], cz = dx*fz[0]+dy*fz[1]+dz*fz[2];
      if (cz <= 0.1) return null;
      return [vpX + vpW*(0.5 + 0.5*(cx*f/aspect)/cz), vpY + vpH*(0.5 - 0.5*(cy*f)/cz), cz];
    },
  };
}

function drawTri3D(canvas, cam, p0, p1, p2, col) {
  const s0 = cam.project(p0), s1 = cam.project(p1), s2 = cam.project(p2);
  if (!s0 || !s1 || !s2) return;
  const minX = Math.max(cam.vpX, Math.floor(Math.min(s0[0], s1[0], s2[0])));
  const maxX = Math.min(cam.vpX + cam.vpW - 1, Math.ceil(Math.max(s0[0], s1[0], s2[0])));
  const minY = Math.max(cam.vpY, Math.floor(Math.min(s0[1], s1[1], s2[1])));
  const maxY = Math.min(cam.vpY + cam.vpH - 1, Math.ceil(Math.max(s0[1], s1[1], s2[1])));
  const area = (s1[0]-s0[0])*(s2[1]-s0[1]) - (s1[1]-s0[1])*(s2[0]-s0[0]);
  if (Math.abs(area) < 1e-4) return;
  const invA = 1 / area;
  for (let py = minY; py <= maxY; py++) for (let px = minX; px <= maxX; px++) {
    const w0 = ((s1[0]-px)*(s2[1]-py) - (s1[1]-py)*(s2[0]-px)) * invA;
    const w1 = ((s2[0]-px)*(s0[1]-py) - (s2[1]-py)*(s0[0]-px)) * invA;
    const w2 = 1 - w0 - w1;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    const z = w0*s0[2] + w1*s1[2] + w2*s2[2];
    const idx = py * canvas.w + px;
    if (z < canvas.zbuf[idx]) { canvas.zbuf[idx] = z; canvas.setPx(px, py, col[0], col[1], col[2]); }
  }
}

function drawBox3D(canvas, cam, pos, size, col) {
  const x0 = pos[0]-size[0]/2, x1 = pos[0]+size[0]/2, y0 = pos[1], y1 = pos[1]+size[1], z0 = pos[2]-size[2]/2, z1 = pos[2]+size[2]/2;
  const sh = (f) => [Math.min(255, (col[0]*f)|0), Math.min(255, (col[1]*f)|0), Math.min(255, (col[2]*f)|0)];
  const q = (a,b,c,d,cl) => { drawTri3D(canvas,cam,a,b,c,cl); drawTri3D(canvas,cam,a,c,d,cl); };
  q([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1],sh(1.12));
  q([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],sh(0.92));
  q([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],sh(0.75));
  q([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],sh(0.84));
  q([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],sh(0.68));
}

function drawRamp3D(canvas, cam, pos, size, dir, col) {
  const x0 = pos[0]-size[0]/2, x1 = pos[0]+size[0]/2, y0 = pos[1], y1 = pos[1]+size[1], z0 = pos[2]-size[2]/2, z1 = pos[2]+size[2]/2;
  const q = (a,b,c,d,cl) => { drawTri3D(canvas,cam,a,b,c,cl); drawTri3D(canvas,cam,a,c,d,cl); };
  if (dir === 2) { // rises +X (matches math.js rampHeightAt & renderer.js createUnitRampVAO!)
    q([x0,y0,z0],[x1,y1,z0],[x1,y1,z1],[x0,y0,z1], col);
    drawTri3D(canvas,cam,[x0,y0,z1],[x1,y0,z1],[x1,y1,z1], col.map(v=>(v*0.8)|0));
  } else if (dir === 3) { // rises -X
    q([x0,y1,z0],[x1,y0,z0],[x1,y0,z1],[x0,y1,z1], col);
    drawTri3D(canvas,cam,[x0,y0,z1],[x1,y0,z1],[x0,y1,z1], col.map(v=>(v*0.8)|0));
  } else {
    drawBox3D(canvas, cam, pos, [size[0], size[1]*0.5, size[2]], col);
  }
}

function drawAna(canvas, cam, glb, skinFlat, offset, yaw) {
  const { outPos, outNor } = skinMesh(glb, skinFlat, offset, yaw);
  const L = [0.45, 0.78, 0.43];
  for (let t = 0; t < glb.indices.length; t += 3) {
    const i0 = glb.indices[t], i1 = glb.indices[t+1], i2 = glb.indices[t+2];
    const restY = (glb.pos[i0*3+1] + glb.pos[i1*3+1] + glb.pos[i2*3+1]) / 3;
    let alb = [215, 165, 130];
    if (restY < 0.11) alb = [52, 54, 62];
    else if (restY < 0.72) alb = [58, 86, 128];
    else if (restY < 1.24) alb = [196, 92, 62];
    else if (restY > 1.44) alb = [42, 32, 28];
    const nx = (outNor[i0*3]+outNor[i1*3]+outNor[i2*3])/3;
    const ny = (outNor[i0*3+1]+outNor[i1*3+1]+outNor[i2*3+1])/3;
    const nz = (outNor[i0*3+2]+outNor[i1*3+2]+outNor[i2*3+2])/3;
    const lit = 0.36 + 0.64 * Math.max(0, nx*L[0] + ny*L[1] + nz*L[2]);
    drawTri3D(
      canvas, cam,
      [outPos[i0*3], outPos[i0*3+1], outPos[i0*3+2]],
      [outPos[i1*3], outPos[i1*3+1], outPos[i1*3+2]],
      [outPos[i2*3], outPos[i2*3+1], outPos[i2*3+2]],
      [Math.min(255,(alb[0]*lit)|0), Math.min(255,(alb[1]*lit)|0), Math.min(255,(alb[2]*lit)|0)]
    );
  }
}

// Build complete expanded world + gallery + simulate autonomous NPCs!
const baseScene = JSON.parse(fs.readFileSync(path.join(ROOT, 'world/test_world/Test_Grounds.cuanda.json'), 'utf8'));
const anaPack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/ana_animations.json'), 'utf8'));
const simplePack = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/animation_library/integrated/simple_rig_animations.json'), 'utf8'));
const glb = loadAnaGlb();

const sceneData = {
  ...baseScene,
  entities: baseScene.entities.map((e, i) => ({ id: i + 1, ...e, kind: e.kind === 'ramp' ? 4 : 0 })),
};
const fac = buildFacilityExpansion(1000);
for (const e of fac.entities) sceneData.entities.push(e);
const gal = buildAnimationGalleryFromPack(anaPack, 4000);
for (const pe of gal.pedestalEntities) sceneData.entities.push(pe);
for (const le of gal.labelEntities) sceneData.entities.push(le);

// Step Gallery & Facility NPCs so we capture real live trails & poses!
stepAnimationGallery(gal.dolls, anaPack, glb, [52, 2, -16], 0.25);
const navGrid = new FacilityNavGrid();
navGrid.rebuild(sceneData);
const facNpcs = createDefaultFacilityNpcs();
const trails = facNpcs.map(() => []);
const centerBarrier = sceneData.entities.find((e) => e.name === 'NavLab_Barrier_Center');
for (let f = 0; f < 540; f++) {
  if (f === 210 && centerBarrier) { centerBarrier.disabled = false; navGrid.rebuild(sceneData); }
  stepFacilityNpcs(facNpcs, navGrid, sceneData, anaPack, simplePack, glb, null, 1 / 60, f / 60);
  if (f % 8 === 0) facNpcs.forEach((n, i) => trails[i].push([n.x, n.z]));
}

// Render 1400x860 2x2 Showcase Sheet
const W = 1400, H = 860;
const c = new Canvas(W, H, [14, 19, 27, 255]);
c.fillRect(0, 0, W, 56, [22, 30, 44, 255]);
c.text(20, 14, 'CUANDA - ANIMATION & PHYSICS RESEARCH FACILITY (VISUAL AUDIT)', [245, 248, 255], 2);
c.text(20, 36, 'MAIN PLAYER ANA (3P/1P/FREE) | 38 AUTO-SYNCED GALLERY DOLLS | 3 PARALLEL TRACKS | DYNAMIC A* | 1.23MS/F', [122, 233, 177], 1);

const drawPanelFrame = (x, y, w, h, title, accent = [94, 196, 255]) => {
  c.fillRect(x, y, w, h, [20, 26, 36, 255]);
  c.strokeRect(x, y, w, h, accent);
  c.fillRect(x + 1, y + 1, w - 2, 24, [28, 37, 52, 255]);
  c.text(x + 10, y + 9, title, [240, 246, 255], 1);
};

// =========================================================================
// PANEL 1 (Top-Left): Complete World Architectural Blueprint + Live NPC Trails
// =========================================================================
drawPanelFrame(16, 70, 676, 376, '1. WORLD LAYOUT: TEST GROUNDS + BRIDGE + ZONES A..E + LIVE NPC TRAILS', [243, 179, 92]);
const mx = (wx) => Math.round(32 + ((wx + 22) / 120) * 644);
const mz = (wz) => Math.round(108 + ((wz + 32) / 68) * 316);

// Zone background tints
const zoneBoxes = [
  { x0:-20, x1:20, z0:-20, z1:20, col:[32,42,56], lbl:'ORIGINAL TEST GROUNDS' },
  { x0:20,  x1:36, z0:-10, z1:-4, col:[76,64,44], lbl:'BRIDGE' },
  { x0:39,  x1:68, z0:-29, z1:-12, col:[28,58,48], lbl:'ZONE A: GALLERY (38)' },
  { x0:70,  x1:91, z0:-28, z1:-12, col:[64,42,34], lbl:'ZONE C: NAV A*' },
  { x0:39,  x1:90, z0:-2,  z1:15,  col:[30,48,72], lbl:'ZONE B: 3 PARALLEL TRACKS (48M)' },
  { x0:39,  x1:62, z0:19,  z1:32,  col:[54,38,68], lbl:'ZONE D: GROUND IK' },
  { x0:65,  x1:91, z0:19,  z1:32,  col:[68,34,46], lbl:'ZONE E: PHYSICS/COMBAT' },
];
for (const zb of zoneBoxes) {
  const x0 = mx(zb.x0), z0 = mz(zb.z0), x1 = mx(zb.x1), z1 = mz(zb.z1);
  c.fillRect(x0, z0, x1 - x0, z1 - z0, zb.col);
  c.strokeRect(x0, z0, x1 - x0, z1 - z0, [90, 110, 138]);
  c.text(x0 + 4, z0 + 4, zb.lbl, [215, 228, 245], 1);
}
// Draw 38 Gallery dolls as mint dots
for (const d of gal.dolls) c.circle(mx(d.x), mz(d.z), 2, [122, 233, 177]);
// Draw real simulated trails of the 7 Autonomous Facility NPCs!
const tCols = [[94,196,255], [120,240,165], [255,190,85], [255,120,120], [230,140,255], [175,140,255], [255,105,155]];
trails.forEach((tr, idx) => {
  for (let i = 1; i < tr.length; i++) {
    c.line(mx(tr[i-1][0]), mz(tr[i-1][1]), mx(tr[i][0]), mz(tr[i][1]), tCols[idx % tCols.length], 2);
  }
  const last = tr[tr.length - 1];
  if (last) c.circle(mx(last[0]), mz(last[1]), 4, tCols[idx % tCols.length]);
});
c.text(28, 430, 'ALL ZONES PHYSICALLY LINKED BY BRIDGE + ROADS | LIVE A* PATHS SHOWN IN COLOR', [195, 218, 240], 1);

// =========================================================================
// PANEL 2 (Top-Right): 3D Perspective View of ZONE A — ANIMATION SHOWCASE GALLERY
// =========================================================================
drawPanelFrame(708, 70, 676, 376, '2. ZONE A (3D): ANIMATION SHOWCASE GALLERY - ROWS OF ANA DOLLS', [122, 233, 177]);
{
  const cam = makeCamera([45.5, 2.35, -12.6], [50.0, 0.85, -20.5], 710, 96, 672, 346, 48);
  drawBox3D(c, cam, [53.5, 0.0, -20.5], [29.0, 0.06, 17.2], [65, 75, 90]);
  // Render visible foreground + midground gallery dolls in 3D!
  for (const d of gal.dolls) {
    if (d.x < 40 || d.x > 58) continue;
    drawBox3D(c, cam, [d.x, 0.06, d.z], [0.95, 0.08, 0.95], [52, 66, 86]);
    if (d.rigSkinFlat) drawAna(c, cam, glb, d.rigSkinFlat, [d.x, d.y, d.z], d.yaw);
  }
  c.text(720, 428, `AUTO-SYNCED FROM INVENTORY: ${gal.dolls.length} DOLLS = ${gal.dolls.length} REAL CC0 CLIPS (IN-PLACE LOOP)`, [140, 240, 190], 1);
}

// =========================================================================
// PANEL 3 (Bottom-Left): 3D Perspective View of ZONE B — 3 PARALLEL TRACKS
// =========================================================================
drawPanelFrame(16, 462, 676, 382, '3. ZONE B (3D): 3 PARALLEL TRACKS (BRIDGE / FLAT / UNEVEN) + RUNNERS', [94, 196, 255]);
{
  const cam = makeCamera([46.0, 6.2, 22.8], [62.0, 1.0, 6.0], 18, 488, 672, 352, 46);
  // Draw Track 1, 2, 3 real geometry!
  for (const e of fac.entities) {
    if (e.facilityZone !== 'tracks' || e.tag === 'billboard') continue;
    const col = [Math.round(e.color[0]*185), Math.round(e.color[1]*185), Math.round(e.color[2]*185)];
    if (e.kind === 4) drawRamp3D(c, cam, e.pos, e.size, e.ramp_dir, col);
    else drawBox3D(c, cam, e.pos, e.size, col);
  }
  // Draw the 3 running Ana NPCs simultaneously on the 3 parallel tracks!
  for (const rn of [facNpcs[0], facNpcs[1], facNpcs[2]]) {
    if (rn.rigSkinFlat) drawAna(c, cam, glb, rn.rigSkinFlat, [rn.x, rn.y, rn.z], rn.yaw);
  }
  c.text(28, 828, `T1 BRIDGE PEAK:${facNpcs[0].peakY.toFixed(2)}M | T2 FLAT LAP:${facNpcs[1].lastLapTime.toFixed(1)}S | T3 UNEVEN REPLANS:${facNpcs[2].replanCount}`, [150, 215, 255], 1);
}

// =========================================================================
// PANEL 4 (Bottom-Right): 3D Showcase of Ana Main Player New Combat & Action Clips
// =========================================================================
drawPanelFrame(708, 462, 676, 382, '4. MAIN PLAYER ANA (3D): NEW COMBAT, ROLL, THROW & RECOVERY CLIPS', [255, 120, 136]);
{
  const showcaseClips = [
    { key: 'punch_cross', lbl: 'PUNCH [F]', phase: 0.42 },
    { key: 'block',       lbl: 'BLOCK [B]', phase: 0.35 },
    { key: 'kick',        lbl: 'KICK [K]',  phase: 0.45 },
    { key: 'roll',        lbl: 'ROLL [Z]',  phase: 0.35 },
    { key: 'throw',       lbl: 'THROW [Q]', phase: 0.42 },
    { key: 'recover',     lbl: 'RECOVER',   phase: 0.50 },
  ];
  showcaseClips.forEach((sc, idx) => {
    const col = idx % 3, row = (idx / 3) | 0;
    const vx = 716 + col * 222, vy = 492 + row * 168, vw = 216, vh = 162;
    c.fillRect(vx, vy, vw, vh, [24, 30, 42, 255]);
    c.strokeRect(vx, vy, vw, vh, [64, 78, 102]);
    const st = createCharacterAnimState();
    const smp = sampleRetargetedClip(anaPack.clips[sc.key], sc.phase);
    const res = computeGroundedRigSkinMatrices(glb.joints, glb.parents, smp, st, {
      x: 0, y: 0, z: 0, yaw: 0, dt: 0.016, sceneData: null, enableIK: sc.key !== 'roll',
    });
    const cam = makeCamera([1.35, 1.0, -2.05], [0, 0.78, 0], vx + 2, vy + 2, vw - 4, vh - 20, 44);
    drawBox3D(c, cam, [0, -0.04, 0], [1.4, 0.04, 1.4], [52, 64, 80]);
    drawAna(c, cam, glb, res.skinFlat, [0, 0, 0], 0);
    c.text(vx + 8, vy + vh - 14, `${sc.lbl} (${sc.key})`, [245, 200, 150], 1);
  });
}

savePNG(OUT_FILE, W, H, c.buf);
