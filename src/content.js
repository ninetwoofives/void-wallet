// Relays between the page's provider (inpage.js, page world) and the extension. Holds no keys.
import { snapshot, readState, allowedOrigin } from './pagestate.js';

const origin = location.origin;
if (allowedOrigin(origin)) {
  let port = null;
  const inflight = new Set();
  const toPage = (m) => window.postMessage({ __void: m.kind, ...m }, origin);
  const open = () => {
    port = chrome.runtime.connect({ name: 'void-page' });
    port.onMessage.addListener((m) => { inflight.delete(m.id); toPage({ kind: 'res', id: m.id, result: m.result, error: m.error }); });
    port.onDisconnect.addListener(() => {
      port = null;
      // the background restarted: fail what was waiting rather than hang the page
      for (const id of inflight) toPage({ kind: 'res', id, error: { code: 4900, message: 'Void restarted. Please try again.' } });
      inflight.clear();
    });
  };
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== origin || e.data?.__void !== 'req') return;
    const { id, chain, method, params } = e.data;
    if (typeof id !== 'string' || !['eth', 'sol'].includes(chain) || typeof method !== 'string') return;
    try { if (!port) open(); inflight.add(id); port.postMessage({ id, chain, method, params }); }
    catch { open(); port.postMessage({ id, chain, method, params }); }
  });
  const push = async () => { try { toPage({ kind: 'state', state: snapshot(origin, await readState()) }); } catch { /* extension reloaded */ } };
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.pub || ch.sites || ch.settings)) push(); });
  window.addEventListener('message', (e) => { if (e.source === window && e.data?.__void === 'hello') push(); });
  push();
}
