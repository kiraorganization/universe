// Commit media-engine/ to kiraorganization/universe in one commit via the GitHub Git Data API.
// No local checkout, no force push: if main moved, it retries on the new base.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const TOKEN = process.env.GH_TOKEN;
const OWNER = 'kiraorganization';
const REPO = 'universe';
const BRANCH = 'main';
const SRC = '/workspace/media-engine';
const PREFIX = 'media-engine';

const api = async (method, p, body) => {
  const res = await fetch(`https://api.github.com${p}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'user-agent': 'kira-media-engine',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 300)}`);
  return json;
};

const walk = (dir, base = '') => {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.wrangler', '.git'].includes(name)) continue;
    if (name === 'package-lock.json') continue;
    const full = path.join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    if (statSync(full).isDirectory()) out.push(...walk(full, rel));
    else out.push(rel);
  }
  return out;
};

async function attempt() {
  const ref = await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`);
  const headSha = ref.object.sha;
  const headCommit = await api('GET', `/repos/${OWNER}/${REPO}/git/commits/${headSha}`);
  const baseTree = headCommit.tree.sha;

  const files = walk(SRC);
  const tree = [];
  for (const rel of files) {
    const content = readFileSync(path.join(SRC, rel));
    const blob = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, {
      content: content.toString('base64'),
      encoding: 'base64',
    });
    tree.push({ path: `${PREFIX}/${rel}`, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const newTree = await api('POST', `/repos/${OWNER}/${REPO}/git/trees`, { base_tree: baseTree, tree });
  const message = [
    'media-engine: KIRA Media Engine API (phase 1)',
    '',
    'Separate Worker (kira-media-api) with its own D1 database (kira-media-db).',
    'Read-only seed from library/*.json and chapters.json; no existing file is modified.',
    'Identity: source_id + external_work_id, then ISBN, then canonical URL;',
    'title keys are used for candidate search only. Works in more than one section',
    'are one row plus work_sections rows; adaptations and editions are linked in',
    'work_relations, never merged.',
  ].join('\n');
  const commit = await api('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    message,
    tree: newTree.sha,
    parents: [headSha],
  });

  try {
    await api('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
  } catch (e) {
    throw Object.assign(new Error('ref moved'), { retry: true, cause: e });
  }
  return { commit: commit.sha, files: files.length, base: headSha };
}

let lastErr;
for (let i = 0; i < 4; i++) {
  try {
    const r = await attempt();
    console.log('COMMITTED', JSON.stringify(r));
    process.exit(0);
  } catch (e) {
    lastErr = e;
    console.log('attempt', i + 1, 'failed:', e.message.slice(0, 200));
    await new Promise((r) => setTimeout(r, 1500));
  }
}
console.error('giving up:', lastErr?.message);
process.exit(1);
