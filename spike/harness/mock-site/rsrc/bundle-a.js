// Mock "WhatsApp bundle" loaded inside the backend worker. Works both through
// importScripts() and import(). Opens storage like the real backend worker does.
(function () {
  var dbName = 'signal-storage';
  var ready = new Promise(function (resolve, reject) {
    var req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
    req.onsuccess = function () {
      var db = req.result;
      var t = db.transaction('kv', 'readwrite');
      t.objectStore('kv').put(self.name, 'opened-by');
      t.oncomplete = function () { resolve(db.name); db.close(); };
      t.onerror = function () { reject(t.error); };
    };
    req.onerror = function () { reject(req.error); };
  });

  self.addEventListener('message', function (e) {
    if (!e.data || e.data.type !== 'probe') return;
    ready.then(function (dbNameProp) {
      return Promise.all([indexedDB.databases(), navigator.locks.query()]).then(function (r) {
        self.postMessage({
          type: 'probe-result',
          selfName: self.name,
          dbNameProp: dbNameProp,
          dbs: r[0].map(function (d) { return d.name; }).sort(),
          heldLocks: r[1].held.map(function (l) { return l.name; }).sort(),
        });
      });
    }).catch(function (err) {
      self.postMessage({ type: 'probe-result', error: String(err) });
    });
  });
})();
