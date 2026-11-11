// Tests the mirroring logic against an in-memory "browser" that behaves like chrome.bookmarks.
// Usage:
//   node tools/mirror-test.mjs <foxmirror-host.exe>   use your real Firefox bookmarks
//   node tools/mirror-test.mjs                        use a generated test tree
import { execFileSync } from 'node:child_process';
import { applyMirror, desiredLayout, findRoots } from '../extension/lib/mirror.js';

// ---------- fake chrome.bookmarks ----------

class FakeBookmarks {
  constructor() {
    this.nodes = new Map();
    this.nextId = 100;
    this.writes = 0;
    this.#add({ id: '0', title: '', children: [] }, null);
    this.#add({ id: '1', title: 'Bookmarks bar', folderType: 'bookmarks-bar', children: [] }, '0');
    this.#add({ id: '2', title: 'Other bookmarks', folderType: 'other', children: [] }, '0');
    this.#add({ id: '3', title: 'Mobile bookmarks', folderType: 'mobile', children: [] }, '0');
  }
  #add(node, parentId, index) {
    node.parentId = parentId ?? undefined;
    this.nodes.set(node.id, node);
    if (parentId !== null) {
      const kids = this.nodes.get(parentId).children;
      kids.splice(index ?? kids.length, 0, node.id);
    }
    return node;
  }
  #get(id) {
    const n = this.nodes.get(id);
    if (!n) throw new Error("Can't find bookmark for id.");
    return n;
  }
  #plain(n) {
    const kids = this.nodes.get(n.parentId)?.children;
    const out = { id: n.id, parentId: n.parentId, index: kids ? kids.indexOf(n.id) : 0, title: n.title };
    if (n.url !== undefined) out.url = n.url;
    if (n.folderType) out.folderType = n.folderType;
    return out;
  }
  #tree(id) {
    const n = this.nodes.get(id);
    const p = this.#plain(n);
    if (n.children) p.children = n.children.map((c) => this.#tree(c));
    return p;
  }
  #isAncestor(a, b) {
    for (let n = this.nodes.get(b); n; n = this.nodes.get(n.parentId)) if (n.id === a) return true;
    return false;
  }
  async getTree() { return [this.#tree('0')]; }
  async getChildren(id) { return this.#get(id).children.map((c) => this.#plain(this.nodes.get(c))); }
  async get(id) { return [this.#plain(this.#get(id))]; }
  async create({ parentId, index, title = '', url }) {
    const parent = this.#get(parentId);
    if (!parent.children) throw new Error('Parent is not a folder');
    if (index !== undefined && (index < 0 || index > parent.children.length)) throw new Error('Index out of bounds.');
    const node = { id: String(this.nextId++), title };
    if (url !== undefined) node.url = new URL(url).href; // throws "Invalid URL" like Chrome
    else node.children = [];
    this.writes++;
    return this.#plain(this.#add(node, parentId, index));
  }
  async move(id, { parentId, index }) {
    const n = this.#get(id);
    if (n.parentId === '0' || id === '0') throw new Error("Can't modify the root bookmark folders.");
    if (this.#isAncestor(id, parentId)) throw new Error("Can't move a folder into its own child.");
    const oldKids = this.nodes.get(n.parentId).children;
    const oldIndex = oldKids.indexOf(id);
    // Same quirk as Chrome: moving forward inside one folder counts the slot it leaves.
    if (n.parentId === parentId && index > oldIndex) index--;
    oldKids.splice(oldIndex, 1);
    n.parentId = parentId;
    this.nodes.get(parentId).children.splice(index, 0, id);
    this.writes++;
    return this.#plain(n);
  }
  async update(id, { title, url }) {
    const n = this.#get(id);
    if (url !== undefined) n.url = new URL(url).href;
    if (title !== undefined) n.title = title;
    this.writes++;
    return this.#plain(n);
  }
  async remove(id) {
    const n = this.#get(id);
    if (n.children?.length) throw new Error("Can't remove non-empty folder.");
    this.#drop(n);
  }
  async removeTree(id) { this.#drop(this.#get(id)); }
  #drop(n) {
    if (n.parentId === '0') throw new Error("Can't modify the root bookmark folders.");
    const kids = this.nodes.get(n.parentId).children;
    kids.splice(kids.indexOf(n.id), 1);
    const del = (x) => { (x.children || []).forEach((c) => del(this.nodes.get(c))); this.nodes.delete(x.id); };
    del(n);
    this.writes++;
  }
  /** The tree under a root as plain {title,url,children}, for comparing. */
  shape(rootId) {
    const walk = (id) => {
      const n = this.nodes.get(id);
      return n.url !== undefined ? { t: n.title, u: n.url } : { t: n.title, c: n.children.map(walk) };
    };
    return this.nodes.get(rootId).children.map(walk);
  }
}

// ---------- helpers ----------

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

function expectedShape(items) {
  const out = [];
  for (const d of items) {
    if (d.type === 'folder') out.push({ t: d.title, c: expectedShape(d.children) });
    else {
      try { out.push({ t: d.title, u: new URL(d.url).href }); } catch { /* browser rejects it */ }
    }
  }
  return out;
}

function allItems(items, acc = [], parent = null) {
  for (const d of items) {
    acc.push({ d, parent: parent ?? items });
    if (d.type === 'folder') allItems(d.children, acc, d.children);
  }
  return acc;
}

let failures = 0;
function check(label, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
}

function matches(fake, roots, layout) {
  return (
    JSON.stringify(fake.shape(roots.bar.id)) === JSON.stringify(expectedShape(layout.bar)) &&
    JSON.stringify(fake.shape(roots.other.id)) === JSON.stringify(expectedShape(layout.other)) &&
    JSON.stringify(fake.shape(roots.mobile.id)) === JSON.stringify(expectedShape(layout.mobile))
  );
}

async function run(label, fake, snapshot, map) {
  const roots = findRoots(await fake.getTree());
  const layout = desiredLayout(snapshot);
  fake.writes = 0;
  const t0 = Date.now();
  const r = await applyMirror(fake, roots, layout, map);
  const ms = Date.now() - t0;
  const ok = matches(fake, roots, layout);
  check(
    `${label}: ${ok ? 'matches Firefox' : 'DOES NOT match Firefox'} ` +
      `(${fake.writes} changes: +${r.created} -${r.removed} moved ${r.moved} updated ${r.updated}, ` +
      `${r.failed} rejected, ${ms} ms)`,
    ok
  );
  return r;
}

function generatedSnapshot() {
  let g = 0;
  const make = (depth) =>
    Array.from({ length: 8 }, (_, i) =>
      depth < 3 && i % 3 === 0
        ? { type: 'folder', title: `Folder ${depth}-${i}`, guid: `g${g++}`, children: make(depth + 1) }
        : { type: 'bookmark', title: `Site ${g}`, url: `https://example${g}.com/page`, guid: `g${g++}` }
    );
  return { roots: { toolbar: make(0), menu: make(1), unfiled: make(1), mobile: [] }, counts: {} };
}

// ---------- scenarios ----------

const exe = process.argv[2];
const snapshot = exe
  ? JSON.parse(execFileSync(exe, ['--dump', '--json'], { maxBuffer: 1 << 30 }).toString('utf8'))
  : generatedSnapshot();
console.log(`Using ${exe ? 'your Firefox bookmarks' : 'a generated tree'}: ${allItems(desiredLayout(snapshot).bar.concat(desiredLayout(snapshot).other)).length} items\n`);

const fake = new FakeBookmarks();
// The browser already has some bookmarks of its own, plus one that Firefox also has.
await fake.create({ parentId: '1', title: 'Brave-only bookmark', url: 'https://brave-only.example/' });
const junk = await fake.create({ parentId: '2', title: 'Brave-only folder' });
await fake.create({ parentId: junk.id, title: 'Inside', url: 'https://inside.example/' });
const firstBar = desiredLayout(snapshot).bar.find((d) => d.type === 'bookmark');
if (firstBar) await fake.create({ parentId: '1', title: firstBar.title, url: firstBar.url });

let r = await run('1. First mirror into a browser with its own bookmarks', fake, snapshot, {});
let map = r.map;

r = await run('2. Sync again with nothing changed', fake, snapshot, map);
check('   ...made no changes', fake.writes === 0);
map = r.map;

// Firefox changes: delete, rename, change URL, reorder, add, move a folder.
const items = allItems(desiredLayout(snapshot).bar.concat(snapshot.roots.unfiled));
const bookmarks = items.filter((x) => x.d.type === 'bookmark');
for (let i = 0; i < 30 && bookmarks.length; i++) {
  const { d, parent } = bookmarks.splice(Math.floor(rand() * bookmarks.length), 1)[0];
  const idx = parent.indexOf(d);
  if (idx >= 0) parent.splice(idx, 1);
}
for (let i = 0; i < 10 && bookmarks.length; i++) pick(bookmarks).d.title += ' (renamed)';
for (let i = 0; i < 5 && bookmarks.length; i++) pick(bookmarks).d.url = `https://changed${i}.example/`;
snapshot.roots.toolbar.reverse();
for (let i = 0; i < 20; i++) {
  snapshot.roots.toolbar.push({ type: 'bookmark', title: `New ${i}`, url: `https://new${i}.example/`, guid: `new${i}` });
}
const folders = items.filter((x) => x.d.type === 'folder' && x.parent !== snapshot.roots.toolbar);
if (folders.length) {
  const { d, parent } = pick(folders);
  parent.splice(parent.indexOf(d), 1);
  snapshot.roots.toolbar.unshift(d); // moved to the toolbar
}
r = await run('3. Firefox changed (deletes, renames, URL edits, reorder, adds, folder move)', fake, snapshot, map);
check('   ...only touched what changed (under 300 changes)', fake.writes < 300);
map = r.map;

// Someone edits the mirror by hand.
const bar = await fake.getChildren('1');
await fake.create({ parentId: '1', index: 0, title: 'Added by hand', url: 'https://by-hand.example/' });
if (bar[1]) await fake.update(bar[1].id, { title: 'Renamed by hand' });
const firstFolder = bar.find((n) => n.url === undefined);
if (firstFolder) await fake.removeTree(firstFolder.id);
r = await run('4. Bookmarks edited by hand in the browser are put back', fake, snapshot, map);
map = r.map;

r = await run('5. Lost memory (e.g. extension reinstalled) adopts existing bookmarks', fake, snapshot, {});
check('   ...without re-creating them (under 50 changes)', fake.writes < 50);

const emptySnap = { roots: { toolbar: [], menu: [], unfiled: [], mobile: [] }, counts: { bookmarks: 0, folders: 0 } };
await run('6. Empty Firefox tree empties the mirror (extension blocks this case before mirroring)', fake, emptySnap, r.map);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exitCode = failures ? 1 : 0;
