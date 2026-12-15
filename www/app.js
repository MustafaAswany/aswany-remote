/* Aswany Remote — phone UI. Runs inside the Android app (Capacitor) or straight from the PC's own web server. */
(function () {
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const ic = n => `<svg class="ic" viewBox="0 0 24 24">${(window.ICONS || {})[n] || ''}</svg>`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGES = 'https://mustafaaswany.github.io/aswany-remote/';
const PORT = 8765;
const NATIVE = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const WEB = !NATIVE; // served by the PC itself
const nat = (m, o) => (NATIVE && Capacitor.nativePromise) ? Capacitor.nativePromise('AswanyNative', m, o || {}) : Promise.reject(new Error('no native'));

/* ---------- storage ---------- */
const load = (k, d) => { try { const v = localStorage.getItem('ar.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem('ar.' + k, JSON.stringify(v)); } catch (e) {} };
const S = Object.assign({ speed: 1.6, scroll: 1, natural: true, accel: true, haptic: true, buttons: true, volkeys: true, awake: true, clipSync: true, callPause: false, callResume: false, deckAuto: true, deck: 'general', jog: {}, shotQ: 1 }, load('set', {}));
const saveS = () => save('set', S);
let pcs = load('pcs', {});       // id -> {name, ip, port, token}
let custom = load('custom', {}); // deckId -> [{n, k|tx|url}]
let dev = load('dev', null);
if (!dev) {
  const rnd = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
  const m = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(navigator.userAgent);
  const name = m ? m[1].trim() : (/iPhone/.test(navigator.userAgent) ? 'iPhone' : /iPad/.test(navigator.userAgent) ? 'iPad' : 'متصفح');
  dev = { id: rnd, name };
  save('dev', dev);
}

/* ---------- small helpers ---------- */
function haptic(ms) {
  if (!S.haptic) return;
  ms = ms || 12;
  nat('vibrate', { ms }).catch(() => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} });
}
let toastT;
function toast(t) {
  const el = $('#toast'); el.textContent = t; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2200);
}
function sheet(html, onOpen) {
  $('#sheet').innerHTML = html; $('#sheetBg').classList.remove('hidden');
  if (onOpen) onOpen($('#sheet'));
}
function closeSheet() { $('#sheetBg').classList.add('hidden'); $('#sheet').innerHTML = ''; }
$('#sheetBg').addEventListener('click', e => { if (e.target.id === 'sheetBg') closeSheet(); });
// Fast, haptic taps: fire on touchend/click once.
function tap(el, fn) {
  el.addEventListener('click', e => { e.preventDefault(); fn(e); });
}

/* ---------- SHA-256 / HMAC (plain JS: the PC-served page is not a secure context, so no WebCrypto) ---------- */
const K256 = [], H256 = [];
(function () { let n = 2, i = 0; const p = x => { for (let d = 2; d * d <= x; d++) if (x % d === 0) return false; return true; };
  while (i < 64) { if (p(n)) { if (i < 8) H256[i] = (Math.pow(n, .5) % 1 * 4294967296) | 0; K256[i++] = (Math.pow(n, 1 / 3) % 1 * 4294967296) | 0; } n++; } })();
function sha256(msg) {
  const l = msg.length, n = ((l + 9 + 63) >> 6) << 6, b = new Uint8Array(n); b.set(msg); b[l] = 0x80;
  const dv = new DataView(b.buffer); dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 536870912));
  const h = H256.slice(), w = new Int32Array(64), r = (x, s) => (x >>> s) | (x << (32 - s));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], c = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(c, 17) ^ r(c, 19) ^ (c >>> 10))) | 0; }
    let [a, bb, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + bb) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer); h.forEach((v, i) => odv.setInt32(i * 4, v)); return out;
}
function hmacHex(key, msg) {
  const te = new TextEncoder(); let k = te.encode(key); if (k.length > 64) k = sha256(k);
  const ip = new Uint8Array(64), op = new Uint8Array(64); ip.fill(0x36); op.fill(0x5c);
  k.forEach((v, i) => { ip[i] ^= v; op[i] ^= v; });
  const m = te.encode(msg), a = new Uint8Array(64 + m.length); a.set(ip); a.set(m, 64);
  const inner = sha256(a), b = new Uint8Array(96); b.set(op); b.set(inner, 64);
  return [...sha256(b)].map(v => v.toString(16).padStart(2, '0')).join('');
}
window.__hmacHex = hmacHex; // used by the automated tests

/* ---------- connection ---------- */
let ws = null, st = { on: false, hi: null, pc: null, sid: '', exe: '', title: '', want: false, tries: 0, qk: '' };
let pingT, lastPong = 0;
const send = o => { if (ws && ws.readyState === 1 && st.on) ws.send(JSON.stringify(o)); };
const raw = o => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
const isMac = () => st.os === 'darwin';
// Windows combo -> the Mac combo that does the same thing.
const MAC_SPECIAL = { 'alt+tab': ['cmd', 'tab'], 'win+d': ['f11'], 'win+tab': ['ctrl', 'up'], 'win+e': ['cmd', 'space'], 'win+shift+s': ['cmd', 'shift', '4'],
  'win+v': ['cmd', 'shift', 'v'], 'win+.': ['ctrl', 'cmd', 'space'], 'alt+f4': ['cmd', 'w'], 'win+right': ['ctrl', 'right'], 'win+left': ['ctrl', 'left'], 'win+up': ['ctrl', 'cmd', 'f'],
  'ctrl+shift+esc': ['cmd', 'alt', 'esc'], 'ctrl+y': ['cmd', 'shift', 'z'], 'ctrl+tab': ['ctrl', 'tab'], 'ctrl+shift+tab': ['ctrl', 'shift', 'tab'], 'alt+left': ['cmd', '['], 'alt+right': ['cmd', ']'],
  'f5': ['cmd', 'shift', 'enter'], 'shift+f5': ['cmd', 'enter'] };
function mapKeys(k, m) {
  if (!isMac()) return k;
  if (m) return m;
  return MAC_SPECIAL[k.join('+')] || k.map(x => x === 'ctrl' ? 'cmd' : x === 'win' ? 'ctrl' : x);
}
const keys = (k, n, m) => { k = mapKeys(k, m); send(n ? { t: 'k', k, n } : { t: 'k', k }); };

function connect(pc, opts) {
  opts = opts || {};
  st.pc = pc; st.want = true;
  if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} }
  let sock;
  try { sock = new WebSocket(`ws://${pc.ip}:${pc.port || PORT}/ws`); } catch (e) { fail(); return; }
  ws = sock; sock.binaryType = 'blob';
  const to = setTimeout(() => { if (sock.readyState !== 1) { try { sock.close(); } catch (e) {} } }, 4000);
  sock.onmessage = ev => { if (typeof ev.data === 'string') onMsg(JSON.parse(ev.data)); else onFrame(ev.data); };
  sock.onclose = () => { clearTimeout(to); if (ws !== sock) return; const was = st.on; st.on = false; clearInterval(pingT); nativeState(); was ? lost() : fail(); };
  sock.onerror = () => {};
  function fail() {
    if (st.on) return;
    if (opts.silent) { lost(); return; }
    if (!$('#main').classList.contains('hidden')) { lost(); return; }
    toast('مش قادر يوصل للكمبيوتر — اتأكد إن البرنامج شغال ونفس الواي فاي');
    showConnect();
  }
}
let reT;
function lost() {
  if (!st.want) return;
  $('#veil').classList.remove('hidden');
  st.tries++;
  clearTimeout(reT);
  reT = setTimeout(async () => {
    if (!st.want) return;
    // The PC's address may have changed: look it up again by id every few tries.
    if (NATIVE && st.tries % 3 === 0 && st.pc && st.pc.id) {
      const list = await discover();
      const f = list.find(p => p.id === st.pc.id);
      if (f) { st.pc.ip = f.ip; st.pc.port = f.port; }
    }
    connect(st.pc, { silent: true });
  }, Math.min(800 + st.tries * 400, 3000));
}
tap($('#veilBtn'), () => { disconnect(); });
function disconnect() {
  st.want = false; st.on = false; clearTimeout(reT); clearInterval(pingT);
  if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} ws = null; }
  $('#veil').classList.add('hidden'); nativeState(); showConnect();
}

function onMsg(m) {
  switch (m.t) {
    case 'hi': {
      st.hi = m; st.pc.id = m.id; st.pc.name = m.name;
      const known = pcs[m.id];
      if (known && known.token) raw({ t: 'auth', id: dev.id, mac: hmacHex(known.token, m.nonce) });
      else if (st.qk) { raw({ t: 'pair', id: dev.id, name: dev.name, qk: st.qk }); st.qk = ''; }
      else raw({ t: 'pairreq', id: dev.id, name: dev.name });
      break; }
    case 'unknown': if (pcs[st.hi.id]) { delete pcs[st.hi.id].token; save('pcs', pcs); } raw({ t: 'pairreq', id: dev.id, name: dev.name }); break;
    case 'needpin': askPin(); break;
    case 'bad': pinError(m); break;
    case 'paired': pcs[st.hi.id] = { name: st.hi.name, ip: st.pc.ip, port: st.pc.port || PORT, token: m.token }; save('pcs', pcs); closeSheet(); haptic(30); break;
    case 'ok':
      st.on = true; st.sid = m.sid; st.tries = 0; st.real = m.real; st.os = m.os || 'windows';
      if (pcs[st.hi.id]) { Object.assign(pcs[st.hi.id], { name: st.hi.name, ip: st.pc.ip, port: st.pc.port || PORT }); save('pcs', pcs); }
      save('last', st.hi.id);
      $('#veil').classList.add('hidden'); showMain(); setApp(m.exe, m.title);
      clearInterval(pingT); pingT = setInterval(() => send({ t: 'ping', n: Date.now() % 1e9 }), 2500);
      nativeState(); st.qk = '';
      if (pcs[st.hi.id]) { pcs[st.hi.id].macs = m.macs || pcs[st.hi.id].macs || []; save('pcs', pcs); nat('saveTarget', { ip: st.pc.ip, port: st.pc.port || PORT, id: dev.id, token: pcs[st.hi.id].token, pcid: st.hi.id, name: st.hi.name }).catch(() => {}); }
      send({ t: 'sync', on: !!S.clipSync }); setTimeout(pushPhoneClip, 400); processShared();
      if (m.perm && m.perm.ax === false) permSheet();
      break;
    case 'pong': { const ms = (Date.now() % 1e9) - m.n; $('#pingMs').textContent = ms >= 0 && ms < 5000 ? ms + 'ms' : ''; lastPong = Date.now(); break; }
    case 'app': setApp(m.exe, m.title); break;
    case 'clip': onClip(m.s); break;
    case 'clipok': toast(m.ok ? 'اتبعت للكمبيوتر' : 'معرفش يكتب على الكليببورد'); break;
    case 'wins': renderWins(m.list || []); break;
    case 'apps': renderApps(m.list || []); break;
    case 'stats': onStats(m.v); break;
    case 'shot': shotMeta = m; if (m.err) shotErr(m.err); break;
    case 'powok': onPow(m); break;
    case 'clipsync': lastClip = m.s; save('lastClip', lastClip); nat('clipboardWrite', { text: m.s }).then(() => toast('اتنسخ من الكمبيوتر')).catch(() => {}); break;
    case 'ls': renderFs(m); break;
    case 'file': dl(`http://${st.pc.ip}:${st.pc.port || PORT}/dl?sid=${st.sid}&id=${m.id}`, m.name); toast('ملف جاي من الكمبيوتر: ' + m.name); haptic(30); break;
    case 'push': onPush(m.s); break;
  }
}
function nativeState() {
  nat('setVolumeKeys', { on: !!(st.on && S.volkeys) }).catch(() => {});
  nat('keepAwake', { on: !!(st.on && S.awake) }).catch(() => {});
}

/* ---------- pairing PIN ---------- */
function askPin() {
  sheet(`<h2>اكتب كود الربط</h2><p>الكود ظهر دلوقتي على شاشة الكمبيوتر <b>${esc(st.hi.name)}</b> (6 أرقام). لو مش ظاهر، دوس على أيقونة Aswany Remote جنب الساعة.</p>
    <input class="pin" id="pinIn" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••">
    <div class="err" id="pinErr"></div>
    <div class="acts"><button class="btn alt" id="pinNo">إلغاء</button><button class="btn" id="pinOk">ربط</button></div>`, el => {
    const inp = $('#pinIn', el); setTimeout(() => inp.focus(), 150);
    const go = () => { const v = inp.value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, ''); if (v.length === 6) raw({ t: 'pair', id: dev.id, name: dev.name, pin: v }); };
    inp.addEventListener('input', () => { if (inp.value.replace(/\D/g, '').length === 6) go(); });
    tap($('#pinOk', el), go);
    tap($('#pinNo', el), () => { closeSheet(); disconnect(); });
  });
}
function pinError(m) {
  if (!$('#pinErr')) askPin();
  const e = $('#pinErr'); if (!e) return;
  e.textContent = m.locked || m.left <= 0 ? 'محاولات كتير غلط — استنى دقيقتين وهيظهر كود جديد على الكمبيوتر' : `الكود غلط — فاضل ${m.left} محاولات`;
  const i = $('#pinIn'); if (i) { i.value = ''; i.focus(); } haptic(60);
}

/* ---------- sharing, clipboard sync, downloads ---------- */
let lastClip = load('lastClip', '');
function pushPhoneClip() {
  if (!NATIVE || !S.clipSync || !st.on) return;
  nat('clipboardRead').then(r => { const t = r.text || ''; if (t && t !== lastClip && t.length < 100000) { lastClip = t; save('lastClip', t); send({ t: 'clip', op: 'set', s: t, quiet: true }); } }).catch(() => {});
}
window.addEventListener('focus', () => setTimeout(pushPhoneClip, 350));
function dl(url, name) {
  nat('download', { url, name }).then(() => toast('بينزل — هتلاقيه في Downloads')).catch(() => { const a = document.createElement('a'); a.href = url; a.download = name || ''; document.body.appendChild(a); a.click(); a.remove(); });
}
const isUrl = t => /^https?:\/\/\S+$/i.test((t || '').trim());
function processShared() {
  if (!NATIVE) return;
  nat('getShared').then(r => {
    if (r.text) {
      if (!st.on) { toast('اتصل بالكمبيوتر الأول وشارك تاني'); return; }
      const t = r.text.trim(), m = /https?:\/\/\S+/i.exec(t);
      if (isUrl(t) || (m && t.length < 400)) { send({ t: 'open', url: (m || [t])[0] }); toast('اللينك اتفتح على الكمبيوتر'); }
      else { send({ t: 'clip', op: 'set', s: t, quiet: true }); toast('النص اتنسخ على الكمبيوتر'); }
      haptic(30);
    }
    if (r.files > 0) {
      if (!st.on) { toast('اتصل بالكمبيوتر الأول — الملفات مستنية'); return; }
      toast(`بيبعت ${r.files} ملف للكمبيوتر...`);
      nat('uploadShared', { base: `http://${st.pc.ip}:${st.pc.port || PORT}`, sid: st.sid }).then(x => { toast(`اتبعت ${x.sent} ملف — في Downloads / Aswany Remote`); haptic(30); }).catch(() => toast('فشل إرسال الملفات'));
    }
  }).catch(() => {});
}
window.addEventListener('aswanyShare', processShared);
function onPush(t) {
  if (isUrl(t)) {
    sheet(`<h2>لينك من الكمبيوتر</h2><p style="direction:ltr;text-align:left;word-break:break-all">${esc(t)}</p><div class="acts"><button class="btn alt" id="puC">انسخ</button><button class="btn" id="puO">افتح</button></div>`, el => {
      tap($('#puO', el), () => { openUrl(t.trim()); closeSheet(); }); tap($('#puC', el), () => { copyText(t.trim()); closeSheet(); });
    });
  } else { lastClip = t; save('lastClip', t); copyText(t); }
  haptic(30);
}
function permSheet() {
  sheet(`<h2>الماك مش سامح بالتحكم</h2><p>الاتصال شغال، بس الماك مانع البرنامج يحرّك الماوس ويكتب.</p>
    <p>على الماك: System Settings ← Privacy &amp; Security ← <b>Accessibility</b> وفعّل Aswany Remote.</p>
    <p>لو لقيته متفعّل ومع ذلك مش شغال (بيحصل بعد التحديث): حدّده ودوس <b>−</b> عشان تمسحه، اقفل البرنامج وافتحه تاني، وفعّله من جديد.</p>
    <div class="acts"><button class="btn" id="pmOk">تمام</button></div>`, el => tap($('#pmOk', el), closeSheet));
}

/* ---------- QR scan ---------- */
let qrStream = null, qrTimer = 0;
function stopQR() { clearInterval(qrTimer); if (qrStream) qrStream.getTracks().forEach(t => t.stop()); qrStream = null; $('#qrView').classList.add('hidden'); }
async function scanQR() {
  try { qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }); }
  catch (e) { toast('مش قادر يفتح الكاميرا — اسمح للتطبيق باستخدام الكاميرا'); return; }
  const v = $('#qrVid'); v.srcObject = qrStream; $('#qrView').classList.remove('hidden'); try { await v.play(); } catch (e) {}
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d', { willReadFrequently: true });
  const det = ('BarcodeDetector' in window) ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  let busy = false;
  qrTimer = setInterval(async () => {
    if (busy || !v.videoWidth) return; busy = true;
    let txt = '';
    try {
      if (det) { const r = await det.detect(v); if (r.length) txt = r[0].rawValue; }
      if (!txt && window.jsQR) { const w = 480, h = Math.round(v.videoHeight * w / v.videoWidth); cv.width = w; cv.height = h; ctx.drawImage(v, 0, 0, w, h); const q = jsQR(ctx.getImageData(0, 0, w, h).data, w, h); if (q) txt = q.data; }
    } catch (e) {}
    busy = false;
    if (!txt) return;
    const m = /^http:\/\/(\d{1,3}(?:\.\d{1,3}){3})(?::(\d+))?\/#k=([0-9a-f]+)/.exec(txt);
    if (!m) { toast('ده مش كود Aswany Remote'); return; }
    stopQR(); haptic(30); st.qk = m[3]; userLeft = false; connect({ ip: m[1], port: +(m[2] || 80) }); toast('بيتصل...');
  }, 220);
}
$('#qrBtn').innerHTML = ic('scan-line') + 'امسح QR من شاشة الكمبيوتر';
tap($('#qrBtn'), scanQR); tap($('#qrClose'), stopQR);

/* ---------- connect screen ---------- */
$('#logo').innerHTML = ic('mouse-pointer-2');
$('#rescan').innerHTML = ic('refresh-cw');
let foundList = [];
async function discover() {
  let list = [];
  try { const r = await nat('discover', { port: PORT, timeout: 1100 }); list = (r.list || []).filter(p => p.app === 'aswany-remote'); } catch (e) {}
  if (!list.length && NATIVE) list = await httpScan();
  return list;
}
async function httpScan() {
  // Fallback for routers that drop broadcast packets: knock on every address of the phone's /24.
  let ip = '';
  try { ip = (await nat('localIp')).ip || ''; } catch (e) {}
  const bases = new Set(); if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) bases.add(ip.split('.').slice(0, 3).join('.'));
  Object.values(pcs).forEach(p => p.ip && bases.add(p.ip.split('.').slice(0, 3).join('.')));
  const out = [];
  for (const b of bases) {
    await Promise.all(Array.from({ length: 254 }, (_, i) => {
      const host = `${b}.${i + 1}`, ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 1500);
      return fetch(`http://${host}:${PORT}/ping`, { signal: ctl.signal }).then(r => r.json()).then(j => { if (j.app === 'aswany-remote') out.push(Object.assign(j, { ip: host })); }).catch(() => {}).finally(() => clearTimeout(t));
    }));
  }
  return out;
}
let scanning = false;
async function scan() {
  if (scanning || WEB) return; scanning = true;
  $('#scanLabel').textContent = 'بيدوّر على الكمبيوتر...';
  foundList = await discover(); scanning = false;
  renderPcs();
  // One known PC around: connect straight away.
  const last = load('last', '');
  const auto = foundList.find(p => p.id === last && pcs[p.id] && pcs[p.id].token);
  if (auto && !st.on && !st.want && !userLeft) connect({ ip: auto.ip, port: auto.port, id: auto.id });
}
let userLeft = false;
function renderPcs() {
  const ids = new Set(foundList.map(p => p.id));
  const saved = Object.entries(pcs).filter(([id, p]) => !ids.has(id) && p.token).map(([id, p]) => ({ id, name: p.name, ip: p.ip, port: p.port, off: true }));
  const all = foundList.concat(saved);
  $('#scanLabel').textContent = foundList.length ? 'الكمبيوترات اللي لقاها' : 'مفيش كمبيوتر ظاهر دلوقتي';
  $('#pcList').innerHTML = all.length ? all.map((p, i) => `<button class="pc" data-i="${i}"><span class="pcic">${ic('laptop')}</span><span><b>${esc(p.name)}</b><small>${esc(p.ip)}${p.off ? ' · محفوظ' : pcs[p.id] && pcs[p.id].token ? ' · مربوط' : ''}</small></span><span class="go">${ic('chevron-left')}</span></button>`).join('')
    : `<div class="empty">اتأكد إن برنامج Aswany Remote شغال على الكمبيوتر، وإن الموبايل على نفس الواي فاي.</div>`;
  $$('#pcList .pc').forEach(b => tap(b, () => { const p = all[+b.dataset.i]; userLeft = false; connect({ ip: p.ip, port: p.port || PORT, id: p.id }); toast('بيتصل...'); }));
  const wl = NATIVE ? saved.filter(p => pcs[p.id].macs && pcs[p.id].macs.length) : [];
  $('#wolList').innerHTML = wl.map(p => `<button class="ghost" data-id="${esc(p.id)}">${ic('zap')} صحّي «${esc(p.name)}» (Wake on LAN)</button>`).join('') + `<button class="ghost" id="outHelp">${ic('info')} عايز تتحكم من برّه البيت؟</button>`;
  $$('#wolList [data-id]').forEach(b => tap(b, () => { nat('wol', { macs: pcs[b.dataset.id].macs }).then(() => { toast('اتبعتت إشارة التشغيل — هيدوّر تاني بعد شوية'); setTimeout(scan, 15000); setTimeout(scan, 35000); }).catch(() => toast('معرفش يبعت الإشارة')); }));
  tap($('#outHelp'), () => sheet(`<h2>التحكم من برّه البيت</h2><p>التطبيق بيتصل بالكمبيوتر مباشرة، فعشان يوصله من شبكة تانية محتاج «شبكة خاصة» بين الجهازين. أسهل طريقة مجانية:</p>
    <p>1. نزّل <b>Tailscale</b> على الكمبيوتر وعلى الموبايل وسجّل بنفس الحساب.<br>2. من Tailscale على الكمبيوتر انسخ عنوانه (بيبدأ بـ 100).<br>3. اكتب العنوان ده هنا في خانة الـ IP ودوس اتصل.</p>
    <p>الاتصال ساعتها بيبقى مشفّر. أول مرة هيطلب كود الربط عادي.</p><div class="acts"><button class="btn alt" id="ohC">تمام</button><button class="btn" id="ohO">موقع Tailscale</button></div>`, el => { tap($('#ohC', el), closeSheet); tap($('#ohO', el), () => openUrl('https://tailscale.com/download')); }));
}
tap($('#rescan'), scan);
const DL = {
  win: { name: 'ويندوز', url: PAGES + 'AswanyRemote-Setup.exe' },
  mac: { name: 'ماك', url: PAGES + 'AswanyRemote-mac.dmg', cmd: 'curl -fsSL ' + PAGES + 'install-mac.sh | sh' },
};
const openUrl = u => nat('openUrl', { url: u }).catch(() => window.open(u, '_blank'));
const copyText = t => nat('clipboardWrite', { text: t }).catch(() => navigator.clipboard.writeText(t)).then(() => toast('اتنسخ'), () => toast('معرفش ينسخ'));
$$('#getPc [data-os]').forEach(b => tap(b, () => {
  const d = DL[b.dataset.os];
  sheet(`<h2>برنامج ${d.name}</h2><p>البرنامج بيتثبت على الكمبيوتر مش على الموبايل. ابعت اللينك لنفسك (واتساب أو إيميل) وافتحه من الكمبيوتر.</p>
    <div class="row" style="flex-direction:column">
      <button class="btn block" id="dShare">${ic('send')}ابعت اللينك للكمبيوتر</button>
      <button class="btn alt block" id="dCopy">${ic('copy')}انسخ اللينك</button>
      ${d.cmd ? `<button class="btn alt block" id="dCmd">${ic('copy')}انسخ أمر التثبيت (Terminal)</button>` : ''}
      <button class="btn alt block" id="dOpen">${ic('link')}افتح صفحة التحميل</button>
    </div>
    <p class="note" style="color:var(--mut);font-size:12px;margin-top:10px;direction:ltr;text-align:left;word-break:break-all">${esc(d.url)}</p>`, el => {
    tap($('#dShare', el), () => nat('share', { text: 'Aswany Remote — ' + d.name + ': ' + d.url, title: 'ابعت لينك البرنامج' }).catch(() => navigator.share ? navigator.share({ text: d.url }) : copyText(d.url)));
    tap($('#dCopy', el), () => copyText(d.url));
    if (d.cmd) tap($('#dCmd', el), () => copyText(d.cmd));
    tap($('#dOpen', el), () => openUrl(PAGES));
  });
}));
$('#manual').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#ipIn').value.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d+))?$/.exec(v);
  if (!m) { toast('اكتب الـ IP زي ما هو ظاهر على الكمبيوتر'); return; }
  userLeft = false; connect({ ip: m[1], port: +(m[2] || PORT) }); toast('بيتصل...');
});
function showConnect() {
  $('#main').classList.add('hidden'); $('#connect').classList.remove('hidden'); closeKb();
  if (WEB) { $('#scanLabel').textContent = 'مش متصل'; $('#pcList').innerHTML = `<button class="btn block" id="webRe">اتصل تاني</button>`; tap($('#webRe'), webConnect); $('#manual').classList.add('hidden'); $('#rescan').classList.add('hidden'); }
  else { renderPcs(); scan(); }
}
function showMain() {
  $('#connect').classList.add('hidden'); $('#main').classList.remove('hidden');
  $('#pcName').textContent = st.hi.name;
  showTab(curTab || 'mouse');
}
function webConnect() {
  const m = /[#&]k=([0-9a-f]+)/.exec(location.hash); if (m) { st.qk = m[1]; history.replaceState(null, '', location.pathname); }
  connect({ ip: location.hostname, port: +(location.port || 80) });
}

/* ---------- tabs ---------- */
const TABS = [['mouse', 'ماوس', 'mouse-pointer-2'], ['deck', 'اختصارات', 'layout-grid'], ['media', 'ميديا', 'play'], ['screen', 'الشاشة', 'monitor'], ['more', 'المزيد', 'ellipsis']];
let curTab = '';
$('#nav').innerHTML = TABS.map(t => `<button data-t="${t[0]}">${ic(t[2])}<span>${t[1]}</span></button>`).join('');
$$('#nav button').forEach(b => tap(b, () => { showTab(b.dataset.t); haptic(8); }));
function showTab(t) {
  if (t !== 'mouse') closeKb();
  curTab = t;
  TABS.forEach(x => $('#tab-' + x[0]).classList.toggle('hidden', x[0] !== t));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  if (t === 'deck') renderDeck();
  if (t === 'media') renderMedia();
  if (t === 'more') renderMore();
  screenActive(t === 'screen');
  statsLoop();
}
function setApp(exe, title) {
  st.exe = exe || ''; st.title = title || '';
  $('#appChip').textContent = st.title || st.exe || '';
  if (curTab === 'deck' && S.deckAuto) renderDeck();
}
tap($('#pill'), () => showTab('more'));

/* ---------- touchpad ---------- */
(function initPad() {
  const pad = $('#pad');
  let last = null, total = 0, moved = false, t0 = 0, maxN = 0, mode = '', dragging = false, lockDrag = false, lastTap = 0, armDrag = false, lp = 0;
  let pinch0 = 0, pinchAcc = 0, sw = { x: 0, y: 0, alt: false, done: false }, lastT = 0, vy = 0, vx = 0, inert = 0;
  let mx = 0, my = 0, sx = 0, sy = 0, raf = 0;
  window.__padTouch = false;
  const cent = ts => { let x = 0, y = 0; for (const t of ts) { x += t.clientX; y += t.clientY; } return { x: x / ts.length, y: y / ts.length }; };
  const dist = ts => ts.length < 2 ? 0 : Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
  function flush() {
    raf = 0;
    if (mx || my) { send({ t: 'm', x: +mx.toFixed(2), y: +my.toFixed(2) }); mx = my = 0; }
    if (sx || sy) { send({ t: 's', x: +sx.toFixed(1), y: +sy.toFixed(1) }); sx = sy = 0; }
  }
  const queue = () => { if (!raf) raf = requestAnimationFrame(flush); };
  function scrollBy(dx, dy) { const k = 3 * S.scroll * (S.natural ? 1 : -1); sx += -dx * k; sy += dy * k; queue(); }
  window.__scrollBy = scrollBy;
  function ripple(x, y) { const r = pad.getBoundingClientRect(), d = document.createElement('div'); d.className = 'ripple'; d.style.left = (x - r.left) + 'px'; d.style.top = (y - r.top) + 'px'; pad.appendChild(d); setTimeout(() => d.remove(), 360); }
  function setDrag(on) { pad.classList.toggle('drag', on); }

  pad.addEventListener('touchstart', e => {
    e.preventDefault(); cancelAnimationFrame(inert); inert = 0;
    const ts = e.targetTouches, now = performance.now();
    if (ts.length === 1) {
      t0 = now; moved = false; total = 0; maxN = 1; mode = ''; pinchAcc = 0; sw = { x: 0, y: 0, alt: false, done: false };
      armDrag = now - lastTap < 280;
      clearTimeout(lp);
      lp = setTimeout(() => { if (!moved && maxN === 1 && !dragging && !lockDrag) { lockDrag = true; send({ t: 'b', b: 0, d: 1 }); setDrag(true); haptic(35); toast('سحب مقفول — المس مرة عشان تفلت'); } }, 520);
      $('#padHint').classList.add('gone');
    } else clearTimeout(lp);
    maxN = Math.max(maxN, ts.length);
    last = cent(ts); pinch0 = dist(ts); lastT = now; window.__padTouch = true;
  }, { passive: false });

  pad.addEventListener('touchmove', e => {
    e.preventDefault();
    const ts = e.targetTouches; if (!ts.length || !last) return;
    const c = cent(ts), now = performance.now(), dt = Math.max(now - lastT, 4);
    const dx = c.x - last.x, dy = c.y - last.y; last = c; lastT = now;
    total += Math.hypot(dx, dy);
    if (!moved && (total > 7 || (ts.length === 2 && Math.abs(dist(ts) - pinch0) > 14))) {
      moved = true; clearTimeout(lp);
      if (armDrag && ts.length === 1 && !lockDrag) { dragging = true; send({ t: 'b', b: 0, d: 1 }); setDrag(true); }
    }
    if (!moved) return;
    if (ts.length === 1) {
      if (S.air) return; // in air-mouse mode the phone's motion moves the pointer
      const sp = Math.hypot(dx, dy) / dt;
      const g = S.speed * (S.accel ? 1 + Math.min(sp, 3) * 0.9 : 1.4);
      mx += dx * g; my += dy * g; queue();
    } else if (ts.length === 2) {
      const d = dist(ts), dd = d - pinch0;
      if (!mode) { if (Math.abs(dd) > 34 && Math.abs(dd) > total * 0.9) mode = 'pinch'; else if (total > 12) mode = 'scroll'; }
      if (mode === 'pinch') {
        pinchAcc += dd; pinch0 = d;
        while (Math.abs(pinchAcc) >= 30) { const s = Math.sign(pinchAcc); send({ t: 'z', d: s }); pinchAcc -= s * 30; }
      } else if (mode === 'scroll') {
        scrollBy(dx, dy); pinch0 = d;
        vx = vx * 0.6 + (dx / dt) * 0.4; vy = vy * 0.6 + (dy / dt) * 0.4;
      }
    } else if (ts.length >= 3) {
      sw.x += dx; sw.y += dy;
      if (!sw.alt && !sw.done && Math.abs(sw.x) > 45 && Math.abs(sw.x) > Math.abs(sw.y) * 1.3) { sw.alt = isMac() ? 'cmd' : 'alt'; send({ t: 'kd', k: [sw.alt] }); keys(sw.x > 0 ? ['tab'] : ['shift', 'tab']); sw.x = 0; haptic(); }
      else if (sw.alt && Math.abs(sw.x) > 70) { keys(sw.x > 0 ? ['tab'] : ['shift', 'tab']); sw.x = 0; haptic(); }
      else if (!sw.alt && !sw.done && Math.abs(sw.y) > 60 && Math.abs(sw.y) > Math.abs(sw.x) * 1.3) { sw.done = true; keys(sw.y < 0 ? ['win', 'tab'] : ['win', 'd']); haptic(); }
    }
  }, { passive: false });

  function end(e) {
    e.preventDefault();
    const ts = e.targetTouches, now = performance.now();
    if (ts.length) { last = cent(ts); pinch0 = dist(ts); lastT = now; return; }
    clearTimeout(lp); window.__padTouch = false; last = null;
    if (sw.alt) send({ t: 'ku', k: [sw.alt] });
    if (dragging) { dragging = false; send({ t: 'b', b: 0, d: 0 }); setDrag(false); }
    else if (!moved && now - t0 < 320) {
      const t = e.changedTouches[0];
      if (lockDrag) { lockDrag = false; send({ t: 'b', b: 0, d: 0 }); setDrag(false); }
      else if (maxN === 1) { send({ t: 'c', b: 0, n: 1 }); lastTap = now; ripple(t.clientX, t.clientY); }
      else if (maxN === 2) { send({ t: 'c', b: 1, n: 1 }); ripple(t.clientX, t.clientY); }
      else { send({ t: 'c', b: 2, n: 1 }); }
      haptic(10);
    } else if (mode === 'scroll' && (Math.abs(vy) > 0.25 || Math.abs(vx) > 0.25)) {
      let ivx = vx * 16, ivy = vy * 16;
      const step = () => { ivx *= 0.94; ivy *= 0.94; if (Math.abs(ivx) < 0.4 && Math.abs(ivy) < 0.4) return; scrollBy(ivx, ivy); inert = requestAnimationFrame(step); };
      inert = requestAnimationFrame(step);
    }
    vx = vy = 0; mode = '';
  }
  pad.addEventListener('touchend', end, { passive: false });
  pad.addEventListener('touchcancel', end, { passive: false });

  // Right-edge strip: one finger scroll.
  const strip = $('#strip'); let sy0 = null;
  strip.addEventListener('touchstart', e => { e.preventDefault(); sy0 = e.targetTouches[0].clientY; }, { passive: false });
  strip.addEventListener('touchmove', e => { e.preventDefault(); const y = e.targetTouches[0].clientY; scrollBy(0, (y - sy0) * 1.4); sy0 = y; }, { passive: false });

  // Mouse buttons: hold them like real buttons (drag with the other hand on the pad).
  $$('#mbtns button').forEach(b => {
    const n = +b.dataset.b;
    b.addEventListener('touchstart', e => { e.preventDefault(); b.classList.add('down'); send({ t: 'b', b: n, d: 1 }); haptic(10); }, { passive: false });
    const up = e => { e.preventDefault(); b.classList.remove('down'); send({ t: 'b', b: n, d: 0 }); };
    b.addEventListener('touchend', up, { passive: false }); b.addEventListener('touchcancel', up, { passive: false });
  });
  $('#mbtns .mid').innerHTML = ic('mouse');

  // Air mouse: wave the phone, hold a finger on the pad to move.
  window.addEventListener('devicemotion', e => {
    if (!S.air || !st.on || curTab !== 'mouse' || !window.__padTouch || !e.rotationRate) return;
    const dt = (e.interval || 16) / 1000, k = 26 * S.speed;
    const ax = e.rotationRate.alpha || 0, bx = e.rotationRate.beta || 0;
    if (Math.abs(ax) < 1.2 && Math.abs(bx) < 1.2) return;
    mx += -ax * dt * k; my += -bx * dt * k; queue();
  });
})();
function renderTools() {
  $('#mbtns').classList.toggle('hidden', !S.buttons);
  $('#mtools').innerHTML = `<button class="tool" id="tKb">${ic('keyboard')}كيبورد</button><button class="tool ${S.air ? 'on' : ''}" id="tAir">${ic('wand-sparkles')}ماوس هوائي</button><button class="tool" id="tPaste">${ic('clipboard-paste')}لصق</button>`;
  tap($('#tKb'), openKb);
  tap($('#tAir'), () => { S.air = !S.air; saveS(); $('#pad').classList.toggle('air', S.air); renderTools(); toast(S.air ? 'حط صباعك على اللوحة وحرّك الموبايل في الهوا' : 'الماوس الهوائي اتقفل'); });
  tap($('#tPaste'), pasteFromPhone);
  $('#pad').classList.toggle('air', !!S.air);
}
async function pasteFromPhone() {
  let t = '';
  try { t = (await nat('clipboardRead')).text || ''; } catch (e) { try { t = await navigator.clipboard.readText(); } catch (e2) {} }
  if (!t) { toast('مفيش نص منسوخ على الموبايل'); return; }
  send({ t: 'clip', op: 'set', s: t, paste: true });
}

/* ---------- keyboard ---------- */
const kb = $('#kb'), SENT = '​​​​';
let kbPrev = SENT, mods = {}, kbOpen = false, typed = '', fRow = false;
const AR = 'ضصثقفغعهخحجدشسيبلاتنمكطئءؤرىةوزظذ', EN = "qwertyuiop[]asdfghjkl;'zxcvnm,./`";
function charKey(ch) {
  const i = AR.indexOf(ch); if (i >= 0) ch = EN[i];
  ch = ch.toLowerCase();
  if (/^[a-z0-9]$/.test(ch) || "[];',./\\-=`".includes(ch)) return ch;
  if (ch === ' ') return 'space';
  return null;
}
function resetKb() { kb.value = SENT; kbPrev = SENT; try { kb.setSelectionRange(SENT.length, SENT.length); } catch (e) {} }
function activeMods() { return ['ctrl', 'alt', 'shift', 'win'].filter(m => mods[m]); }
function clearMods() { mods = {}; drawKbar(); }
kb.addEventListener('input', e => {
  const v = kb.value; let p = 0; const max = Math.min(v.length, kbPrev.length);
  while (p < max && v[p] === kbPrev[p]) p++;
  const removed = [...kbPrev.slice(p)].length, added = v.slice(p).replace(/​/g, '');
  kbPrev = v;
  const am = activeMods();
  if (am.length && added.length === 1 && charKey(added)) { keys(am.concat(charKey(added))); clearMods(); showTyped(am.join('+') + '+' + added, true); resetKb(); return; }
  if (removed) { keys(['backspace'], removed); typed = [...typed].slice(0, -removed).join(''); }
  if (added) { send({ t: 'tx', s: added }); typed = (typed + added).slice(-60); if (am.length) clearMods(); }
  showTyped(typed);
  if (!e.isComposing && (v.length > 80 || v.length < 2)) resetKb();
});
kb.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); keys(activeMods().concat('enter')); typed = ''; showTyped(''); resetKb(); } });
kb.addEventListener('blur', () => { if (kbOpen) setTimeout(() => { if (kbOpen && document.activeElement !== kb) closeKb(); }, 250); });
function showTyped(t, combo) { const el = $('#kbar .typed'); if (el) el.innerHTML = t ? (combo ? 'اختصار: ' : 'بتكتب: ') + `<b>${esc(t)}</b>` : 'اكتب بكيبورد الموبايل (عربي، إنجليزي، أو بالصوت)'; }
function drawKbar() {
  const K = (label, k, cls) => `<button data-k="${esc(k)}" class="${cls || ''}">${label}</button>`;
  const ML = isMac() ? { ctrl: '⌘ Cmd', alt: '⌥ Opt', shift: '⇧ Shift', win: '⌃ Ctrl' } : { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win' };
  const M = m => `<button data-m="${m}" class="${mods[m] ? 'on' : ''}">${ML[m]}</button>`;
  $('#kbar').innerHTML = `<div class="typed"></div>
    <div class="krow">${K('Esc', 'esc')}${K('Tab', 'tab')}${M('ctrl')}${M('alt')}${M('shift')}${M('win')}${K(ic('arrow-left'), 'left')}${K(ic('arrow-up'), 'up')}${K(ic('arrow-down'), 'down')}${K(ic('arrow-right'), 'right')}${K('Del', 'del')}${K('Home', 'home')}${K('End', 'end')}${K('PgUp', 'pgup')}${K('PgDn', 'pgdn')}<button data-f="1" class="${fRow ? 'on' : ''}">F1-12</button><button data-x="1" class="x">${ic('chevron-down')}</button></div>
    ${fRow ? `<div class="krow">${Array.from({ length: 12 }, (_, i) => K('F' + (i + 1), 'f' + (i + 1))).join('')}</div>` : ''}`;
  showTyped(typed);
  $$('#kbar button').forEach(b => {
    // Keep the phone keyboard open: never let these buttons steal focus.
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
    b.addEventListener('touchend', e => {
      e.preventDefault(); haptic(8);
      if (b.dataset.m) { mods[b.dataset.m] = !mods[b.dataset.m]; drawKbar(); }
      else if (b.dataset.f) { fRow = !fRow; drawKbar(); }
      else if (b.dataset.x) closeKb();
      else { keys(activeMods().concat(b.dataset.k)); if (activeMods().length) clearMods(); }
    }, { passive: false });
  });
  placeKbar();
}
function placeKbar() {
  const vv = window.visualViewport; if (!vv) return;
  $('#kbar').style.bottom = Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + 'px';
  $('#main').style.paddingBottom = kbOpen ? (window.innerHeight - vv.height - vv.offsetTop + $('#kbar').offsetHeight) + 'px' : '';
}
if (window.visualViewport) { visualViewport.addEventListener('resize', placeKbar); visualViewport.addEventListener('scroll', placeKbar); }
function openKb() { kbOpen = true; typed = ''; $('#kbar').classList.remove('hidden'); $('#nav').classList.add('hidden'); drawKbar(); kb.style.pointerEvents = 'auto'; resetKb(); kb.focus(); setTimeout(placeKbar, 350); }
function closeKb() { if (!kbOpen) return; kbOpen = false; kb.blur(); kb.style.pointerEvents = 'none'; $('#kbar').classList.add('hidden'); $('#nav').classList.remove('hidden'); mods = {}; $('#main').style.paddingBottom = ''; }

/* ---------- smart deck ---------- */
const deckById = id => DECKS.find(d => d.id === id) || DECKS[0];
function matchDeck(exe, title) { exe = (exe || '').toLowerCase(); title = (title || '').toLowerCase(); return (DECKS.find(d => (d.title || []).some(m => title.includes(m))) || DECKS.find(d => d.match.some(m => exe.includes(m))) || DECKS[0]).id; }
const comboLabel = (k, m) => mapKeys(k || [], m).map(x => ({ ctrl: isMac() ? '⌃' : 'Ctrl', cmd: '⌘', alt: isMac() ? '⌥' : 'Alt', shift: '⇧', win: 'Win', space: 'Space', enter: '↵', left: '←', right: '→', up: '↑', down: '↓' }[x] || x)).join(' ');
let jogMode = 0;
function renderDeck() {
  const id = S.deckAuto ? matchDeck(st.exe, st.title) : S.deck, d = deckById(id), cus = custom[id] || [];
  jogMode = Math.min(S.jog[id] || 0, d.jog.length - 1);
  const el = $('#tab-deck');
  el.innerHTML = `<div class="chips"><button class="chip ${S.deckAuto ? 'on' : ''}" data-d="auto">${ic('wand-sparkles')}تلقائي</button>${DECKS.map(x => `<button class="chip ${!S.deckAuto && x.id === id ? 'on' : ''}" data-d="${x.id}"><i style="background:${x.color}"></i>${esc(x.name)}</button>`).join('')}</div>
    <div class="deckhead"><span class="badge" style="background:${d.color}">${esc(d.short)}</span><span><b>${esc(d.name)}</b><small>${S.deckAuto ? 'بيتغير لوحده حسب البرنامج المفتوح على الكمبيوتر' : 'ثابت — اختار «تلقائي» عشان يتغير لوحده'}</small></span></div>
    <div class="grid">${d.btns.map((b, i) => `<button class="key" data-i="${i}">${esc(b.n)}<small>${esc(comboLabel(b.k, b.m))}</small></button>`).join('')}${cus.map((b, i) => `<button class="key custom" data-c="${i}">${esc(b.n)}<small>${esc(b.steps ? 'ماكرو · ' + b.steps.length : b.k ? comboLabel(b.k) : b.tx ? 'نص' : 'لينك')}</small></button>`).join('')}<button class="key add" id="addBtn">${ic('plus')}زرار جديد</button></div>
    <div class="jogbox"><div id="jog"><i></i><div id="jogKnob"></div></div><div class="jogmodes">${d.jog.map((j, i) => `<button class="chip ${i === jogMode ? 'on' : ''}" data-j="${i}">${esc(j.n)}</button>`).join('')}</div></div>`;
  $$('.chips .chip', el).forEach(c => tap(c, () => { if (c.dataset.d === 'auto') S.deckAuto = true; else { S.deckAuto = false; S.deck = c.dataset.d; } saveS(); renderDeck(); }));
  $$('.key[data-i]', el).forEach(b => tap(b, () => { const x = d.btns[+b.dataset.i]; keys(x.k, 0, x.m); flash(b); }));
  $$('.key[data-c]', el).forEach(b => {
    let lpT, held = false;
    b.addEventListener('touchstart', () => { held = false; lpT = setTimeout(() => { held = true; haptic(30); delCustom(id, +b.dataset.c); }, 600); }, { passive: true });
    b.addEventListener('touchend', () => clearTimeout(lpT)); b.addEventListener('touchmove', () => clearTimeout(lpT), { passive: true });
    tap(b, () => { if (held) return; runBtn(cus[+b.dataset.c]); flash(b); });
  });
  tap($('#addBtn'), () => addCustom(id));
  $$('.jogmodes .chip', el).forEach(c => tap(c, () => { S.jog[id] = +c.dataset.j; saveS(); renderDeck(); }));
  initJog(d);
}
function flash(b) { haptic(10); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 130); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function runBtn(b) {
  if (b.steps) { for (const x of b.steps) { if (x.w) await sleep(x.w); else { runBtn(x); await sleep(x.url ? 1500 : 350); } } return; }
  if (b.k) keys(b.k); else if (b.tx) send({ t: 'tx', s: b.tx }); else if (b.url) send({ t: 'open', url: b.url });
}
const stepLabel = x => x.k ? comboLabel(x.k) : x.tx ? '“' + x.tx.slice(0, 14) + '”' : x.url ? x.url.replace(/^https?:\/\//, '').slice(0, 18) : 'استنى ' + (x.w / 1000) + 'ث';
function initJog(d) {
  const jog = $('#jog'), dotEl = $('#jog i'); let a0 = null, acc = 0, rot = 0;
  const ang = t => { const r = jog.getBoundingClientRect(); return Math.atan2(t.clientY - (r.top + r.height / 2), t.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
  jog.addEventListener('touchstart', e => { e.preventDefault(); a0 = ang(e.targetTouches[0]); acc = 0; }, { passive: false });
  jog.addEventListener('touchmove', e => {
    e.preventDefault(); if (a0 === null) return;
    const a = ang(e.targetTouches[0]); let da = a - a0; if (da > 180) da -= 360; if (da < -180) da += 360; a0 = a;
    acc += da; rot += da; dotEl.style.transform = `rotate(${rot}deg)`; dotEl.style.transformOrigin = '6px 55px';
    const m = d.jog[jogMode], stepDeg = m.s ? 9 : 14;
    while (Math.abs(acc) >= stepDeg) {
      const cw = acc > 0; acc -= (cw ? 1 : -1) * stepDeg;
      if (m.s) send({ t: 's', x: 0, y: cw ? -m.s / 2 : m.s / 2 }); else keys(cw ? m.cw : m.ccw);
      haptic(6);
    }
  }, { passive: false });
  jog.addEventListener('touchend', () => { a0 = null; });
}
const KEYLIST = ['a','b','c','d','e','f','g','h','i','j','k','l','m','n','o','p','q','r','s','t','u','v','w','x','y','z','0','1','2','3','4','5','6','7','8','9','enter','space','tab','esc','del','backspace','left','right','up','down','home','end','pgup','pgdn','[',']',';',"'",',','.','/','\\','-','=','`','f1','f2','f3','f4','f5','f6','f7','f8','f9','f10','f11','f12','num0','num1','num2','num3','num4','num5','num6','num7','num8','num9','prtsc','play','next','prev','mute','volup','voldown'];
function addCustom(id) {
  let type = 'k'; const m = {}, steps = [];
  sheet(`<h2>زرار جديد</h2><p>هيتضاف لديك «${esc(deckById(id).name)}». دوسة طويلة على الزرار بعد كده تمسحه.</p>
    <div class="f"><label>اسم الزرار</label><input id="cN" maxlength="18" placeholder="مثلاً: Render"></div>
    <div class="seg" id="cT"><button data-v="k" class="on">اختصار كيبورد</button><button data-v="tx">نص جاهز</button><button data-v="url">لينك</button><button data-v="mc">ماكرو</button></div>
    <div id="cBody" style="margin-top:12px"></div>
    <div class="acts"><button class="btn alt" id="cNo">إلغاء</button><button class="btn" id="cOk">إضافة</button></div>`, el => {
    const body = $('#cBody', el);
    const draw = () => {
      if (type === 'mc') {
        body.innerHTML = `<p>زرار واحد ينفّذ كذا خطوة ورا بعض. ضيف الخطوات بالترتيب (دوس على خطوة عشان تمسحها):</p><div id="mSteps">${steps.map((x, i) => `<button class="step" data-s="${i}">${i + 1}. ${esc(stepLabel(x))}</button>`).join('') || '<span class="empty">لسه مفيش خطوات</span>'}</div>
          <div class="chips" style="margin:8px 0">${['ctrl', 'alt', 'shift', 'win'].map(x => `<button class="chip ${m[x] ? 'on' : ''}" data-m="${x}">${x}</button>`).join('')}<select id="cK">${KEYLIST.map(k => `<option>${esc(k)}</option>`).join('')}</select><button class="chip on" id="mK">＋ اختصار</button></div>
          <div class="row"><input id="mV" placeholder="نص أو لينك" style="flex:1"><button class="chip" id="mT">＋ نص</button><button class="chip" id="mU">＋ لينك</button></div>
          <div class="chips" style="margin-top:8px"><button class="chip" id="mW">＋ استنى ثانية</button></div>`;
        const keep = () => { const sel = $('#cK').value, v = $('#mV').value; draw(); $('#cK').value = sel; $('#mV').value = v; };
        $$('[data-m]', body).forEach(c => tap(c, () => { m[c.dataset.m] = !m[c.dataset.m]; keep(); }));
        $$('[data-s]', body).forEach(c => tap(c, () => { steps.splice(+c.dataset.s, 1); keep(); }));
        tap($('#mK'), () => { steps.push({ k: ['ctrl', 'alt', 'shift', 'win'].filter(x => m[x]).concat($('#cK').value) }); keep(); });
        tap($('#mT'), () => { const v = $('#mV').value; if (!v) return; steps.push({ tx: v }); $('#mV').value = ''; keep(); });
        tap($('#mU'), () => { const v = $('#mV').value.trim(); if (!v) return; steps.push({ url: /^https?:\/\//i.test(v) ? v : 'https://' + v }); $('#mV').value = ''; keep(); });
        tap($('#mW'), () => { steps.push({ w: 1000 }); keep(); });
        return;
      }
      body.innerHTML = type === 'k' ? `<div class="chips" style="margin-bottom:10px">${['ctrl', 'alt', 'shift', 'win'].map(x => `<button class="chip ${m[x] ? 'on' : ''}" data-m="${x}">${x}</button>`).join('')}</div><div class="f"><label>المفتاح</label><select id="cK">${KEYLIST.map(k => `<option>${esc(k)}</option>`).join('')}</select></div>`
        : type === 'tx' ? `<div class="f"><label>النص اللي هيتكتب على الكمبيوتر</label><textarea class="ta" id="cV" placeholder="إيميلك، توقيع، رد جاهز..."></textarea></div>`
        : `<div class="f"><label>اللينك اللي هيتفتح على الكمبيوتر</label><input id="cV" dir="ltr" inputmode="url" placeholder="https://"></div>`;
      $$('[data-m]', body).forEach(c => tap(c, () => { m[c.dataset.m] = !m[c.dataset.m]; const sel = $('#cK').value; draw(); $('#cK').value = sel; }));
    };
    draw();
    $$('#cT button', el).forEach(b => tap(b, () => { type = b.dataset.v; $$('#cT button', el).forEach(x => x.classList.toggle('on', x === b)); draw(); }));
    tap($('#cNo', el), closeSheet);
    tap($('#cOk', el), () => {
      const n = $('#cN', el).value.trim(); if (!n) { toast('اكتب اسم للزرار'); return; }
      const b = { n };
      if (type === 'mc') { if (!steps.length) { toast('ضيف خطوة واحدة على الأقل'); return; } b.steps = steps; }
      else if (type === 'k') b.k = ['ctrl', 'alt', 'shift', 'win'].filter(x => m[x]).concat($('#cK').value);
      else { const v = $('#cV').value.trim(); if (!v) { toast('الخانة فاضية'); return; } if (type === 'url') b.url = /^https?:\/\//i.test(v) ? v : 'https://' + v; else b.tx = v; }
      (custom[id] = custom[id] || []).push(b); save('custom', custom); closeSheet(); renderDeck();
    });
  });
}
function delCustom(id, i) {
  const b = custom[id][i];
  sheet(`<h2>تمسح «${esc(b.n)}»؟</h2><div class="acts"><button class="btn alt" id="dNo">لأ</button><button class="btn" id="dOk">امسح</button></div>`, el => {
    tap($('#dNo', el), closeSheet); tap($('#dOk', el), () => { custom[id].splice(i, 1); save('custom', custom); closeSheet(); renderDeck(); });
  });
}

/* ---------- media + presentation ---------- */
let mediaSeg = 'media', tm = { run: false, left: 0, total: 0, iv: 0, mins: 10 };
function holdRepeat(el, fn) {
  let iv, to; const stop = () => { clearTimeout(to); clearInterval(iv); };
  el.addEventListener('touchstart', e => { e.preventDefault(); fn(); haptic(8); to = setTimeout(() => { iv = setInterval(() => { fn(); }, 90); }, 380); }, { passive: false });
  el.addEventListener('touchend', stop); el.addEventListener('touchcancel', stop);
  el.addEventListener('click', e => { if (e.detail !== 0 && !('ontouchstart' in window)) fn(); });
}
function renderMedia() {
  const el = $('#tab-media');
  el.innerHTML = `<div class="seg"><button data-v="media" class="${mediaSeg === 'media' ? 'on' : ''}">ميديا</button><button data-v="show" class="${mediaSeg === 'show' ? 'on' : ''}">عرض تقديمي</button></div><div class="mediac" id="mc"></div>`;
  $$('.seg button', el).forEach(b => tap(b, () => { mediaSeg = b.dataset.v; renderMedia(); }));
  const mc = $('#mc');
  if (mediaSeg === 'media') {
    mc.innerHTML = `<div class="transport"><button class="round" data-k="prev">${ic('skip-back')}</button><button class="round big" data-k="play">${ic('play')}</button><button class="round" data-k="next">${ic('skip-forward')}</button></div>
      <div class="row"><button class="key" id="vDn">${ic('volume-1')}وطّي</button><button class="key" data-k="mute">${ic('volume-x')}كتم</button><button class="key" id="vUp">${ic('volume-2')}علّي</button></div>
      <div class="card"><h3>${ic('play')}فيديو / يوتيوب</h3>
        <div class="row"><button class="key" data-k="left">${ic('rewind')}-5 ث</button><button class="key" data-k="space">${ic('pause')}مسافة</button><button class="key" data-k="right">${ic('fast-forward')}+5 ث</button></div>
        <div class="row" style="margin-top:8px"><button class="key" data-k="f">${ic('maximize')}ملء الشاشة</button><button class="key" data-k="c">${ic('captions')}ترجمة</button><button class="key" data-k="esc">${ic('x')}خروج</button></div>
        <p class="note">زراير الصوت في الموبايل بتعلّي وتوطّي صوت الكمبيوتر طول ما التطبيق مفتوح.</p></div>`;
    $$('[data-k]', mc).forEach(b => tap(b, () => { keys([b.dataset.k]); flash(b); }));
    holdRepeat($('#vUp'), () => keys(['volup'])); holdRepeat($('#vDn'), () => keys(['voldown']));
  } else {
    mc.innerHTML = `<div class="row" style="flex:1;min-height:150px"><button class="slide prev" data-k="left">${ic('chevron-right')}السابق</button><button class="slide next" data-k="right">التالي${ic('chevron-left')}</button></div>
      <div class="row"><button class="key" data-k="f5">ابدأ العرض</button><button class="key" data-k="shift f5">من هنا</button><button class="key" data-k="b">شاشة سودا</button><button class="key" data-k="esc">إنهاء</button></div>
      <div class="card"><h3>${ic('timer')}تايمر العرض</h3><div class="timer" id="tmV">00:00</div>
        <div class="chips" style="justify-content:center;margin:8px 0">${[5, 10, 15, 20, 30, 45].map(n => `<button class="chip ${tm.mins === n ? 'on' : ''}" data-min="${n}">${n} د</button>`).join('')}</div>
        <div class="row"><button class="btn block" id="tmGo">${tm.run ? 'إيقاف مؤقت' : 'ابدأ'}</button><button class="btn alt" id="tmRe">تصفير</button></div>
        <p class="note">الموبايل هيهتز قبل النهاية بدقيقة وعند انتهاء الوقت. زراير الصوت هنا بتقلّب السلايدات.</p></div>`;
    $$('[data-k]', mc).forEach(b => tap(b, () => { keys(b.dataset.k.split(' ')); flash(b); }));
    $$('[data-min]', mc).forEach(b => tap(b, () => { tm.mins = +b.dataset.min; tm.run = false; clearInterval(tm.iv); tm.left = tm.mins * 60; renderMedia(); }));
    if (!tm.left && !tm.run) tm.left = tm.mins * 60;
    tap($('#tmGo'), () => { tm.run = !tm.run; clearInterval(tm.iv); if (tm.run) { tm.end = Date.now() + tm.left * 1000; tm.iv = setInterval(tick, 500); } renderMedia(); });
    tap($('#tmRe'), () => { tm.run = false; clearInterval(tm.iv); tm.left = tm.mins * 60; tm.w1 = tm.w0 = false; renderMedia(); });
    drawTimer();
  }
}
function tick() {
  tm.left = Math.round((tm.end - Date.now()) / 1000);
  if (tm.left <= 60 && tm.left > 0 && !tm.w1) { tm.w1 = true; nat('vibrate', { ms: 400 }).catch(() => navigator.vibrate && navigator.vibrate(400)); }
  if (tm.left <= 0 && !tm.w0) { tm.w0 = true; nat('vibrate', { ms: 1200 }).catch(() => navigator.vibrate && navigator.vibrate([400, 200, 400])); }
  drawTimer();
}
function drawTimer() {
  const el = $('#tmV'); if (!el) return; const s = Math.abs(tm.left), neg = tm.left < 0;
  el.textContent = (neg ? '-' : '') + String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  el.className = 'timer' + (tm.left <= 0 ? ' over' : tm.left <= 60 ? ' warn' : '');
}
window.addEventListener('aswanyVolKey', e => {
  if (!st.on) return; const up = e.dir > 0;
  if (curTab === 'media' && mediaSeg === 'show') keys([up ? 'right' : 'left']); else keys([up ? 'volup' : 'voldown']);
});

/* ---------- screen view ---------- */
let shotMeta = null, shotBusy = false, shotOn = false, shotURL = '', vw = { s: 1, x: 0, y: 0, fit: 1, iw: 0, ih: 0 }, shotT;
function screenActive(on) {
  shotOn = on && st.on; clearTimeout(shotT);
  if (!on) return;
  const el = $('#tab-screen');
  if (!$('#view')) {
    el.innerHTML = `<div id="view"><img id="viewImg" alt=""><div id="viewCur" class="hidden"></div><div class="viewmsg" id="viewMsg">بيجيب شاشة الكمبيوتر...</div></div>
      <div id="mtools"><button class="tool" id="vKb">${ic('keyboard')}كيبورد</button><button class="tool" id="vQ">${ic('scan-line')}<span></span></button><button class="tool" id="vFit">${ic('maximize')}الحجم كله</button></div>
      <p class="note" style="color:var(--mut);font-size:12px;text-align:center;flex:none">لمسة = كليك · لمستين = دبل كليك · ضغطة طويلة = كليك يمين · صباعين = تكبير وتحريك</p>`;
    tap($('#vKb'), () => { showTab('mouse'); openKb(); });
    tap($('#vQ'), () => { S.shotQ = (S.shotQ + 1) % 3; saveS(); drawQ(); });
    tap($('#vFit'), () => { vw.s = vw.fit; center(); applyView(); });
    initView();
  }
  drawQ(); requestShot();
}
function drawQ() { const s = $('#vQ span'); if (s) s.textContent = ['جودة خفيفة', 'جودة متوسطة', 'جودة عالية'][S.shotQ]; }
function requestShot() {
  if (!shotOn || shotBusy || document.hidden) return;
  shotBusy = true; const q = [[640, 45], [1100, 60], [1700, 75]][S.shotQ];
  send({ t: 'shot', w: q[0], q: q[1] });
  clearTimeout(shotT); shotT = setTimeout(() => { shotBusy = false; requestShot(); }, 4000); // watchdog
}
function shotErr(e) { shotBusy = false; const m = $('#viewMsg'); if (m) { m.classList.remove('hidden'); m.textContent = 'مش قادر يجيب الشاشة: ' + e; } clearTimeout(shotT); shotT = setTimeout(requestShot, 2000); }
function onFrame(blob) {
  const img = $('#viewImg'); shotBusy = false; clearTimeout(shotT);
  if (!img || !shotMeta) return;
  const url = URL.createObjectURL(blob), meta = shotMeta;
  img.onload = () => {
    if (shotURL) URL.revokeObjectURL(shotURL); shotURL = url;
    $('#viewMsg').classList.add('hidden');
    if (vw.iw !== meta.w || vw.ih !== meta.h) { vw.iw = meta.w; vw.ih = meta.h; fitView(); }
    const c = $('#viewCur'); c.classList.remove('hidden');
    c.style.left = (vw.x + meta.cx / meta.sw * vw.iw * vw.s) + 'px'; c.style.top = (vw.y + meta.cy / meta.sh * vw.ih * vw.s) + 'px';
    shotT = setTimeout(requestShot, 70);
  };
  img.src = url;
}
function fitView() { const v = $('#view'); vw.fit = Math.min(v.clientWidth / vw.iw, v.clientHeight / vw.ih); vw.s = vw.fit; center(); applyView(); }
function center() { const v = $('#view'); vw.x = (v.clientWidth - vw.iw * vw.s) / 2; vw.y = (v.clientHeight - vw.ih * vw.s) / 2; }
function applyView() { const i = $('#viewImg'); i.style.width = vw.iw + 'px'; i.style.height = vw.ih + 'px'; i.style.transform = `translate(${vw.x}px,${vw.y}px) scale(${vw.s})`; }
function initView() {
  const v = $('#view'); let t0 = 0, p0 = null, moved = false, n = 0, lastTap = 0, lp, d0 = 0, c0 = null, longDone = false;
  const pos = t => { const r = v.getBoundingClientRect(); return { x: t.clientX - r.left, y: t.clientY - r.top }; };
  const norm = p => ({ x: (p.x - vw.x) / (vw.iw * vw.s), y: (p.y - vw.y) / (vw.ih * vw.s) });
  const inside = q => q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1;
  v.addEventListener('touchstart', e => {
    e.preventDefault(); const ts = e.targetTouches; n = Math.max(ts.length, ts.length === 1 ? 1 : n);
    if (ts.length === 1) { t0 = performance.now(); p0 = pos(ts[0]); moved = false; n = 1; longDone = false;
      clearTimeout(lp); lp = setTimeout(() => { if (!moved && n === 1) { const q = norm(p0); if (inside(q)) { send({ t: 'abs', x: q.x, y: q.y, c: 2 }); haptic(30); longDone = true; } } }, 550);
    } else if (ts.length === 2) { clearTimeout(lp); const a = pos(ts[0]), b = pos(ts[1]); d0 = Math.hypot(a.x - b.x, a.y - b.y); c0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  }, { passive: false });
  v.addEventListener('touchmove', e => {
    e.preventDefault(); const ts = e.targetTouches;
    if (ts.length === 1 && n === 1) { const p = pos(ts[0]); if (Math.hypot(p.x - p0.x, p.y - p0.y) > 9) { moved = true; clearTimeout(lp); } if (moved) { const q = norm(p); if (inside(q)) send({ t: 'abs', x: +q.x.toFixed(4), y: +q.y.toFixed(4), c: 0 }); } }
    else if (ts.length === 2 && vw.iw) {
      const a = pos(ts[0]), b = pos(ts[1]), d = Math.hypot(a.x - b.x, a.y - b.y), c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const ns = Math.max(vw.fit, Math.min(vw.fit * 6, vw.s * d / (d0 || d))), k = ns / vw.s;
      vw.x = c.x - (c0.x - vw.x) * k; vw.y = c.y - (c0.y - vw.y) * k; vw.s = ns; d0 = d; c0 = c;
      const W = v.clientWidth, H = v.clientHeight, iw = vw.iw * ns, ih = vw.ih * ns;
      vw.x = iw <= W ? (W - iw) / 2 : Math.min(0, Math.max(W - iw, vw.x)); vw.y = ih <= H ? (H - ih) / 2 : Math.min(0, Math.max(H - ih, vw.y));
      applyView(); moved = true;
    }
  }, { passive: false });
  v.addEventListener('touchend', e => {
    e.preventDefault(); if (e.targetTouches.length) return; clearTimeout(lp);
    const now = performance.now();
    if (n === 1 && !moved && !longDone && now - t0 < 400) { const q = norm(p0); if (inside(q)) { const dbl = now - lastTap < 320; send({ t: 'abs', x: +q.x.toFixed(4), y: +q.y.toFixed(4), c: dbl ? 3 : 1 }); lastTap = dbl ? 0 : now; haptic(10); } }
    n = 0;
  }, { passive: false });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { requestShot(); setTimeout(pushPhoneClip, 500); if (st.want && !st.on && ws && ws.readyState > 1) lost(); } });

/* ---------- more ---------- */
let statsT, renderWatch = { on: false, hot: 0, cool: 0, armed: false }, shutdownAt = load('offAt', 0);
function statsLoop() {
  clearInterval(statsT);
  if (!st.on || !(curTab === 'more' || renderWatch.on)) return;
  send({ t: 'stats' }); statsT = setInterval(() => send({ t: 'stats' }), 2000);
}
function onStats(v) {
  const set = (id, val) => { const e = $(id); if (e) e.style.width = Math.max(2, val) + '%'; };
  const tx = (id, t) => { const e = $(id); if (e) e.textContent = t; };
  set('#bCpu', v.cpu); tx('#vCpu', v.cpu + '%'); set('#bRam', v.ram); tx('#vRam', v.ram + '%');
  tx('#vBat', v.batt < 0 ? 'كمبيوتر مكتبي' : v.batt + '%' + (v.ac ? ' · بيشحن' : ''));
  if (renderWatch.on) {
    if (v.cpu >= 45) { renderWatch.hot++; renderWatch.cool = 0; if (renderWatch.hot >= 3) renderWatch.armed = true; }
    else if (v.cpu < 20) { renderWatch.cool++; if (renderWatch.armed && renderWatch.cool >= 5) renderDone(); }
    else renderWatch.cool = 0;
    tx('#rwState', renderWatch.armed ? 'شايف إن الجهاز شغال على حاجة تقيلة — هنبّهك أول ما يخلص' : 'مستني الريندر يبدأ...');
  }
}
function renderDone() {
  renderWatch = { on: false, hot: 0, cool: 0, armed: false };
  nat('vibrate', { ms: 1500 }).catch(() => { try { navigator.vibrate([500, 200, 500, 200, 500]); } catch (e) {} });
  try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, .25, .5].forEach((t, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 660 + i * 220; g.gain.setValueAtTime(.25, a.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + t + .22); o.connect(g); g.connect(a.destination); o.start(a.currentTime + t); o.stop(a.currentTime + t + .23); }); } catch (e) {}
  sheet(`<h2>الريندر خلص</h2><p>الكمبيوتر هدي — استهلاك البروسيسور نزل. تقدر تروح تشوف شغلك.</p><div class="acts"><button class="btn" id="rdOk">تمام</button></div>`, el => tap($('#rdOk', el), closeSheet));
  if (curTab === 'more') renderMore(); statsLoop();
}
const sw = (id, on, title, sub) => `<button class="sw ${on ? 'on' : ''}" id="${id}"><span>${title}${sub ? `<small>${sub}</small>` : ''}</span><i class="tg"></i></button>`;
function renderMore() {
  const el = $('#tab-more'); el.classList.add('scroll');
  const offTxt = shutdownAt > Date.now() ? `الجهاز هيطفي الساعة ${new Date(shutdownAt).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })}` : '';
  el.innerHTML = `${updBanner}
  <div class="card"><h3>${ic('cpu')}حالة الكمبيوتر</h3>
    <div class="kv"><span>البروسيسور</span><b id="vCpu">—</b></div><div class="bar"><i id="bCpu" style="width:2%"></i></div>
    <div class="kv"><span>الرام</span><b id="vRam">—</b></div><div class="bar"><i id="bRam" style="width:2%"></i></div>
    <div class="kv"><span>البطارية</span><b id="vBat">—</b></div>
    <div style="margin-top:8px">${sw('rw', renderWatch.on, `${ic('bell-ring')} نبّهني لما الريندر يخلص`, renderWatch.on ? '<span id="rwState">مستني الريندر يبدأ...</span>' : 'سيب التطبيق مفتوح، والموبايل هيرن ويهتز أول ما الجهاز يهدى')}</div></div>
  <div class="card"><h3>${ic('clipboard')}الكليببورد</h3>
    <textarea class="ta" id="clipTa" placeholder="اكتب أو الصق نص هنا..."></textarea>
    <div class="row" style="margin-top:8px"><button class="btn block" id="clipSend">${ic('send')}ابعت والصق</button><button class="btn alt block" id="clipGet">${ic('download')}هات من الكمبيوتر</button></div></div>
  <div class="card"><h3>${ic('upload')}ابعت ملفات وصور للكمبيوتر</h3>
    <div class="row"><button class="btn block" id="upBtn">${ic('upload')}اختار ملفات</button><button class="btn alt" id="upOpen">${ic('folder-open')}</button></div>
    <div class="prog" id="upProg">بتتحفظ في Downloads / Aswany Remote</div></div>
  <div class="card"><h3>${ic('folder-open')}ملفات الكمبيوتر</h3>
    <button class="btn alt block" id="fsBtn">${ic('folder-open')}تصفّح ونزّل على الموبايل</button>
    <p class="note">وعشان تبعت من الكمبيوتر للموبايل: افتح برنامج Aswany Remote على الكمبيوتر واسحب الملفات فيه.</p></div>
  <div class="card"><h3>${ic('link')}افتح لينك على الكمبيوتر</h3>
    <div class="row"><input id="urlIn" dir="ltr" inputmode="url" placeholder="youtube.com/..." style="flex:1"><button class="btn" id="urlGo">افتح</button></div></div>
  <div class="card"><h3>${ic('rocket')}شغّل برنامج</h3><input id="appQ" placeholder="دوّر على برنامج..." style="width:100%"><div class="list" id="appList" style="margin-top:6px"></div></div>
  <div class="card"><h3>${ic('app-window')}النوافذ المفتوحة <button class="ghost" id="winRe" style="margin-inline-start:auto;padding:2px 8px">${ic('refresh-cw')}</button></h3><div class="list" id="winList"><div class="empty">...</div></div></div>
  <div class="card"><h3>${ic('power')}الباور</h3>
    <div class="pgrid"><button class="key" data-p="lock">${ic('lock')}قفل</button><button class="key" data-p="screenoff">${ic('monitor-off')}اطفي الشاشة</button><button class="key" data-p="sleep">${ic('moon')}سكون</button>
    <button class="key danger" data-p="restart">${ic('rotate-cw')}ريستارت</button><button class="key danger" data-p="off">${ic('power')}اطفي</button><button class="key" data-p="timer">${ic('hourglass')}اطفي بعد...</button></div>
    <div class="prog" id="offInfo">${offTxt ? `${offTxt} <button class="ghost" id="offCancel">إلغاء</button>` : ''}</div></div>
  <div class="card"><h3>${ic('settings')}الإعدادات</h3>
    <div class="rng"><span>سرعة الماوس</span><input type="range" id="sSpeed" min="0.6" max="3.5" step="0.1" value="${S.speed}"></div>
    <div class="rng"><span>سرعة السكرول</span><input type="range" id="sScroll" min="0.3" max="3" step="0.1" value="${S.scroll}"></div>
    ${sw('oAccel', S.accel, 'تسارع الماوس', 'حركة سريعة = مسافة أكبر')}${sw('oNat', S.natural, 'سكرول طبيعي', 'المحتوى يمشي مع صباعك زي الموبايل')}${sw('oBtn', S.buttons, 'زراير الماوس تحت اللوحة')}${sw('oHap', S.haptic, 'اهتزاز عند اللمس')}
    ${NATIVE ? sw('oClip', S.clipSync, 'نسخ ولصق تلقائي', 'اللي تنسخه على الكمبيوتر يتنسخ على الموبايل، والعكس أول ما تفتح التطبيق') + sw('oCall', S.callPause, 'وقّف الميديا لما يجيلي تليفون', 'ويندوز: إيقاف مؤقت · ماك: كتم الصوت') + sw('oCallR', S.callResume, 'كمّل بعد المكالمة') : ''}
    ${NATIVE ? sw('oVol', S.volkeys, 'زراير الصوت تتحكم في الكمبيوتر') + sw('oAwk', S.awake, 'الشاشة تفضل منورة وأنا متصل') : ''}</div>
  <div class="card"><h3>${ic('laptop')}${esc(st.hi ? st.hi.name : '')}</h3>
    <div class="kv"><span>العنوان</span><b dir="ltr">${esc(st.pc ? st.pc.ip : '')}</b></div><div class="kv"><span>إصدار التطبيق</span><b dir="ltr">1.${window.APP_BUILD || 0}</b></div>
    <div class="row" style="margin-top:10px"><button class="btn alt block" id="dc">${ic('log-out')}اقطع الاتصال</button><button class="btn alt block" id="forget">${ic('trash-2')}انسى الكمبيوتر ده</button></div>
    <p class="note">Mustafa Alaswany · mustafaalaswany.com</p></div>`;

  if ($('#updBtn')) tap($('#updBtn'), installUpdate);
  tap($('#rw'), () => { renderWatch = { on: !renderWatch.on, hot: 0, cool: 0, armed: false }; renderMore(); statsLoop(); if (renderWatch.on) toast('تمام — سيب التطبيق مفتوح'); });
  tap($('#clipSend'), () => { const v = $('#clipTa').value; if (!v) { toast('اكتب حاجة الأول'); return; } send({ t: 'clip', op: 'set', s: v, paste: true }); });
  tap($('#clipGet'), () => send({ t: 'clip', op: 'get' }));
  tap($('#upBtn'), () => $('#filePick').click());
  tap($('#upOpen'), () => { send({ t: 'recv' }); toast('فتحت الفولدر على الكمبيوتر'); });
  const goUrl = () => { let v = $('#urlIn').value.trim(); if (!v) return; if (!/^https?:\/\//i.test(v)) v = 'https://' + v; send({ t: 'open', url: v }); $('#urlIn').value = ''; toast('اتفتح على الكمبيوتر'); };
  tap($('#urlGo'), goUrl); $('#urlIn').addEventListener('keydown', e => { if (e.key === 'Enter') goUrl(); });
  $('#appQ').addEventListener('input', () => drawApps());
  $('#appQ').addEventListener('focus', () => { if (!appsAll) send({ t: 'apps' }); });
  tap($('#winRe'), () => send({ t: 'wins' }));
  $$('[data-p]', el).forEach(b => tap(b, () => power(b.dataset.p)));
  if ($('#offCancel')) tap($('#offCancel'), () => { send({ t: 'pow', op: 'cancel' }); });
  $('#sSpeed').addEventListener('input', e => { S.speed = +e.target.value; saveS(); });
  $('#sScroll').addEventListener('input', e => { S.scroll = +e.target.value; saveS(); });
  const tog = (id, key, after) => { const b = $(id); if (b) tap(b, () => { S[key] = !S[key]; saveS(); b.classList.toggle('on', S[key]); if (after) after(); }); };
  tog('#oAccel', 'accel'); tog('#oNat', 'natural'); tog('#oBtn', 'buttons', renderTools); tog('#oHap', 'haptic'); tog('#oVol', 'volkeys', nativeState); tog('#oAwk', 'awake', nativeState);
  tap($('#dc'), () => { userLeft = true; disconnect(); });
  tog('#oClip', 'clipSync', () => { send({ t: 'sync', on: !!S.clipSync }); pushPhoneClip(); });
  tog('#oCall', 'callPause', callWatch); tog('#oCallR', 'callResume', callWatch);
  tap($('#fsBtn'), () => { fsOpen = true; sheet('<div class="empty">...</div>'); send({ t: 'ls', path: load('fsLast', '') }); });
  tap($('#forget'), () => { if (st.hi) { delete pcs[st.hi.id]; save('pcs', pcs); } userLeft = true; disconnect(); toast('اتمسح — هتحتاج كود ربط جديد المرة الجاية'); });
  send({ t: 'wins' }); drawApps();
}
function onClip(s) { const ta = $('#clipTa'); if (ta) ta.value = s || ''; if (!s) { toast('الكليببورد على الكمبيوتر فاضي'); return; }
  nat('clipboardWrite', { text: s }).then(() => toast('اتنسخ على الموبايل')).catch(() => { (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject()).then(() => toast('اتنسخ على الموبايل')).catch(() => toast('النص ظهر في الخانة')); }); }
function renderWins(list) {
  const el = $('#winList'); if (!el) return;
  el.innerHTML = list.length ? list.map(w => `<button data-h="${w.h}"><span class="t">${esc(w.title)}</span><small>${esc((w.exe || '').replace(/\.exe$/, ''))}</small><span class="xx" data-x="${w.h}">${ic('x')}</span></button>`).join('') : '<div class="empty">مفيش نوافذ مفتوحة</div>';
  $$('button', el).forEach(b => tap(b, e => {
    const x = e.target.closest('[data-x]');
    if (x) { send({ t: 'winop', h: +x.dataset.x, op: 'close' }); setTimeout(() => send({ t: 'wins' }), 500); }
    else { send({ t: 'focus', h: +b.dataset.h }); haptic(10); toast('اتفتحت على الكمبيوتر'); }
  }));
}
let appsAll = null;
function renderApps(list) { appsAll = list; drawApps(); }
function drawApps() {
  const el = $('#appList'), q = ($('#appQ') || {}).value || ''; if (!el) return;
  if (!appsAll) { el.innerHTML = ''; return; }
  const f = appsAll.map((a, i) => ({ a, i })).filter(x => !q || x.a.name.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 12 : 6);
  el.innerHTML = f.map(x => `<button data-i="${x.i}">${ic('rocket')}<span class="t">${esc(x.a.name)}</span></button>`).join('') || '<div class="empty">مفيش برنامج بالاسم ده</div>';
  $$('button', el).forEach(b => tap(b, () => { send({ t: 'launch', i: +b.dataset.i }); haptic(10); toast('بيفتح على الكمبيوتر...'); }));
}
function power(op) {
  if (op === 'lock' || op === 'screenoff' || op === 'sleep') { send({ t: 'pow', op }); haptic(20); return; }
  if (op === 'timer') {
    sheet(`<h2>اطفي الكمبيوتر بعد...</h2><p>مفيد لو سايب ريندر أو فيلم شغال وهتنام.</p><div class="pgrid">${[15, 30, 45, 60, 90, 120].map(m => `<button class="key" data-m="${m}">${m < 60 ? m + ' دقيقة' : (m / 60) + ' ساعة'}</button>`).join('')}</div><div class="acts"><button class="btn alt" id="pNo">إلغاء</button></div>`, el => {
      $$('[data-m]', el).forEach(b => tap(b, () => { send({ t: 'pow', op: 'off', after: +b.dataset.m * 60 }); closeSheet(); }));
      tap($('#pNo', el), closeSheet);
    }); return;
  }
  const name = op === 'off' ? 'تطفي الكمبيوتر' : 'تعمل ريستارت';
  sheet(`<h2>متأكد إنك عايز ${name}؟</h2><p>أي شغل مش محفوظ ممكن يضيع.</p><div class="acts"><button class="btn alt" id="pNo">لأ</button><button class="btn" id="pOk">أيوه</button></div>`, el => {
    tap($('#pNo', el), closeSheet); tap($('#pOk', el), () => { send({ t: 'pow', op, after: 5 }); closeSheet(); });
  });
}
function onPow(m) {
  if (m.op === 'cancel') { shutdownAt = 0; save('offAt', 0); toast(m.ok ? 'اتلغى' : 'مفيش إطفاء متجدول'); }
  else if (m.op === 'off' && m.ok && m.after > 60) { shutdownAt = Date.now() + m.after * 1000; save('offAt', shutdownAt); toast('تمام، اتظبط'); }
  else if (!m.ok) toast('الأمر ما اتنفذش');
  if (curTab === 'more') { const i = $('#offInfo'); if (i) { const sc = $('#tab-more').scrollTop; renderMore(); $('#tab-more').scrollTop = sc; } }
}
$('#filePick').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length || !st.on) return;
  const prog = $('#upProg'); let done = 0;
  for (const f of files) {
    try {
      await new Promise((res, rej) => {
        const x = new XMLHttpRequest();
        x.open('POST', `http://${st.pc.ip}:${st.pc.port || PORT}/upload?sid=${st.sid}&name=${encodeURIComponent(f.name)}`);
        x.upload.onprogress = ev => { if (prog && ev.lengthComputable) prog.textContent = `بيبعت ${f.name} — ${Math.round(ev.loaded / ev.total * 100)}% (${done + 1}/${files.length})`; };
        x.onload = () => x.status === 200 ? res() : rej(new Error(x.status)); x.onerror = () => rej(new Error('net')); x.send(f);
      });
      done++;
    } catch (err) { toast('فشل إرسال ' + f.name); }
  }
  if (prog) prog.textContent = `اتبعت ${done} من ${files.length} — في Downloads / Aswany Remote`;
  if (done) { haptic(30); toast('الملفات وصلت الكمبيوتر'); }
});

/* ---------- PC file browser ---------- */
let fsOpen = false;
const fsize = n => n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
function renderFs(m) {
  if (!fsOpen || $('#sheetBg').classList.contains('hidden')) { fsOpen = false; return; }
  if (m.err && m.path) { toast(m.err); if (!$('#fsList')) send({ t: 'ls', path: '' }); return; }
  save('fsLast', m.path || '');
  const list = m.list || [];
  $('#sheet').innerHTML = `<h2>ملفات الكمبيوتر</h2><div class="fspath">${esc(m.path || 'اختار مكان')}</div>
    ${m.path ? `<button class="fsrow" data-up="1">${ic('arrow-up')}<span class="t">..</span></button>` : ''}
    <div id="fsList">${list.map((e, i) => `<button class="fsrow" data-i="${i}">${ic(e.d ? 'folder-open' : 'download')}<span class="t">${esc(e.n)}</span>${e.d ? '' : `<small>${fsize(e.s)}</small>`}</button>`).join('') || '<div class="empty">الفولدر فاضي</div>'}</div>
    ${m.more ? '<div class="empty">في ملفات أكتر — ادخل فولدر أصغر</div>' : ''}<div class="acts"><button class="btn alt" id="fsX">قفل</button></div>`;
  $('#sheet').scrollTop = 0;
  const up = $('#sheet [data-up]'); if (up) tap(up, () => send({ t: 'ls', path: m.parent || '' }));
  $$('#fsList .fsrow').forEach(b => tap(b, () => { const e = list[+b.dataset.i]; if (e.d) send({ t: 'ls', path: e.p }); else { dl(`http://${st.pc.ip}:${st.pc.port || PORT}/file?sid=${st.sid}&path=${encodeURIComponent(e.p)}`, e.n); haptic(15); } }));
  tap($('#fsX'), () => { fsOpen = false; closeSheet(); });
}
function callWatch() { nat('watchCalls', { on: !!S.callPause, resume: !!S.callResume }).then(r => { if (S.callPause && r && r.granted === false) toast('اسمح للتطبيق بإذن «الهاتف» عشان يعرف إن في مكالمة'); }).catch(() => {}); }
if (NATIVE && S.callPause) callWatch();

/* ---------- updates ---------- */
let updBanner = '', updStarted = false;
function installUpdate() { toast('بينزّل تحديث التطبيق...'); nat('installUpdate', { url: PAGES + 'AswanyRemote.apk' }).catch(() => openUrl(PAGES + 'AswanyRemote.apk')); }
function checkAppUpdate() {
  if (!NATIVE || updStarted) return;
  fetch(PAGES + 'version.json?t=' + Date.now()).then(r => r.json()).then(v => {
    if (v.build > (window.APP_BUILD || 0)) {
      updBanner = `<div class="banner">${ic('download')}في تحديث جديد للتطبيق<button class="btn" id="updBtn">حدّث</button></div>`;
      if (curTab === 'more') renderMore();
      updStarted = true; installUpdate(); // downloads, then Android asks to confirm the install
    }
  }).catch(() => {});
}
checkAppUpdate(); setInterval(checkAppUpdate, 3600000);

/* ---------- boot ---------- */
renderTools();
document.addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea')) e.preventDefault(); });
if (WEB) { $('#manual').classList.add('hidden'); $('#rescan').classList.add('hidden'); $('#scanLabel').textContent = 'بيتصل...'; webConnect(); }
else { showConnect(); }
})();
