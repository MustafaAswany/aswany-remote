// Aswany Remote — another computer's screen, controlled with this one's mouse and keyboard.
// Speaks the phone's protocol to the other computer, through this program (/api/relay).
(function () {
'use strict';
const $ = s => document.querySelector(s);
const ic = n => `<svg class="ic" viewBox="0 0 24 24">${(window.ICONS || {})[n] || ''}</svg>`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('desk.' + k)) || d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem('desk.' + k, JSON.stringify(v)); } catch (e) {} };
const arg = new URLSearchParams(location.hash.slice(1)), IP = arg.get('ip') || '', PORT = arg.get('port') || '8765';
const MAC = /Mac/.test(navigator.platform);
const shell = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ar; // the Mac program's own window

let ws = null, live = false, far = { name: arg.get('name') || IP, id: '', mac: false, ch: false }, me = 'كمبيوتر', want = true, tries = 0, retryT, ping = 0;
const tokens = load('tokens', {});
let devId = load('id', '');
if (!devId) { devId = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join(''); save('id', devId); }
const raw = o => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const send = o => { if (live) raw(o); };

/* ---------- messages over the picture ---------- */
function cover(html) { $('#cover').innerHTML = html ? `<div class="gbox">${html}</div>` : ''; }
const busy = t => cover(`<span class="spin"></span><b>${esc(t)}</b>`);
function failed(title, text) {
  cover(`${ic('unplug')}<b>${title}</b><p>${text}</p><button class="btn" id="again">اتصل تاني</button>`);
  $('#again').onclick = () => { want = true; tries = 0; connect(); };
}
function head() {
  document.title = `${far.name} — Aswany Remote`; $('#pc').textContent = far.name; $('#dot').classList.toggle('off', !live);
  if (!live) $('#net').textContent = IP;
}
function askCode(err, locked) {
  cover(`${ic('key-round')}<b>اكتب كود الربط</b><p>الكود ظاهر على شاشة «${esc(far.name)}» في Aswany Remote. مش قدامه؟ افتح شاشته من موبايلك المربوط وهتلاقيه.</p>
    <form><input id="code" inputmode="numeric" maxlength="6" autocomplete="off" aria-label="كود الربط"><div class="err">${esc(err || '')}</div><button class="btn">ربط</button></form>`);
  const i = $('#code'); i.disabled = !!locked; i.focus();
  const go = e => { if (e) e.preventDefault(); const v = i.value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, ''); if (v.length === 6) raw({ t: 'pair', id: devId, name: me, pin: v }); };
  i.oninput = () => { if (i.value.replace(/[^\d٠-٩]/g, '').length === 6) go(); };
  $('#cover form').onsubmit = go;
}

/* ---------- connection ---------- */
function connect() {
  clearTimeout(retryT); live = false; head();
  if (!tries) busy(`بيتصل بـ ${far.name}…`);
  const sock = ws = new WebSocket(`ws://${location.host}/api/relay?ip=${encodeURIComponent(IP)}&port=${PORT}`);
  let greeted = false, over = false;
  const to = setTimeout(() => { if (!greeted) end(); }, 8000);
  sock.onmessage = e => { greeted = true; lastRx = Date.now(); typeof e.data === 'string' ? onMsg(JSON.parse(e.data)) : onFrame(e.data); };
  sock.onclose = sock.onerror = end;
  sock.drop = end;
  function end() {
    if (over || ws !== sock) return;
    over = true; clearTimeout(to); try { sock.close(); } catch (e) {}
    const was = live; live = false; letGo(); inflight = 0; metas = []; head();
    if (!want) return;
    if (was) tries = 0;
    if (++tries > (paired ? 20 : 1)) { failed('الكمبيوتر التاني مش بيرد', 'اتأكد إنه صاحي وإن Aswany Remote شغال عليه، وإن الجهازين على نفس الشبكة أو على Tailscale.'); return; }
    busy('الاتصال قطع، بيحاول تاني…');
    retryT = setTimeout(connect, Math.min(300 + tries * 500, 4000));
  }
}
let paired = false, lastRx = 0;
function onMsg(m) {
  switch (m.t) {
    case 'hi':
      far.id = m.id; far.name = m.name; far.nonce = m.nonce; head();
      if (tokens[m.id]) raw({ t: 'auth', id: devId, mac: window.hmacHex(tokens[m.id], m.nonce) });
      else raw({ t: 'pairreq', id: devId, name: me });
      break;
    case 'unknown': delete tokens[far.id]; save('tokens', tokens); raw({ t: 'pairreq', id: devId, name: me }); break;
    case 'needpin': askCode(); break;
    case 'bad': askCode(m.locked || m.left <= 0 ? 'محاولات كتير غلط. استنى دقيقتين واكتب الكود الجديد.' : `الكود غلط. فاضل ${m.left} محاولات.`, m.locked); break;
    case 'paired': tokens[far.id] = m.token; save('tokens', tokens); break;
    case 'ok':
      live = paired = true; tries = 0; far.mac = m.os === 'darwin'; far.ch = !!m.ch;
      cover(''); head(); drawKeys(); tipOnce();
      send({ t: 'sync', on: true }); send({ t: 'devinfo', op: 'pc', name: me, n: -1 });
      inflight = 0; metas = []; pump();
      break;
    case 'shot': if (m.err) { inflight = Math.max(0, inflight - 1); cover(`${ic('monitor-off')}<b>الشاشة مش ظاهرة</b><p>${esc(m.err)}</p>`); pumpT = setTimeout(pump, 2000); } else metas.push(m); break;
    case 'pong': ping = Math.max(0, Date.now() % 1e9 - m.n); break;
    case 'clipsync': lastClip = m.s; fetch('/api/clip?set=1', { method: 'POST', body: m.s }).catch(() => {}); break;
    case 'kicked':
      want = false; if (m.forget) { delete tokens[far.id]; save('tokens', tokens); }
      failed('الكمبيوتر التاني قطع الاتصال', m.forget ? 'اتشال الربط من عنده، وهيطلب كود من جديد.' : 'تقدر تتصل تاني من هنا.'); break;
  }
}
setInterval(() => {
  if (!live) return;
  if (Date.now() - lastRx > 12000) { ws.drop(); return; }
  send({ t: 'ping', n: Date.now() % 1e9 });
}, 2500);

/* ---------- picture: two requests are always on the way, so a slow line does not halve the speed ---------- */
const QUAL = [['سريعة', 1200, 45], ['متوسطة', 1600, 62], ['عالية', 2560, 78]];
let q = load('q', 1), mon = 0, monN = 1, inflight = 0, metas = [], pumpT, lastReq = 0, lastSize = 0, still = 0, busyTill = 0, fps = 0, fpsT = performance.now();
const pic = $('#pic'), ctx = pic.getContext('2d');
function pump() {
  clearTimeout(pumpT);
  if (!live || document.hidden) return;
  // Nothing has changed there for a while and nobody touches anything: look less often.
  const now = performance.now(), gap = still > 12 && now > busyTill ? 300 : 45;
  if (inflight < 2 && now - lastReq >= gap - 2) {
    inflight++; lastReq = now;
    const box = pic.getBoundingClientRect(), px = Math.ceil((box.width || 1600) * (window.devicePixelRatio || 1));
    send({ t: 'shot', w: Math.max(640, Math.min(QUAL[q][1], px)), q: QUAL[q][2], mon });
  }
  // Both requests are out: the next frame calls pump again. If none comes, start over.
  pumpT = inflight >= 2 ? setTimeout(() => { inflight = 0; metas = []; pump(); }, 5000) : setTimeout(pump, Math.max(5, gap - (now - lastReq)));
}
function touch() { busyTill = performance.now() + 1500; still = 0; if (performance.now() - lastReq > 60) pump(); }
function onFrame(blob) {
  const m = metas.shift(), url = URL.createObjectURL(blob), img = new Image();
  inflight = Math.max(0, inflight - 1);
  still = blob.size === lastSize ? still + 1 : 0; lastSize = blob.size;
  img.onload = () => {
    URL.revokeObjectURL(url);
    if (pic.width !== img.naturalWidth || pic.height !== img.naturalHeight) { pic.width = img.naturalWidth; pic.height = img.naturalHeight; fit(); }
    ctx.drawImage(img, 0, 0); if (live) cover('');
    if (m && m.count && m.count !== monN) { monN = m.count; drawMon(); }
    fps++; const now = performance.now();
    if (now - fpsT > 1000) { $('#net').textContent = `${IP} · ${Math.round(fps * 1000 / (now - fpsT))} fps · ${ping} ms`; fps = 0; fpsT = now; }
  };
  img.onerror = () => URL.revokeObjectURL(url);
  img.src = url; pump();
}
function fit() {
  const s = $('#stage'), k = Math.min(s.clientWidth / pic.width, s.clientHeight / pic.height);
  pic.style.width = Math.round(pic.width * k) + 'px'; pic.style.height = Math.round(pic.height * k) + 'px';
}
document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); else pump(); });

/* ---------- mouse ---------- */
const held = new Set(); // mouse buttons down on the other computer
let mx = -1, my = -1, moveT = 0;
const at = e => { const r = pic.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
function moveTo(e, now) {
  let [x, y] = at(e);
  if (held.size) { x = Math.min(1, Math.max(0, x)); y = Math.min(1, Math.max(0, y)); } // a drag keeps going along the edge
  if (x < 0 || x > 1 || y < 0 || y > 1) return false;
  mx = x; my = y;
  if (now) { clearTimeout(moveT); moveT = 0; flushMove(); } else if (!moveT) moveT = setTimeout(flushMove, 14);
  return true;
}
function flushMove() { moveT = 0; send({ t: 'abs', x: +mx.toFixed(5), y: +my.toFixed(5), c: 0 }); touch(); }
const button = e => e.button === 2 || (MAC && e.button === 0 && e.ctrlKey) ? 1 : e.button === 1 ? 2 : 0;
let downAs = {};
pic.addEventListener('pointermove', e => moveTo(e));
pic.addEventListener('pointerdown', e => {
  e.preventDefault(); $('#mKeys').hidden = true;
  if (!moveTo(e, true)) return;
  pic.setPointerCapture(e.pointerId);
  const b = downAs[e.button] = button(e); syncMods(e, b === 1 && MAC); held.add(b); send({ t: 'b', b, d: 1 }); touch();
});
const up = e => { const b = downAs[e.button]; if (b === undefined || !held.has(b)) return; moveTo(e, true); held.delete(b); send({ t: 'b', b, d: 0 }); syncMods(e, b === 1 && MAC); touch(); };
pic.addEventListener('pointerup', up);
pic.addEventListener('lostpointercapture', () => { held.forEach(b => send({ t: 'b', b, d: 0 })); held.clear(); });
document.addEventListener('contextmenu', e => { if (!e.target.closest('input')) e.preventDefault(); });
let pinch = 0;
$('#stage').addEventListener('wheel', e => {
  e.preventDefault(); if (!live) return;
  if (e.ctrlKey) { pinch += e.deltaY; while (Math.abs(pinch) >= 20) { send({ t: 'z', d: pinch < 0 ? 1 : -1 }); pinch -= Math.sign(pinch) * 20; } touch(); return; }
  const k = e.deltaMode === 1 ? 40 : 1.2; syncMods(e);
  send({ t: 's', x: Math.round(e.deltaX * k), y: Math.round(-e.deltaY * k) }); touch();
}, { passive: false });

/* ---------- keyboard ----------
   Typed letters go as the character, so Arabic arrives as Arabic whatever language the other
   computer is on. Shortcuts go as whole chords. Command here is Ctrl on Windows, and back. */
const KEY = { Enter: 'enter', NumpadEnter: 'enter', Backspace: 'backspace', Tab: 'tab', Escape: 'esc', Space: 'space', Delete: 'del', Insert: 'ins', Home: 'home', End: 'end', PageUp: 'pgup', PageDown: 'pgdn',
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', PrintScreen: 'prtsc', ContextMenu: 'menu', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';',
  Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/', NumpadAdd: 'num+', NumpadSubtract: 'num-', NumpadMultiply: 'num*', NumpadDivide: 'num/', NumpadDecimal: 'num.' };
const keyOf = c => KEY[c] || (/^Key[A-Z]$/.test(c) ? c[3].toLowerCase() : /^Digit\d$/.test(c) ? c[5] : /^Numpad\d$/.test(c) ? 'num' + c[6] : /^F([1-9]|1\d|2[0-4])$/.test(c) ? c.toLowerCase() : '');
const MODKEY = /^(Shift|Control|Alt|Meta|CapsLock|Fn|AltGraph)$/;
function modsOf(e, noCtrl) {
  const m = [], main = MAC ? e.metaKey : e.ctrlKey, second = MAC ? e.ctrlKey && !noCtrl : e.metaKey;
  if (main) m.push(far.mac ? 'cmd' : 'ctrl');
  if (second) m.push(far.mac || MAC ? 'ctrl' : 'win');
  if (e.altKey && !e.getModifierState('AltGraph')) m.push('alt');
  return [...new Set(m)];
}
const down = new Map();  // physical key -> how to release it there
const farMods = new Set(); // modifiers held there for a click, a drag or the wheel
function syncMods(e, noCtrl) {
  const now = new Set(modsOf(e, noCtrl)); if (e.shiftKey) now.add('shift');
  farMods.forEach(k => { if (!now.has(k)) { send({ t: 'ku', k: [k] }); farMods.delete(k); } });
  now.forEach(k => { if (!farMods.has(k)) { send({ t: 'kd', k: [k] }); farMods.add(k); } });
}
function freeMods() { farMods.forEach(k => send({ t: 'ku', k: [k] })); farMods.clear(); }
function letGo() {
  down.forEach(o => raw(o)); down.clear();
  farMods.forEach(k => raw({ t: 'ku', k: [k] })); farMods.clear();
  held.forEach(b => raw({ t: 'b', b, d: 0 })); held.clear();
}
let lastClip = null;
async function paste() { // what was copied here goes over first, then it is pasted there
  try {
    const s = (await (await fetch('/api/clip', { method: 'POST' })).json()).s;
    if (s && s !== lastClip) { lastClip = s; send({ t: 'clip', op: 'set', s, quiet: true, paste: true }); touch(); return; }
  } catch (e) {}
  send({ t: 'k', k: [far.mac ? 'cmd' : 'ctrl', 'v'] }); touch();
}
window.addEventListener('keydown', e => {
  if (!live || $('#cover').firstChild || e.isComposing) return;
  if (MODKEY.test(e.key)) { if (e.key !== 'CapsLock') e.preventDefault(); if (held.size) syncMods(e); return; }
  const k = keyOf(e.code);
  if (MAC && e.metaKey && k === 'q') return; // quits this program, never the one over there
  e.preventDefault(); $('#mKeys').hidden = true;
  const m = modsOf(e);
  if (m.length) {
    if (!k) return;
    freeMods();
    if (k === 'v' && m.length === 1 && !e.shiftKey && (m[0] === 'cmd' || (m[0] === 'ctrl' && !far.mac))) { if (!e.repeat) paste(); return; }
    send({ t: 'k', k: e.shiftKey ? [...m, 'shift', k] : [...m, k] });
  } else if ([...e.key].length === 1 && e.key !== ' ') {
    if (!held.size) freeMods();
    if (!far.ch) send({ t: 'tx', s: e.key }); // an older version there
    else { const o = down.get(e.code); if (o && o.s !== e.key) send(o); send({ t: 'ch', s: e.key, d: 1 }); down.set(e.code, { t: 'ch', s: e.key, d: 0 }); }
  } else if (k) {
    if (!held.size) freeMods();
    if (e.shiftKey) send({ t: 'k', k: ['shift', k] });
    else { send({ t: 'kd', k: [k] }); down.set(e.code, { t: 'ku', k: [k] }); }
  }
  touch();
}, true);
window.addEventListener('keyup', e => {
  if (MODKEY.test(e.key)) { if (farMods.size) syncMods(e); return; }
  const o = down.get(e.code); if (o) { send(o); down.delete(e.code); e.preventDefault(); touch(); }
}, true);
window.addEventListener('blur', letGo);

/* ---------- bar ---------- */
function drawMon() { const b = $('#bMon'); b.hidden = monN < 2; b.innerHTML = ic('monitor') + (mon ? `شاشة ${mon} من ${monN}` : 'تتبع الماوس'); }
$('#bMon').onclick = () => { mon = (mon + 1) % (monN + 1); drawMon(); touch(); };
const drawQ = () => { $('#bQ').innerHTML = ic('gauge') + 'الجودة: ' + QUAL[q][0]; };
$('#bQ').onclick = () => { q = (q + 1) % QUAL.length; save('q', q); drawQ(); touch(); };
// Shortcuts this computer would keep for itself.
function drawKeys() {
  const list = far.mac ? [['تبديل البرامج', ['cmd', 'tab'], '⌘ Tab'], ['كل النوافذ', ['ctrl', 'up'], '⌃ ↑'], ['بحث', ['cmd', 'space'], '⌘ Space'], ['قفل النافذة', ['cmd', 'w'], '⌘ W']]
    : [['قايمة ابدأ', ['win'], 'Win'], ['تبديل البرامج', ['alt', 'tab'], 'Alt + Tab'], ['سطح المكتب', ['win', 'd'], 'Win + D'], ['لغة الكتابة', ['win', 'space'], 'Win + Space'], ['قص جزء من الشاشة', ['win', 'shift', 's'], 'Win + Shift + S'], ['إدارة المهام', ['ctrl', 'shift', 'esc'], 'Ctrl + Shift + Esc'], ['قفل البرنامج', ['alt', 'f4'], 'Alt + F4']];
  $('#mKeys').innerHTML = list.map((x, i) => `<button data-i="${i}">${x[0]}<kbd>${x[2]}</kbd></button>`).join('');
  document.querySelectorAll('#mKeys [data-i]').forEach(b => b.onclick = () => { $('#mKeys').hidden = true; freeMods(); send({ t: 'k', k: list[b.dataset.i][1] }); touch(); });
}
$('#bKeys').innerHTML = ic('keyboard') + 'أزرار'; $('#bKeys').onclick = () => { $('#mKeys').hidden = !$('#mKeys').hidden; };
$('#bOff').innerHTML = ic('unplug') + 'اقطع';
$('#bOff').onclick = () => { want = false; letGo(); if (ws) ws.close(); live = false; head(); if (shell) shell.postMessage('close'); else window.close(); failed('الاتصال اتقطع', 'تقدر تقفل النافذة دي أو تتصل تاني.'); };
$('#bFull').onclick = () => {
  if (shell) { shell.postMessage('full'); return; }
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  document.documentElement.requestFullscreen().then(() => { if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock().catch(() => {}); }).catch(() => {});
};
function layout() {
  const full = !!document.fullscreenElement || (window.innerWidth >= screen.width - 1 && window.innerHeight >= screen.height - 40); // 40: a MacBook keeps the strip beside its camera
  document.body.classList.toggle('full', full); $('#bFull').innerHTML = ic(full ? 'minimize-2' : 'maximize-2') + (full ? 'صغّر' : 'ملء الشاشة');
  if (pic.width > 1) fit();
}
window.addEventListener('resize', layout); document.addEventListener('fullscreenchange', layout);
let peekT;
window.addEventListener('mousemove', e => {
  if (!document.body.classList.contains('full')) return;
  const b = document.body.classList;
  if (e.clientY <= 1 && !held.size) { clearTimeout(peekT); peekT = setTimeout(() => b.add('peek'), 350); }
  else if (e.clientY > 60) { clearTimeout(peekT); if ($('#mKeys').hidden) b.remove('peek'); }
});
function tipOnce() {
  if (MAC === far.mac || load('tip', 0)) return;
  $('#tip').innerHTML = `<span>${MAC ? '<b>⌘</b> عندك = <b>Ctrl</b> على الويندوز. يعني <bdi dir="ltr">⌘C</bdi> ينسخ و <bdi dir="ltr">⌘V</bdi> يلصق بين الجهازين.' : '<b>Ctrl</b> عندك = <b>⌘</b> على الماك. يعني <bdi dir="ltr">Ctrl+C</bdi> ينسخ و <bdi dir="ltr">Ctrl+V</bdi> يلصق بين الجهازين.'}</span><button>تمام</button>`;
  $('#tip').hidden = false; $('#tip button').onclick = () => { $('#tip').hidden = true; save('tip', 1); };
}

drawQ(); drawMon(); drawKeys(); layout(); head();
fetch('/api/info').then(r => r.json()).then(i => { me = i.name || me; }).catch(() => {}).then(connect);
})();
