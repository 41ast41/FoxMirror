// Turns a chrome.bookmarks tree into the standard bookmarks HTML file
// that every browser can import (Settings > Import bookmarks).

const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function toBookmarksHtml(tree) {
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];
  const walk = (nodes, depth) => {
    const pad = '    '.repeat(depth);
    for (const n of nodes) {
      const added = n.dateAdded ? ` ADD_DATE="${Math.floor(n.dateAdded / 1000)}"` : '';
      if (n.url !== undefined) {
        lines.push(`${pad}<DT><A HREF="${esc(n.url)}"${added}>${esc(n.title)}</A>`);
      } else {
        const bar = n.folderType === 'bookmarks-bar' || n.id === '1' ? ' PERSONAL_TOOLBAR_FOLDER="true"' : '';
        lines.push(`${pad}<DT><H3${added}${bar}>${esc(n.title)}</H3>`);
        lines.push(`${pad}<DL><p>`);
        walk(n.children || [], depth + 1);
        lines.push(`${pad}</DL><p>`);
      }
    }
  };
  walk(tree[0]?.children || [], 1);
  lines.push('</DL><p>');
  return lines.join('\n') + '\n';
}
