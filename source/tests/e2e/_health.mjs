import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
const DIST=path.join(process.cwd(),'dist'); const PORT=4311;
const server=http.createServer((req,res)=>{const url=decodeURIComponent(req.url.split('?')[0]);let f=path.join(DIST,url==='/'?'index.html':url);if(!fs.existsSync(f)||fs.statSync(f).isDirectory())f=path.join(DIST,'index.html');res.writeHead(200,{'content-type':path.extname(f)==='.html'?'text/html':'application/octet-stream'});fs.createReadStream(f).pipe(res)}).listen(PORT);
const BASE=`http://localhost:${PORT}`;
const b=await chromium.launch(); const p=await (await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:2})).newPage();
await p.goto(BASE,{waitUntil:'domcontentloaded'});
await p.waitForSelector('[data-testid=language-gate]',{timeout:15000});
await p.locator('[data-testid=lang-ar]').click();
await p.waitForTimeout(20000);
// inject a broken work on purpose: no cover, dead source
await p.evaluate(async()=>{const db=await new Promise(r=>{const q=indexedDB.open('kira-universe');q.onsuccess=()=>r(q.result)});await new Promise(r=>{const tx=db.transaction('works','readwrite');tx.objectStore('works').put({id:'broken1',type:'manga',title:'عمل بايظ تجريبي',status:'ongoing',categoryIds:[],libraryStatus:'plan_to_read',sourceId:'mangadex',sourceRef:'00000000-0000-0000-0000-000000000000',createdAt:Date.now(),updatedAt:Date.now()});tx.oncomplete=()=>r()})});
await p.goto(BASE+'#/health',{waitUntil:'domcontentloaded'});
await p.waitForTimeout(2500);
console.log('health page:',await p.locator('[data-testid=library-health]').count());
await p.locator('[data-testid=run-audit]').click();
await p.waitForTimeout(30000);
for (const k of ['total','noCover','noChapters','machine','fixed','review']) {
  console.log(' ',k,'=',await p.locator(`[data-testid=audit-${k}]`).innerText().catch(()=>'?'));
}
console.log('needs-review list items:',await p.locator('[data-testid=library-health] li').count());
await p.screenshot({path:'tests/.artifacts/health.png'});
await b.close(); server.close();
