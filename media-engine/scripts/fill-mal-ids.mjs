// Fills works.mal_id from AniList. Run from a machine AniList answers (a Worker gets 403).
// Usage: CF_TOKEN=<cloudflare api token> node scripts/fill-mal-ids.mjs
const ACCT='269a09e01f74add64105edfe79a2a638', DB='88521283-6961-42c3-96af-7bcd5d76bfbc', TOKEN=process.env.CF_TOKEN;
const d1 = async (sql) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCT}/d1/database/${DB}/query`, {method:'POST',headers:{authorization:`Bearer ${TOKEN}`,'content-type':'application/json'},body:JSON.stringify({sql})});
  const b = await r.json(); if(!b.success) throw new Error(JSON.stringify(b.errors).slice(0,300)); return b.result;
};
await d1("ALTER TABLE works ADD COLUMN mal_id INTEGER").catch(()=>{});
await d1("ALTER TABLE works ADD COLUMN kitsu_id TEXT").catch(()=>{});
const rows = (await d1("SELECT id, anilist_id FROM works WHERE anilist_id IS NOT NULL"))[0].results;
const ids = rows.map(r=>r.anilist_id);
const q = `query($ids:[Int]){ Page(page:1,perPage:50){ media(id_in:$ids, type:ANIME){ id idMal } } }`;
const mal = new Map();
for (let i=0;i<ids.length;i+=50) {
  const chunk = ids.slice(i,i+50);
  const res = await fetch('https://graphql.anilist.co',{method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify({query:q,variables:{ids:chunk}})});
  const body = await res.json();
  for (const m of body.data?.Page?.media ?? []) mal.set(m.id, m.idMal);
  console.log('batch', i/50 + 1, 'got', mal.size);
}
const stmts = [];
for (const r of rows) {
  const m = mal.get(r.anilist_id);
  if (m) stmts.push(`UPDATE works SET mal_id=${m} WHERE id='${r.id.replace(/'/g,"''")}'`);
}
for (let i=0;i<stmts.length;i+=40) await d1(stmts.slice(i,i+40).join(';\n'));
console.log(JSON.stringify((await d1("SELECT COUNT(*) n FROM works WHERE mal_id IS NOT NULL"))[0].results));
