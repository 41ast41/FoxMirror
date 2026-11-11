// Makes this browser's bookmarks match the Firefox tree with as few changes as possible.
//
// Pure logic: `api` is chrome.bookmarks (or a test double with the same promise methods),
// so this file runs both in the extension and in Node tests.
//
// Matching, per folder:
//   1. by the Brave ID we gave this Firefox item last time (remembered in `map`)
//   2. by same title + URL (first run, or after reinstalling)
//   3. by remembered ID elsewhere in the tree (item moved to another folder in Firefox)
// Anything left over in the folder is deleted; missing items are created; order is fixed.

const FOLDER = 'folder';

/** Where each part of Firefox's tree goes in this browser. */
export function desiredLayout(snapshot) {
  const r = snapshot.roots || {};
  const other = [];
  if (r.menu?.length) {
    other.push({ type: FOLDER, title: 'Bookmarks Menu', guid: 'menu________', children: r.menu });
  }
  other.push(...(r.unfiled || []));
  return { bar: r.toolbar || [], other, mobile: r.mobile || [] };
}

/** The bookmarks bar, "Other bookmarks" and "Mobile bookmarks" folders. */
export function findRoots(tree) {
  const top = tree[0]?.children || [];
  const pick = (type, id, index) =>
    top.find((n) => n.folderType === type && n.syncing !== true) ||
    top.find((n) => n.folderType === type) ||
    top.find((n) => n.id === id) ||
    top[index];
  return { bar: pick('bookmarks-bar', '1', 0), other: pick('other', '2', 1), mobile: pick('mobile', '3', 2) };
}

export function countItems(list) {
  let n = 0;
  for (const item of list) n += 1 + (item.type === FOLDER ? countItems(item.children || []) : 0);
  return n;
}

/** Counts bookmarks (not folders) under the given browser nodes. */
export function countBrowserBookmarks(nodes) {
  let n = 0;
  for (const node of nodes) {
    if (!node) continue;
    if (node.url !== undefined) n++;
    else n += countBrowserBookmarks(node.children || []);
  }
  return n;
}

export async function applyMirror(api, roots, layout, oldMap = {}, onProgress = () => {}) {
  const ctx = {
    api,
    oldMap: oldMap || {},
    map: {},
    claimed: new Set(),
    created: 0, removed: 0, moved: 0, updated: 0, failed: 0,
    done: 0,
    total: countItems(layout.bar) + countItems(layout.other) + countItems(layout.mobile),
    onProgress,
    lastReport: 0,
  };
  for (const key of ['bar', 'other', 'mobile']) {
    if (roots[key]) await reconcile(ctx, roots[key].id, layout[key]);
    else ctx.failed += countItems(layout[key]);
  }
  onProgress({ done: ctx.total, total: ctx.total });
  const { created, removed, moved, updated, failed, map } = ctx;
  return { created, removed, moved, updated, failed, map };
}

const isFolderNode = (n) => n.url === undefined;
const wantsFolder = (d) => d.type === FOLDER;
const canon = (url) => {
  try { return new URL(url).href; } catch { return url; }
};
const nodeKey = (n) => (isFolderNode(n) ? `f\u0000${n.title}` : `b\u0000${n.title}\u0000${n.url}`);
const itemKeys = (d) =>
  wantsFolder(d) ? [`f\u0000${d.title}`] : [`b\u0000${d.title}\u0000${d.url}`, `b\u0000${d.title}\u0000${canon(d.url)}`];

async function reconcile(ctx, parentId, desired) {
  const { api } = ctx;
  const current = await api.getChildren(parentId);
  const byId = new Map(current.map((n) => [n.id, n]));
  const taken = new Set();
  const matched = new Array(desired.length).fill(null);

  // 1. Remembered ID in this folder.
  desired.forEach((d, i) => {
    const prev = ctx.oldMap[d.guid];
    const n = prev && byId.get(prev.id);
    if (n && !taken.has(n.id) && !ctx.claimed.has(n.id) && isFolderNode(n) === wantsFolder(d)) {
      matched[i] = { node: n, prev };
      taken.add(n.id);
    }
  });

  // 2. Same title and URL.
  const pool = new Map();
  for (const n of current) {
    if (taken.has(n.id) || ctx.claimed.has(n.id)) continue;
    const k = nodeKey(n);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(n);
  }
  desired.forEach((d, i) => {
    if (matched[i]) return;
    for (const k of itemKeys(d)) {
      const q = pool.get(k);
      const n = q?.find((x) => !taken.has(x.id));
      if (n) {
        matched[i] = { node: n, prev: { id: n.id, url: d.url, b: n.url } };
        taken.add(n.id);
        break;
      }
    }
  });

  // 3. Remembered ID somewhere else: move it here instead of re-creating it.
  for (let i = 0; i < desired.length; i++) {
    const d = desired[i];
    const prev = ctx.oldMap[d.guid];
    if (matched[i] || !prev || byId.has(prev.id) || ctx.claimed.has(prev.id)) continue;
    try {
      const [n] = await api.get(prev.id);
      if (n && isFolderNode(n) === wantsFolder(d)) matched[i] = { node: n, prev, foreign: true };
    } catch { /* gone */ }
  }

  for (const m of matched) if (m) ctx.claimed.add(m.node.id);

  // Remove what Firefox doesn't have here.
  for (const n of current) {
    if (taken.has(n.id)) continue;
    try {
      if (isFolderNode(n)) await api.removeTree(n.id);
      else await api.remove(n.id);
      ctx.removed++;
    } catch { /* already gone */ }
  }

  // Walk Firefox's order: move, update or create each item at its position.
  const order = current.filter((n) => taken.has(n.id)).map((n) => n.id);
  let placed = 0;
  for (let i = 0; i < desired.length; i++) {
    const d = desired[i];
    const m = matched[i];
    let id = null;
    let browserUrl;

    if (m) {
      try {
        if (m.foreign) {
          await api.move(m.node.id, { parentId, index: placed });
          order.splice(placed, 0, m.node.id);
          ctx.moved++;
        } else {
          const pos = order.indexOf(m.node.id);
          if (pos !== placed) {
            await api.move(m.node.id, { parentId, index: placed });
            order.splice(pos, 1);
            order.splice(placed, 0, m.node.id);
            ctx.moved++;
          }
        }
        id = m.node.id;
        browserUrl = m.node.url;
        const changes = {};
        if (m.node.title !== d.title) changes.title = d.title;
        if (!wantsFolder(d) && (d.url !== m.prev.url || m.node.url !== m.prev.b)) {
          if (m.node.url !== d.url && m.node.url !== canon(d.url)) changes.url = d.url;
        }
        if (Object.keys(changes).length) {
          try {
            const updated = await api.update(id, changes);
            browserUrl = updated?.url ?? browserUrl;
            ctx.updated++;
          } catch {
            ctx.failed++;
          }
        }
      } catch {
        // Could not move it (e.g. it now sits inside its own subtree): create a fresh one.
        id = null;
      }
    }

    if (id === null) {
      try {
        const node = await api.create(
          wantsFolder(d)
            ? { parentId, index: placed, title: d.title }
            : { parentId, index: placed, title: d.title, url: d.url }
        );
        id = node.id;
        browserUrl = node.url;
        order.splice(placed, 0, id);
        ctx.created++;
      } catch {
        // Usually a URL this browser doesn't accept.
        ctx.failed += wantsFolder(d) ? countItems([d]) : 1;
        ctx.done += wantsFolder(d) ? countItems([d]) : 1;
        continue;
      }
    }

    ctx.claimed.add(id);
    ctx.map[d.guid] = wantsFolder(d) ? { id } : { id, url: d.url, b: browserUrl };
    placed++;
    ctx.done++;
    if (ctx.done - ctx.lastReport >= 250) {
      ctx.lastReport = ctx.done;
      ctx.onProgress({ done: ctx.done, total: ctx.total });
    }
    if (wantsFolder(d)) await reconcile(ctx, id, d.children || []);
  }
}
