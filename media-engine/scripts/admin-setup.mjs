// Creates the admin user (if missing), logs in, and runs one sync pass. Prints results only.
import { randomBytes, createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const ACCT = '269a09e01f74add64105edfe79a2a638';
const DB = '88521283-6961-42c3-96af-7bcd5d76bfbc';
const TOKEN = process.env.CF_TOKEN;
const BASE = process.env.API_BASE || 'https://kira-media-api.smartalarm-kira.workers.dev';
const USER = 'admin';

const q = (v) => (v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`);
const sha = (s) => createHash('sha256').update(s).digest('hex');

async function d1(sql) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCT}/d1/database/${DB}/query`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ sql }),
  });
  const body = await res.json();
  if (!body.success) throw new Error(JSON.stringify(body.errors).slice(0, 300));
  return body.result;
}

async function main() {
  const existing = await d1(`SELECT id FROM admin_users WHERE username = ${q(USER)}`);
  let password;
  if (!existing[0]?.results?.length) {
    password = randomBytes(18).toString('base64url');
    const salt = randomBytes(12).toString('hex');
    await d1(
      `INSERT INTO admin_users (id, username, password_hash, salt) VALUES (${[
        q('admin-' + randomBytes(6).toString('hex')), q(USER), q(sha(`${salt}:${password}`)), q(salt),
      ].join(',')})`
    );
    writeFileSync('/workspace/.admin-pass', password + '\n', { mode: 0o600 });
    console.log('admin user created, password written to /workspace/.admin-pass');
  } else {
    const { readFileSync } = await import('node:fs');
    password = readFileSync('/workspace/.admin-pass', 'utf8').trim();
    console.log('admin user already exists');
  }

  const login = await fetch(`${BASE}/v1/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: USER, password }),
  }).then((r) => r.json());
  if (!login.ok) throw new Error('login failed: ' + JSON.stringify(login).slice(0, 200));
  const auth = { authorization: `Bearer ${login.token}`, 'content-type': 'application/json' };
  console.log('logged in, session expires', login.expires_at);

  for (const kind of process.argv.slice(2)) {
    const t0 = Date.now();
    const res = await fetch(`${BASE}/v1/admin/sync/run`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ kind }),
    }).then((r) => r.json());
    console.log(kind, '->', JSON.stringify(res).slice(0, 400), `(${Date.now() - t0}ms)`);
  }

  const overview = await fetch(`${BASE}/v1/admin/overview`, { headers: auth }).then((r) => r.json());
  console.log('OVERVIEW', JSON.stringify(overview.totals));
}

main().catch((e) => { console.error('ERROR', e.message); process.exit(1); });
