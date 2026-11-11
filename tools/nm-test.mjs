// Talks to the helper exactly like a browser would (native messaging over stdin/stdout).
// Usage: node tools/nm-test.mjs <path-to-foxmirror-host.exe>
import { spawn } from 'node:child_process';

const exe = process.argv[2];
if (!exe) {
  console.error('Usage: node tools/nm-test.mjs <path-to-foxmirror-host.exe>');
  process.exit(2);
}

const host = spawn(exe, ['chrome-extension://abcdefghijklmnopabcdefghijklmnop/'], {
  stdio: ['pipe', 'pipe', 'inherit'],
});

let buf = Buffer.alloc(0);
const waiting = [];
host.stdout.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 4) {
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) break;
    if (n > 1024 * 1024) throw new Error(`Helper sent ${n} bytes; browsers reject > 1 MB`);
    const msg = JSON.parse(buf.subarray(4, 4 + n).toString('utf8'));
    buf = buf.subarray(4 + n);
    waiting.shift()(msg);
  }
});
const next = () => new Promise((r) => waiting.push(r));
const send = (obj) => {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  host.stdin.write(Buffer.concat([len, body]));
};

async function getBookmarks(id, extra = {}) {
  send({ id, cmd: 'getBookmarks', ...extra });
  let first = await next();
  if (!first.ok || first.unchanged) return first;
  const parts = [first.data];
  for (let i = 1; i < first.chunks; i++) parts.push((await next()).data);
  return { chunks: first.chunks, tree: JSON.parse(parts.join('')) };
}

const check = (label, cond) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) process.exitCode = 1;
};

send({ id: 1, cmd: 'ping' });
const pong = await next();
check(`ping -> version ${pong.version}`, pong.ok && pong.id === 1);

send({ id: 2, cmd: 'listProfiles' });
const list = await next();
check(`listProfiles -> ${list.profiles?.length} profiles`, list.ok && list.profiles.length > 0);

const t0 = Date.now();
const full = await getBookmarks(3);
const c = full.tree?.counts ?? {};
check(
  `getBookmarks -> ${c.bookmarks} bookmarks in ${full.chunks} chunks (${Date.now() - t0} ms)`,
  full.tree && c.bookmarks >= 0
);

const same = await getBookmarks(4, { ifHashNot: full.tree.hash });
check('getBookmarks with current hash -> unchanged', same.unchanged === true);

for (const p of list.profiles.slice(1)) {
  const r = await getBookmarks(10, { profile: p.path });
  check(`${p.browser} / ${p.name} -> ${r.tree?.counts.bookmarks} bookmarks`, !!r.tree);
}

send({ id: 5, cmd: 'nope' });
const bad = await next();
check('unknown command -> error reply', bad.ok === false && !!bad.error);

send({ id: 6, cmd: 'getBookmarks', profile: 'C:\\does-not-exist' });
const missing = await next();
check('missing profile -> error reply', missing.ok === false);

host.stdin.end();
host.on('exit', (code) => check(`helper exits cleanly when the browser disconnects (code ${code})`, code === 0));
