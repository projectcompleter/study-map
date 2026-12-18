#!/usr/bin/env python3
"""Turns the web version of the study map (one HTML file) into the desktop app page.
Usage: python3 tools/make-app.py /path/to/index.html
Writes app/index.html and bundles the fonts so the app works offline."""
import re, shutil, sys, os
src = sys.argv[1] if len(sys.argv) > 1 else '../study-map/index.html'
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
h = open(src, encoding='utf-8').read()

def rep(a, b, count=1):
    global h
    assert h.count(a) == count, (h.count(a), a[:90])
    h = h.replace(a, b)

# --- fonts: local files instead of Google Fonts ---
h = re.sub(r'<link rel="preconnect"[^>]*>\s*', '', h)
h = re.sub(r'<link href="https://fonts\.googleapis\.com[^>]*>', '<link rel="stylesheet" href="fonts/fonts.css">', h)
h = re.sub(r'<meta name="claude:search"[^>]*>\s*', '', h)
assert 'googleapis' not in h

# --- shim runs before the app script ---
i = h.rindex('<script>')
h = h[:i] + '<script src="desktop-shim.js"></script>\n' + h[i:]

# --- state lives in files, not browser storage ---
rep("const DAY=864e5, STORE='studymap.v1';", "const DAY=864e5, STORE='studymap.v1', DESK=!!window.studyDesktop, SD=window.studyDesktop;")
rep("  try{localStorage.setItem(STORE,JSON.stringify(S))}catch(e){}\n  if(!loaded)return;",
    "  if(!DESK)try{localStorage.setItem(STORE,JSON.stringify(S))}catch(e){}\n  if(!loaded)return;")
rep("ensureRank();try{localStorage.setItem(STORE,JSON.stringify(S))}catch(e){}}", "ensureRank();if(!DESK)try{localStorage.setItem(STORE,JSON.stringify(S))}catch(e){}}")
rep("let local=null;try{local=JSON.parse(localStorage.getItem(STORE)||'null')}catch(e){}",
    "let local=null;try{local=JSON.parse((DESK?SD.readSync():localStorage.getItem(STORE))||'null')}catch(e){}")
# track unsaved edits so an incoming update never overwrites them
rep("clearTimeout(saveT);saveT=setTimeout(flush,600);", "clearTimeout(saveT);saveT=setTimeout(flush,600);ui._pend=true;")
rep("async function flush(){\n  if(!cloud)return;", "async function flush(){\n  ui._pend=false;if(!cloud)return;")

# --- attachments: give files a name and allow the local file address ---
rep("return (u.startsWith('/_blob/')||u.startsWith('https://'))?u:'#'}", "return (u.startsWith('/_blob/')||u.startsWith('https://')||u.startsWith('smfile:'))?u:'#'}")
rep("new Blob([file],{type:mimeOf(file)})", "Object.assign(new Blob([file],{type:mimeOf(file)}),{name:file.name})")
rep("new Blob([f],{type:mimeOf(f)})", "Object.assign(new Blob([f],{type:mimeOf(f)}),{name:f.name})")

# --- menu: data folder ---
rep('<button class="mi" role="menuitem" data-act="backup">Backup and restore</button>',
    '<button class="mi" role="menuitem" data-act="backup">Backup and restore</button><button class="mi" role="menuitem" data-act="datafolder">Data folder</button>')
rep("  if(a==='backup'){backupModal();return}",
    "  if(a==='backup'){backupModal();return}\n"
    "  if(a==='datafolder'){dataFolderModal();return}\n"
    "  if(a==='df-open'){SD.reveal();return}\n"
    "  if(a==='df-change'){SD.chooseFolder().then(r=>{if(r&&r.changed)location.reload()});return}")

desk = r'''/* ---------- desktop extras ---------- */
function applyExternal(json,note){
  let r=null;try{r=JSON.parse(json)}catch(e){return}
  if(!r||r.v!==1||(r.updatedAt||0)<=(S.updatedAt||0))return;
  if(typing||ui._pend){setTimeout(()=>SD.peek(),1500);return}
  S=r;reindex();ensureRank();ui._dirty=false;
  if(ui.cat!=='all'&&!catOf(ui.cat))ui.cat='all';
  if(ui.open&&!item(ui.open))ui.open=null;
  renderAll();if(ui.open)renderDrawer();
  SD.ack(S.updatedAt);toast(note||'Updated from your other laptop');
}
async function dataFolderModal(){
  const i=await SD.info();
  const when=i.lastSyncAt?new Date(i.lastSyncAt).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'}):'not yet';
  modal(`<h2>Data folder</h2>
   <p class="hint" style="margin:0">Your map is saved as files here. Keep this folder inside Google Drive so it follows you to your other laptop. A copy also stays on this laptop, so you can work offline.</p>
   <div class="fld"><span class="lb">Location</span><p style="margin:0;overflow-wrap:anywhere;font-family:var(--f-mono);font-size:13px">${esc(i.dir||'')}</p>
    <p class="hint" style="margin:6px 0 0">${i.reachable?'Folder is available. Last saved there: '+esc(when)+'.':'This folder is not available right now. Your changes are kept on this laptop and will be added when it comes back.'}</p></div>
   <p class="hint" style="margin:0">For offline use on this laptop, set Google Drive to keep this folder available offline. Automatic backups are stored in a backups folder next to your map.</p>
   <div class="acts"><button class="btn" data-act="modal-close">Close</button><button class="btn" data-act="df-open">Show in folder</button><button class="btn pri" data-act="df-change">Change folder…</button></div>`);
}
if(DESK){
  SD.onExternal(applyExternal);
  SD.onNotice(m=>toast(m));
  window.addEventListener('beforeunload',()=>{try{commitTyping()}catch(e){}if(loaded&&S&&ui._pend){try{SD.writeSync(JSON.stringify(S),S.updatedAt)}catch(e){}}});
}

'''
rep("/* ---------- boot ---------- */", desk + "/* ---------- boot ---------- */")

os.makedirs(os.path.join(root, 'app'), exist_ok=True)
open(os.path.join(root, 'app', 'index.html'), 'w', encoding='utf-8').write(h)

# --- fonts ---
nm = os.path.join(root, 'node_modules')
fd = os.path.join(root, 'app', 'fonts'); os.makedirs(fd, exist_ok=True)
css = []
def font(pkg, fname, fam, weight, out, style='normal'):
    shutil.copy(os.path.join(nm, pkg, 'files', fname), os.path.join(fd, out))
    css.append("@font-face{font-family:'%s';font-style:%s;font-weight:%s;font-display:swap;src:url('%s') format('woff2')}" % (fam, style, weight, out))
font('@fontsource-variable/bricolage-grotesque', 'bricolage-grotesque-latin-opsz-normal.woff2', 'Bricolage Grotesque', '200 800', 'bricolage.woff2')
for w in (400, 500, 600):
    font('@fontsource/ibm-plex-sans', 'ibm-plex-sans-latin-%d-normal.woff2' % w, 'IBM Plex Sans', w, 'plex-sans-%d.woff2' % w)
for w in (400, 500):
    font('@fontsource/ibm-plex-mono', 'ibm-plex-mono-latin-%d-normal.woff2' % w, 'IBM Plex Mono', w, 'plex-mono-%d.woff2' % w)
open(os.path.join(fd, 'fonts.css'), 'w').write('\n'.join(css) + '\n')
print('app/index.html written (%d bytes), fonts bundled' % len(h))
