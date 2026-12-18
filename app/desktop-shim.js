/* Lets the study map page talk to the desktop app instead of the Claude page. */
(function () {
  var sd = window.studyDesktop;
  if (!sd) return;
  var assets = {
    upload: function (blob) {
      return blob.arrayBuffer().then(function (buf) { return sd.saveFile(buf, blob.name || 'file'); }).then(function (r) {
        return { id: r.id, url: 'smfile://f/' + r.id, sizeBytes: r.size, contentType: blob.type || 'application/octet-stream' };
      });
    },
    delete: function (id) { return sd.deleteFile(id); }
  };
  var db = {
    doc: function () {
      return {
        get: function () {
          return sd.read().then(function (r) {
            return { exists: !!r, data: function () { return r ? { json: r.json, updatedAt: r.updatedAt } : null; }, metadata: { fromCache: false } };
          });
        },
        set: function (v) { return sd.write(v.json, v.updatedAt); }
      };
    }
  };
  window.claude = {
    use: function (name) {
      if (name === 'assets') return Promise.resolve(assets);
      if (name === 'db') return Promise.resolve(db);
      if (name === 'user') return Promise.resolve({ id: function () { return Promise.resolve('local'); } });
      return Promise.resolve(null);
    }
  };
})();
