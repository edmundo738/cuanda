// Three.js scene adapter. This is a rendering view, not the authoritative world.
import * as THREE from './three-webgpu.js';
import { buildWfcModernHouseAndTerrain } from './wfc_house_builder.js';
import { buildFacilityExpansion } from './facility_world.js';
import { createSokobanSanctuary } from './sokoban_puzzle.js';
import { enforceGlobalSceneCoherence } from './cuanda_coherence_engine.js';

export function composePreviewScene(base) {
  // Do not mutate the C++ server response: this is a read-only view.
  const scene = structuredClone(base);
  if (!Array.isArray(scene.entities)) throw new Error('Cena sem entidades');
  for (const name of ['Arena_West_Wall', 'Arena_East_Wall']) {
    const wall = scene.entities.find(e => e.name === name);
    if (wall && wall.size[2] > 30) {
      wall.pos[2] = 7.7; wall.size[2] = 23.8;
      scene.entities.push({...wall, id: name === 'Arena_West_Wall' ? 991 : 992,
        entity_id: name.toLowerCase() + '_north', name: name + '_North',
        pos: [wall.pos[0], wall.pos[1], -14.9], size: [wall.size[0], wall.size[1], 9.4]});
    }
  }
  const south = scene.entities.find(e => e.name === 'Arena_South_Wall');
  if (south && south.size[0] > 30) {
    south.pos[0] = -11.5; south.size[0] = 17;
    scene.entities.push({...south, id: 993, entity_id: 'arena_south_wall_east', name: 'Arena_South_Wall_East',
      pos: [11.5, south.pos[1], south.pos[2]], size: [17, south.size[1], south.size[2]]});
  }
  const facility = buildFacilityExpansion(1000);
  const house = buildWfcModernHouseAndTerrain(2600, 2026);
  const sokoban = createSokobanSanctuary(3400);
  scene.entities.push(...facility.entities, ...house.entities, ...sokoban.entities);
  const coherence = enforceGlobalSceneCoherence(scene, {isNoir: false});
  return { scene, coherence, staticGlbProps: house.staticGlbProps, missingStaticProps: house.staticGlbProps.length, missingDynamicProps: facility.dynamicProps.length };
}

function validBox(e) {
  return Array.isArray(e.pos) && Array.isArray(e.size) && e.pos.length >= 3 && e.size.length >= 3 &&
    e.pos.slice(0,3).every(Number.isFinite) && e.size.slice(0,3).every(n => Number.isFinite(n) && n > 0) &&
    (e.rotation_y === undefined || Number.isFinite(e.rotation_y));
}

function boxMaterial(e) {
  const glass = Boolean(e.isGlass || e.kind === 11);
  const c = Array.isArray(e.color) ? e.color : [0.8, 0.8, 0.8];
  const color = new THREE.Color().setRGB(c[0] ?? 0.8, c[1] ?? 0.8, c[2] ?? 0.8, THREE.SRGBColorSpace);
  const metallic = /metal|steel|chrome/i.test(String(e.pbrMat || e.material || ''));
  return new THREE.MeshStandardMaterial({color, roughness: glass ? 0.2 : (metallic ? 0.42 : 0.85),
    metalness: metallic ? 0.55 : 0, transparent: glass,
    opacity: glass ? Math.min(1, Math.max(0, Number.isFinite(e.alpha) ? e.alpha : 0.35)) : 1,
    depthWrite: !glass, side: glass ? THREE.DoubleSide : THREE.FrontSide});
}

// Four versions reproduce the existing wedge geometry: scaling happens after
// orientation, as in the WebGL2 renderer (important for non-square ramps).
export function createRampGeometry(dir = 0) {
  const positions = [
    -.5,0,.5, .5,0,.5, .5,1,-.5, -.5,1,-.5,
     .5,0,-.5, -.5,0,-.5, -.5,1,-.5, .5,1,-.5,
    -.5,0,-.5, -.5,0,.5, -.5,1,-.5,
     .5,0,.5, .5,0,-.5, .5,1,-.5,
  ];
  const ang = [0, Math.PI, -Math.PI / 2, Math.PI / 2][dir] || 0;
  const c = Math.cos(ang), s = Math.sin(ang);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], z = positions[i+2];
    positions[i] = x*c + z*s; positions[i+2] = -x*s + z*c;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1, 0,0,1,0,1,1,0,1, 0,0,1,0,0,1, 0,0,1,0,1,1],2));
  geometry.setIndex([0,1,2,0,2,3,4,5,6,4,6,7,8,9,10,11,12,13]);
  geometry.computeVertexNormals();
  return geometry;
}

// Door visuals; local interaction and collision are handled separately.
export function createDoorVisual(e, makeMaterial = boxMaterial) {
  const [sx, sy, sz] = e.size;
  if (e.garageDoor) {
    const root = new THREE.Group(); root.name=e.entity_id || e.name || '';
    root.position.set(e.pos[0], (e.closedY ?? e.pos[1]) + ((e.animAngle || 0) / 1.54) * Math.max(2.1, sy - .15), e.pos[2]);
    const geo=new THREE.BoxGeometry(1,1,1), mat=makeMaterial(e);
    const glass=makeMaterial({kind:11,isGlass:true,alpha:.28,color:[.82,.94,1],pbrMat:'pbr_glass'});
    const metal=makeMaterial({kind:0,color:[.46,.50,.56],pbrMat:'pbr_metal'});
    const part=(x,y,z,w,h,d,m) => { if(w<=0||h<=0||d<=0)return;
      const mesh=new THREE.Mesh(geo,m); mesh.position.set(x,y+h/2,z);mesh.scale.set(w,h,d);root.add(mesh); };
    part(0,0,0,sx,sy*.72,sz,mat); part(0,sy*.90,0,sx,sy*.10,sz,mat);
    part(0,sy*.72,-sz*.46,sx,sy*.18,sz*.08,mat); part(0,sy*.72,sz*.46,sx,sy*.18,sz*.08,mat);
    part(0,sy*.72,0,sx,sy*.18,Math.min(.08,sz),glass);
    for(const r of [.22,.45,.68])part(0,sy*r,0,sx+.02,.025,Math.max(.01,sz-.08),metal);
    return root;
  }
  const zAligned = sz > sx;
  const length = zAligned ? sz : sx;
  const hingeSign = e.hingeSide === 1 ? 1 : -1;
  const swing = e.swingSign === -1 ? -1 : 1;
  const pivot = new THREE.Group();
  pivot.position.set(e.pos[0] + (zAligned ? 0 : hingeSign*length/2), e.pos[1], e.pos[2] + (zAligned ? hingeSign*length/2 : 0));
  pivot.rotation.y = swing * (e.animAngle || 0);
  const leaf = new THREE.Group();
  leaf.position.set(zAligned ? 0 : -hingeSign*length/2, 0, zAligned ? -hingeSign*length/2 : 0);
  pivot.add(leaf);
  const geo = new THREE.BoxGeometry(1,1,1), material = makeMaterial(e);
  const part = (x,y,z,w,h,d,mat=material) => {
    if (w<=0 || h<=0 || d<=0) return;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x,y+h/2,z); mesh.scale.set(w,h,d); leaf.add(mesh);
  };
  if (!e.hasGlassPanel || e.garageDoor) part(0,0,0,sx,sy,sz);
  else {
    const stile = Math.min(.16, length*.15), mid = sy*.46, top = Math.min(.15, sy*.12), glassH = Math.max(0, sy-mid-top);
    const offset = length/2-stile/2;
    part(0,0,0,sx,mid,sz); part(0,sy-top,0,sx,top,sz);
    if(zAligned) { part(0,mid,-offset,sx,glassH,stile); part(0,mid,offset,sx,glassH,stile); }
    else { part(-offset,mid,0,stile,glassH,sz); part(offset,mid,0,stile,glassH,sz); }
    const glass = makeMaterial({kind:11,isGlass:true,alpha:.28,color:[.82,.94,1],pbrMat:'pbr_glass'});
    if(zAligned) part(0,mid,0,Math.min(sx,.035),glassH,length-2*stile,glass);
    else part(0,mid,0,length-2*stile,glassH,Math.min(sz,.035),glass);
  }
  pivot.name = e.entity_id || e.name || '';
  return pivot;
}

// Static compound geometry for tables, chairs, sofas, benches and beds. This
// maps their parts only; occupancy and interactions remain in the old game.
export function createFurnitureVisual(e, makeMaterial = boxMaterial) {
  const [w,h,d] = e.size, root = new THREE.Group(); root.name=e.entity_id || e.name || '';
  root.position.set(...e.pos);
  const chair=e.kind===6 || e.kind==='chair', bed=e.kind===7 || e.kind==='bed';
  root.rotation.y = chair ? -(e.seatYaw ?? e.rotation_y ?? 0) : (bed && e.houseZone ? -(e.rotation_y || 0) : (e.rotation_y || 0));
  const geo = new THREE.BoxGeometry(1,1,1);
  const mat = makeMaterial(e);
  const wood = makeMaterial({kind:0,pbrMat:'pbr_doorwood',color:[.68,.54,.40]});
  const fabric = makeMaterial({kind:0,pbrMat:'pbr_fabric',color:[.96,.96,.94]});
  const metal = makeMaterial({kind:0,pbrMat:'pbr_metal',color:[.28,.30,.34]});
  const add = (x,y,z,sx,sy,sz,m=mat) => {
    if (sx<=0 || sy<=0 || sz<=0) return;
    const mesh=new THREE.Mesh(geo,m); mesh.position.set(x,y+sy/2,z); mesh.scale.set(sx,sy,sz); root.add(mesh);
  };
  if (e.kind===5 || e.kind==='table') {
    const top=.06, leg=.07, lx=w*.5-.08,lz=d*.5-.08;
    add(0,h-top,0,w,top,d); add(0,h-top-.07,0,w-.14,.07,d-.14,wood);
    for(const x of [-lx,lx])for(const z of [-lz,lz])add(x,0,z,leg,h-top,leg,wood);
  } else if (chair) {
    const seatH=e.houseZone ? Math.max(.36,e.seatSurfaceY!==undefined?e.seatSurfaceY-e.pos[1]:h) : .42;
    const style=e.houseZone ? (e.seatStyle || (w>1.3?'bench':'chair')) : 'chair';
    if(style==='sofa') {
      const foot=.12, base=.14, cushion=Math.max(.10,seatH-foot-base), lx=w*.5-.10,lz=d*.5-.10;
      const arm=Math.min(.15,w*.14), back=Math.min(.20,d*.24);
      for(const x of [-lx,lx])for(const z of [-lz,lz])add(x,0,z,.07,foot,.07,wood);
      add(0,foot,0,w,base,d); add(0,foot+base,-back*.35,w-arm*1.9,cushion,d-back*.85);
      add(0,foot+base,d*.5-back*.5,w,.56,back);
      for(const x of [-(w*.5-arm*.5),w*.5-arm*.5])add(x,foot+base,0,arm,.34,d);
    } else if(style==='bench') {
      const plank=.055, leg=seatH-plank, lx=w*.5-.14,lz=d*.5-.08;
      for(const x of [-lx,lx]) {
        add(x,0,-lz,.065,leg,.065,metal); add(x,0,lz,.065,seatH+.44,.065,metal);
        add(x,leg*.45,0,.05,.05,d-.14,metal); add(x,seatH+.16,0,.07,.045,d-.08,wood); add(x,seatH,-lz,.055,.16,.055,metal);
      }
      for(const z of [-d*.28,0,d*.28])add(0,leg,z,w,plank,d*.27);
      add(0,seatH+.12,lz,w,.11,.045); add(0,seatH+.28,lz,w,.12,.045);
    } else {
      const seatT=.055, leg=seatH-seatT, lx=w*.5-.05,lz=d*.5-.05;
      for(const x of [-lx,lx]) {add(x,0,-lz,.048,leg,.048,wood); add(x,0,lz,.048,seatH+.44,.048,wood);}
      add(0,leg,0,w,seatT,d); add(0,seatH+.16,lz,w-.04,.26,.045);
    }
  } else if(bed) {
    const frame=.22, mattress=Math.max(.20,h-frame);
    add(0,0,0,w+.06,frame,d+.06,wood); add(0,0,-d*.5-.03,w+.08,1.05,.08,wood);
    add(0,frame,0,w,mattress,d);
    for(const x of [-w*.24,w*.24])add(x,h,-d*.34,w*.38,.11,.36,fabric);
  }
  return root;
}

// Convert supported geometry without altering the authoritative world. All
// remaining types are counted rather than replaced with arbitrary shapes.
export function createThreeScene(sceneData, { materialFactory = boxMaterial, authoritativeEntities = [] } = {}) {
  // Only base-server entities can receive snapshots; generated scene IDs may collide.
  const originals = new Map();
  for (const e of authoritativeEntities) {
    if (!Number.isSafeInteger(e.id) || typeof e.entity_id !== 'string' || !e.entity_id) continue;
    originals.set(e.id, originals.has(e.id) ? null : e.entity_id);
  }
  const mirrorEntries = new Map();
  const doorEntries = [];
  function register(e, entry) {
    if (originals.get(e.id) !== e.entity_id || mirrorEntries.has(e.id)) return;
    mirrorEntries.set(e.id, Object.assign(entry, {entityId:e.entity_id, tag:e.tag}));
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xabc9e2);
  const root = new THREE.Group(); scene.add(root);
  const hemi = new THREE.HemisphereLight(0xdcefff, 0x536647, 2.0); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1da, 2.3); sun.position.set(-50,80,40); scene.add(sun);
  const geometry = new THREE.BoxGeometry(1,1,1);
  const groups = new Map();
  const report = { boxes: 0, ramps: 0, doors: 0, furniture: 0, meshes: 0, invisible: 0, omitted: 0, omittedKinds: {} };
  const ramps = [0,1,2,3].map(createRampGeometry);
  for (const e of sceneData.entities || []) {
    if (e.disabled || e.invisibleCollider) { report.invisible++; continue; }
    if ([5,6,7,'table','chair','bed'].includes(e.kind) && validBox(e) && !(e.mesh_index >= 0)) {
      const visual = createFurnitureVisual(e, materialFactory); root.add(visual);
      register(e, {type:'furniture', visual, move(pos, yaw) {
        visual.position.set(...pos); e.pos = [...pos]; e.rotation_y = yaw;
        const chair=e.kind===6 || e.kind==='chair', bed=e.kind===7 || e.kind==='bed';
        visual.rotation.y = chair ? -yaw : (bed && e.houseZone ? -yaw : yaw);
      }});
      report.furniture++; continue;
    }
    if ((e.kind === 2 || e.kind === 'door') && validBox(e) && !(e.mesh_index >= 0)) {
      const visual = createDoorVisual(e, materialFactory); root.add(visual);
      const angle = Number.isFinite(e.animAngle) ? e.animAngle : 0;
      const swing = e.swingSign === -1 ? -1 : 1;
      const doorEntry = {type:'door', visual, swing, angle, targetAngle:e.state_open ? 1.54 : 0, entity:e, serverOpen:!!e.state_open,
        move() { /* Doors are anchored; server moves are not mirrored. */ }};
      doorEntries.push(doorEntry); register(e, doorEntry);
      report.doors++; continue;
    }
    if ((e.kind === 4 || e.kind === 'ramp') && validBox(e)) {
      const dir = Math.max(0, Math.min(3, Number.isInteger(e.ramp_dir) ? e.ramp_dir : 0));
      const ramp = new THREE.Mesh(ramps[dir], materialFactory(e));
      ramp.name = e.entity_id || e.name || ''; ramp.position.set(...e.pos); ramp.scale.set(...e.size);
      root.add(ramp); report.ramps++; continue;
    }
    const meshData = e.mesh_index >= 0 ? (sceneData.meshes || [])[e.mesh_index] : null;
    if (meshData && validBox(e) && Array.isArray(meshData.positions) && Array.isArray(meshData.indices)) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(meshData.positions, 3));
      if (Array.isArray(meshData.normals) && meshData.normals.length === meshData.positions.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(meshData.normals,3));
      if (Array.isArray(meshData.uvs)) g.setAttribute('uv', new THREE.Float32BufferAttribute(meshData.uvs,2));
      g.setIndex(meshData.indices);
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, materialFactory(e, meshData)); mesh.name = e.entity_id || e.name || '';
      mesh.position.set(...e.pos); mesh.rotation.y = e.rotation_y || 0;
      mesh.scale.setScalar(Number.isFinite(e.glb_scale) ? e.glb_scale : 1);
      root.add(mesh);
      register(e, {type:'mesh', visual:mesh, move(pos, yaw) { mesh.position.set(...pos); mesh.rotation.y=yaw; e.pos = [...pos]; e.rotation_y = yaw; }});
      report.meshes++; continue;
    }
    if (e.signSpec || (e.kind !== 0 && e.kind !== 'box' && e.kind !== 11) || e.mesh_index >= 0 || !validBox(e)) {
      report.omitted++; const kind = String(e.kind ?? 'desconhecido'); report.omittedKinds[kind] = (report.omittedKinds[kind] || 0) + 1; continue;
    }
    const key = JSON.stringify([e.pbrMat || e.material, e.color || null, !!e.isGlass, e.kind === 11, e.alpha ?? null]);
    if (!groups.has(key)) groups.set(key, {example:e, entities:[]});
    groups.get(key).entities.push(e); report.boxes++;
  }
  const dummy = new THREE.Object3D();
  for (const group of groups.values()) {
    const mesh = new THREE.InstancedMesh(geometry, materialFactory(group.example), group.entities.length);
    mesh.name = 'boxes:' + String(group.example.pbrMat || group.example.material || 'default');
    mesh.userData.entityIds = group.entities.map(e => e.entity_id || e.id);
    group.entities.forEach((e, i) => {
      dummy.position.set(e.pos[0], e.pos[1] + e.size[1] / 2, e.pos[2]);
      dummy.rotation.set(0, e.rotation_y || 0, 0); dummy.scale.set(...e.size); dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      register(e, {type:'box', visual:mesh, move(pos, yaw) {
        e.pos = [...pos]; e.rotation_y = yaw;
        dummy.position.set(pos[0], pos[1] + e.size[1] / 2, pos[2]);
        dummy.rotation.set(0, yaw, 0); dummy.scale.set(...e.size); dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix); mesh.instanceMatrix.needsUpdate = true;
        // The batch can move outside its old culling bounds.
        mesh.computeBoundingSphere();
      }});
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    root.add(mesh);
  }
  report.batches = groups.size;
  return {scene, root, report, mirrorEntries, doorEntries};
}
