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
  await page.goto(base+'/?renderer=webgpu',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#gpu-status')?.textContent.includes('WebGPU inicializado'),null,{timeout:60000});
  await page.waitForFunction(()=>document.querySelector('#gpu-ana')?.textContent.includes('tick'),null,{timeout:60000});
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
  console.log(`PASS WebGPU browser, rendered pixels (${colors} colors), local movement/jump, no POST or JS errors`);
} finally {await browser.close();}
