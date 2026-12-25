// Hits every endpoint and prints status + timing. Usage: node scripts/smoke.mjs [base]
const BASE = process.argv[2] || 'https://kira-media-api.smartalarm-kira.workers.dev';
const VISITOR = 'smoke-' + Date.now();

const cases = [
  ['GET', '/health'],
  ['GET', '/v1/sections'],
  ['GET', '/v1/works?section=anime&limit=2'],
  ['GET', '/v1/works?section=books&limit=2'],
  ['GET', '/v1/works?q=magic&limit=2'],
  ['GET', '/v1/works/eternal-supreme'],
  ['GET', '/v1/works/eternal-supreme/chapters?limit=3'],
  ['GET', '/v1/works/magic-emperor/chapters/952'],
  ['GET', '/v1/works/eternal-supreme/episodes'],
  ['GET', '/v1/search?q=القس'],
  ['GET', '/v1/home'],
  ['POST', '/v1/identity/resolve', { items: [
    { source_id: 'mangarabi', external_work_id: 'magic-emperor' },
    { source_id: 'local', external_work_id: 'moby-dick' },
    { source_id: 'nope', external_work_id: 'nothing' },
  ] }],
  ['POST', '/v1/progress', { work_id: 'eternal-supreme', kind: 'read', chapter_no: 12, position: 0.4 }],
  ['GET', '/v1/progress'],
  ['POST', '/v1/favorites', { work_id: 'eternal-supreme' }],
  ['GET', '/v1/favorites'],
  ['GET', '/v1/admin/overview', undefined, 401],
  ['GET', '/nope', undefined, 404],
];

let failures = 0;
for (const [method, path, body, expect] of cases) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: { 'content-type': 'application/json', 'x-visitor-id': VISITOR },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ms = Date.now() - t0;
  const text = await res.text();
  const want = expect ?? 200;
  const ok = res.status === want;
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${String(res.status).padEnd(3)} ${String(ms + 'ms').padEnd(7)} ${method} ${path}  ${text.slice(0, 90)}`);
}
console.log(failures ? `\n${failures} FAILED` : '\nall endpoints passed');
process.exit(failures ? 1 : 0);
