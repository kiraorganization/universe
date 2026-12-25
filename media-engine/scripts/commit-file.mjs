// Commit one file to kiraorganization/universe through the Git Data API (no local checkout).
// Usage: GH_TOKEN=... node scripts/commit-file.mjs <local-path> <repo-path> "<message>"
import { readFileSync } from 'node:fs';

const [localPath, repoPath, message] = process.argv.slice(2);
if (!localPath || !repoPath) {
  console.error('usage: node scripts/commit-file.mjs <local-path> <repo-path> "<message>"');
  process.exit(2);
}

const TOKEN = process.env.GH_TOKEN;
const OWNER = 'kiraorganization';
const REPO = 'universe';
const BRANCH = 'main';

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
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
};

async function attempt() {
  const ref = await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/${BRANCH}`);
  const headSha = ref.object.sha;
  const head = await api('GET', `/repos/${OWNER}/${REPO}/git/commits/${headSha}`);
  const content = readFileSync(localPath);
  const blob = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, {
    content: content.toString('base64'),
    encoding: 'base64',
  });
  const tree = await api('POST', `/repos/${OWNER}/${REPO}/git/trees`, {
    base_tree: head.tree.sha,
    tree: [{ path: repoPath, mode: '100644', type: 'blob', sha: blob.sha }],
  });
  const commit = await api('POST', `/repos/${OWNER}/${REPO}/git/commits`, {
    message: message || `chore: update ${repoPath}`,
    tree: tree.sha,
    parents: [headSha],
  });
  await api('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/${BRANCH}`, { sha: commit.sha, force: false });
  return { commit: commit.sha, path: repoPath, bytes: content.length };
}

for (let i = 0; i < 4; i++) {
  try {
    console.log('COMMITTED', JSON.stringify(await attempt()));
    process.exit(0);
  } catch (e) {
    console.log('attempt', i + 1, 'failed:', e.message.slice(0, 160));
    await new Promise((r) => setTimeout(r, 1500));
  }
}
console.error('giving up');
process.exit(1);
