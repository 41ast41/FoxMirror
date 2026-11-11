import { toBookmarksHtml } from './lib/backup.js';

const $ = (id) => document.getElementById(id);
const ask = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra });
const num = (n) => Number(n || 0).toLocaleString();

function ago(ts) {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(ts).toLocaleString();
}

let current = null;

async function refresh() {
  current = await ask('status');
  const { settings, state, running, backupTakenAt } = current;
  const { progress } = await chrome.storage.session.get('progress');

  $('pill').textContent = settings.enabled ? 'On' : 'Off';
  $('pill').classList.toggle('on', settings.enabled);
  $('enabled').checked = settings.enabled;
  $('interval').value = String(settings.interval);
  $('startBtn').hidden = settings.enabled;
  $('syncBtn').hidden = !settings.enabled;
  $('syncBtn').disabled = running || !!progress;
  $('backupBtn').hidden = !backupTakenAt;

  const card = $('statusCard');
  card.classList.toggle('error', !!state.lastError && !progress);
  $('progress').hidden = !progress;

  if (progress) {
    $('statusText').textContent = progress.phase === 'reading' ? 'Reading Firefox bookmarks…' : 'Updating bookmarks…';
    $('statusDetail').textContent = progress.total ? `${num(progress.done)} of ${num(progress.total)}` : '';
    $('progressBar').style.width = progress.total ? `${(100 * progress.done) / progress.total}%` : '5%';
  } else if (state.lastError) {
    $('statusText').textContent = state.helperMissing ? 'Helper not installed' : "Couldn't sync";
    $('statusDetail').textContent = state.helperMissing
      ? 'Run the FoxMirror installer, then click Sync now.'
      : state.lastError;
  } else if (!settings.enabled) {
    $('statusText').textContent = 'Mirroring is off';
    $('statusDetail').textContent = state.lastSync
      ? `Last mirrored ${ago(state.lastSync)}.`
      : 'Click Start mirroring to copy your Firefox bookmarks here.';
  } else if (state.lastSync) {
    const c = state.counts || {};
    const r = state.lastResult || {};
    const changed = (r.created || 0) + (r.removed || 0) + (r.moved || 0) + (r.updated || 0);
    $('statusText').textContent = `Mirrored ${ago(state.lastSync)}`;
    $('statusDetail').textContent =
      `${num(c.bookmarks)} bookmarks in ${num(c.folders)} folders. ` +
      (changed ? `Last sync made ${num(changed)} changes.` : 'Already up to date.') +
      (r.failed ? ` ${num(r.failed)} couldn't be added.` : '') +
      (state.lastCheck > state.lastSync ? ` Checked ${ago(state.lastCheck)}.` : '');
  } else {
    $('statusText').textContent = 'Waiting for first sync';
    $('statusDetail').textContent = '';
  }
}

async function loadProfiles() {
  const select = $('profile');
  const reply = await ask('profiles');
  if (reply?.error) return;
  for (const p of reply.profiles) {
    const opt = document.createElement('option');
    opt.value = p.path;
    opt.textContent = `${p.browser} — ${p.name}${p.isDefault ? ' (default)' : ''}`;
    select.append(opt);
  }
  select.value = current?.settings.profile || '';
}

async function setSettings(patch) {
  await ask('setSettings', { patch });
  await refresh();
}

$('startBtn').addEventListener('click', () => {
  $('confirmBox').hidden = false;
  $('actions').hidden = true;
});
$('confirmNo').addEventListener('click', () => {
  $('confirmBox').hidden = true;
  $('actions').hidden = false;
});
$('confirmYes').addEventListener('click', async () => {
  $('confirmBox').hidden = true;
  $('actions').hidden = false;
  await setSettings({ enabled: true });
});
$('syncBtn').addEventListener('click', async () => {
  $('syncBtn').disabled = true;
  await ask('syncNow');
  await refresh();
});
$('enabled').addEventListener('change', (e) => {
  if (e.target.checked && !current.settings.enabled) {
    e.target.checked = false;
    $('startBtn').click();
    return;
  }
  setSettings({ enabled: e.target.checked });
});
$('interval').addEventListener('change', (e) => setSettings({ interval: Number(e.target.value) }));
$('profile').addEventListener('change', (e) => setSettings({ profile: e.target.value }));
$('backupBtn').addEventListener('click', async () => {
  const { backup } = await ask('backup');
  if (!backup) return;
  const blob = new Blob([toBookmarksHtml(backup.tree)], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `bookmarks-before-foxmirror-${new Date(backup.takenAt).toISOString().slice(0, 10)}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});

chrome.storage.onChanged.addListener(() => refresh());

await refresh();
loadProfiles();
