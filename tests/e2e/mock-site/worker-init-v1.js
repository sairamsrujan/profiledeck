// Mock of WhatsApp's v1 init script (dedicated "sr-init" branch): loads one
// bundle with importScripts() and reports the result.
self.addEventListener('message', function handler(e) {
  var r = e.data;
  if (!r || r.type !== 'sr-init' || typeof r.bundleUrl !== 'string') return;
  self.removeEventListener('message', handler);
  try {
    importScripts(r.bundleUrl);
    self.postMessage({ type: 'importScripts_success' });
  } catch (err) {
    self.postMessage({ type: 'importScripts_error', error_msg: String((err && err.message) || err) });
  }
});
