// FoxMirror background: asks the helper for Firefox's bookmarks and mirrors them here.

import { callHelper } from './lib/native.js';
import { applyMirror, countBrowserBookmarks, desiredLayout, findRoots } from './lib/mirror.js';

const DEFAULTS = { enabled: false, profile: '', interval: 5 };
let running = false;
let ignoreEventsUntil = 0;

// ---------- storage ----------

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...settings };
}

async function getState() {
  const { state } = await chrome.storage.local.get('state');
  return state || {};
}

async function patchState(patch) {
  const state = await getState();
  await chrome.storage.local.set({ state: { ...state, ...patch } });
}

const setProgress = (progress) =>
  progress ? chrome.storage.session.set({ progress }) : chrome.storage.session.remove('progress');

// ---------- schedule ----------

async function scheduleAlarm() {
  const s = await getSettings();
  await chrome.alarms.clear('sync');
  if (s.enabled) chrome.alarms.create('sync', { periodInMinutes: s.interval, delayInMinutes: s.interval });
}

chrome.runtime.onInstalled.addListener(scheduleAlarm);
chrome.runtime.onStartup.addListener(async () => {
  await scheduleAlarm();
  sync('startup');
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sync') sync('timer');
});

// Bookmarks changed here by someone else: next sync must check everything,
// even if Firefox hasn't changed.
const markDirty = () => {
  if (running || Date.now() < ignoreEventsUntil) return;
  patchState({ braveDirty: true });
};
for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered']) {
  chrome.bookmarks[ev].addListener(markDirty);
}

// ---------- sync ----------

async function sync(reason) {
  if (running) return { busy: true };
  const settings = await getSettings();
  if (!settings.enabled) return { disabled: true };
  running = true;
  await setProgress({ phase: 'reading' });
  try {
    const state = await getState();
    const canSkip = state.lastHash && !state.braveDirty && state.lastProfile === settings.profile;
    const reply = await callHelper('getBookmarks', {
      profile: settings.profile,
      ...(canSkip ? { ifHashNot: state.lastHash } : {}),
    });
    if (reply.unchanged) {
      await patchState({ lastCheck: Date.now(), lastError: null, helperMissing: false });
      return { unchanged: true };
    }

    const snapshot = reply.data;
    const tree = await chrome.bookmarks.getTree();
    const roots = findRoots(tree);
    const empty = snapshot.counts.bookmarks === 0 && snapshot.counts.folders === 0;
    if (empty && countBrowserBookmarks([roots.bar, roots.other, roots.mobile]) > 0) {
      throw new Error(
        "That Firefox profile has no bookmarks, so FoxMirror didn't change anything. Check the profile in settings."
      );
    }

    // Keep the browser's original bookmarks once, before the first mirror.
    const { backup } = await chrome.storage.local.get('backup');
    if (!backup) await chrome.storage.local.set({ backup: { takenAt: Date.now(), tree } });

    const { map } = await chrome.storage.local.get('map');
    await setProgress({ phase: 'writing', done: 0, total: 0 });
    const result = await applyMirror(chrome.bookmarks, roots, desiredLayout(snapshot), map, (p) =>
      setProgress({ phase: 'writing', ...p })
    );
    ignoreEventsUntil = Date.now() + 3000;

    const { map: newMap, ...changes } = result;
    await chrome.storage.local.set({ map: newMap });
    await patchState({
      lastSync: Date.now(),
      lastCheck: Date.now(),
      lastHash: snapshot.hash,
      lastProfile: settings.profile,
      braveDirty: false,
      lastError: null,
      helperMissing: false,
      counts: snapshot.counts,
      lastResult: changes,
      lastReason: reason,
    });
    return { ok: true, ...changes };
  } catch (e) {
    await patchState({ lastError: e.message, helperMissing: !!e.helperMissing, lastCheck: Date.now() });
    return { error: e.message };
  } finally {
    running = false;
    ignoreEventsUntil = Math.max(ignoreEventsUntil, Date.now() + 3000);
    await setProgress(null);
  }
}

// ---------- popup requests ----------

const handlers = {
  async status() {
    const [settings, state, { backup }] = await Promise.all([
      getSettings(),
      getState(),
      chrome.storage.local.get('backup'),
    ]);
    return { settings, state, running, backupTakenAt: backup?.takenAt ?? null };
  },
  async syncNow() {
    return sync('manual');
  },
  async setSettings({ patch }) {
    const before = await getSettings();
    const after = { ...before, ...patch };
    await chrome.storage.local.set({ settings: after });
    await scheduleAlarm();
    if (after.enabled && (!before.enabled || before.profile !== after.profile)) return sync('settings');
    return { ok: true };
  },
  async profiles() {
    const reply = await callHelper('listProfiles', {}, 20000);
    return { profiles: reply.profiles };
  },
  async backup() {
    const { backup } = await chrome.storage.local.get('backup');
    return { backup: backup ?? null };
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg).then(sendResponse, (e) =>
    sendResponse({ error: e.message, helperMissing: !!e.helperMissing })
  );
  return true;
});
