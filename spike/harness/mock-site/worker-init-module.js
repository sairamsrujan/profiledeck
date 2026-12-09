// Mock of WhatsApp's v4 init script (MODULE variant): same kill-switch lock and
// the same way of loading scripts from the init message (dynamic import).
const killswitchLockName = globalThis.name + '-kill-switch-lock';
self.navigator.locks.request(killswitchLockName, { steal: true }, () => new Promise(() => {})).catch(() => {
  self.postMessage({ type: 'ww-init-error', reason: 'worker-killswitch-stolen' });
  self.close();
});

const importWrapper = (src) => import(src);

function initMessageHandler(e) {
  const a = e.data;
  if (!a || a.type !== 'ww-hrp-init') return;
  self.removeEventListener('message', initMessageHandler);
  try {
    const map = a.hrp.hsrp.hblp.rsrcMap;
    const keys = a.hrp.tieredResources.r;
    Promise.all(keys.map((k) => (map[k] && map[k].type === 'js' ? importWrapper(map[k].src) : null)))
      .then(() => self.postMessage({ type: 'ww-init-complete' }))
      .catch((err) => self.postMessage({ type: 'ww-init-error', reason: 'worker-init-hrp-error', error: String((err && err.message) || err) }));
  } catch (err) {
    self.postMessage({ type: 'ww-init-error', reason: 'worker-init-hrp-error', error: String((err && err.message) || err) });
  }
}
self.addEventListener('message', initMessageHandler);
