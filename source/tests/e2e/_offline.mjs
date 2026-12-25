import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
const DIST=path.join(process.cwd(),'dist'); const PORT=4292;
const server=http.createServer((req,res)=>{const url=decodeURIComponent(req.url.split('?')[0]);let f=path.join(DIST,url==='/'?'index.html':url);if(!fs.existsSync(f)||fs.statSync(f).isDirectory())f=path.join(DIST,'index.html');res.writeHead(200,{'content-type':path.extname(f)==='.html'?'text/html':'application/octet-stream'});fs.createReadStream(f).pipe(res)}).listen(PORT);
const BASE=`http://localhost:${PORT}`;
const b=await chromium.launch();
for (const [tag, lang, block] of [['ar-offline','ar',true],['en-offline','en',true]]) {
  const ctx=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2}); const p=await ctx.newPage();
  if (block) await p.route('**://kira-universe-sync.pages.dev/**', r=>r.abort());
  await p.goto(BASE,{waitUntil:'domcontentloaded'});
  await p.waitForSelector('[data-testid=language-gate]',{timeout:15000});
  await p.locator(`[data-testid=lang-${lang}]`).click();
  await p.waitForTimeout(6000);
  const st=await p.evaluate(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('kira-universe');q.onsuccess=()=>r(q.result)});const w=await new Promise(r=>{const g=db.transaction('works','readonly').objectStore('works').getAll();g.onsuccess=()=>r(g.result)});const m={};for(const x of w)m[x.type]=(m[x.type]||0)+1;return {total:w.length,m}});
  const cards=await p.locator('img').count();
  console.log(tag,'works after 6s:',st.total,JSON.stringify(st.m),'| img tags:',cards);
  console.log('   home body:',(await p.locator('body').innerText()).replace(/\n+/g,' | ').slice(0,110));
  await p.screenshot({path:`tests/.artifacts/offline-${tag}.png`});
  await ctx.close();
}
await b.close(); server.close();
