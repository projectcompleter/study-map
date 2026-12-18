'use strict';
/*
 * Storage for Study Map.
 *
 * Every save goes to two places:
 *   1. a local copy inside the app's own data folder (always works, even offline)
 *   2. the "Study Map Data" folder the person picked, ideally inside Google Drive
 *
 * Google Drive then carries that folder to the other laptop. When both laptops
 * changed something while apart, the newer version wins and the other one is
 * kept in the backups folder, so nothing is silently lost.
 *
 * `cfg.known` is the updatedAt of the last data this laptop and the folder
 * agreed on. Anything newer than it, on either side, is an unsynced change.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_NAME = 'Study Map Data';

function sleep(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* ignore */ } }
function readDoc(p) {
  try {
    const json = fs.readFileSync(p, 'utf8');
    const d = JSON.parse(json);
    if (d && d.v === 1 && Array.isArray(d.cats) && Array.isArray(d.items)) return { json, updatedAt: Number(d.updatedAt) || 0 };
  } catch (e) { /* missing or unreadable */ }
  return null;
}
function atomicWrite(p, data) {
  const tmp = p + '.tmp-' + process.pid;
  for (let i = 0; i < 4; i++) {
    try { fs.writeFileSync(tmp, data); fs.renameSync(tmp, p); return true; }
    catch (e) { sleep(120); }
  }
  try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ }
  return false;
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const localDate = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
function prune(dir, re, keep) {
  try {
    const names = fs.readdirSync(dir).filter(n => re.test(n)).sort();
    names.slice(0, Math.max(0, names.length - keep)).forEach(n => { try { fs.unlinkSync(path.join(dir, n)); } catch (e) { /* ignore */ } });
  } catch (e) { /* ignore */ }
}
function safeName(name) {
  let n = String(name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/^\.+/, '');
  if (!n) n = 'file';
  if (n.length > 120) { const ext = path.extname(n).slice(0, 12); n = n.slice(0, 120 - ext.length) + ext; }
  return n;
}

class Store {
  constructor(userData) {
    this.ud = userData;
    fs.mkdirSync(userData, { recursive: true });
    this.cfgPath = path.join(userData, 'config.json');
    this.cachePath = path.join(userData, 'cache.json');
    this.cfg = { dir: null, known: 0, lastSyncAt: 0 };
    try { Object.assign(this.cfg, JSON.parse(fs.readFileSync(this.cfgPath, 'utf8'))); } catch (e) { /* first run */ }
  }
  save() { atomicWrite(this.cfgPath, JSON.stringify(this.cfg)); }
  static resolveDir(picked) { return path.basename(picked) === DATA_NAME ? picked : path.join(picked, DATA_NAME); }
  get dir() { return this.cfg.dir; }
  hasDir() { return !!this.cfg.dir; }
  reachable() { return !!this.cfg.dir && fs.existsSync(path.dirname(this.cfg.dir)); }
  ensureDir() {
    const d = this.cfg.dir;
    if (!d) return false;
    try { if (!fs.existsSync(path.dirname(d))) return false; fs.mkdirSync(d, { recursive: true }); return true; } catch (e) { return false; }
  }
  dataPath() { return path.join(this.cfg.dir, 'data.json'); }
  backupDir() {
    const d = this.ensureDir() ? path.join(this.cfg.dir, 'backups') : path.join(this.ud, 'backups');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  stash(json, label) {
    try {
      const d = this.backupDir();
      atomicWrite(path.join(d, `conflict-${label}-${stamp()}.json`), json);
      prune(d, /^conflict-/, 20);
    } catch (e) { /* ignore */ }
  }
  dailyBackup(json) {
    try {
      const d = this.backupDir(), p = path.join(d, `data-${localDate()}.json`);
      if (!fs.existsSync(p)) atomicWrite(p, json);
      prune(d, /^data-\d{4}-\d{2}-\d{2}\.json$/, 30);
    } catch (e) { /* ignore */ }
  }
  push(doc) {
    if (!atomicWrite(this.dataPath(), doc.json)) return false;
    this.cfg.known = doc.updatedAt;
    this.cfg.lastSyncAt = Date.now();
    this.dailyBackup(doc.json);
    return true;
  }

  /* Called at startup. Returns { json|null, notice? } */
  open() {
    const cache = readDoc(this.cachePath);
    if (!this.ensureDir()) return { json: cache ? cache.json : null };
    const folder = readDoc(this.dataPath());
    if (!cache && !folder) return { json: null };
    let chosen, notice = null;
    if (!folder) { chosen = cache; this.push(cache); }
    else if (!cache) { chosen = folder; atomicWrite(this.cachePath, folder.json); }
    else if (cache.updatedAt === folder.updatedAt) { chosen = folder; }
    else {
      const k = this.cfg.known, localAhead = cache.updatedAt > k, folderAhead = folder.updatedAt > k;
      if (localAhead && folderAhead) {
        notice = 'Both laptops had new changes. The newer ones were kept and the other copy is saved in the backups folder.';
        if (folder.updatedAt > cache.updatedAt) { chosen = folder; this.stash(cache.json, 'this-laptop'); }
        else { chosen = cache; this.stash(folder.json, 'other-laptop'); this.push(cache); }
      } else if (folderAhead) chosen = folder;
      else if (localAhead) { chosen = cache; this.push(cache); }
      else if (folder.updatedAt > cache.updatedAt) chosen = folder;
      else { chosen = cache; this.push(cache); }
      if (chosen === folder) atomicWrite(this.cachePath, folder.json);
    }
    this.cfg.known = chosen.updatedAt;
    this.save();
    return { json: chosen.json, notice };
  }

  /* Called when the window regains focus or the folder changes.
     Returns { external?, notice? } if the screen should load newer data. */
  peek() {
    if (!this.ensureDir()) return null;
    const folder = readDoc(this.dataPath()), cache = readDoc(this.cachePath), k = this.cfg.known;
    const folderAhead = !!folder && folder.updatedAt > k;
    const localAhead = !!cache && cache.updatedAt > k && (!folder || cache.updatedAt !== folder.updatedAt);
    if (folderAhead && !localAhead) return { external: folder.json };
    if (localAhead && !folderAhead) { this.push(cache); this.save(); return null; }
    if (folderAhead && localAhead) {
      const notice = 'Both laptops had new changes. The newer ones were kept and the other copy is saved in the backups folder.';
      if (folder.updatedAt > cache.updatedAt) { this.stash(cache.json, 'this-laptop'); return { external: folder.json, notice }; }
      this.stash(folder.json, 'other-laptop'); this.push(cache); this.save();
      return { notice };
    }
    return null;
  }

  /* Called for every save from the screen. */
  write(json, updatedAt) {
    atomicWrite(this.cachePath, json);
    if (!this.ensureDir()) return { ok: true, synced: false };
    const disk = readDoc(this.dataPath());
    if (disk && disk.updatedAt !== updatedAt && disk.updatedAt > this.cfg.known) {
      // the other laptop saved something this one has not seen yet
      if (disk.updatedAt > updatedAt) {
        this.stash(json, 'this-laptop');
        atomicWrite(this.cachePath, disk.json);
        return { ok: true, synced: true, external: disk.json, note: 'Your other laptop saved newer changes, so those were loaded. Your latest edits here are in the backups folder.' };
      }
      this.stash(disk.json, 'other-laptop');
    }
    const synced = this.push({ json, updatedAt });
    this.save();
    return { ok: true, synced };
  }

  /* The screen has applied newer data from the folder. */
  ack(updatedAt) {
    if (!this.ensureDir()) return;
    const f = readDoc(this.dataPath());
    if (f && f.updatedAt === updatedAt) { atomicWrite(this.cachePath, f.json); this.cfg.known = updatedAt; this.save(); }
  }

  /* Attachments live in <folder>/files/<id>__<name> */
  filesDir() { return path.join(this.cfg.dir, 'files'); }
  saveFile(buf, name) {
    if (!this.ensureDir()) throw new Error('The data folder is not available. Check that Google Drive is running, then try again.');
    fs.mkdirSync(this.filesDir(), { recursive: true });
    const id = crypto.randomUUID();
    const p = path.join(this.filesDir(), id + '__' + safeName(name));
    fs.writeFileSync(p, Buffer.from(buf));
    return { id, size: fs.statSync(p).size };
  }
  findFile(id) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id)) || !this.cfg.dir) return null;
    try {
      const n = fs.readdirSync(this.filesDir()).find(x => x.startsWith(id + '__'));
      return n ? path.join(this.filesDir(), n) : null;
    } catch (e) { return null; }
  }
  deleteFile(id) { const p = this.findFile(id); if (p) { try { fs.unlinkSync(p); } catch (e) { /* ignore */ } } }

  /* Moving to another folder. mode: 'use' takes the data already in that folder,
     'copy' puts this laptop's data there. */
  folderHasData(picked) { return !!readDoc(path.join(Store.resolveDir(picked), 'data.json')); }
  switchTo(picked, mode) {
    const oldDir = this.cfg.dir, cache = readDoc(this.cachePath);
    if (cache) { try { const b = path.join(this.ud, 'backups'); fs.mkdirSync(b, { recursive: true }); atomicWrite(path.join(b, `before-switch-${stamp()}.json`), cache.json); } catch (e) { /* ignore */ } }
    this.cfg.dir = Store.resolveDir(picked);
    if (!this.ensureDir()) { this.cfg.dir = oldDir; throw new Error('That folder cannot be used.'); }
    if (oldDir && oldDir !== this.cfg.dir) {
      try {
        const from = path.join(oldDir, 'files'), to = this.filesDir();
        if (fs.existsSync(from)) { fs.mkdirSync(to, { recursive: true }); for (const n of fs.readdirSync(from)) { const t = path.join(to, n); if (!fs.existsSync(t)) fs.copyFileSync(path.join(from, n), t); } }
      } catch (e) { /* ignore */ }
    }
    const folder = readDoc(this.dataPath());
    if (mode === 'use' && folder) { atomicWrite(this.cachePath, folder.json); this.cfg.known = folder.updatedAt; }
    else if (cache) { this.cfg.known = 0; this.push(cache); }
    this.save();
  }
}

module.exports = { Store, DATA_NAME, readDoc };
