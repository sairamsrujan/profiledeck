// Mock of WhatsApp's v4 init script (CLASSIC variant): kill-switch lock plus
// batched importScripts(), as in the real loader.
var killswitchLockName = globalThis.name + '-kill-switch-lock';
self.navigator.locks.request(killswitchLockName, { steal: true }, function () { return new Promise(function () {}); }).catch(function () {
  self.postMessage({ type: 'ww-init-error', reason: 'worker-killswitch-stolen' });
  self.close();
});

function initMessageHandler(e) {
  var a = e.data;
  if (!a || a.type !== 'ww-hrp-init') return;
  self.removeEventListener('message', initMessageHandler);
  setTimeout(function () {
    try {
      var map = a.hrp.hsrp.hblp.rsrcMap;
      var srcs = a.hrp.tieredResources.r.filter(function (k) { return map[k] && map[k].type === 'js'; }).map(function (k) { return map[k].src; });
      importScripts.apply(void 0, srcs);
      self.postMessage({ type: 'ww-init-complete' });
    } catch (err) {
      self.postMessage({ type: 'ww-init-error', reason: 'worker-init-hrp-error', error: String((err && err.message) || err) });
    }
  }, 10);
}
self.addEventListener('message', initMessageHandler);
