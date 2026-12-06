// Optional end-to-end smoke. Requires playwright-core + a Chromium with WebGPU.
// It uses only GET requests and a local player: no server state is changed.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
const require=createRequire(import.meta.url);
const playwright=process.env.PLAYWRIGHT_MODULE ? require(resolve(process.env.PLAYWRIGHT_MODULE)) : require('playwright-core');
const base=process.env.CUANDA_URL || 'http://127.0.0.1:8085';
const swift=process.env.CUANDA_SWIFTSHADER === '1';
const args=swift ? ['--no-sandbox','--ignore-gpu-blocklist','--enable-unsafe-swiftshader','--enable-unsafe-webgpu',
  '--use-webgpu-adapter=swiftshader','--enable-features=Vulkan,WebGPUDeveloperFeatures','--use-angle=vulkan','--use-gl=angle'] : [];
const browser=await playwright.chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH || undefined,args});
try {
  const page=await browser.newPage({viewport:{width:960,height:600}});
  const errors=[],posts=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  page.on('request',r=>{if(r.method()==='POST')posts.push(r.url())});
  await page.goto(base+'/?renderer=webgpu&requireWebGPU=1',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#gpu-status')?.textContent.includes('WebGPU inicializado'),null,{timeout:60000});
  await page.waitForFunction(()=>document.querySelector('#gpu-ana')?.textContent.includes('tick'),null,{timeout:60000});
  await page.waitForFunction(()=>document.querySelector('#gpu-npcs')?.textContent.includes('2/2 sincronizados'),null,{timeout:60000});
  await page.waitForFunction(()=>document.querySelector('#gpu-status')?.textContent.includes('comandos de renderização concluídos'),null,{timeout:60000});
  await page.click('#gpu-play');
  await page.waitForFunction(()=>document.querySelector('#gpu-player-position')?.textContent.includes('Jogador local'),null,{timeout:60000});
  const before=await page.locator('#gpu-player-position').textContent();
  await page.keyboard.down('KeyW');
  await page.waitForFunction(old=>document.querySelector('#gpu-player-position')?.textContent !== old,before,{timeout:60000});
  await page.keyboard.up('KeyW');
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>{const s=document.querySelector('#gpu-player-position')?.textContent || ''; const m=s.match(/local: ([\d.-]+), ([\d.-]+), ([\d.-]+)/);return m && Number(m[2])>0.1},null,{timeout:60000});
  await page.keyboard.press('KeyV');
  await page.waitForFunction(()=>document.querySelector('#gpu-play-status')?.textContent.includes('First Person'),null,{timeout:30000});
  await page.keyboard.press('KeyV');
  await page.waitForFunction(()=>document.querySelector('#gpu-play-status')?.textContent.includes('Third Person'),null,{timeout:30000});
  // Inspect real composited pixels outside the UI; an initialized but blank
  // canvas is not accepted. Decode PNG in the browser, without extra packages.
  const screenshot=await page.screenshot({path:process.env.CUANDA_SCREENSHOT || undefined});
  const colors=await page.evaluate(async image => {
    const img=new Image();img.src='data:image/png;base64,'+image;await img.decode();
    const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
    const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const data=ctx.getImageData(600,0,c.width-600,c.height).data;
    const colors=new Set();for(let i=0;i<data.length;i+=16) colors.add(`${data[i]>>3},${data[i+1]>>3},${data[i+2]>>3}`);
    return colors.size;
  },screenshot.toString('base64'));
  assert.ok(colors>20,`WebGPU canvas appears blank (${colors} colors)`);
  assert.match(await page.locator('#gpu-status').textContent(),/WebGPU inicializado/);
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);
  // An isolated character render proves the new 12-bone meshes actually reach
  // the WebGPU canvas and deform; a scene-wide pixel count alone cannot do so.
  const npcPage=await browser.newPage({viewport:{width:320,height:320}});
  npcPage.on('pageerror',e=>errors.push(e.message));
  npcPage.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await npcPage.goto(base+'/api/state');
  const drawStats=await npcPage.evaluate(async()=>{
    document.body.replaceChildren();document.body.style.margin='0';
    const T=await import('/js/three-webgpu.js');
    const M=await import('/js/webgpu_npcs.js');
    const pack=await fetch('/api/anim-pack/simple_rig_animations.json').then(r=>r.json());
    const snapshot={id:1,actor_id:'npc_mateus',pos:[0,0,0],yaw:0,vel:[2,0,0],shirt:[.84,.45,.22],pants:[.16,.2,.28],skin:[.42,.26,.16]};
    const visual=M.createSimpleNpcVisual(snapshot);M.applySimpleNpcSnapshot(visual,{scene_epoch:1,tick:1,npcs:[snapshot]});
    const renderer=new T.WebGPURenderer({antialias:false});await renderer.init();
    document.body.append(renderer.domElement);renderer.setSize(320,320);
    const scene=new T.Scene();scene.background=new T.Color(0x2468ac);scene.add(new T.HemisphereLight(0xffffff,0x555555,2),visual.mesh);
    const camera=new T.PerspectiveCamera(35,1,.1,20);camera.position.set(0,1,-4);camera.lookAt(0,1,0);
    const draw=async(n)=>{for(let i=0;i<n;i++)M.stepSimpleNpcVisual(visual,pack,1/60);renderer.render(scene,camera);await renderer.backend.device.queue.onSubmittedWorkDone();};
    window.__npcSmoke={draw,renderer};await draw(1);
    return {backend:renderer.backend.isWebGPUBackend,triangles:visual.rig.triCount};
  });
  assert.equal(drawStats.backend,true);assert.ok(drawStats.triangles>100);
  const frameA=await npcPage.screenshot();
  await npcPage.evaluate(async()=>window.__npcSmoke.draw(30));
  const frameB=await npcPage.screenshot();
  const difference=await npcPage.evaluate(async ([a,b])=>{
    const get=async bytes=>{const image=new Image();image.src='data:image/png;base64,'+bytes;await image.decode();
      const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
      const x=c.getContext('2d');x.drawImage(image,0,0);return x.getImageData(0,0,c.width,c.height).data;};
    const x=await get(a),y=await get(b);let changed=0,nonBackground=0;
    const bg=[x[0],x[1],x[2]];
    for(let i=0;i<x.length;i+=4){if(Math.abs(x[i]-y[i])+Math.abs(x[i+1]-y[i+1])+Math.abs(x[i+2]-y[i+2])>15)changed++;
      if(Math.abs(x[i]-bg[0])+Math.abs(x[i+1]-bg[1])+Math.abs(x[i+2]-bg[2])>15)nonBackground++;}
    return {changed,nonBackground};
  },[frameA.toString('base64'),frameB.toString('base64')]);
  assert.ok(difference.nonBackground>500,`NPC was not rendered: ${JSON.stringify(difference)}`);
  assert.ok(difference.changed>100,`NPC did not animate: ${JSON.stringify(difference)}`);
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[]);
  // The strict URL must refuse, not quietly render with WebGL.
  const strict=await browser.newPage();let strictPosts=0;
  strict.on('request',r=>{if(r.method()==='POST')strictPosts++});
  await strict.goto(base+'/?renderer=webgpu&requireWebGPU=1&forceWebGL=1');
  await strict.waitForFunction(()=>document.querySelector('#gpu-status')?.textContent.includes('modo estrito não usa fallback'),null,{timeout:60000});
  assert.equal(strictPosts,0);await strict.close();
  console.log(`PASS WebGPU scene (${colors} colors), local input and GPU-skinned NPC (${difference.changed} changed pixels); no POST or JS errors`);
} finally {await browser.close();}
