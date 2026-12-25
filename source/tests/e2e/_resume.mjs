import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
const DIST=path.join(process.cwd(),'dist'); const PORT=4282;
const server=http.createServer((req,res)=>{const url=decodeURIComponent(req.url.split('?')[0]);let f=path.join(DIST,url==='/'?'index.html':url);if(!fs.existsSync(f)||fs.statSync(f).isDirectory())f=path.join(DIST,'index.html');res.writeHead(200,{'content-type':path.extname(f)==='.html'?'text/html':'application/octet-stream'});fs.createReadStream(f).pipe(res)}).listen(PORT);
const BASE=`http://localhost:${PORT}`;
const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:390,height:844}})).newPage();
await p.goto(BASE,{waitUntil:'domcontentloaded'});
await p.waitForSelector('[data-testid=language-gate]',{timeout:15000});
await p.locator('[data-testid=lang-ar]').click();
await p.waitForTimeout(18000);
await p.goto(BASE+'#/anime',{waitUntil:'domcontentloaded'}); await p.waitForTimeout(2500);
await p.setInputFiles('[data-testid=anime-file-input]','/tmp/Hunter x Hunter - 12.mp4');
await p.waitForTimeout(3500);
const ep=await p.evaluate(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('kira-universe');q.onsuccess=()=>r(q.result)});const rows=await new Promise(r=>{const g=db.transaction('episodes','readonly').objectStore('episodes').getAll();g.onsuccess=()=>r(g.result)});return rows[0]});
await p.goto(`${BASE}/#/anime/${ep.workId}/watch/${ep.id}`,{waitUntil:'domcontentloaded'});
await p.waitForTimeout(2500);
await p.evaluate(async()=>{const v=document.querySelector('video');v.muted=true;await v.play();v.currentTime=6;});
await p.waitForTimeout(6000);
const saved=await p.evaluate(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('kira-universe');q.onsuccess=()=>r(q.result)});const rows=await new Promise(r=>{const g=db.transaction('episodes','readonly').objectStore('episodes').getAll();g.onsuccess=()=>r(g.result)});return rows[0].progress});
console.log('saved:',saved);
await p.reload({waitUntil:'domcontentloaded'});
for (const t of [1500,3000,5000]) {
  await p.waitForTimeout(t===1500?1500:2000);
  const st=await p.evaluate(()=>{const v=document.querySelector('video');return {player:!!document.querySelector('[data-testid=episode-player]'), hasVideo:!!v, ready:v?v.readyState:-1, t:v?Number(v.currentTime.toFixed(2)):-1, dur:v?Number((v.duration||0).toFixed(1)):-1}});
  console.log('after',t,'ms ->',JSON.stringify(st));
}
await b.close(); server.close();
