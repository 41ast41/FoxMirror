// Talks to the FoxMirror helper over native messaging.
// Large replies arrive in numbered chunks that are joined back together here.

const HOST = 'com.foxmirror.host';
let seq = 0;

export function callHelper(cmd, params = {}, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      reject(helperError(e.message));
      return;
    }
    const id = ++seq;
    const parts = [];
    let received = 0;
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { port.disconnect(); } catch { /* already closed */ }
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error('The FoxMirror helper did not answer in time.')),
      timeoutMs
    );

    port.onMessage.addListener((msg) => {
      if (msg.id !== id) return;
      if (!msg.ok) return finish(reject, new Error(msg.error || 'The helper reported an error.'));
      if (msg.chunks === undefined) return finish(resolve, msg);
      if (parts[msg.chunk] === undefined) received++;
      parts[msg.chunk] = msg.data;
      if (received === msg.chunks) {
        try {
          finish(resolve, { ok: true, data: JSON.parse(parts.join('')) });
        } catch {
          finish(reject, new Error("Could not read the helper's reply."));
        }
      }
    });
    port.onDisconnect.addListener(() => {
      finish(reject, helperError(chrome.runtime.lastError?.message || 'The helper closed unexpectedly.'));
    });
    port.postMessage({ id, cmd, ...params });
  });
}

function helperError(message) {
  const missing = /not found|forbidden|access to the specified native messaging host/i.test(message);
  const err = new Error(missing ? 'The FoxMirror helper is not installed.' : message);
  err.helperMissing = missing;
  return err;
}
