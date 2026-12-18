'use strict';
/*
 * Storage for Study Map.
 *
 * The folder the person picked (ideally inside Google Drive) holds:
 *   subjects.json            the list of subjects
 *   subject-<id>.json        one file per subject (its categories, tasks, hours)
 *   files/                   attachments
 *   backups/                 daily copies and conflict copies
 *
 * Each document is saved in two places: a local copy in the app's own data
 * folder (always works, even offline) and the folder above. Google Drive then
 * carries the folder to the other laptop. Because every subject is its own file,
 * studying Japanese on one laptop and Theology on the other never collides.
 * When the same document changed in both places, the newer one wins and the
 * other is kept in backups, so nothing is silently lost.
 *
 * cfg.known[name] is the updatedAt of the last version of that document this
 * laptop and the folder agreed on. Anything newer, on either side, is unsynced.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_NAME = 'Study Map Data';
const INDEX = 'subjects';

function sleep(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (e) { /* ignore */ } }
function validName(n) { return /^(subjects|subject-[a-z0-9-]{1,60})$/.test(String(n)); }
function readDoc(p, name) {
  try {
    const json = fs.readFileSync(p, 'utf8');
    const d = JSON.parse(json);
    const ok = name === INDEX
      ? d && d.v === 2 && Array.isArray(d.subjects)
      : d && d.v === 1 && Array.isArray(d.cats) && Array.isArray(d.items);
    if (ok) return { json, updatedAt: Number(d.updatedAt) || 0 };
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
const NOTICE = 'Both laptops had new changes. The newer ones were kept and the other copy is saved in the backups folder.';

class Store {
  constructor(userData) {
    this.ud = userData;
    fs.mkdirSync(path.join(userData, 'cache'), { recursive: true });
    this.cfgPath = path.join(userData, 'config.json');
    this.cfg = { dir: null, known: {}, lastSyncAt: 0 };
    let raw = {};
    try { raw = JSON.parse(fs.readFileSync(this.cfgPath, 'utf8')); } catch (e) { /* first run */ }
    this.cfg.dir = raw.dir || null;
    this.cfg.lastSyncAt = raw.lastSyncAt || 0;
    if (raw.known && typeof raw.known === 'object') this.cfg.known = raw.known;
    else if (typeof raw.known === 'number') this.cfg.known = { 'subject-cybersecurity': raw.known }; // from the single-map version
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
  known(name) { return this.cfg.known[name] || 0; }
  setKnown(name, u) { this.cfg.known[name] = u; }
  dataPath(name) { return path.join(this.cfg.dir, name + '.json'); }
  cachePath(name) { return path.join(this.ud, 'cache', name + '.json'); }
  backupDir() {
    const d = this.ensureDir() ? path.join(this.cfg.dir, 'backups') : path.join(this.ud, 'backups');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  stash(name, json, label) {
    try {
      const d = this.backupDir();
      atomicWrite(path.join(d, `conflict-${name}-${label}-${stamp()}.json`), json);
      prune(d, /^conflict-/, 30);
    } catch (e) { /* ignore */ }
  }
  dailyBackup(name, json) {
    try {
      const d = this.backupDir(), p = path.join(d, `${name}-${localDate()}.json`);
      if (!fs.existsSync(p)) atomicWrite(p, json);
      prune(d, new RegExp('^' + name.replace(/[-]/g, '\\-') + '-\\d{4}-\\d{2}-\\d{2}\\.json$'), 30);
    } catch (e) { /* ignore */ }
  }
  push(name, doc) {
    if (!atomicWrite(this.dataPath(name), doc.json)) return false;
    this.setKnown(name, doc.updatedAt);
    this.cfg.lastSyncAt = Date.now();
    this.dailyBackup(name, doc.json);
    return true;
  }

  /* Called when a document is first needed. Returns { json|null, notice? } */
  open(name) {
    if (!validName(name)) return { json: null };
    const cache = readDoc(this.cachePath(name), name);
    if (!this.ensureDir()) return { json: cache ? cache.json : null };
    const folder = readDoc(this.dataPath(name), name);
    if (!cache && !folder) return { json: null };
    let chosen, notice = null;
    if (!folder) { chosen = cache; this.push(name, cache); }
    else if (!cache) { chosen = folder; atomicWrite(this.cachePath(name), folder.json); }
    else if (cache.updatedAt === folder.updatedAt) { chosen = folder; }
    else {
      const k = this.known(name), localAhead = cache.updatedAt > k, folderAhead = folder.updatedAt > k;
      if (localAhead && folderAhead) {
        notice = NOTICE;
        if (folder.updatedAt > cache.updatedAt) { chosen = folder; this.stash(name, cache.json, 'this-laptop'); }
        else { chosen = cache; this.stash(name, folder.json, 'other-laptop'); this.push(name, cache); }
      } else if (folderAhead) chosen = folder;
      else if (localAhead) { chosen = cache; this.push(name, cache); }
      else if (folder.updatedAt > cache.updatedAt) chosen = folder;
      else { chosen = cache; this.push(name, cache); }
      if (chosen === folder) atomicWrite(this.cachePath(name), folder.json);
    }
    this.setKnown(name, chosen.updatedAt);
    this.save();
    return { json: chosen.json, notice };
  }

  /* The subject list. Moves a map from the single-map version into a "Cybersecurity" subject. */
  openIndex() {
    const r = this.open(INDEX);
    if (r.json) return r;
    const lf = this.ensureDir() ? readDoc(path.join(this.cfg.dir, 'data.json'), 'subject') : null;
    const lc = readDoc(path.join(this.ud, 'cache.json'), 'subject');
    const legacy = lf && lc ? (lc.updatedAt > lf.updatedAt ? lc : lf) : (lf || lc);
    if (!legacy) return { json: null };
    const id = 'cybersecurity', name = 'subject-' + id, u = legacy.updatedAt || 1;
    this.write(name, legacy.json, u);
    const idx = JSON.stringify({ v: 2, updatedAt: u, subjects: [{ id, name: 'Cybersecurity', theme: 'cyber', color: '#4C6FFF', created: u }] });
    this.write(INDEX, idx, u);
    try { if (lf) fs.renameSync(path.join(this.cfg.dir, 'data.json'), path.join(this.cfg.dir, 'data.before-subjects.json')); } catch (e) { /* ignore */ }
    try { if (lc) fs.unlinkSync(path.join(this.ud, 'cache.json')); } catch (e) { /* ignore */ }
    return { json: idx };
  }

  /* Called when the window regains focus or the folder changes.
     Returns { external?, notice? } if the screen should load newer data. */
  peek(name) {
    if (!validName(name) || !this.ensureDir()) return null;
    const folder = readDoc(this.dataPath(name), name), cache = readDoc(this.cachePath(name), name), k = this.known(name);
    const folderAhead = !!folder && folder.updatedAt > k;
    const localAhead = !!cache && cache.updatedAt > k && (!folder || cache.updatedAt !== folder.updatedAt);
    if (folderAhead && !localAhead) return { external: folder.json };
    if (localAhead && !folderAhead) { this.push(name, cache); this.save(); return null; }
    if (folderAhead && localAhead) {
      if (folder.updatedAt > cache.updatedAt) { this.stash(name, cache.json, 'this-laptop'); return { external: folder.json, notice: NOTICE }; }
      this.stash(name, folder.json, 'other-laptop'); this.push(name, cache); this.save();
      return { notice: NOTICE };
    }
    return null;
  }
  /* Every document this laptop knows about. */
  names() {
    const set = new Set([INDEX]);
    const add = (d) => { try { for (const n of fs.readdirSync(d)) { const m = n.match(/^(subject-[a-z0-9-]+)\.json$/); if (m) set.add(m[1]); } } catch (e) { /* ignore */ } };
    add(path.join(this.ud, 'cache'));
    if (this.reachable()) add(this.cfg.dir);
    return [...set];
  }
  peekAll() {
    const out = [];
    for (const name of this.names()) { const r = this.peek(name); if (r) out.push(Object.assign({ name }, r)); }
    return out;
  }

  /* Called for every save from the screen. */
  write(name, json, updatedAt) {
    if (!validName(name)) return { ok: false };
    atomicWrite(this.cachePath(name), json);
    if (!this.ensureDir()) return { ok: true, synced: false };
    const disk = readDoc(this.dataPath(name), name);
    if (disk && disk.updatedAt !== updatedAt && disk.updatedAt > this.known(name)) {
      // the other laptop saved something this one has not seen yet
      if (disk.updatedAt > updatedAt) {
        this.stash(name, json, 'this-laptop');
        atomicWrite(this.cachePath(name), disk.json);
        return { ok: true, synced: true, external: disk.json, note: 'Your other laptop saved newer changes, so those were loaded. Your latest edits here are in the backups folder.' };
      }
      this.stash(name, disk.json, 'other-laptop');
    }
    const synced = this.push(name, { json, updatedAt });
    this.save();
    return { ok: true, synced };
  }

  /* The screen has applied newer data from the folder. */
  ack(name, updatedAt) {
    if (!validName(name) || !this.ensureDir()) return;
    const f = readDoc(this.dataPath(name), name);
    if (f && f.updatedAt === updatedAt) { atomicWrite(this.cachePath(name), f.json); this.setKnown(name, updatedAt); this.save(); }
  }

  /* Totals for the subject cards. */
  stats(name) {
    const r = this.open(name);
    if (!r.json) return null;
    try {
      const d = JSON.parse(r.json);
      return { total: d.items.length, done: d.items.filter(i => i.status === 'done').length, mins: d.items.reduce((s, i) => s + (i.mins || 0), 0) };
    } catch (e) { return null; }
  }
  /* A removed subject's file moves to backups. */
  archive(name) {
    if (!validName(name) || name === INDEX) return;
    const doc = readDoc(this.cachePath(name), name) || (this.ensureDir() ? readDoc(this.dataPath(name), name) : null);
    if (doc) { try { atomicWrite(path.join(this.backupDir(), `deleted-${name}-${stamp()}.json`), doc.json); } catch (e) { /* ignore */ } }
    try { fs.unlinkSync(this.cachePath(name)); } catch (e) { /* ignore */ }
    if (this.ensureDir()) { try { fs.unlinkSync(this.dataPath(name)); } catch (e) { /* ignore */ } }
    delete this.cfg.known[name]; this.save();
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

  /* Moving to another folder. mode: 'use' takes what is already in that folder,
     'copy' puts this laptop's data there. */
  folderHasData(picked) {
    const d = Store.resolveDir(picked);
    return !!readDoc(path.join(d, INDEX + '.json'), INDEX) || !!readDoc(path.join(d, 'data.json'), 'subject');
  }
  switchTo(picked, mode) {
    const oldDir = this.cfg.dir;
    try {
      const b = path.join(this.ud, 'backups'); fs.mkdirSync(b, { recursive: true });
      for (const n of fs.readdirSync(path.join(this.ud, 'cache'))) fs.copyFileSync(path.join(this.ud, 'cache', n), path.join(b, `before-switch-${stamp()}-${n}`));
    } catch (e) { /* ignore */ }
    this.cfg.dir = Store.resolveDir(picked);
    if (!this.ensureDir()) { this.cfg.dir = oldDir; throw new Error('That folder cannot be used.'); }
    if (oldDir && oldDir !== this.cfg.dir) {
      try {
        const from = path.join(oldDir, 'files'), to = this.filesDir();
        if (fs.existsSync(from)) { fs.mkdirSync(to, { recursive: true }); for (const n of fs.readdirSync(from)) { const t = path.join(to, n); if (!fs.existsSync(t)) fs.copyFileSync(path.join(from, n), t); } }
      } catch (e) { /* ignore */ }
    }
    const hasFolder = !!readDoc(this.dataPath(INDEX), INDEX) || fs.existsSync(path.join(this.cfg.dir, 'data.json'));
    if (mode === 'use' && hasFolder) {
      // take what the folder has: forget this laptop's copies so they are re-read from it
      for (const n of fs.readdirSync(path.join(this.ud, 'cache'))) { try { fs.unlinkSync(path.join(this.ud, 'cache', n)); } catch (e) { /* ignore */ } }
      this.cfg.known = {};
    } else {
      // put this laptop's documents into the new folder
      this.cfg.known = {};
      for (const n of fs.readdirSync(path.join(this.ud, 'cache'))) {
        const name = n.replace(/\.json$/, ''), doc = readDoc(path.join(this.ud, 'cache', n), name);
        if (doc) this.push(name, doc);
      }
    }
    this.save();
  }
}

module.exports = { Store, DATA_NAME, INDEX, readDoc };
