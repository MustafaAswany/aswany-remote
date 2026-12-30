/* Aswany Remote — phone app. Runs inside the Android app (Capacitor) or straight from the PC's own web server. */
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- storage & settings ---------- */
const load = (k, d) => { try { const v = localStorage.getItem('ar.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem('ar.' + k, JSON.stringify(v)); } catch (e) {} };
const S = Object.assign({ speed: 1.6, scroll: 1, natural: true, accel: true, haptic: true, buttons: true, volkeys: true, awake: true, deckAuto: true, deck: 'general', jog: {}, shotQ: 1, clipSync: true, callPause: false, callResume: false, lefty: false, airFlip: false, air: false, theme: 'red', drvGame: 'truck', drvMode: 'kb', drvKeys: 'wasd', drvAngle: 40, drvDead: 2, drvRate: 6, drvRange: 600, drvPedal: 'touch', drvInvert: false }, load('set', {}));
S.air = false; // never start in air mode
const saveS = () => save('set', S);
let pcs = load('pcs', {});       // id -> {name, ip, port, token, macs}
let custom = load('custom', {}); // deckId -> [{n, k|tx|url|steps}]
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
function toast(t, act) {
  const el = $('#toast');
  el.innerHTML = esc(t) + (act ? `<button>${esc(act.label)}</button>` : '');
  el.classList.toggle('act', !!act);
  if (act) $('button', el).onclick = () => { el.classList.remove('show'); act.fn(); };
  el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), act ? 4500 : 2200);
}
// Back button support: every overlay pushes a history entry; Android's back button pops it.
const layers = [];
function pushLayer(close) { layers.push(close); history.pushState({ l: layers.length }, ''); }
let skipPop = 0; // history.back() we called ourselves must not close the layer underneath
window.addEventListener('popstate', () => { if (skipPop > 0) { skipPop--; return; } const f = layers.pop(); if (f) f(true); });
function popLayer(fn) { const i = layers.lastIndexOf(fn); if (i >= 0) { layers.splice(i, 1); skipPop++; history.back(); } }
function sheet(html, onOpen) {
  const open = !$('#sheetBg').classList.contains('hidden');
  $('#sheet').innerHTML = html; $('#sheetBg').classList.remove('hidden');
  if (!open) pushLayer(sheetClosed);
  if (onOpen) onOpen($('#sheet'));
}
function sheetClosed() { $('#sheetBg').classList.add('hidden'); $('#sheet').innerHTML = ''; fsOpen = false; }
function closeSheet() { if ($('#sheetBg').classList.contains('hidden')) return; sheetClosed(); popLayer(sheetClosed); }
$('#sheetBg').addEventListener('click', e => { if (e.target.id === 'sheetBg') closeSheet(); });
function tap(el, fn) { if (el) el.addEventListener('click', e => { e.preventDefault(); fn(e); }); }
const fsize = n => n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B';
const fmtT = s => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const openUrl = u => nat('openUrl', { url: u }).catch(() => window.open(u, '_blank'));
const copyText = t => nat('clipboardWrite', { text: t }).catch(() => navigator.clipboard.writeText(t)).then(() => toast('اتنسخ'), () => toast('معرفش ينسخ'));


const hmacHex = window.hmacHex; // hmac.js

/* ---------- connection ---------- */
let ws = null;
const st = { on: false, hi: null, pc: null, sid: '', exe: '', title: '', want: false, tries: 0, qk: '', os: 'windows', real: true };
let pingT, devT;
const send = o => { if (ws && ws.readyState === 1 && st.on) ws.send(JSON.stringify(o)); };
const raw = o => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); };
// Tailscale hands out 100.64.0.0/10. That address works from any network, the home one only at home,
// so each computer is remembered with both.
const isWan = ip => { const m = /^100\.(\d+)\./.exec(ip || ''); return !!m && m[1] >= 64 && m[1] <= 127; };
const base = () => `http://${st.pc.ip}:${st.pc.port || PORT}`;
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
const mc = (op, v) => send({ t: 'mc', op, v: v || 0 });

let lastRx = 0; // when the PC was last heard from
function connect(pc, opts) {
  opts = opts || {};
  st.pc = pc; st.want = true;
  if (ws) { ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch (e) {} }
  let sock, over = false;
  try { sock = new WebSocket(`ws://${pc.ip}:${pc.port || PORT}/ws`); } catch (e) { fail(); return; }
  ws = sock; sock.binaryType = 'blob';
  // Must open AND say hello in time: a frozen PC can accept a connection and then stay silent.
  let greeted = false;
  const to = setTimeout(() => { if (!greeted) end(); }, 5000);
  sock.onmessage = ev => {
    lastRx = Date.now(); greeted = true;
    if (typeof ev.data === 'string') { try { onMsg(JSON.parse(ev.data)); } catch (e) { console.error(e); } } else onFrame(ev.data);
  };
  sock.onclose = end;
  sock.onerror = () => {};
  sock.drop = end; // used when the line went quiet: closing a dead socket can take minutes by itself
  function end() {
    clearTimeout(to); if (over || ws !== sock) return; over = true;
    sock.onclose = null; sock.onmessage = null; try { sock.close(); } catch (e) {}
    const was = st.on; st.on = false; clearInterval(pingT); clearInterval(devT); nativeState(); was ? lost() : fail();
  }
  async function fail() {
    if (st.on) return;
    if (opts.silent || !$('#main').classList.contains('hidden')) { lost(); return; }
    // First try from the list: the saved address may be old, so look the PC up by its id once.
    if (NATIVE && !opts.again) {
      toast('بيدوّر على الكمبيوتر…');
      const f = pc.id ? await locate(pc) : (await discover()).find(p => p.ip === pc.ip);
      if (!st.want || ws !== sock) return;
      if (f) { connect({ ip: f.ip, port: f.port, id: f.id }, { again: true }); return; }
    }
    st.want = false; showConnect(); whySheet(pc);
  }
}
// The line is checked every few seconds; if the PC says nothing at all it is treated as cut.
function checkLine() {
  if (!st.on) return;
  if (Date.now() - lastRx > 11000 && ws && ws.drop) { ws.drop(); return; }
  send({ t: 'ping', n: Date.now() % 1e9 });
}
// Why could it not connect? Compare the two networks and say it plainly.
async function whyText(pc) {
  let ip = '';
  try { ip = (await nat('localIp')).ip || ''; } catch (e) {}
  const net = x => x.split('.').slice(0, 3).join('.');
  if (NATIVE && !ip) return 'الموبايل مش على واي فاي دلوقتي.';
  if (ip && pc && pc.ip && !pc.ip.startsWith('100.') && net(ip) !== net(pc.ip)) return `الموبايل على شبكة (${net(ip)}.x) والكمبيوتر كان على شبكة تانية (${net(pc.ip)}.x). وصّلهم بنفس الواي فاي.`;
  return '';
}
async function whySheet(pc) {
  const far = pc && pc.id && pcs[pc.id] && pcs[pc.id].wan;
  const why = far ? '' : await whyText(pc);
  if (st.on) return;
  sheet(`<h2>الكمبيوتر مش بيرد</h2>${why ? `<p><b>${why}</b></p>` : ''}
    <p>1. اتأكد إن اللاب <b>صاحي</b>. لو قافل غطاه وشغال على شاشة تانية، الويندوز بينيّمه.<br>
    2. اتأكد إن أيقونة <b>Aswany Remote</b> ظاهرة جنب الساعة. لو مش موجودة افتح البرنامج.<br>
    ${pc && pc.id && pcs[pc.id] && pcs[pc.id].w24 ? '<b>• لو موصّل شاشة HDMI:</b> اللاب آخر مرة كان على واي فاي 2.4 جيجا، وكابل الشاشة بيشوش عليه. وصّله بشبكة <b>5 جيجا</b>.<br>' : ''}
    3. ${far ? 'لو إنت <b>برّه البيت</b>، افتح <b>Tailscale</b> على الموبايل واتأكد إنه Connected.' : 'الاتنين على <b>نفس الواي فاي</b>.'}</p>
    <div class="acts"><button class="btn alt" id="wyC">تمام</button><button class="btn" id="wyR">جرّب تاني</button></div>`, el => {
    tap($('#wyC', el), closeSheet);
    tap($('#wyR', el), () => { closeSheet(); userLeft = false; connect({ ip: pc.ip, port: pc.port, id: pc.id }); toast('بيتصل...'); });
  });
}
let reT, restartAt = 0; // restartAt: when the PC said it is restarting the program
function lost() {
  if (!st.want) return;
  $('#veil').classList.remove('hidden');
  st.tries++;
  const rs = restartAt && Date.now() - restartAt < 20000, late = restartAt && !rs;
  if (late) restartAt = 0;
  if (st.tries === 1) $('#veilText').textContent = rs ? 'بيعيد تشغيل Aswany Remote...' : 'بيحاول يتصل تاني...';
  if (late || (st.tries === 2 && !rs)) whyText(st.pc).then(w => { if (!st.on) $('#veilText').textContent = w || (st.pc && pcs[st.pc.id] && pcs[st.pc.id].w24 ? 'الكمبيوتر مش بيرد. لو موصّل شاشة HDMI، وصّل اللاب بواي فاي 5 جيجا. بيحاول تاني...' : 'الكمبيوتر مش بيرد. ممكن يكون نايم أو البرنامج مقفول. بيحاول تاني...'); });
  clearTimeout(reT);
  reT = setTimeout(async () => {
    if (!st.want) return;
    // Go straight for whichever address answers now; knocking blindly only every third try.
    const was = st.tries, f = st.pc ? await locate(st.pc) : null;
    if (!st.want || st.on || st.tries !== was) return;
    if (f) connect({ ip: f.ip, port: f.port, id: f.id }, { silent: true });
    else if (was % 3 === 0) connect(st.pc, { silent: true });
    else lost();
  }, st.tries === 1 ? 300 : Math.min(800 + st.tries * 400, 3000));
}
tap($('#veilBtn'), () => { userLeft = true; disconnect(); });
function disconnect() {
  setAdm(false);
  st.want = false; st.on = false; clearTimeout(reT); clearInterval(pingT); clearInterval(devT);
  if (ws) { ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch (e) {} ws = null; }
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
    case 'paired': pcs[st.hi.id] = Object.assign(pcs[st.hi.id] || {}, { name: st.hi.name, ip: st.pc.ip, port: st.pc.port || PORT, token: m.token }); save('pcs', pcs); closeSheet(); haptic(30); break;
    case 'ok': onConnected(m); break;
    case 'pong': { const ms = (Date.now() % 1e9) - m.n; st.ping = ms >= 0 && ms < 5000 ? ms : 0; break; }
    case 'app': setApp(m.exe, m.title); setAdm(m.adm); break;
    case 'unblocked': onUnblocked(m.ok); break;
    case 'say': toast(m.s, { label: 'تمام', fn() {} }); break;
    case 'media': onMedia(m.m); break;
    case 'clip': onClip(m.s); break;
    case 'clipok': toast(m.ok ? 'اتبعت للكمبيوتر' : 'معرفش يكتب على الكليببورد'); break;
    case 'clipsync': lastClip = m.s; save('lastClip', lastClip); nat('clipboardWrite', { text: m.s }).then(() => toast('اتنسخ من الكمبيوتر')).catch(() => {}); break;
    case 'wins': renderWins(m.list || []); break;
    case 'apps': appsAll = m.list || []; drawApps(); break;
    case 'stats': onStats(m.v); break;
    case 'shot': shotMeta = m; if (m.err) shotErr(m.err); break;
    case 'powok': onPow(m); break;
    case 'restartok': onRestart(m); break;
    case 'ls': renderFs(m); break;
    case 'chatlist': onChatList(m); break;
    case 'chatmsg': onChatMsg(m.m); break;
    case 'chatclear': chat = []; saveChat(); renderChat(); break;
    case 'pad': drvPadMsg(m); break;
    case 'kicked':
      if (m.forget && st.hi) { delete pcs[st.hi.id]; save('pcs', pcs); }
      userLeft = true; disconnect(); toast(m.forget ? 'الكمبيوتر شال الموبايل ده من الأجهزة المربوطة' : 'الكمبيوتر قطع الاتصال'); break;
  }
}
function onConnected(m) {
  st.on = true; st.sid = m.sid; st.tries = 0; st.real = m.real; st.os = m.os || 'windows'; st.rs = !!m.rs;
  if (restartAt) { restartAt = 0; toast('Aswany Remote رجع شغال'); }
  const p = pcs[st.hi.id];
  if (p) { Object.assign(p, { name: st.hi.name, ip: st.pc.ip, home: isWan(st.pc.ip) ? p.home || (isWan(p.ip) ? '' : p.ip) : st.pc.ip, w24: !!m.w24, port: st.pc.port || PORT, macs: m.macs || p.macs || [], wan: m.wan || (isWan(st.pc.ip) ? st.pc.ip : p.wan) || '' }); save('pcs', pcs);
    nat('saveTarget', { wan: p.wan, ip: st.pc.ip, port: st.pc.port || PORT, id: dev.id, token: p.token, pcid: st.hi.id, name: st.hi.name }).catch(() => {}); }
  save('last', st.hi.id);
  $('#veil').classList.add('hidden'); showMain(); setApp(m.exe, m.title); setAdm(m.adm);
  clearInterval(pingT); lastRx = Date.now(); pingT = setInterval(checkLine, 2500);
  nativeState(); st.qk = '';
  send({ t: 'sync', on: !!S.clipSync }); setTimeout(pushPhoneClip, 400); processShared();
  loadChat(); send({ t: 'chatlist', seq: chatSeq() });
  sendDevInfo(); clearInterval(devT); devT = setInterval(sendDevInfo, 120000);
  if (m.perm && m.perm.ax === false) permSheet();
}
let battery = null;
function sendDevInfo() {
  const go = b => send({ t: 'devinfo', n: b ? Math.round(b.level * 100) : -1, on: !!(b && b.charging), name: dev.name });
  if (battery) return go(battery);
  if (navigator.getBattery) navigator.getBattery().then(b => { battery = b; b.addEventListener('levelchange', () => go(b)); b.addEventListener('chargingchange', () => go(b)); go(b); }).catch(() => go(null));
  else go(null);
}
function nativeState() {
  nat('setVolumeKeys', { on: !!(st.on && S.volkeys) }).catch(() => {});
  nat('keepAwake', { on: !!(st.on && S.awake) }).catch(() => {});
  nat('steadyWifi', { on: !!st.on }).catch(() => {});
  nat('volumeSession', { on: !!(st.on && S.volkeys), vol: media.vol >= 0 ? media.vol : 50, name: st.hi ? st.hi.name : '' }).catch(() => {});
}

/* ---------- pairing PIN ---------- */
function askPin() {
  sheet(`<h2>اكتب كود الربط</h2><p>الكود ظاهر دلوقتي على شاشة الكمبيوتر <b>${esc(st.hi.name)}</b> (6 أرقام). لو مش ظاهر، دوس على أيقونة Aswany Remote جنب الساعة.</p>
    <input class="pin" id="pinIn" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••">
    <div class="err" id="pinErr"></div>
    <div class="acts"><button class="btn alt" id="pinNo">إلغاء</button><button class="btn" id="pinOk">ربط</button></div>`, el => {
    const inp = $('#pinIn', el); setTimeout(() => inp.focus(), 150);
    const go = () => { const v = inp.value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, ''); if (v.length === 6) raw({ t: 'pair', id: dev.id, name: dev.name, pin: v }); };
    inp.addEventListener('input', () => { if (inp.value.replace(/\D/g, '').length === 6) go(); });
    tap($('#pinOk', el), go);
    tap($('#pinNo', el), () => { closeSheet(); userLeft = true; disconnect(); });
  });
}
function pinError(m) {
  if (!$('#pinErr')) askPin();
  const e = $('#pinErr'); if (!e) return;
  e.textContent = m.locked || m.left <= 0 ? 'محاولات كتير غلط — استنى دقيقتين وهيظهر كود جديد على الكمبيوتر' : `الكود غلط — فاضل ${m.left} محاولات`;
  const i = $('#pinIn'); if (i) { i.value = ''; i.focus(); } haptic(60);
}
function permSheet() {
  sheet(`<h2>الماك مش سامح بالتحكم</h2><p>الاتصال شغال، بس الماك مانع البرنامج يحرّك الماوس ويكتب.</p>
    <p>على الماك: System Settings ← Privacy &amp; Security ← <b>Accessibility</b> وفعّل Aswany Remote.</p>
    <p>لو لقيته متفعّل ومع ذلك مش شغال (بيحصل بعد التحديث): حدّده ودوس <b>−</b> عشان تمسحه، اقفل البرنامج وافتحه تاني، وفعّله من جديد.</p>
    <div class="acts"><button class="btn" id="pmOk">تمام</button></div>`, el => tap($('#pmOk', el), closeSheet));
}

/* ---------- clipboard sync, share target, downloads ---------- */
let lastClip = load('lastClip', '');
function pushPhoneClip() {
  if (!NATIVE || !S.clipSync || !st.on) return;
  nat('clipboardRead').then(r => { const t = r.text || ''; if (t && t !== lastClip && t.length < 100000) { lastClip = t; save('lastClip', t); send({ t: 'clip', op: 'set', s: t, quiet: true }); } }).catch(() => {});
}
window.addEventListener('focus', () => setTimeout(pushPhoneClip, 350));
function onClip(s) {
  if (!s) { toast('الكليببورد على الكمبيوتر فاضي'); return; }
  lastClip = s; save('lastClip', s); copyText(s);
}
function dl(url, name) {
  toast('بينزّل ' + name + '...');
  nat('download', { url, name }).then(r => { haptic(25); toast('اتحفظ في Downloads', r && r.uri ? { label: 'افتح', fn: () => nat('openFile', { uri: r.uri, mime: r.mime || '' }).catch(() => toast('مفيش برنامج يفتح الملف ده')) } : null); })
    .catch(() => { if (NATIVE) { toast('التنزيل فشل'); return; } const a = document.createElement('a'); a.href = url + '&dl=1'; a.download = name || ''; document.body.appendChild(a); a.click(); a.remove(); });
}
const urlIn = t => { const m = /https?:\/\/\S+/i.exec(t || ''); return m ? m[0] : ''; };
function processShared() {
  if (!NATIVE) return;
  nat('getShared').then(r => {
    if (r.text) {
      if (!st.on) { toast('اتصل بالكمبيوتر الأول وشارك تاني'); return; }
      const t = r.text.trim(), u = urlIn(t);
      if (u && t.length < 400) send({ t: 'open', url: u });
      send({ t: 'chat', s: t });
      toast(u ? 'اللينك اتفتح على الكمبيوتر واتحط في المشاركة' : 'اتبعت للكمبيوتر'); haptic(30);
    }
    if (r.files > 0) {
      if (!st.on) { toast('اتصل بالكمبيوتر الأول — الملفات مستنية'); return; }
      toast(`بيبعت ${r.files} ملف للكمبيوتر...`);
      nat('uploadShared', { base: base(), sid: st.sid }).then(x => { toast(`اتبعت ${x.sent} ملف`); haptic(30); }).catch(() => toast('فشل إرسال الملفات'));
    }
  }).catch(() => {});
}
window.addEventListener('aswanyShare', processShared);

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

/* ---------- connect screen ---------- */
$('#logo').innerHTML = ic('mouse-pointer-2');
$('#rescan').innerHTML = ic('refresh-cw');
$('#qrBtn').innerHTML = ic('scan-line') + 'امسح QR من شاشة الكمبيوتر';
tap($('#qrBtn'), scanQR); tap($('#qrClose'), stopQR);
let foundList = [], userLeft = false;
// Knock on one address and make sure it is the computer we mean.
function knock(ip, port, id, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  return fetch(`http://${ip}:${port || PORT}/ping`, { signal: ctl.signal }).then(r => r.json()).then(j => {
    if (j.app !== 'aswany-remote' || (id && j.id !== id)) throw new Error('other');
    return Object.assign(j, { ip });
  }).finally(() => clearTimeout(t));
}
const homesOf = p => [...new Set([p.home, p.ip].filter(x => x && !isWan(x)))];
const wait = ms => new Promise(r => setTimeout(r, ms));
// Try every way to a paired computer at once and take the first that answers: its last address,
// a search of the Wi-Fi, and its outside (Tailscale) address a moment later.
function locate(pc) {
  const p = pcs[pc.id] || {}, port = pc.port || p.port || PORT, wan = wanOf(p) || (isWan(pc.ip) ? pc.ip : '');
  const homes = [...new Set([...(isWan(pc.ip) ? [] : [pc.ip]), ...homesOf(p)])];
  const ways = homes.map(ip => knock(ip, port, pc.id, 3000));
  if (NATIVE && pc.id) ways.push(nat('useWifi').catch(() => {}).then(() => nat('discover', { port: PORT, timeout: 3500, ips: homes, want: pc.id })).then(r => { const f = (r.list || []).find(x => x.id === pc.id); if (!f) throw new Error('none'); return f; }));
  if (wan) ways.push(wait(homes.length ? 900 : 0).then(() => knock(wan, port, pc.id, 4000)));
  return new Promise(ok => { let left = ways.length; if (!left) ok(null); ways.forEach(w => w.then(ok, () => { if (!--left) ok(null); })); });
}
async function discover() {
  let list = [];
  await nat('useWifi').catch(() => {});
  const far = NATIVE ? askWan() : null; // runs while the Wi-Fi is being searched
  try { const r = await nat('discover', { port: PORT, timeout: 2500, ips: Object.values(pcs).flatMap(homesOf) }); list = (r.list || []).filter(p => p.app === 'aswany-remote'); } catch (e) {}
  // Only wait for the outside addresses if a paired computer was not seen on this network.
  if (far && Object.entries(pcs).some(([id, p]) => p.token && wanOf(p) && !list.some(f => f.id === id))) {
    for (const f of await far) if (!list.some(x => x.id === f.id)) list.push(f);
  }
  if (!list.length && NATIVE) list = await httpScan();
  return list;
}
const wanOf = p => p.wan || (isWan(p.ip) ? p.ip : ''); // computers saved before "wan" existed
async function askWan() {
  const out = [];
  await Promise.all(Object.entries(pcs).filter(([, p]) => p.token && wanOf(p)).map(([id, p]) => {
    const ip = wanOf(p), port = p.port || PORT, ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3500);
    return fetch(`http://${ip}:${port}/ping`, { signal: ctl.signal }).then(r => r.json()).then(j => { if (j.app === 'aswany-remote' && j.id === id) out.push(Object.assign(j, { ip })); }).catch(() => {}).finally(() => clearTimeout(t));
  }));
  return out;
}
async function httpScan() {
  // Fallback for routers that drop broadcast packets: knock on every address of the phone's /24.
  let ip = '';
  try { ip = (await nat('localIp')).ip || ''; } catch (e) {}
  const bases = new Set(); if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) bases.add(ip.split('.').slice(0, 3).join('.'));
  Object.values(pcs).forEach(p => p.ip && !isWan(p.ip) && bases.add(p.ip.split('.').slice(0, 3).join('.')));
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
  const last = load('last', '');
  const auto = foundList.find(p => p.id === last && pcs[p.id] && pcs[p.id].token);
  if (auto && !st.on && !st.want && !userLeft) connect({ ip: auto.ip, port: auto.port, id: auto.id });
}
function renderPcs() {
  const ids = new Set(foundList.map(p => p.id));
  const saved = Object.entries(pcs).filter(([id, p]) => !ids.has(id) && p.token).map(([id, p]) => ({ id, name: p.name, ip: p.ip, port: p.port, off: true }));
  const all = foundList.concat(saved);
  $('#scanLabel').textContent = foundList.length ? 'الكمبيوترات اللي لقاها' : 'مفيش كمبيوتر ظاهر دلوقتي';
  $('#pcList').innerHTML = all.length ? all.map((p, i) => `<button class="pc" data-i="${i}"><span class="pcic">${ic('laptop')}</span><span><b>${esc(p.name)}</b><small>${esc(p.ip)}${isWan(p.ip) && !p.off ? ' · من برّه' : ''}${p.off ? ' · محفوظ' : pcs[p.id] && pcs[p.id].token ? ' · مربوط' : ''}</small></span><span class="go">${ic('chevron-left')}</span></button>`).join('')
    : `<div class="empty">اتأكد إن برنامج Aswany Remote شغال على الكمبيوتر، وإن الموبايل على نفس الواي فاي.</div>`;
  $$('#pcList .pc').forEach(b => tap(b, () => { const p = all[+b.dataset.i]; userLeft = false; connect({ ip: p.ip, port: p.port || PORT, id: p.id }); toast('بيتصل...'); }));
  const wl = NATIVE ? saved.filter(p => pcs[p.id].macs && pcs[p.id].macs.length) : [];
  $('#wolList').innerHTML = wl.map(p => `<button class="ghost" data-id="${esc(p.id)}">${ic('zap')} صحّي «${esc(p.name)}» (Wake on LAN)</button>`).join('') + `<button class="ghost" id="outHelp">${ic('info')} عايز تتحكم من برّه البيت؟</button>`;
  $$('#wolList [data-id]').forEach(b => tap(b, () => { nat('wol', { macs: pcs[b.dataset.id].macs }).then(() => { toast('اتبعتت إشارة التشغيل — هيدوّر تاني بعد شوية'); setTimeout(scan, 15000); setTimeout(scan, 35000); }).catch(() => toast('معرفش يبعت الإشارة')); }));
  tap($('#outHelp'), outsideHelp);
}
function outsideHelp() {
  sheet(`<h2>التحكم من برّه البيت</h2><p>التطبيق بيتصل بالكمبيوتر مباشرة، فعشان يوصله من شبكة تانية محتاج «شبكة خاصة» بين الجهازين. أسهل طريقة مجانية:</p>
    <p>1. نزّل <b>Tailscale</b> على الكمبيوتر وعلى الموبايل وسجّل بنفس الحساب.<br>2. اتصل بالكمبيوتر مرة واحدة من البيت، والتطبيق هيحفظ عنوانه البرّاني لوحده.<br>3. وإنت برّه افتح Tailscale على الموبايل وبعدها التطبيق، وهيتصل لوحده.</p>
    <p>لو عايز تكتبه بإيدك: هتلاقيه في Tailscale على الكمبيوتر (بيبدأ بـ 100). الكمبيوتر لازم يكون شغال وصاحي.</p><div class="acts"><button class="btn alt" id="ohC">تمام</button><button class="btn" id="ohO">موقع Tailscale</button></div>`, el => { tap($('#ohC', el), closeSheet); tap($('#ohO', el), () => openUrl('https://tailscale.com/download')); });
}
tap($('#rescan'), scan);
$('#manual').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#ipIn').value.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d+))?$/.exec(v);
  if (!m) { toast('اكتب الـ IP زي ما هو ظاهر على الكمبيوتر'); return; }
  userLeft = false; connect({ ip: m[1], port: +(m[2] || PORT) }); toast('بيتصل...');
});
const DLS = {
  win: { name: 'ويندوز', url: PAGES + 'AswanyRemote-Setup.exe' },
  mac: { name: 'ماك', url: PAGES + 'AswanyRemote-mac.dmg', cmd: 'curl -fsSL ' + PAGES + 'install-mac.sh | sh' },
};
$$('#getPc [data-os]').forEach(b => tap(b, () => {
  const d = DLS[b.dataset.os];
  sheet(`<h2>برنامج ${d.name}</h2><p>البرنامج بيتثبت على الكمبيوتر مش على الموبايل. ابعت اللينك لنفسك (واتساب أو إيميل) وافتحه من الكمبيوتر.</p>
    <div style="display:flex;flex-direction:column;gap:8px">
      <button class="btn block" id="dShare">${ic('send')}ابعت اللينك للكمبيوتر</button>
      <button class="btn alt block" id="dCopy">${ic('copy')}انسخ اللينك</button>
      ${d.cmd ? `<button class="btn alt block" id="dCmd">${ic('copy')}انسخ أمر التثبيت (Terminal)</button>` : ''}
      <button class="btn alt block" id="dOpen">${ic('link')}افتح صفحة التحميل</button>
    </div>
    <p class="note" style="direction:ltr;text-align:left;word-break:break-all">${esc(d.url)}</p>`, el => {
    tap($('#dShare', el), () => nat('share', { text: 'Aswany Remote — ' + d.name + ': ' + d.url, title: 'ابعت لينك البرنامج' }).catch(() => navigator.share ? navigator.share({ text: d.url }) : copyText(d.url)));
    tap($('#dCopy', el), () => copyText(d.url));
    if (d.cmd) tap($('#dCmd', el), () => copyText(d.cmd));
    tap($('#dOpen', el), () => openUrl(PAGES));
  });
}));
function showConnect() {
  closeAll(); closeKb();
  $('#main').classList.add('hidden'); $('#connect').classList.remove('hidden');
  if (WEB) { $('#scanLabel').textContent = 'مش متصل'; $('#pcList').innerHTML = `<button class="btn block" id="webRe">اتصل تاني</button>`; tap($('#webRe'), webConnect); ['#manual', '#rescan', '#qrBtn', '#wolList', '#getPc'].forEach(s => $(s).classList.add('hidden')); }
  else { renderPcs(); scan(); }
}
function webConnect() {
  const m = /[#&]k=([0-9a-f]+)/.exec(location.hash); if (m) { st.qk = m[1]; history.replaceState(null, '', location.pathname); }
  connect({ ip: location.hostname, port: +(location.port || 80) });
}

/* ---------- main frame ---------- */
$('#goDrive').innerHTML = ic('gamepad-2'); $('#goScreen').innerHTML = ic('monitor'); $('#goChat').insertAdjacentHTML('afterbegin', ic('messages-square')); $('#goSettings').innerHTML = ic('settings');
$$('.page .back').forEach(b => { b.innerHTML = ic('arrow-right'); tap(b, () => history.back()); });
let curPanel = '', curPage = '';
function showMain() {
  $('#connect').classList.add('hidden'); $('#main').classList.remove('hidden');
  $('#pcName').textContent = st.hi.name;
  renderDock(); renderSmart(); renderCtx(); padHint();
}
const DOCK = [['kb', 'كيبورد', 'keyboard'], ['media', 'ميديا', 'disc-3'], ['deck', 'اختصارات', 'layout-grid'], ['apps', 'البرامج', 'app-window'], ['power', 'الجهاز', 'power'], ['air', 'هوائي', 'wand-sparkles']];
function renderDock() {
  $('#dock').innerHTML = DOCK.map(d => `<button data-d="${d[0]}" class="${curPanel === d[0] || (d[0] === 'air' && S.air) ? 'on' : ''}">${ic(d[2])}<span>${d[1]}</span></button>`).join('');
  $$('#dock button').forEach(b => tap(b, () => {
    haptic(8);
    const d = b.dataset.d;
    if (d === 'kb') openKb();
    else if (d === 'air') toggleAir();
    else if (curPanel === d) closePanel();
    else openPanel(d);
  }));
}
function panelClosed() { curPanel = ''; $('#panel').classList.add('hidden'); $('#panel').classList.remove('full', 'solo'); $('#panelBody').innerHTML = ''; renderDock(); statsLoop(); presenterStop(); }
function openPanel(name) {
  const was = curPanel;
  curPanel = name; $('#panel').classList.remove('hidden', 'full');
  setSolo(name === 'media' && S.mediaPage);
  if (!was) pushLayer(panelClosed);
  renderDock(); drawPanel(); statsLoop();
}
const PANEL_T = { media: 'الميديا', deck: 'الاختصارات', apps: 'البرامج والنوافذ', power: 'الجهاز' };
// Panel as a full page of its own instead of sharing the screen with the touchpad.
function setSolo(on) {
  const p = $('#panel'); p.classList.toggle('solo', !!on); if (on) p.classList.remove('full');
  $('#soloT').textContent = PANEL_T[curPanel] || ''; const m = $('#mBig'); if (m) m.innerHTML = ic(on ? 'minimize-2' : 'maximize-2');
}
function soloSwitch(on) { setSolo(on); if (curPanel === 'media') { S.mediaPage = !!on; saveS(); } haptic(10); }
$('#soloBack').innerHTML = ic('arrow-right'); $('#soloMin').innerHTML = ic('minimize-2');
tap($('#soloBack'), () => closePanel());
tap($('#soloMin'), () => soloSwitch(false));
(function () { // swipe down on the page header = back to split view
  let y0 = null; const h = $('#soloHead');
  h.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
  h.addEventListener('touchend', e => { if (y0 === null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null; if (dy > 50) soloSwitch(false); });
})();
function closePanel() { if (!curPanel) return; panelClosed(); popLayer(panelClosed); }
function drawPanel() {
  const b = $('#panelBody'); b.scrollTop = 0;
  if (curPanel === 'media') renderMediaPanel(b);
  else if (curPanel === 'deck') renderDeck(b);
  else if (curPanel === 'apps') renderAppsPanel(b);
  else if (curPanel === 'power') renderPowerPanel(b);
}
// drag the handle: up = taller, down = smaller / close
(function () {
  let y0 = null;
  $('#grab').addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
  $('#grab').addEventListener('touchend', e => {
    if (y0 === null) return; const dy = e.changedTouches[0].clientY - y0; y0 = null;
    const p = $('#panel');
    if (dy < -160 || (dy < -30 && p.classList.contains('full'))) soloSwitch(true);
    else if (dy < -30) p.classList.add('full');
    else if (dy > 30) { if (p.classList.contains('full')) p.classList.remove('full'); else closePanel(); }
  });
  tap($('#grab'), () => $('#panel').classList.toggle('full'));
})();
function pageClosed(id) { return () => { $('#pg-' + id).classList.add('hidden'); if (curPage === id) curPage = ''; if (id === 'screen') screenActive(false); if (id === 'drive') drvStop(); }; }
const pageCloser = {};
function openPage(id) {
  if (curPage === id) return;
  closeKb();
  curPage = id; $('#pg-' + id).classList.remove('hidden');
  pageCloser[id] = pageClosed(id); pushLayer(pageCloser[id]);
  if (id === 'screen') screenActive(true);
  if (id === 'chat') openChat();
  if (id === 'settings') renderSettings();
  if (id === 'drive') drvStart();
}
function closeAll() {
  while (layers.length) { const f = layers.pop(); f(true); }
  closeSheet();
}
tap($('#goDrive'), () => openPage('drive'));
tap($('#goScreen'), () => openPage('screen'));
tap($('#goChat'), () => openPage('chat'));
tap($('#goSettings'), () => openPage('settings'));
tap($('#pcBtn'), () => openPage('settings'));

/* ---------- context: header line + smart strip ---------- */
const prettyApp = e => { e = (e || '').replace(/\.exe$/i, ''); return e ? e.charAt(0).toUpperCase() + e.slice(1) : ''; };
function setApp(exe, title) {
  st.exe = exe || ''; st.title = title || '';
  renderCtx(); renderSmart();
  if (curPanel === 'deck' && S.deckAuto) drawPanel();
}
// An administrator program is in front: Windows drops every click and key from the phone until it is not.
let admT;
function setAdm(on) {
  const el = $('#adm'), was = !el.classList.contains('hidden');
  if (!!on === was) return;
  clearTimeout(admT); el.classList.toggle('hidden', !on);
  if (!on) return;
  haptic(30);
  el.innerHTML = `${ic('lock')}<span><b>الماوس والكيبورد واقفين</b>البرنامج اللي قدامك شغال كأدمن، وويندوز مانع التحكم فيه</span><button>اخرج منه</button>`;
  tap($('button', el), () => {
    send({ t: 'unblock' }); $('button', el).textContent = 'ثواني…';
    clearTimeout(admT); admT = setTimeout(() => onUnblocked(false), 9000);
  });
}
function onUnblocked(ok) {
  clearTimeout(admT);
  if (ok) { setAdm(false); toast('تمام، الماوس رجع'); return; }
  const b = $('#adm button'); if (b) b.textContent = 'جرّب تاني';
  toast('ويندوز رافض. لازم يتقفل من عند الكمبيوتر');
}
const mediaLive = () => media.st === 'playing' || media.st === 'paused';
function renderCtx() {
  const el = $('#ctx'); if (!el) return;
  if (media.st === 'playing' && media.title) el.innerHTML = `<span class="eq"><i></i><i></i><i></i></span>${esc(media.title)}${media.artist ? ' — ' + esc(media.artist) : ''}`;
  else if (media.st === 'playing') el.innerHTML = `<span class="eq"><i></i><i></i><i></i></span>${esc(prettyApp(st.exe))} · شغال`;
  else el.textContent = [prettyApp(st.exe), st.title && st.title !== st.exe ? st.title : ''].filter(Boolean).join(' · ').slice(0, 80);
}
function curDeck() { return deckById(S.deckAuto ? matchDeck(st.exe, st.title) : S.deck); }
function renderSmart() {
  const el = $('#smart'); if (!el || !st.on) return;
  const d = curDeck();
  let label, color, items;
  if (d.id === 'general' && mediaLive()) {
    label = media.app || 'ميديا'; color = 'var(--acc)';
    items = [{ i: 'skip-back', f: () => mc('prev') }, { i: media.st === 'playing' ? 'pause' : 'play', f: togglePlay }, { i: 'skip-forward', f: () => mc('next') }, { i: media.muted ? 'volume-x' : 'volume-2', f: () => mc('mute') }];
  } else {
    label = d.name; color = d.color;
    items = (d.smart || []).map(n => d.btns.find(b => b.n === n)).filter(Boolean).map(b => ({ i: b.i === 'playpause' && mediaLive() ? (media.st === 'playing' ? 'pause' : 'play') : b.i, f: () => keys(b.k, 0, b.m), n: b.n }));
  }
  el.innerHTML = `<span class="sm lbl"><i style="background:${color}"></i>${esc(label)}</span><div class="smg">${items.map((x, k) => `<button class="sm" data-k="${k}" aria-label="${esc(x.n || '')}">${ic(x.i)}</button>`).join('')}</div>`;
  $$('#smart .smg .sm').forEach(b => tap(b, () => { items[+b.dataset.k].f(); flash(b); }));
}
function flash(b) { haptic(10); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 140); }

/* ---------- touchpad ---------- */
let mx = 0, my = 0, sx = 0, sy = 0, raf = 0, padHeld = false;
function flushMove() {
  raf = 0;
  if (mx || my) { send({ t: 'm', x: +mx.toFixed(2), y: +my.toFixed(2) }); mx = my = 0; }
  if (sx || sy) { send({ t: 's', x: +sx.toFixed(1), y: +sy.toFixed(1) }); sx = sy = 0; }
}
const queue = () => { if (!raf) raf = requestAnimationFrame(flushMove); };
function scrollBy(dx, dy) { const k = 3 * S.scroll * (S.natural ? 1 : -1); sx += -dx * k; sy += dy * k; queue(); }
function padHint() {
  $('#padHint').innerHTML = S.air ? `${ic('wand-sparkles')}امسك هنا وحرّك الموبايل<small>شيل صباعك عشان يقف · لمسة = كليك</small>`
    : `${ic('mouse-pointer-2')}حرّك صباعك هنا<small>لمسة = كليك · صباعين = كليك يمين وسكرول<br>3 صوابع = تبديل البرامج · صباعين دبل تاب = تشغيل/إيقاف</small>`;
  $('#padHint').classList.remove('gone');
  $('#airHud').classList.toggle('hidden', !S.air);
  $('#airHud').innerHTML = `<b>الماوس الهوائي شغال</b> · زرار الصوت + كليك · − كليك يمين`;
  $('#pad').classList.toggle('air', !!S.air);
  $('#mbtns').classList.toggle('hidden', !S.buttons);
  $('#padWrap').style.direction = S.lefty ? 'rtl' : 'ltr';
  $('#mbtns').style.direction = S.lefty ? 'rtl' : 'ltr';
  $('#mbtns .mid').innerHTML = ic('mouse');
}
// finger trail: a few fading dots, drawn only while there is something to draw
const trail = { pts: [], raf: 0, cv: $('#trail') };
function trailAdd(x, y) {
  const r = $('#pad').getBoundingClientRect();
  trail.pts.push({ x: x - r.left, y: y - r.top, t: performance.now() });
  if (trail.pts.length > 40) trail.pts.shift();
  if (!trail.raf) trail.raf = requestAnimationFrame(trailDraw);
}
function trailDraw() {
  const cv = trail.cv, dpr = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
  const now = performance.now(), col = getComputedStyle(document.documentElement).getPropertyValue('--acc').trim() || '#c4554e';
  trail.pts = trail.pts.filter(p => now - p.t < 420);
  trail.pts.forEach(p => { const a = 1 - (now - p.t) / 420; c.globalAlpha = a * .5; c.fillStyle = col; c.beginPath(); c.arc(p.x, p.y, 4 + a * 10, 0, 7); c.fill(); });
  trail.raf = trail.pts.length ? requestAnimationFrame(trailDraw) : 0;
}
(function initPad() {
  const pad = $('#pad');
  let last = null, total = 0, moved = false, t0 = 0, maxN = 0, mode = '', dragging = false, lockDrag = false, lastTap = 0, armDrag = false, lp = 0;
  let pinch0 = 0, pinchAcc = 0, sw = { x: 0, y: 0, mod: '', done: false }, lastT = 0, vy = 0, vx = 0, inert = 0, two = { t: 0, timer: 0 };
  const cent = ts => { let x = 0, y = 0; for (const t of ts) { x += t.clientX; y += t.clientY; } return { x: x / ts.length, y: y / ts.length }; };
  const dist = ts => ts.length < 2 ? 0 : Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
  function ripple(x, y) { const r = pad.getBoundingClientRect(), d = document.createElement('div'); d.className = 'ripple'; d.style.left = (x - r.left) + 'px'; d.style.top = (y - r.top) + 'px'; pad.appendChild(d); setTimeout(() => d.remove(), 360); }
  const setDrag = on => pad.classList.toggle('drag', on);
  const btnL = () => S.lefty ? 1 : 0, btnR = () => S.lefty ? 0 : 1;

  pad.addEventListener('touchstart', e => {
    e.preventDefault(); cancelAnimationFrame(inert); inert = 0;
    const ts = e.targetTouches, now = performance.now();
    if (ts.length === 1) {
      t0 = now; moved = false; total = 0; maxN = 1; mode = ''; pinchAcc = 0; sw = { x: 0, y: 0, mod: '', done: false };
      armDrag = now - lastTap < 280;
      clearTimeout(lp);
      if (!S.air) lp = setTimeout(() => { if (!moved && maxN === 1 && !dragging && !lockDrag) { lockDrag = true; send({ t: 'b', b: btnL(), d: 1 }); setDrag(true); haptic(35); toast('سحب مقفول — المس مرة عشان تفلت'); } }, 520);
      $('#padHint').classList.add('gone');
      padHeld = true; if (S.air) pad.classList.add('on');
    } else clearTimeout(lp);
    maxN = Math.max(maxN, ts.length);
    last = cent(ts); pinch0 = dist(ts); lastT = now;
  }, { passive: false });

  pad.addEventListener('touchmove', e => {
    e.preventDefault();
    const ts = e.targetTouches; if (!ts.length || !last) return;
    const c = cent(ts), now = performance.now(), dt = Math.max(now - lastT, 4);
    const dx = c.x - last.x, dy = c.y - last.y; last = c; lastT = now;
    total += Math.hypot(dx, dy);
    if (!moved && (total > 7 || (ts.length === 2 && Math.abs(dist(ts) - pinch0) > 14))) {
      moved = true; clearTimeout(lp);
      if (armDrag && ts.length === 1 && !lockDrag && !S.air) { dragging = true; send({ t: 'b', b: btnL(), d: 1 }); setDrag(true); }
    }
    if (!moved) return;
    if (ts.length === 1) {
      if (S.air) return; // in air mode the phone's motion moves the pointer
      trailAdd(c.x, c.y);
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
      if (!sw.mod && !sw.done && Math.abs(sw.x) > 45 && Math.abs(sw.x) > Math.abs(sw.y) * 1.3) { sw.mod = isMac() ? 'cmd' : 'alt'; send({ t: 'kd', k: [sw.mod] }); send({ t: 'k', k: sw.x > 0 ? ['tab'] : ['shift', 'tab'] }); sw.x = 0; haptic(); }
      else if (sw.mod && Math.abs(sw.x) > 70) { send({ t: 'k', k: sw.x > 0 ? ['tab'] : ['shift', 'tab'] }); sw.x = 0; haptic(); }
      else if (!sw.mod && !sw.done && Math.abs(sw.y) > 60 && Math.abs(sw.y) > Math.abs(sw.x) * 1.3) { sw.done = true; keys(sw.y < 0 ? ['win', 'tab'] : ['win', 'd']); haptic(); }
    }
  }, { passive: false });

  function end(e) {
    e.preventDefault();
    const ts = e.targetTouches, now = performance.now();
    if (ts.length) { last = cent(ts); pinch0 = dist(ts); lastT = now; return; }
    clearTimeout(lp); last = null; padHeld = false; pad.classList.remove('on');
    if (sw.mod) send({ t: 'ku', k: [sw.mod] });
    if (dragging) { dragging = false; send({ t: 'b', b: btnL(), d: 0 }); setDrag(false); }
    else if (!moved && now - t0 < 320) {
      const t = e.changedTouches[0];
      if (lockDrag) { lockDrag = false; send({ t: 'b', b: btnL(), d: 0 }); setDrag(false); }
      else if (maxN === 1) { send({ t: 'c', b: btnL(), n: 1 }); lastTap = now; ripple(t.clientX, t.clientY); }
      else if (maxN === 2) {
        // two-finger tap = right click; two quick two-finger taps = play/pause
        if (now - two.t < 380) { clearTimeout(two.timer); two.t = 0; togglePlay(); toast(media.st === 'playing' ? 'إيقاف' : 'تشغيل'); }
        else { two.t = now; const x = t.clientX, y = t.clientY; two.timer = setTimeout(() => { send({ t: 'c', b: btnR(), n: 1 }); ripple(x, y); }, 260); }
      }
      else send({ t: 'c', b: 2, n: 1 });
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

  const strip = $('#strip'); let sy0 = null;
  strip.addEventListener('touchstart', e => { e.preventDefault(); sy0 = e.targetTouches[0].clientY; }, { passive: false });
  strip.addEventListener('touchmove', e => { e.preventDefault(); const y = e.targetTouches[0].clientY; scrollBy(0, (y - sy0) * 1.4); sy0 = y; }, { passive: false });

  $$('#mbtns button, #vbtns button').forEach(b => {
    const n = () => { const x = +b.dataset.b; return S.lefty && x !== 2 ? 1 - x : x; };
    b.addEventListener('touchstart', e => { e.preventDefault(); b.classList.add('down'); send({ t: 'b', b: n(), d: 1 }); haptic(10); }, { passive: false });
    const up = e => { e.preventDefault(); b.classList.remove('down'); send({ t: 'b', b: n(), d: 0 }); };
    b.addEventListener('touchend', up, { passive: false }); b.addEventListener('touchcancel', up, { passive: false });
  });
})();

/* ---------- air mouse ----------
   Turning the phone left/right moves the pointer left/right whatever way it is held: we take the
   rotation around the direction of gravity (yaw). Tilting the top up/down is the rotation around the
   horizontal axis across the phone (pitch). Moves only while a finger holds the pad. */
const air = { yaw: 0, pitch: 0 };
function toggleAir() {
  S.air = !S.air;
  if (S.air && typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) DeviceMotionEvent.requestPermission().catch(() => {});
  padHint(); renderDock();
  toast(S.air ? 'امسك لوحة اللمس وحرّك الموبايل' : 'الماوس الهوائي اتقفل');
}
window.addEventListener('devicemotion', e => {
  if (!S.air || !st.on || !padHeld) return;
  const rr = e.rotationRate, g = e.accelerationIncludingGravity;
  if (!rr || !g || g.x == null) return;
  const gn = Math.hypot(g.x, g.y, g.z) || 1, gx = g.x / gn, gy = g.y / gn, gz = g.z / gn;
  const wx = rr.beta || 0, wy = rr.gamma || 0, wz = rr.alpha || 0; // deg/s around the device's x, y, z
  const yaw = wx * gx + wy * gy + wz * gz;
  const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  const p = ang === 90 ? [1, 0, 0] : (ang === 270 || ang === -90) ? [-1, 0, 0] : ang === 180 ? [0, -1, 0] : [0, 1, 0];
  let hx = p[1] * gz - p[2] * gy, hy = p[2] * gx - p[0] * gz, hz = p[0] * gy - p[1] * gx; const hn = Math.hypot(hx, hy, hz) || 1;
  const pitch = (wx * hx + wy * hy + wz * hz) / hn;
  air.yaw = air.yaw * 0.45 + yaw * 0.55; air.pitch = air.pitch * 0.45 + pitch * 0.55;
  const dt = Math.min((e.interval > 1 ? e.interval / 1000 : e.interval) || 0.016, 0.05);
  const dz = 1.5, gain = v => { const a = Math.abs(v); if (a < dz) return 0; const s = a - dz; return Math.sign(v) * s * (0.55 + Math.min(s / 70, 1.8)); };
  const k = 15 * S.speed * (S.airFlip ? -1 : 1);
  mx += -gain(air.yaw) * dt * k; my += -gain(air.pitch) * dt * k; queue();
});

/* ---------- driving ----------
   The phone is held sideways like a steering wheel. Its roll (turning it in the plane of the
   screen) comes from gravity, so it never drifts. The wheel can be limited to a turning speed so
   a quick flick winds like a real wheel. Pedals are on the screen (higher on the pedal = more),
   or tilting the top of the phone away / toward you. The PC turns all of this into keys or mouse. */
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
// Each game: its default PC keyboard keys. Button = [id, icon, key, kind, label]; kind: '' tap, hold, tog, blink.
const DGAMES = {
  ets2: { n: 'Euro Truck 2', ic: 'truck', mouse: true,
    top: [['gd', 'chevrons-down', 'ctrl', '', 'غيار −'], ['bl', 'arrow-big-left', '[', 'blink', 'شمال'], ['haz', 'triangle-alert', 'f', 'blink', 'انتظار'], ['br', 'arrow-big-right', ']', 'blink', 'يمين'], ['gu', 'chevrons-up', 'shift', '', 'غيار +']],
    bot: [['park', 'circle-parking', 'space', 'tog', 'فرامل يد'], ['lt', 'lightbulb', 'l', '', 'نور'], ['horn', 'megaphone', 'h', 'hold', 'كلاكس'], ['eng', 'key-round', 'e', '', 'موتور'], ['trl', 'link', 't', '', 'مقطورة'], ['cru', 'gauge', 'c', 'tog', 'مثبت'], ['cam', 'video', 'cam', '', 'كاميرا']] },
  fh: { n: 'Forza Horizon', ic: 'car-front',
    top: [['gd', 'chevrons-down', 'q', '', 'غيار −', 'x'], ['radp', 'chevron-left', '-', '', 'راديو', 'dl'], ['cam', 'video', 'tab', '', 'كاميرا', 'rb'], ['radn', 'chevron-right', '=', '', 'راديو', 'dr'], ['gu', 'chevrons-up', 'e', '', 'غيار +', 'b']],
    bot: [['hb', 'circle-parking', 'space', 'hold', 'فرامل يد', 'a'], ['rew', 'history', 'r', '', 'رجّع الزمن', 'y'], ['horn', 'megaphone', 'h', 'hold', 'كلاكس', 'ls'], ['back', 'undo-2', 'b', 'hold', 'ورايا', 'rs'], ['map', 'globe', 'm', '', 'خريطة', 'back'], ['menu', 'pause', 'esc', '', 'قايمة', 'start']] },
  gta: { n: 'GTA V', ic: 'car-front',
    top: [['rad', 'radio', '.', '', 'راديو', 'dl'], ['cine', 'clapperboard', 'r', '', 'سينما', 'b'], ['cam', 'video', 'v', '', 'كاميرا', 'back'], ['back', 'undo-2', 'c', 'hold', 'ورايا', 'rs']],
    bot: [['exit', 'log-out', 'f', '', 'انزل', 'y'], ['hb', 'circle-parking', 'space', 'hold', 'فرامل يد', 'rb'], ['lt', 'lightbulb', 'h', '', 'نور', 'dr'], ['horn', 'megaphone', 'e', 'hold', 'كلاكس', 'ls'], ['duck', 'chevron-down', 'x', 'hold', 'وطّي', 'a'], ['wpn', 'crosshair', 'tab', '', 'سلاح', 'x']] },
  sd: { n: 'Sleeping Dogs', ic: 'car-front',
    top: [['radp', 'chevron-left', 'left', '', 'راديو'], ['radn', 'chevron-right', 'right', '', 'راديو'], ['back', 'undo-2', 'v', 'hold', 'ورايا']],
    bot: [['exit', 'log-out', 'e', '', 'انزل'], ['hb', 'circle-parking', 'space', 'hold', 'فرامل يد'], ['ram', 'zap', 'shift', 'hold', 'خبط'], ['hij', 'rocket', 'q', 'hold', 'نطّ'], ['horn', 'megaphone', 'h', 'hold', 'كلاكس']] },
  dsf: { n: 'Driver SF', ic: 'car-front',
    top: [['shift', 'move', 'tab', '', 'Shift', 'a'], ['cam', 'video', 'c', '', 'كاميرا'], ['back', 'undo-2', 'v', 'hold', 'ورايا']],
    bot: [['hb', 'circle-parking', 'space', 'hold', 'فرامل يد', 'b'], ['boost', 'rocket', 'shift', 'hold', 'بوست', 'lsu'], ['ram', 'zap', 'ctrl', 'hold', 'خبط', 'lb'], ['horn', 'megaphone', 'h', 'hold', 'كلاكس']] },
  race: { n: 'لعبة تانية', ic: 'gamepad-2', mouse: true,
    top: [['nitro', 'zap', 'shift', 'hold', 'نيترو', 'b'], ['cam', 'video', 'c', '', 'كاميرا', 'rb'], ['reset', 'rotate-ccw', 'r', '', 'رجّع', 'y']],
    bot: [['hb', 'circle-parking', 'space', 'hold', 'فرامل يد', 'a'], ['horn', 'megaphone', 'h', 'hold', 'كلاكس', 'ls'], ['lt', 'lightbulb', 'l', '', 'نور', 'dr'], ['x1', 'circle-dot', 'e', '', 'زرار ١', 'x'], ['x2', 'circle-dot', 'f', '', 'زرار ٢', 'lb']] },
};
// Xbox controller buttons as the PC expects them (lsu = left stick pushed up)
const PADB = { du: 1, dd: 2, dl: 4, dr: 8, start: 16, back: 32, ls: 64, rs: 128, lb: 256, rb: 512, a: 4096, b: 8192, x: 16384, y: 32768, lsu: 65536 };
const PADN = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', back: 'View', start: 'Menu', ls: 'L3', rs: 'R3', du: '↑', dd: '↓', dl: '←', dr: '→', lsu: 'L↑' };
if (!S.drvPadInit) { S.drvMode = 'pad'; S.drvPadInit = true; }
if (!DGAMES[S.drvGame]) S.drvGame = 'ets2';
if (!S.drvMap) S.drvMap = {};
const DKEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'space', 'shift', 'ctrl', 'alt', 'tab', 'enter', 'esc', 'caps', 'left', 'right', 'up', 'down', '[', ']', ',', '.', '/', ';', "'", '-', '=', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12'];
const drvPad = () => S.drvMode === 'pad' && drv.padOK;
// what a button sends: the person's own choice, else the controller button in controller mode, else the game's key
const drvKey = b => (S.drvMap[S.drvGame] || {})[b[0]] || (drvPad() && b[5] ? 'pad:' + b[5] : b[2]);
const keyName = k => k.startsWith('pad:') ? PADN[k.slice(4)] : k;
const drv = { padOK: false, padBtn: 0, edit: false, on: false, ang: 0, zero: 0, out: 0, pitch: 0, pzero: null, gas: 0, brake: 0, t: 0, tick: null, lastT: 0, buzzSide: 0, cam: 0, tog: {} };
function drvRoll(g) { // how far the phone is turned like a wheel, in degrees, clockwise = right
  const o = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  const k = IOS ? -1 : 1;
  const a = Math.atan2(-g.x * k, g.y * k) * 180 / Math.PI + o;
  return ((a + 540) % 360) - 180;
}
window.addEventListener('devicemotion', e => {
  if (!drv.on) return;
  const g = e.accelerationIncludingGravity; if (!g || g.x == null) return;
  const gn = Math.hypot(g.x, g.y, g.z) || 1;
  const a = drvRoll(g);
  drv.ang = drv.ang + 0.5 * (((a - drv.ang + 540) % 360) - 180); // light smoothing of sensor noise
  drv.pitch = Math.asin(Math.max(-1, Math.min(1, (IOS ? -g.z : g.z) / gn))) * 180 / Math.PI;
  if (drv.pzero === null) drv.pzero = drv.pitch;
});
function drvStep() {
  const now = performance.now(), dt = Math.min((now - (drv.lastT || now)) / 1000, 0.1); drv.lastT = now;
  let a = ((drv.ang - drv.zero + 540) % 360) - 180; if (S.drvInvert) a = -a;
  const dead = S.drvDead, full = Math.max(S.drvAngle, dead + 5);
  let target = Math.abs(a) <= dead ? 0 : Math.sign(a) * Math.min(1, (Math.abs(a) - dead) / (full - dead));
  // turning speed: how fast the wheel may follow the phone (10 = instantly)
  const rate = S.drvRate >= 10 ? 99 : 0.6 + S.drvRate * 0.55; // full turns per second
  const d = target - drv.out, max = rate * dt;
  drv.out += Math.abs(d) <= max ? d : Math.sign(d) * max;
  // feel: a tick when passing the middle and when hitting full lock
  const side = Math.abs(drv.out) > 0.98 ? Math.sign(drv.out) * 2 : drv.out > 0.04 ? 1 : drv.out < -0.04 ? -1 : 0;
  if (side !== drv.buzzSide) { if (Math.abs(side) === 2 || side === 0) haptic(side === 0 ? 8 : 18); drv.buzzSide = side; }
  let gas = drv.gas, brake = drv.brake;
  if (S.drvPedal === 'tilt' && drv.pzero !== null) {
    const p = drv.pitch - drv.pzero, span = 22;
    gas = Math.max(gas, Math.min(1, Math.max(0, (p - 4) / span)));
    brake = Math.max(brake, Math.min(1, Math.max(0, (-p - 4) / span)));
  }
  send({ t: 'drv', x: +drv.out.toFixed(3), y: +gas.toFixed(2), v: +brake.toFixed(2), op: S.drvMode, s: S.drvKeys, n: S.drvRange, b: drv.padBtn });
  $('#dWheel').style.transform = `rotate(${drv.out * 135}deg)`;
  if (!drv.edit) $('#dVal').textContent = drv.out === 0 ? 'في النص' : (drv.out > 0 ? 'يمين ' : 'شمال ') + Math.round(Math.abs(drv.out) * 100) + '%';
  $('#dGas > i').style.height = gas * 100 + '%'; $('#dBrake > i').style.height = brake * 100 + '%';
}
function drvCenter() { drv.zero = drv.ang; drv.pzero = drv.pitch; drv.out = 0; haptic(20); toast('الدركسيون اتظبط على النص'); }
const DMODES = { pad: ['gamepad-2', 'دراع Xbox'], kb: ['keyboard', 'كيبورد'], mouse: ['mouse', 'ماوس'] };
const drvModes = () => (isMac() ? [] : ['pad']).concat(['kb'], DGAMES[S.drvGame].mouse ? ['mouse'] : []);
function drvHead() {
  $('#dGame').innerHTML = ic(DGAMES[S.drvGame].ic) + DGAMES[S.drvGame].n;
  if (!drvModes().includes(S.drvMode)) { S.drvMode = drvModes()[0]; saveS(); }
  const m = DMODES[S.drvMode];
  $('#dMode').innerHTML = ic(m[0]) + m[1] + (S.drvMode === 'pad' && !drv.padOK ? ' …' : '');
}
function drvPadMsg(m) {
  const was = drv.padOK; drv.padOK = !!m.ok;
  if (!drv.on) return;
  drvHead(); if (was !== drv.padOK) drvButtons();
  if (m.ok) { if (m.st === 'installed') { closeSheet(); toast('التعريف اتثبت — دراع Xbox شغال'); } return; }
  if (S.drvMode !== 'pad') return;
  if (!m.can) { S.drvMode = 'kb'; saveS(); drvHead(); toast('دراع Xbox للويندوز بس — هنكمل بالكيبورد'); return; }
  if (m.st === 'installing') { toast('بص على شاشة الكمبيوتر ووافق على رسالة ويندوز'); return; }
  sheet(`<h2>${m.st === 'failed' ? 'التعريف ماتثبتش' : 'محتاج تعريف دراع Xbox'}</h2>
    <p>عشان الدركسيون والبنزين يبقوا تدريجيين زي الحقيقة، الويندوز لازم يشوف الموبايل كدراع Xbox. ده بيحتاج تعريف صغير مجاني (ViGEmBus) يتثبت مرة واحدة.</p>
    <p>${m.st === 'failed' ? 'يا إما الرسالة اترفضت أو التثبيت ماكملش. جرّب تاني ووافق على رسالة ويندوز.' : 'لما تدوس «ثبّت»، ويندوز هيطلع رسالة تأكيد <b>على شاشة الكمبيوتر</b> — وافق عليها.'}</p>
    <div class="acts"><button class="btn alt" id="pKb">كمّل بالكيبورد</button><button class="btn" id="pIn">ثبّت التعريف</button></div>`, el => {
    tap($('#pIn', el), () => { send({ t: 'padinstall' }); $('#pIn', el).textContent = 'مستني موافقتك على الكمبيوتر…'; $('#pIn', el).disabled = true; });
    tap($('#pKb', el), () => { S.drvMode = 'kb'; saveS(); drvHead(); closeSheet(); });
  });
}
function drvButtons() {
  const G = DGAMES[S.drvGame];
  const html = list => list.map(b => `<button class="dbtn ${b[3]}${drv.tog[b[0]] ? ' on' : ''}" data-db="${b[0]}">${ic(b[1])}<span>${b[4]}</span></button>`).join('');
  $('#dTop').innerHTML = html(G.top); $('#dBot').innerHTML = html(G.bot);
  $$('#drive [data-db]').forEach(el => {
    const b = [...G.top, ...G.bot].find(x => x[0] === el.dataset.db);
    let key = drvKey(b);
    const down = e => {
      e.preventDefault(); haptic(12);
      if (drv.edit) { drvRemap(b); return; }
      el.classList.add('press');
      key = drvKey(b);
      if (key === 'cam') { const cams = ['1', '2', '3', '4', '6', '8']; key = cams[drv.cam = (drv.cam + 1) % cams.length]; toast('كاميرا ' + key); }
      const k = key;
      if (k.startsWith('pad:')) { const bit = PADB[k.slice(4)] || 0; drv.padBtn |= bit; if (b[3] !== 'hold') setTimeout(() => { drv.padBtn &= ~bit; }, 110); }
      else { send({ t: 'gkd', k: [k] }); if (b[3] !== 'hold') setTimeout(() => send({ t: 'gku', k: [k] }), 70); }
      if (b[3] === 'tog' || b[3] === 'blink') {
        drv.tog[b[0]] = !drv.tog[b[0]];
        if (b[3] === 'blink' && drv.tog[b[0]]) ['bl', 'br', 'haz'].forEach(x => { if (x !== b[0] && x !== 'haz' && b[0] !== 'haz') drv.tog[x] = false; });
        $$('#drive [data-db]').forEach(o => o.classList.toggle('on', !!drv.tog[o.dataset.db]));
      }
    };
    const up = e => { e.preventDefault(); if (drv.edit) return; el.classList.remove('press'); if (b[3] === 'hold') { if (key.startsWith('pad:')) drv.padBtn &= ~(PADB[key.slice(4)] || 0); else send({ t: 'gku', k: [key] }); } };
    el.addEventListener('touchstart', down, { passive: false }); el.addEventListener('touchend', up, { passive: false }); el.addEventListener('touchcancel', up, { passive: false });
    el.addEventListener('mousedown', down); el.addEventListener('mouseup', up);
  });
}
function drvPedals() {
  [['#dGas', 'gas'], ['#dBrake', 'brake']].forEach(([sel, k]) => {
    const el = $(sel); let id = null;
    const val = y => { const r = el.getBoundingClientRect(); const rel = Math.min(1, Math.max(0, (y - r.top) / r.height)); return drvPad() ? Math.min(1, Math.max(0.15, 1.2 - rel * 1.15)) : Math.min(1, Math.max(0.4, 1.25 - rel * 0.85)); };
    const on = v => { drv[k] = v; el.classList.toggle('on', v > 0); };
    el.addEventListener('touchstart', e => { e.preventDefault(); const t = e.changedTouches[0]; id = t.identifier; on(val(t.clientY)); haptic(10); }, { passive: false });
    el.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === id) on(val(t.clientY)); }, { passive: false });
    const end = e => { for (const t of e.changedTouches) if (t.identifier === id) { id = null; on(0); } };
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    el.addEventListener('mousedown', e => { on(val(e.clientY)); const mu = () => { on(0); removeEventListener('mouseup', mu); }; addEventListener('mouseup', mu); });
  });
}
let drvWired = false;
function drvStart() {
  if (!drvWired) {
    drvWired = true; drvPedals();
    $('#dCenter').innerHTML = ic('crosshair'); $('#dSet').innerHTML = ic('settings');
    $('#dRotate .rot').innerHTML = ic('smartphone');
    tap($('#dCenter'), drvCenter); tap($('#dSet'), drvSettings);
    tap($('#dGame'), drvPickGame);
    tap($('#dVal'), () => { if (drv.edit) drvEdit(false); });
    tap($('#dMode'), () => {
      const l = drvModes(); S.drvMode = l[(l.indexOf(S.drvMode) + 1) % l.length]; saveS(); drv.padBtn = 0; drvHead(); drvButtons();
      toast({ pad: 'دراع Xbox: دركسيون وبدالات تدريجية', kb: 'بأزرار الكيبورد', mouse: 'اللف بالماوس: فعّل Mouse steering في إعدادات اللعبة' }[S.drvMode]);
    });
    tap($('#dRotate'), () => $('#dRotate').classList.add('hidden'));
  }
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) DeviceMotionEvent.requestPermission().catch(() => {});
  drvHead(); drvButtons();
  drv.on = true; drv.out = 0; drv.lastT = 0; drv.pzero = null; drv.padBtn = 0; drv.padOK = false;
  nat('setOrientation', { mode: 'landscape' }).catch(() => {
    const el = document.documentElement;
    Promise.resolve(el.requestFullscreen && el.requestFullscreen()).then(() => screen.orientation.lock('landscape')).catch(() => {});
  });
  nat('keepAwake', { on: true }).catch(() => {});
  setTimeout(() => { $('#dRotate').classList.toggle('hidden', innerWidth > innerHeight); setTimeout(() => { drv.zero = drv.ang; drv.pzero = drv.pitch; }, 300); }, 500);
  clearInterval(drv.tick); drv.tick = setInterval(drvStep, 25);
}
function drvStop() {
  if (!drv.on) return;
  drvEdit(false);
  drv.on = false; clearInterval(drv.tick); drv.gas = drv.brake = 0;
  send({ t: 'drv', op: 'off' });
  nat('setOrientation', { mode: 'free' }).catch(() => { try { screen.orientation.unlock(); if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} });
  nativeState();
}
addEventListener('resize', () => { if (drv.on && innerWidth > innerHeight) $('#dRotate').classList.add('hidden'); });
function drvPickGame() {
  sheet(`<h2>بتلعب إيه؟</h2><p>كل لعبة ليها أزرارها. الأزرار متظبطة على مفاتيح الكيبورد الأصلية بتاعة اللعبة.</p>
    <div class="glist">${Object.entries(DGAMES).map(([k, g]) => `<button class="gitem ${S.drvGame === k ? 'on' : ''}" data-g="${k}">${ic(g.ic)}<b>${g.n}</b></button>`).join('')}</div>`, el => {
    $$('[data-g]', el).forEach(b => tap(b, () => { S.drvGame = b.dataset.g; saveS(); drv.tog = {}; drvHead(); drvButtons(); closeSheet(); }));
  });
}
function drvEdit(on) {
  drv.edit = on; $('#drive').classList.toggle('edit', on);
  if (on) $('#dVal').textContent = 'دوس على الزرار اللي عايز تغيّر مفتاحه · دوس هنا لما تخلص';
}
function drvRemap(b) {
  const cur = drvKey(b);
  sheet(`<h2>مفتاح «${b[4]}»</h2><p>اختار نفس المفتاح اللي اللعبة مستخدماه للزرار ده (تلاقيه في إعدادات التحكم في اللعبة). الأصلي: <b dir="ltr">${b[2] === 'cam' ? '1–8' : b[2]}</b>${b[5] ? ` · على الدراع: <b dir="ltr">${PADN[b[5]]}</b>` : ''}</p>
    ${drvPad() ? `<p><b>أزرار دراع Xbox</b></p><div class="kgrid" dir="ltr">${Object.keys(PADN).map(k => `<button class="chip ${'pad:' + k === cur ? 'on' : ''}" data-key="pad:${k}">${PADN[k]}</button>`).join('')}</div><p><b>مفاتيح الكيبورد</b></p>` : ''}
    <div class="kgrid" dir="ltr">${DKEYS.map(k => `<button class="chip ${k === cur ? 'on' : ''}" data-key="${k}">${k}</button>`).join('')}</div>
    <div class="acts"><button class="btn alt" id="kDef">رجّع الأصلي</button></div>`, el => {
    const set = k => { const m = S.drvMap[S.drvGame] || (S.drvMap[S.drvGame] = {}); if (k) m[b[0]] = k; else delete m[b[0]]; saveS(); closeSheet(); toast(k ? `«${b[4]}» بقى على ${keyName(k)}` : 'رجع للأصلي'); };
    $$('[data-key]', el).forEach(c => tap(c, () => set(c.dataset.key)));
    tap($('#kDef', el), () => set(''));
  });
}
function drvSettings() {
  const sl = (id, t, min, max, step, val, note) => `<div class="dsl"><label><span>${t}</span><b id="${id}V"></b></label><input class="drange" type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><small>${note}</small></div>`;
  const ch = (k, opts) => `<div class="chips" style="flex-wrap:wrap;margin:6px 0 2px">${opts.map(o => `<button class="chip ${S[k] === o[0] ? 'on' : ''}" data-k="${k}" data-v="${o[0]}">${o[1]}</button>`).join('')}</div>`;
  sheet(`<h2>ظبط السواقة</h2>
    ${sl('sAng', 'الحساسية', 10, 90, 1, 100 - S.drvAngle, 'قد إيه تميل الموبايل عشان الدركسيون يلف للآخر')}
    ${sl('sRate', 'سرعة لف الدركسيون', 1, 10, 1, S.drvRate, 'أبطأ = بيلف بالراحة زي دركسيون الشاحنة حتى لو لفّيت الموبايل بسرعة')}
    ${sl('sDead', 'منطقة النص', 0, 10, 1, S.drvDead, 'ميلة صغيرة حوالين النص مش بتلف، عشان العربية تمشي مستقيمة')}
    ${S.drvMode === 'mouse' ? sl('sRng', 'مدى الماوس', 100, 2000, 50, S.drvRange, 'لو الدركسيون في اللعبة مش بيوصل للآخر كبّره، ولو بيوصل بدري صغّره') : ''}
    <p style="margin-top:8px"><b>البنزين والفرامل</b></p>${ch('drvPedal', [['touch', 'بالضغط على الشاشة'], ['tilt', 'بالميل لقدام وورا']])}
    <p style="margin-top:8px"><b>أزرار اللعبة</b></p>${ch('drvKeys', [['wasd', 'W A S D'], ['arrows', 'الأسهم']])}
    <label class="row" style="margin-top:12px;gap:8px"><input type="checkbox" id="sInv" ${S.drvInvert ? 'checked' : ''}> <span>اعكس اتجاه اللف</span></label>
    <div class="acts"><button class="btn alt" id="sKeys">غيّر مفاتيح الأزرار</button><button class="btn" id="sOk">تمام</button></div>`, el => {
    tap($('#sKeys', el), () => { closeSheet(); drvEdit(true); });
    const upd = () => {
      S.drvAngle = 100 - +$('#sAng', el).value; S.drvRate = +$('#sRate', el).value; S.drvDead = +$('#sDead', el).value;
      if ($('#sRng', el)) S.drvRange = +$('#sRng', el).value;
      $('#sAngV', el).textContent = S.drvAngle + '° = لف كامل';
      $('#sRateV', el).textContent = S.drvRate >= 10 ? 'فوري' : S.drvRate;
      $('#sDeadV', el).textContent = S.drvDead + '°';
      if ($('#sRng', el)) $('#sRngV', el).textContent = S.drvRange;
      saveS();
    };
    $$('input[type=range]', el).forEach(i => i.addEventListener('input', upd)); upd();
    $$('[data-k]', el).forEach(b => tap(b, () => { S[b.dataset.k] = b.dataset.v; saveS(); if (b.dataset.k === 'drvPedal') drv.pzero = drv.pitch; $$(`[data-k=${b.dataset.k}]`, el).forEach(o => o.classList.toggle('on', o === b)); }));
    $('#sInv', el).onchange = e => { S.drvInvert = e.target.checked; saveS(); };
    tap($('#sOk', el), closeSheet);
  });
}

/* ---------- phone volume buttons ---------- */
let volStep = 0;
window.addEventListener('aswanyVolKey', e => {
  if (!st.on) return; const up = e.dir > 0;
  if (S.air) { send({ t: 'c', b: up ? (S.lefty ? 1 : 0) : (S.lefty ? 0 : 1), n: 1 }); haptic(15); return; }
  if (curPanel === 'media' && mediaSeg === 'show') { keys([up ? 'right' : 'left']); return; }
  setVolume((media.vol >= 0 ? media.vol : 50) + (up ? 4 : -4), true);
});

/* ---------- keyboard ---------- */
const kb = $('#kb'), SENT = '​​​​';
let kbPrev = SENT, mods = {}, kbOpen = false, typed = '', fRow = false;
const AR = 'ضصثقفغعهخحجدشسيبلاتنمكطئءؤرىةوزظذ', EN = "qwertyuiop[]asdfghjkl;'zxcvnm,./`";
function charKey(ch) {
  if (!ch) return null;
  if ('أإآٱ'.includes(ch)) ch = 'ا'; if (ch === 'ﻻ' || ch === 'لا') return 'b';
  const i = AR.indexOf(ch); if (i >= 0) ch = EN[i];
  ch = ch.toLowerCase();
  if (/^[a-z0-9]$/.test(ch) || "[];',./\\-=`".includes(ch)) return ch;
  if (ch === ' ') return 'space';
  return null;
}
function resetKb() { kb.value = SENT; kbPrev = SENT; try { kb.setSelectionRange(SENT.length, SENT.length); } catch (e) {} }
const activeMods = () => ['ctrl', 'alt', 'shift', 'win'].filter(m => mods[m]);
// A held Ctrl (finger still on it) stays on after a shortcut, like on a real keyboard; a tapped one is used once.
let heldMod = '', heldUsed = false, ghost = '';
function clearMods() { const h = heldMod; mods = {}; if (h) { mods[h] = true; heldUsed = true; } markMods(); }
kb.addEventListener('input', e => {
  const v = kb.value; let p = 0; const max = Math.min(v.length, kbPrev.length);
  while (p < max && v[p] === kbPrev[p]) p++;
  const removed = [...kbPrev.slice(p)].length; let added = v.slice(p).replace(/​/g, '');
  kbPrev = v;
  // Some phone keyboards still hold the letter of the last shortcut and hand it back with the next one.
  if (ghost && added) { if (e.isComposing && added.length === 2 && added[0] === ghost) added = added[1]; ghost = ''; }
  const am = activeMods(), word = added.trim() || added;
  // With Ctrl, Alt or Win on nobody is writing text: whatever the keyboard adds around it, the last letter is the shortcut.
  const ch = word.endsWith('لا') ? 'لا' : [...word].pop() || '';
  if (am.length && charKey(ch) && (word === ch || am.some(m => m !== 'shift'))) { shortcut(am, charKey(ch), ch); ghost = ch; resetKb(); return; }
  if (removed && !added && am.length) { shortcut(am, 'backspace', 'Backspace'); if (v.length < 2) resetKb(); return; }
  if (removed) { keys(['backspace'], removed); typed = [...typed].slice(0, -removed).join(''); }
  if (added) { send({ t: 'tx', s: added }); typed = (typed + added).slice(-60); if (am.length) clearMods(); }
  showTyped(typed);
  if (!e.isComposing && (v.length > 80 || v.length < 2)) resetKb();
});
function shortcut(am, k, label) { keys(am.concat(k)); clearMods(); showTyped(am.join('+') + '+' + label, true); }
kb.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); keys(activeMods().concat('enter')); typed = ''; showTyped(''); resetKb(); } });
kb.addEventListener('blur', () => { if (kbOpen) setTimeout(() => { if (kbOpen && document.activeElement !== kb) closeKb(); }, 250); });
function showTyped(t, combo) { const el = $('#kbar .typed'); if (el) el.innerHTML = t ? (combo ? 'اختصار: ' : 'بتكتب: ') + `<b>${esc(t)}</b>` : 'اكتب بكيبورد الموبايل (عربي، إنجليزي، أو بالصوت)'; }
const CTRL_ROW = [['a', 'تحديد الكل'], ['c', 'نسخ'], ['v', 'لصق'], ['x', 'قص'], ['z', 'تراجع'], ['y', 'إعادة'], ['s', 'حفظ'], ['f', 'بحث'], ['n', 'جديد'], ['t', 'تاب جديد'], ['w', 'قفل'], ['p', 'طباعة']];
function drawKbar() {
  const K = (label, k, cls) => `<button data-k="${esc(k)}" class="${cls || ''}">${label}</button>`;
  const ML = isMac() ? { ctrl: '⌘ Cmd', alt: '⌥ Opt', shift: '⇧ Shift', win: '⌃ Ctrl' } : { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', win: 'Win' };
  const M = m => `<button data-m="${m}">${ML[m]}</button>`;
  $('#kbar').innerHTML = `<div class="ktop"><button data-x="1" class="x" aria-label="اقفل الكيبورد">${ic('keyboard')}${ic('chevron-down')}</button><div class="typed"></div></div>
    <div class="krow cuts hidden">${CTRL_ROW.map(c => K(`${c[0].toUpperCase()}<small>${c[1]}</small>`, c[0])).join('')}</div>
    <div class="krow">${K('Esc', 'esc')}${K('Tab', 'tab')}${M('ctrl')}${M('alt')}${M('shift')}${M('win')}${K(ic('arrow-left'), 'left')}${K(ic('arrow-up'), 'up')}${K(ic('arrow-down'), 'down')}${K(ic('arrow-right'), 'right')}${K('Del', 'del')}${K('Home', 'home')}${K('End', 'end')}${K('PgUp', 'pgup')}${K('PgDn', 'pgdn')}<button data-f="1" class="${fRow ? 'on' : ''}">F1-12</button></div>
    ${fRow ? `<div class="krow">${Array.from({ length: 12 }, (_, i) => K('F' + (i + 1), 'f' + (i + 1))).join('')}</div>` : ''}`;
  showTyped(typed);
  $$('#kbar button').forEach(b => {
    const mod = b.dataset.m; let at = null, was = false;
    const act = () => {
      haptic(8);
      if (mod) { mods[mod] = !mods[mod]; markMods(); }
      else if (b.dataset.f) { fRow = !fRow; drawKbar(); }
      else if (b.dataset.x) closeKb();
      else if (activeMods().length) shortcut(activeMods(), b.dataset.k, b.dataset.k.toUpperCase());
      else keys([b.dataset.k]);
    };
    b.addEventListener('mousedown', e => e.preventDefault()); // the text box keeps the focus, so the phone's keyboard stays
    b.addEventListener('touchstart', e => {
      const t = e.changedTouches[0]; at = { x: t.clientX, y: t.clientY };
      if (mod) { was = !!mods[mod]; mods[mod] = true; heldMod = mod; heldUsed = false; markMods(); }
    }, { passive: true });
    const drop = () => { if (mod && heldMod === mod) heldMod = ''; const a = at; at = null; return a; };
    b.addEventListener('touchend', e => {
      const t = e.changedTouches[0], a = drop(); if (e.cancelable) e.preventDefault(); if (!a) return;
      if (Math.hypot(t.clientX - a.x, t.clientY - a.y) > 12) { if (mod) { mods[mod] = was; markMods(); } return; } // that was a scroll
      if (mod) { mods[mod] = !was && !heldUsed; haptic(8); markMods(); } else act();
    }, { passive: false });
    b.addEventListener('touchcancel', () => { if (drop() && mod) { mods[mod] = was; markMods(); } });
    b.addEventListener('click', e => { if (e.detail) act(); });
  });
  markMods();
}
function markMods() {
  $$('#kbar [data-m]').forEach(b => b.classList.toggle('on', !!mods[b.dataset.m]));
  const c = $('#kbar .cuts'); if (c && c.classList.toggle('hidden', !mods.ctrl)) c.scrollLeft = 0;
  placeKbar();
}
// The phone's own "hide keyboard" button (or Back) should close all of it, not leave our row behind.
let imeW = 0, imeFull = 0, imeUp = false;
function watchIme(vv) {
  if (!kbOpen || vv.scale > 1.01) return;
  if (vv.width !== imeW) { imeW = vv.width; imeFull = 0; imeUp = false; return; } // turned sideways: heights no longer compare
  if (!imeFull) return;
  if (vv.height < imeFull - 120) imeUp = true;
  else if (imeUp && vv.height > imeFull - 40) closeKb();
}
function placeKbar() {
  const vv = window.visualViewport; if (!vv) return;
  const off = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
  $('#kbar').style.bottom = off + 'px';
  const pad = kbOpen ? off + $('#kbar').offsetHeight : 0;
  ['#main', '#pg-screen'].forEach(s => { $(s).style.paddingBottom = pad ? pad + 'px' : ''; });
  $('#pg-screen').style.setProperty('--vkb', pad + 'px');
  if (curPage === 'screen') refit();
}
if (window.visualViewport) { visualViewport.addEventListener('resize', () => { watchIme(visualViewport); placeKbar(); }); visualViewport.addEventListener('scroll', placeKbar); }
function toggleKb() { kbOpen ? closeKb() : openKb(); }
function openKb() {
  if (curPanel) closePanel();
  const vv = window.visualViewport; if (vv) { imeW = vv.width; imeFull = vv.height; imeUp = false; }
  ghost = ''; $('#vKb').classList.add('on');
  kbOpen = true; typed = ''; $('#kbar').classList.remove('hidden'); $('#dock').classList.add('hidden'); drawKbar(); kb.style.pointerEvents = 'auto'; resetKb(); kb.focus(); setTimeout(placeKbar, 350);
}
function closeKb() { if (!kbOpen) return; kbOpen = false; heldMod = ''; $('#vKb').classList.remove('on'); kb.blur(); kb.style.pointerEvents = 'none'; $('#kbar').classList.add('hidden'); $('#dock').classList.remove('hidden'); mods = {}; ['#main', '#pg-screen'].forEach(s => { $(s).style.paddingBottom = ''; }); $('#pg-screen').style.setProperty('--vkb', '0px'); if (curPage === 'screen') refit(); }

/* ---------- shortcut decks ---------- */
const deckById = id => DECKS.find(d => d.id === id) || DECKS[0];
function matchDeck(exe, title) {
  exe = (exe || '').toLowerCase(); title = (title || '').toLowerCase();
  return (DECKS.find(d => (d.title || []).some(m => title.includes(m))) || DECKS.find(d => d.match.some(m => exe.includes(m))) || DECKS[0]).id;
}
const comboLabel = (k, m) => mapKeys(k || [], m).map(x => ({ ctrl: isMac() ? '⌃' : 'Ctrl', cmd: '⌘', alt: isMac() ? '⌥' : 'Alt', shift: '⇧', win: 'Win', space: 'Space', enter: '↵', left: '←', right: '→', up: '↑', down: '↓', esc: 'Esc' }[x] || x)).join(' ');
let jogView = false;
function renderDeck(el) {
  const d = curDeck(), id = d.id, cus = custom[id] || [];
  const jm = Math.min(S.jog[id] || 0, d.jog.length - 1);
  const head = `<div class="chips"><button class="chip ${S.deckAuto ? 'on' : ''}" data-d="auto">${ic('wand-sparkles')}تلقائي</button>${DECKS.map(x => `<button class="chip ${!S.deckAuto && x.id === id ? 'on' : ''}" data-d="${x.id}"><i class="c" style="background:${x.color}"></i>${esc(x.name)}</button>`).join('')}</div>
    <div class="deckhead"><span class="badge2" style="background:${d.color}">${ic(d.icon)}</span><span><b>${esc(d.name)}</b><small>${S.deckAuto ? 'بيتغير لوحده حسب اللي مفتوح على الكمبيوتر' : 'ثابت — اختار «تلقائي» عشان يتغير لوحده'}</small></span><span class="sp"></span>
    <button class="chip ${jogView ? 'on' : ''}" id="jogBtn">${ic('circle-dot')}العجلة</button><button class="chip" id="addBtn">${ic('plus')}زرار</button></div>`;
  if (jogView) {
    el.innerHTML = head + `<div class="jogwrap"><div id="jog"><i></i></div><div class="jogmodes">${d.jog.map((j, i) => `<button class="chip ${i === jm ? 'on' : ''}" data-j="${i}">${esc(j.n)}</button>`).join('')}</div></div>`;
  } else {
    const secs = d.sections.slice();
    if (cus.length) secs.push({ t: 'أزرارك', b: cus.map((b, i) => Object.assign({ cus: i }, b)) });
    el.innerHTML = head + `<div style="--kc:${d.color};display:flex;flex-direction:column;gap:12px">${secs.map((sec, si) => {
      const n = sec.b.length;
      return `<div class="sec"><h4>${esc(sec.t)}</h4><div class="sgrid ${sec.big ? 'big' : ''} ${sec.ltr ? 'ltr' : ''} ${n === 3 ? 'n3' : n === 2 ? 'n2' : ''}">${sec.b.map((b, bi) => {
        const icon = b.i === 'playpause' && mediaLive() ? (media.st === 'playing' ? 'pause' : 'play') : (b.i || (b.steps ? 'zap' : b.tx ? 'file-text' : b.url ? 'link' : 'keyboard'));
        const sub = b.cus !== undefined ? (b.steps ? 'ماكرو · ' + b.steps.length : b.k ? comboLabel(b.k) : b.tx ? 'نص' : 'لينك') : comboLabel(b.k, b.m);
        return `<button class="key ${b.i === 'playpause' ? 'hero' : ''} ${b.cus !== undefined ? 'custom' : ''}" data-s="${si}" data-b="${bi}">${ic(icon)}${esc(b.n)}<small>${esc(sub)}</small></button>`;
      }).join('')}</div></div>`;
    }).join('')}</div>`;
    $$('.key', el).forEach(btn => {
      const b = secs[+btn.dataset.s].b[+btn.dataset.b];
      if (b.cus !== undefined) {
        let lpT, held = false;
        btn.addEventListener('touchstart', () => { held = false; lpT = setTimeout(() => { held = true; haptic(30); delCustom(id, b.cus); }, 600); }, { passive: true });
        btn.addEventListener('touchend', () => clearTimeout(lpT)); btn.addEventListener('touchmove', () => clearTimeout(lpT), { passive: true });
        tap(btn, () => { if (held) return; runBtn(b); flash(btn); });
      } else tap(btn, () => { keys(b.k, 0, b.m); flash(btn); });
    });
  }
  $$('.chips .chip', el).forEach(c => tap(c, () => { if (c.dataset.d === 'auto') S.deckAuto = true; else { S.deckAuto = false; S.deck = c.dataset.d; } saveS(); drawPanel(); renderSmart(); }));
  tap($('#jogBtn', el), () => { jogView = !jogView; drawPanel(); });
  tap($('#addBtn', el), () => addCustom(id));
  $$('[data-j]', el).forEach(c => tap(c, () => { S.jog[id] = +c.dataset.j; saveS(); drawPanel(); }));
  if (jogView) initJog(d, jm);
}
async function runBtn(b) {
  if (b.steps) { for (const x of b.steps) { if (x.w) await sleep(x.w); else { runBtn(x); await sleep(x.url ? 1500 : 350); } } return; }
  if (b.k) keys(b.k); else if (b.tx) send({ t: 'tx', s: b.tx }); else if (b.url) send({ t: 'open', url: b.url });
}
function initJog(d, jm) {
  const jog = $('#jog'), dotEl = $('#jog i'); let a0 = null, acc = 0, rot = 0;
  const ang = t => { const r = jog.getBoundingClientRect(); return Math.atan2(t.clientY - (r.top + r.height / 2), t.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
  jog.addEventListener('touchstart', e => { e.preventDefault(); a0 = ang(e.targetTouches[0]); acc = 0; }, { passive: false });
  jog.addEventListener('touchmove', e => {
    e.preventDefault(); if (a0 === null) return;
    const a = ang(e.targetTouches[0]); let da = a - a0; if (da > 180) da -= 360; if (da < -180) da += 360; a0 = a;
    acc += da; rot += da; dotEl.style.transform = `rotate(${rot}deg)`;
    const m = d.jog[jm], stepDeg = m.s ? 9 : 14;
    while (Math.abs(acc) >= stepDeg) {
      const cw = acc > 0; acc -= (cw ? 1 : -1) * stepDeg;
      if (m.s) send({ t: 's', x: 0, y: cw ? -m.s / 2 : m.s / 2 }); else keys(cw ? m.cw : m.ccw);
      haptic(6);
    }
  }, { passive: false });
  jog.addEventListener('touchend', () => { a0 = null; });
}

const KEYLIST = ['a','b','c','d','e','f','g','h','i','j','k','l','m','n','o','p','q','r','s','t','u','v','w','x','y','z','0','1','2','3','4','5','6','7','8','9','enter','space','tab','esc','del','backspace','left','right','up','down','home','end','pgup','pgdn','[',']',';',"'",',','.','/','\\','-','=','`','f1','f2','f3','f4','f5','f6','f7','f8','f9','f10','f11','f12','num0','num1','num2','num3','num4','num5','num6','num7','num8','num9','prtsc','play','next','prev','mute','volup','voldown'];
const stepLabel = x => x.k ? comboLabel(x.k) : x.tx ? '“' + x.tx.slice(0, 14) + '”' : x.url ? x.url.replace(/^https?:\/\//, '').slice(0, 18) : 'استنى ' + (x.w / 1000) + 'ث';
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
      (custom[id] = custom[id] || []).push(b); save('custom', custom); closeSheet(); drawPanel();
    });
  });
}
function delCustom(id, i) {
  const b = custom[id][i];
  sheet(`<h2>تمسح «${esc(b.n)}»؟</h2><div class="acts"><button class="btn alt" id="dNo">لأ</button><button class="btn" id="dOk">امسح</button></div>`, el => {
    tap($('#dNo', el), closeSheet); tap($('#dOk', el), () => { custom[id].splice(i, 1); save('custom', custom); closeSheet(); drawPanel(); });
  });
}

/* ---------- media: real state from the computer ---------- */
const media = { st: '', title: '', artist: '', app: '', pos: 0, dur: 0, vol: -1, muted: false, canSeek: false, art: '', artId: '', at: 0 };
let optimistic = 0, volHold = 0, mediaSeg = 'media';
function onMedia(m) {
  const now = Date.now();
  const keepSt = now < optimistic, keepVol = now < volHold;
  const st0 = media.st, vol0 = media.vol, muted0 = media.muted;
  Object.assign(media, m, { at: now });
  if (keepSt) media.st = st0;
  if (keepVol) { media.vol = vol0; media.muted = muted0; }
  if (m.art) { media.art = m.art === '-' ? '' : m.art; artAccent(media.art); }
  if (m.artId === '' ) { media.art = ''; artAccent(''); }
  nat('setRemoteVolume', { vol: media.vol }).catch(() => {});
  renderCtx(); renderSmart();
  if (curPanel === 'media') updateMediaUI();
}
function togglePlay() {
  media.st = media.st === 'playing' ? 'paused' : 'playing'; optimistic = Date.now() + 1500;
  mc('toggle'); renderCtx(); renderSmart(); if (curPanel === 'media') updateMediaUI(); haptic(15);
}
let volSendT = 0, volPending = null;
function setVolume(v, fromKeys) {
  v = clamp(Math.round(v), 0, 100);
  media.vol = v; media.muted = false; volHold = Date.now() + 1200;
  volPending = v;
  if (!volSendT) volSendT = setTimeout(() => { volSendT = 0; if (volPending !== null) { mc('vol', volPending); volPending = null; } }, 80);
  if (curPanel === 'media') updateMediaUI();
  if (fromKeys) { toast('صوت الكمبيوتر ' + v + '%'); haptic(8); }
  nat('setRemoteVolume', { vol: v }).catch(() => {});
}
// App color: a fixed theme, or taken from the cover art of what is playing.
const THEMES = { red: ['#c4554e', '#9E3E39', 'أحمر'], blue: ['#4f8ff7', '#2b5fb8', 'أزرق'], green: ['#34c27b', '#1f7f50', 'أخضر'], purple: ['#a970ff', '#6b3fc4', 'بنفسجي'], orange: ['#f5a524', '#b8730a', 'برتقالي'], pink: ['#ff5c9a', '#b8306a', 'بينك'] };
const setAcc = (a, b) => { document.documentElement.style.setProperty('--acc', a); document.documentElement.style.setProperty('--acc2', b); };
function applyTheme() { if (S.theme === 'art') artAccent(media.art); else { const t = THEMES[S.theme] || THEMES.red; setAcc(t[0], t[1]); } }
function artAccent(src) {
  if (S.theme !== 'art') return applyTheme();
  const set = setAcc;
  if (!src) { set('#c4554e', '#9E3E39'); return; }
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 24; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
      const d = x.getImageData(0, 0, 24, 24).data; let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); if (mx < 60 || mx - mn < 40) continue; const w = mx - mn; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w; }
      if (!n) { set('#c4554e', '#9E3E39'); return; }
      r /= n; g /= n; b /= n; const L = Math.max(r, g, b), k = L < 200 ? 200 / L : 1;
      const f = v => Math.round(clamp(v * k, 0, 255));
      set(`rgb(${f(r)},${f(g)},${f(b)})`, `rgb(${Math.round(f(r) * .62)},${Math.round(f(g) * .62)},${Math.round(f(b) * .62)})`);
    } catch (e) { set('#c4554e', '#9E3E39'); }
  };
  img.onerror = () => set('#c4554e', '#9E3E39');
  img.src = src;
}
function curPos() { return media.st === 'playing' ? Math.min(media.pos + (Date.now() - media.at) / 1000, media.dur || 1e9) : media.pos; }
let mediaTick = 0;
function renderMediaPanel(el) {
  clearInterval(mediaTick);
  if (mediaSeg === 'show') { renderPresenter(el); return; }
  el.innerHTML = `<div class="mediaGlow"></div>
    <div class="np"><div class="npArt" id="npArt"></div><div class="npInfo"><b id="npT"></b><small id="npA"></small><span class="npApp" id="npApp"></span></div><button class="ib mbig" id="mBig" aria-label="صفحة كاملة"></button></div>
    <div class="prog"><span id="npCur">0:00</span><div class="track" id="npTrack"><i id="npFill"></i><b id="npKnob"></b></div><span id="npDur">0:00</span></div>
    <div class="wheelbox"><button class="seekb" id="wB10" aria-label="-10">${ic('back10')}</button>
      <div id="wheel"><div class="band"></div><svg class="arc" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" stroke="#ffffff12" stroke-width="7"/><circle id="wArc" cx="50" cy="50" r="45" stroke="var(--acc)" stroke-width="7" stroke-dasharray="0 283"/></svg>
        <div id="wInner"><button class="wb" id="wMute" style="left:50%;top:15%"></button><button class="wb" id="wPrev" style="left:15%;top:50%">${ic('skip-back')}</button><button class="wb" id="wNext" style="left:85%;top:50%">${ic('skip-forward')}</button><button id="wPlay"></button></div>
        <span class="wtip" id="wTip"></span></div>
      <button class="seekb" id="wF10" aria-label="+10">${ic('fwd10')}</button></div>
    <div class="volchip"><span class="chip" id="volChip"></span></div>
    <div class="chips"><button class="chip" data-k="f">${ic('maximize')}ملء الشاشة</button><button class="chip" data-k="c">${ic('captions')}ترجمة</button><button class="chip" id="toShow">${ic('presentation')}عرض تقديمي</button><button class="chip" data-k="esc">${ic('x')}Esc</button></div>`;
  $('#mBig').innerHTML = ic($('#panel').classList.contains('solo') ? 'minimize-2' : 'maximize-2');
  tap($('#mBig'), () => soloSwitch(!$('#panel').classList.contains('solo')));
  tap($('#wPlay'), togglePlay);
  tap($('#wPrev'), () => { mc('prev'); haptic(12); });
  tap($('#wNext'), () => { mc('next'); haptic(12); });
  tap($('#wMute'), () => { media.muted = !media.muted; volHold = Date.now() + 1200; mc('mute'); updateMediaUI(); haptic(12); });
  tap($('#wB10'), () => { mc('seek', -10); media.pos = Math.max(0, curPos() - 10); media.at = Date.now(); updateMediaUI(); haptic(12); });
  tap($('#wF10'), () => { mc('seek', 10); media.pos = curPos() + 10; media.at = Date.now(); updateMediaUI(); haptic(12); });
  $$('.chips [data-k]', el).forEach(b => tap(b, () => { keys([b.dataset.k]); flash(b); }));
  tap($('#toShow'), () => { mediaSeg = 'show'; drawPanel(); });
  initWheel(); initTrack();
  updateMediaUI();
  mediaTick = setInterval(() => { if (curPanel === 'media' && media.st === 'playing') updateTime(); }, 500);
}
function updateTime() {
  const p = curPos(), d = media.dur;
  const cur = $('#npCur'); if (!cur) return;
  cur.textContent = fmtT(p); $('#npDur').textContent = d ? fmtT(d) : '--:--';
  const f = d ? clamp(p / d, 0, 1) * 100 : 0;
  $('#npFill').style.width = f + '%'; $('#npKnob').style.left = f + '%';
  $('#npTrack').classList.toggle('off', !media.canSeek || !d);
}
function updateMediaUI() {
  if (!$('#npT')) return;
  const live = mediaLive();
  $('#npT').textContent = media.title || (media.st === 'playing' ? 'في صوت شغال على الكمبيوتر' : 'مفيش حاجة شغالة');
  $('#npA').textContent = media.artist || (media.title ? '' : 'شغّل أغنية أو فيديو على الكمبيوتر');
  $('#npApp').innerHTML = media.app ? ic('music') + esc(media.app) + (media.st === 'playing' ? ' · شغال' : media.st === 'paused' ? ' · واقف' : '') : '';
  const art = $('#npArt'); art.style.backgroundImage = media.art ? `url("${media.art.replace(/"/g, '%22')}")` : ''; art.innerHTML = media.art ? '' : ic('music');
  const playing = media.st === 'playing';
  $('#wPlay').innerHTML = ic(playing ? 'pause' : 'play'); $('#wPlay').classList.toggle('playing', playing);
  $('#wMute').innerHTML = ic(media.muted ? 'volume-x' : 'volume-2'); $('#wMute').classList.toggle('on', media.muted);
  const v = media.vol >= 0 ? media.vol : 0;
  $('#wArc').setAttribute('stroke-dasharray', `${(media.muted ? 0 : v) / 100 * 282.7} 283`);
  $('#volChip').innerHTML = media.vol < 0 ? `${ic('volume-2')}لفّ الحلقة عشان تغيّر الصوت` : media.muted ? `${ic('volume-x')}الصوت مكتوم · ${v}%` : `${ic('volume-2')}الصوت ${v}% · لفّ الحلقة الخارجية`;
  $('#volChip').classList.toggle('on', media.vol >= 0 && !media.muted);
  $$('#wB10,#wF10').forEach(b => b.style.opacity = live || !media.st ? 1 : .5);
  updateTime();
}
// Outer ring: turn to change the volume. Touches inside the inner disc are left to its buttons.
function initWheel() {
  const w = $('#wheel'), tip = $('#wTip');
  let a0 = null, acc = 0, v0 = 0, lastHapt = 0;
  const geo = t => { const r = w.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2; return { a: Math.atan2(t.clientY - cy, t.clientX - cx) * 180 / Math.PI, d: Math.hypot(t.clientX - cx, t.clientY - cy), R: r.width / 2 }; };
  w.addEventListener('touchstart', e => {
    const g = geo(e.targetTouches[0]);
    if (g.d < g.R - 34) { a0 = null; return; } // inside the inner disc
    e.preventDefault(); a0 = g.a; acc = 0; v0 = media.vol >= 0 ? media.vol : 50; lastHapt = v0;
    tip.textContent = v0 + '%'; tip.classList.add('show');
  }, { passive: false });
  w.addEventListener('touchmove', e => {
    if (a0 === null) return; e.preventDefault();
    const g = geo(e.targetTouches[0]); let da = g.a - a0; if (da > 180) da -= 360; if (da < -180) da += 360; a0 = g.a; acc += da;
    const v = clamp(Math.round(v0 + acc / 3.6), 0, 100);
    if (v !== media.vol) { setVolume(v); tip.textContent = v + '%'; if (Math.abs(v - lastHapt) >= 5) { haptic(5); lastHapt = v; } }
  }, { passive: false });
  const end = () => { a0 = null; setTimeout(() => tip.classList.remove('show'), 500); };
  w.addEventListener('touchend', end); w.addEventListener('touchcancel', end);
}
function initTrack() {
  const t = $('#npTrack'); let on = false;
  const at = x => { const r = t.getBoundingClientRect(); return clamp((x - r.left) / r.width, 0, 1); };
  const show = f => { $('#npFill').style.width = f * 100 + '%'; $('#npKnob').style.left = f * 100 + '%'; $('#npCur').textContent = fmtT(f * media.dur); };
  t.addEventListener('touchstart', e => { if (!media.canSeek || !media.dur) return; e.preventDefault(); on = true; show(at(e.touches[0].clientX)); }, { passive: false });
  t.addEventListener('touchmove', e => { if (!on) return; e.preventDefault(); show(at(e.touches[0].clientX)); }, { passive: false });
  t.addEventListener('touchend', e => { if (!on) return; on = false; const s = at(e.changedTouches[0].clientX) * media.dur; mc('seekto', s); media.pos = s; media.at = Date.now(); haptic(10); });
}

/* presentation mode inside the media panel */
const tm = { run: false, left: 0, iv: 0, mins: 10 };
function presenterStop() { if (mediaSeg === 'show' && !tm.run) mediaSeg = 'media'; }
function renderPresenter(el) {
  el.innerHTML = `<div class="phd"><button class="chip" id="backMedia">${ic('arrow-right')}الميديا</button><span class="sp"></span><b>عرض تقديمي</b></div>
    <div class="row" style="min-height:150px;direction:ltr"><button class="slide prev" data-k="left">${ic('chevron-left')}السابق</button><button class="slide next" data-k="right">التالي${ic('chevron-right')}</button></div>
    <div class="chips"><button class="chip" data-k="f5">${ic('presentation')}ابدأ العرض</button><button class="chip" data-k="shift f5">${ic('play')}من هنا</button><button class="chip" data-k="b">${ic('moon')}شاشة سودا</button><button class="chip" data-k="esc">${ic('square-x')}إنهاء</button></div>
    <div class="card"><h3>${ic('timer')}تايمر العرض</h3><div class="timer" id="tmV">00:00</div>
      <div class="chips" style="justify-content:center;margin:8px 0">${[5, 10, 15, 20, 30, 45].map(n => `<button class="chip ${tm.mins === n ? 'on' : ''}" data-min="${n}">${n} د</button>`).join('')}</div>
      <div class="row"><button class="btn block" id="tmGo">${tm.run ? 'إيقاف مؤقت' : 'ابدأ'}</button><button class="btn alt" id="tmRe">تصفير</button></div>
      <p class="note">الموبايل هيهتز قبل النهاية بدقيقة وعند انتهاء الوقت. زراير الصوت في الموبايل بتقلّب السلايدات.</p></div>`;
  tap($('#backMedia'), () => { mediaSeg = 'media'; drawPanel(); });
  $$('[data-k]', el).forEach(b => tap(b, () => { keys(b.dataset.k.split(' ')); flash(b); }));
  $$('[data-min]', el).forEach(b => tap(b, () => { tm.mins = +b.dataset.min; tm.run = false; clearInterval(tm.iv); tm.left = tm.mins * 60; drawPanel(); }));
  if (!tm.left && !tm.run) tm.left = tm.mins * 60;
  tap($('#tmGo'), () => { tm.run = !tm.run; clearInterval(tm.iv); if (tm.run) { tm.end = Date.now() + tm.left * 1000; tm.iv = setInterval(tick, 500); } drawPanel(); });
  tap($('#tmRe'), () => { tm.run = false; clearInterval(tm.iv); tm.left = tm.mins * 60; tm.w1 = tm.w0 = false; drawPanel(); });
  drawTimer();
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

/* ---------- apps & windows ---------- */
let appsAll = null, winsAll = [];
const avatar = n => `<span class="av" style="background:hsl(${hue(n)} 55% 42%)">${esc((n || '?').trim().charAt(0).toUpperCase())}</span>`;
function renderAppsPanel(el) {
  el.innerHTML = `<div class="phd"><b>النوافذ المفتوحة</b><span class="sp"></span><button class="ib" id="winRe">${ic('refresh-cw')}</button></div>
    <div class="list" id="winList"><div class="empty">...</div></div>
    <div class="phd"><b>شغّل برنامج</b></div><input id="appQ" placeholder="دوّر على برنامج..." style="width:100%">
    <div class="list" id="appList"></div>`;
  tap($('#winRe'), () => send({ t: 'wins' }));
  $('#appQ').addEventListener('input', drawApps);
  send({ t: 'wins' }); if (!appsAll) send({ t: 'apps' }); else drawApps();
}
function renderWins(list) {
  winsAll = list; const el = $('#winList'); if (!el) return;
  el.innerHTML = list.length ? list.map((w, i) => { const app = prettyApp(w.exe) || w.title; return `<button data-i="${i}">${avatar(app)}<span class="t">${esc(w.title)}<small>${esc(app)}</small></span><span class="xx" data-x="${i}">${ic('x')}</span></button>`; }).join('') : '<div class="empty">مفيش نوافذ مفتوحة</div>';
  $$('button', el).forEach(b => tap(b, e => {
    const w = list[+b.dataset.i], x = e.target.closest('[data-x]');
    if (x) { send({ t: 'winop', h: w.h, op: 'close' }); b.style.opacity = .4; setTimeout(() => send({ t: 'wins' }), 600); }
    else { send({ t: 'focus', h: w.h }); haptic(10); toast('اتفتحت على الكمبيوتر'); }
  }));
}
function drawApps() {
  const el = $('#appList'), q = ($('#appQ') || {}).value || ''; if (!el) return;
  if (!appsAll) { el.innerHTML = '<div class="empty">...</div>'; return; }
  const f = appsAll.map((a, i) => ({ a, i })).filter(x => !q || x.a.name.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 14 : 6);
  el.innerHTML = f.map(x => `<button data-i="${x.i}">${avatar(x.a.name)}<span class="t">${esc(x.a.name)}</span>${ic('rocket')}</button>`).join('') || '<div class="empty">مفيش برنامج بالاسم ده</div>';
  $$('button', el).forEach(b => tap(b, () => { send({ t: 'launch', i: +b.dataset.i }); haptic(10); toast('بيفتح على الكمبيوتر...'); }));
}

/* ---------- power & stats ---------- */
let statsT, renderWatch = { on: false, hot: 0, cool: 0, armed: false }, shutdownAt = load('offAt', 0), lastStats = null;
const gauge = (id, v, label, color) => `<div class="gauge" id="${id}"><svg viewBox="0 0 70 70"><circle cx="35" cy="35" r="29" stroke="#ffffff12"/><circle class="gc" cx="35" cy="35" r="29" stroke="${color}" stroke-dasharray="${v / 100 * 182} 182" stroke-linecap="round"/></svg><span class="gv">${v < 0 ? '—' : v + '%'}</span><span class="gl">${label}</span></div>`;
function renderPowerPanel(el) {
  const s = lastStats || { cpu: 0, ram: 0, batt: -1 };
  const offTxt = shutdownAt > Date.now() ? `الجهاز هيطفي الساعة ${new Date(shutdownAt).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })}` : '';
  el.innerHTML = `<div class="gauges">${gauge('gCpu', s.cpu, 'البروسيسور', 'var(--acc)')}${gauge('gRam', s.ram, 'الرام', '#5b8def')}${gauge('gBat', s.batt, s.batt < 0 ? 'كمبيوتر مكتبي' : 'البطارية', '#4fc08a')}</div>
    <div class="pgrid"><button class="pk" data-p="lock">${ic('lock')}قفل</button><button class="pk" data-p="screenoff">${ic('monitor-off')}اطفي الشاشة</button><button class="pk" data-p="sleep">${ic('moon')}سكون</button>
    <button class="pk danger" data-p="restart">${ic('rotate-cw')}ريستارت</button><button class="pk danger" data-p="off">${ic('power')}اطفي</button><button class="pk" data-p="timer">${ic('hourglass')}اطفي بعد...</button></div>
    ${offTxt ? `<div class="banner">${ic('hourglass')}${offTxt}<button class="btn" id="offCancel">إلغاء</button></div>` : ''}
    <button class="sw ${renderWatch.on ? 'on' : ''}" id="rw"><span>${ic('bell-ring')} نبّهني لما الريندر يخلص<small id="rwState">${renderWatch.on ? (renderWatch.armed ? 'شايف إن الجهاز شغال على حاجة تقيلة — هنبّهك أول ما يخلص' : 'مستني الريندر يبدأ...') : 'سيب التطبيق مفتوح، والموبايل هيرن ويهتز أول ما الجهاز يهدى'}</small></span><i class="tg"></i></button>
    ${st.rs ? `<button class="sw" id="rsApp"><span>${ic('rotate-cw')} أعد تشغيل Aswany Remote<small>لو التحكم معلّق. البرنامج بس اللي هيقفل ويفتح، مش الكمبيوتر</small></span></button>` : ''}`;
  $$('[data-p]', el).forEach(b => tap(b, () => power(b.dataset.p)));
  tap($('#offCancel', el), () => send({ t: 'pow', op: 'cancel' }));
  if (st.rs) tap($('#rsApp', el), askRestart);
  tap($('#rw', el), () => { renderWatch = { on: !renderWatch.on, hot: 0, cool: 0, armed: false }; drawPanel(); statsLoop(); if (renderWatch.on) toast('تمام — سيب التطبيق مفتوح'); });
}
function statsLoop() {
  clearInterval(statsT);
  if (!st.on || !(curPanel === 'power' || renderWatch.on)) return;
  send({ t: 'stats' }); statsT = setInterval(() => send({ t: 'stats' }), 2000);
}
function onStats(v) {
  lastStats = v;
  const g = (id, val) => { const e = $('#' + id); if (!e) return; $('.gc', e).setAttribute('stroke-dasharray', `${Math.max(0, val) / 100 * 182} 182`); $('.gv', e).textContent = val < 0 ? '—' : val + '%'; };
  g('gCpu', v.cpu); g('gRam', v.ram); g('gBat', v.batt);
  const bl = $('#gBat .gl'); if (bl) bl.textContent = v.batt < 0 ? 'كمبيوتر مكتبي' : 'البطارية' + (v.ac ? ' · بيشحن' : '');
  if (renderWatch.on) {
    if (v.cpu >= 45) { renderWatch.hot++; renderWatch.cool = 0; if (renderWatch.hot >= 3) renderWatch.armed = true; }
    else if (v.cpu < 20) { renderWatch.cool++; if (renderWatch.armed && renderWatch.cool >= 5) renderDone(); }
    else renderWatch.cool = 0;
    const s = $('#rwState'); if (s) s.textContent = renderWatch.armed ? 'شايف إن الجهاز شغال على حاجة تقيلة — هنبّهك أول ما يخلص' : 'مستني الريندر يبدأ...';
  }
}
function renderDone() {
  renderWatch = { on: false, hot: 0, cool: 0, armed: false };
  nat('vibrate', { ms: 1500 }).catch(() => { try { navigator.vibrate([500, 200, 500, 200, 500]); } catch (e) {} });
  try { const a = new (window.AudioContext || window.webkitAudioContext)(); [0, .25, .5].forEach((t, i) => { const o = a.createOscillator(), g = a.createGain(); o.frequency.value = 660 + i * 220; g.gain.setValueAtTime(.25, a.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + t + .22); o.connect(g); g.connect(a.destination); o.start(a.currentTime + t); o.stop(a.currentTime + t + .23); }); } catch (e) {}
  sheet(`<h2>الريندر خلص</h2><p>الكمبيوتر هدي — استهلاك البروسيسور نزل. تقدر تروح تشوف شغلك.</p><div class="acts"><button class="btn" id="rdOk">تمام</button></div>`, el => tap($('#rdOk', el), closeSheet));
  if (curPanel === 'power') drawPanel(); statsLoop();
}
function power(op) {
  if (op === 'lock' || op === 'screenoff' || op === 'sleep') { send({ t: 'pow', op }); haptic(20); toast('تمام'); return; }
  if (op === 'timer') {
    sheet(`<h2>اطفي الكمبيوتر بعد...</h2><p>مفيد لو سايب ريندر أو فيلم شغال وهتنام.</p><div class="pgrid">${[15, 30, 45, 60, 90, 120].map(m => `<button class="pk" data-m="${m}">${ic('hourglass')}${m < 60 ? m + ' دقيقة' : (m / 60) + ' ساعة'}</button>`).join('')}</div><div class="acts"><button class="btn alt" id="pNo">إلغاء</button></div>`, el => {
      $$('[data-m]', el).forEach(b => tap(b, () => { send({ t: 'pow', op: 'off', after: +b.dataset.m * 60 }); closeSheet(); }));
      tap($('#pNo', el), closeSheet);
    }); return;
  }
  const name = op === 'off' ? 'تطفي الكمبيوتر' : 'تعمل ريستارت';
  sheet(`<h2>متأكد إنك عايز ${name}؟</h2><p>أي شغل مش محفوظ ممكن يضيع.</p><div class="acts"><button class="btn alt" id="pNo">لأ</button><button class="btn" id="pOk">أيوه</button></div>`, el => {
    tap($('#pNo', el), closeSheet); tap($('#pOk', el), () => { send({ t: 'pow', op, after: 5 }); closeSheet(); });
  });
}
function askRestart() {
  sheet(`<h2>تعيد تشغيل Aswany Remote؟</h2><p>الاتصال هيفصل كام ثانية ويرجع لوحده. شغلك المفتوح على الكمبيوتر مش هيتأثر.</p><div class="acts"><button class="btn alt" id="pNo">لأ</button><button class="btn" id="pOk">أيوه</button></div>`, el => {
    tap($('#pNo', el), closeSheet); tap($('#pOk', el), () => { send({ t: 'restart' }); haptic(20); closeSheet(); });
  });
}
function onRestart(m) {
  if (m.ok) restartAt = Date.now(); else toast(m.err || 'معرفش يعيد التشغيل');
}
function onPow(m) {
  if (m.op === 'cancel') { shutdownAt = 0; save('offAt', 0); toast(m.ok ? 'اتلغى' : 'مفيش إطفاء متجدول'); }
  else if (m.op === 'off' && m.ok && m.after > 60) { shutdownAt = Date.now() + m.after * 1000; save('offAt', shutdownAt); toast('تمام، اتظبط'); }
  else if (!m.ok) toast('الأمر ما اتنفذش');
  if (curPanel === 'power') drawPanel();
}

/* ---------- screen view ---------- */
let shotMeta = null, shotBusy = false, shotOn = false, shotURL = '', vw = { s: 1, x: 0, y: 0, fit: 1, iw: 0, ih: 0, px: .5, py: .5 }, shotT, shotMon = 0, shotCount = 1, fpsN = 0, fpsT = 0;
$('#vQ').innerHTML = ic('scan-line'); $('#vKb').innerHTML = ic('keyboard') + 'كيبورد'; $('#vWide').innerHTML = ic('rectangle-horizontal') + 'بالعرض'; $('#vShot').innerHTML = ic('camera') + 'صوّرها'; $('#vPeek').innerHTML = ic('chevron-left');
tap($('#vKb'), toggleKb); $('#vKb').addEventListener('mousedown', e => e.preventDefault());
tap($('#vQ'), () => { S.shotQ = (S.shotQ + 1) % 3; saveS(); rails(true); toast(['جودة خفيفة (أسرع)', 'جودة متوسطة', 'جودة عالية'][S.shotQ]); });
tap($('#vFit'), () => { if (vw.s > vw.fit * 1.01) { vw.s = vw.fit; center(); } else { vw.s = fillScale(); lookAt(vw.px, vw.py, .5); } applyView(); rails(true); });
tap($('#vShot'), () => { rails(true); send({ t: 'chatshot' }); toast('اتصوّرت — هتلاقيها في المشاركة', { label: 'افتح', fn: () => { history.back(); setTimeout(() => openPage('chat'), 50); } }); });
tap($('#vMon'), () => { shotMon = shotCount > 1 ? (shotMon + 1) % (shotCount + 1) : 0; drawMon(); rails(true); haptic(10); });
tap($('#vPeek'), () => rails(true));
function drawMon() { $('#vMon').classList.toggle('one', shotCount < 2); $('#vMon').innerHTML = ic('monitor') + (shotCount > 1 ? (shotMon ? `شاشة ${shotMon} من ${shotCount}` : 'تتبع الماوس') : 'شاشة واحدة'); }

/* Phone held sideways: the picture gets the whole phone, without Android's own bars. */
const wideQ = matchMedia('(orientation:landscape) and (max-height:620px)'), RAIL = 72;
let immersed = false, railT, fitT;
function syncWide() {
  const on = curPage === 'screen' && wideQ.matches;
  if (on !== immersed) { immersed = on; nat('immersive', { on }).catch(() => {}); }
  refit();
}
wideQ.addEventListener('change', syncWide);
// Turns the picture sideways even when the phone's auto-rotate is off. Back returns to upright.
tap($('#vWide'), () => {
  pushLayer(leaveWide);
  nat('setOrientation', { mode: 'wide' }).catch(() => {
    const el = document.documentElement;
    Promise.resolve(el.requestFullscreen ? el.requestFullscreen() : Promise.reject()).then(() => screen.orientation.lock('landscape')).catch(() => { popLayer(leaveWide); toast('لف الموبايل بالعرض'); });
  });
});
function leaveWide() { nat('setOrientation', { mode: 'free' }).catch(() => { try { screen.orientation.unlock(); if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {} }); }
// Buttons that sit on top of the picture hide after a moment; beside it they always stay.
function rails(show) {
  const p = $('#pg-screen'); clearTimeout(railT); p.classList.toggle('bare', !show);
  if (show && p.classList.contains('over')) railT = setTimeout(() => p.classList.add('bare'), 3500);
}
function screenActive(on) {
  shotOn = on && st.on; clearTimeout(shotT);
  syncWide();
  if (!on) return;
  drawMon(); requestShot();
}
function requestShot() {
  if (!shotOn || shotBusy || document.hidden) return;
  shotBusy = true; const q = [[720, 45], [1200, 60], [1800, 72]][S.shotQ];
  send({ t: 'shot', w: q[0], q: q[1], mon: shotMon });
  clearTimeout(shotT); shotT = setTimeout(() => { shotBusy = false; requestShot(); }, 4000);
}
function shotErr(e) { shotBusy = false; const m = $('#viewMsg'); m.classList.remove('hidden'); m.textContent = 'مش قادر يجيب الشاشة: ' + e; $('#vLive').classList.remove('on'); clearTimeout(shotT); shotT = setTimeout(requestShot, 2500); }
function onFrame(blob) {
  const img = $('#viewImg'); shotBusy = false; clearTimeout(shotT);
  if (!shotMeta || !shotOn) return;
  const url = URL.createObjectURL(blob), meta = shotMeta;
  img.onload = () => {
    if (shotURL) URL.revokeObjectURL(shotURL); shotURL = url;
    $('#viewMsg').classList.add('hidden');
    if (meta.count && meta.count !== shotCount) { shotCount = meta.count; drawMon(); }
    if (vw.iw !== meta.w || vw.ih !== meta.h) { vw.iw = meta.w; vw.ih = meta.h; fitView(); }
    const c = $('#viewCur');
    const inside = meta.cx >= 0 && meta.cy >= 0 && meta.cx <= meta.sw && meta.cy <= meta.sh;
    c.classList.toggle('hidden', !inside);
    c.style.left = (vw.x + meta.cx / meta.sw * vw.iw * vw.s) + 'px'; c.style.top = (vw.y + meta.cy / meta.sh * vw.ih * vw.s) + 'px';
    fpsN++; const now = performance.now(); if (now - fpsT > 1000) { $('#vLive span').textContent = Math.round(fpsN * 1000 / (now - fpsT)) + ' fps'; fpsN = 0; fpsT = now; }
    $('#vLive').classList.add('on');
    shotT = setTimeout(requestShot, 40);
  };
  img.src = url;
}
function fitView() {
  const v = $('#view'), W = v.clientWidth, H = v.clientHeight, p = $('#pg-screen');
  if (!vw.iw || !W || !H) return;
  vw.fit = Math.min(W / vw.iw, H / vw.ih); vw.s = vw.fit; center();
  const gap = wideQ.matches ? (W - vw.iw * vw.fit) / 2 : 0;
  vw.tight = gap < RAIL; p.style.setProperty('--vgap', Math.max(gap, RAIL) + 'px');
  // Typing leaves only a strip above the keyboard: show the place that was tapped, at a readable size.
  const typing = kbOpen && wideQ.matches; p.classList.toggle('typing', typing);
  if (typing) { vw.s = fillScale(); lookAt(vw.px, vw.py, .5); }
  applyView(); rails(true);
}
function refit() { clearTimeout(fitT); fitT = setTimeout(() => { if (curPage === 'screen') fitView(); }, 120); }
const fillScale = () => { const v = $('#view'); return Math.min(Math.max(v.clientWidth / vw.iw, v.clientHeight / vw.ih), vw.fit * 6) || vw.fit; };
function center() { const v = $('#view'); vw.x = (v.clientWidth - vw.iw * vw.s) / 2; vw.y = (v.clientHeight - vw.ih * vw.s) / 2; }
function lookAt(nx, ny, at) { const v = $('#view'); vw.x = v.clientWidth / 2 - nx * vw.iw * vw.s; vw.y = v.clientHeight * at - ny * vw.ih * vw.s; clampView(); }
function clampView() { // sideways, an edge of the picture can be pulled out from under the buttons
  const v = $('#view'), W = v.clientWidth, H = v.clientHeight, w = vw.iw * vw.s, h = vw.ih * vw.s, r = wideQ.matches && !kbOpen ? RAIL : 0;
  vw.x = w <= W + 1 && vw.s <= vw.fit * 1.01 ? (W - w) / 2 : clamp(vw.x, Math.min(W - w - r, (W - w) / 2), Math.max(r, (W - w) / 2));
  vw.y = h <= H ? (H - h) / 2 : clamp(vw.y, H - h, 0);
}
function applyView() {
  const i = $('#viewImg'), big = vw.s > vw.fit * 1.01;
  i.style.width = vw.iw + 'px'; i.style.height = vw.ih + 'px'; i.style.transform = `translate(${vw.x}px,${vw.y}px) scale(${vw.s})`;
  $('#pg-screen').classList.toggle('over', wideQ.matches && (big || vw.tight));
  if (vw.big !== big || !$('#vFit').firstChild) { vw.big = big; $('#vFit').innerHTML = big ? ic('minimize-2') + 'كلها' : ic('maximize-2') + 'كبّرها'; }
}
window.addEventListener('resize', refit);
(function initView() {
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
      clampView(); applyView(); rails(true); moved = true;
    }
  }, { passive: false });
  v.addEventListener('touchend', e => {
    e.preventDefault(); if (e.targetTouches.length) return; clearTimeout(lp);
    const now = performance.now();
    if (n === 1 && !moved && !longDone && now - t0 < 400) { const q = norm(p0); if (inside(q)) { vw.px = q.x; vw.py = q.y; const dbl = now - lastTap < 320; send({ t: 'abs', x: +q.x.toFixed(4), y: +q.y.toFixed(4), c: dbl ? 3 : 1 }); lastTap = dbl ? 0 : now; haptic(10); } }
    n = 0;
  }, { passive: false });
})();
// Back from the background: the line may have died while the phone slept, so ask and give it 2.5 s.
document.addEventListener('visibilitychange', () => {
  if (st.on) send({ t: 'bg', n: document.hidden ? 1 : 0 }); // so the PC's log can tell "app closed" from "line cut"
  if (document.hidden || !st.on || !ws) return;
  const sock = ws, t = Date.now(); lastRx = t;
  send({ t: 'ping', n: t % 1e9 });
  setTimeout(() => { if (ws === sock && st.on && lastRx === t) sock.drop(); }, 2500);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { requestShot(); setTimeout(pushPhoneClip, 500); if (st.want && !st.on && ws && ws.readyState > 1) lost(); } });

/* ---------- sharing chat ---------- */
let chat = [], unread = 0;
const uploads = [];
const chatKey = () => 'chat.' + (st.hi ? st.hi.id : '');
function loadChat() { chat = load(chatKey(), []); renderChat(); }
function saveChat() { save(chatKey(), chat.slice(-150)); }
const chatSeq = () => chat.reduce((a, m) => Math.max(a, m.seq || 0), 0);
function onChatList(m) {
  if (m.full) chat = m.list || [];
  else (m.list || []).forEach(x => { if (!chat.some(y => y.id === x.id)) chat.push(x); });
  chat.sort((a, b) => a.seq - b.seq); saveChat(); renderChat();
}
function onChatMsg(x) {
  if (chat.some(y => y.id === x.id)) return;
  chat.push(x); saveChat();
  if (curPage === 'chat') { renderChat(); if (x.from === 'pc') haptic(15); }
  else if (x.from === 'pc') {
    unread++; drawBadge(); haptic(25);
    toast(x.kind === 'file' ? 'ملف من الكمبيوتر: ' + x.name : 'رسالة من الكمبيوتر', { label: 'افتح', fn: () => openPage('chat') });
  }
}
function drawBadge() { const b = $('#chatBadge'); b.textContent = unread > 9 ? '9+' : unread; b.classList.toggle('hidden', !unread); }
const fileUrl = (id, dlq) => `${base()}/chatfile?sid=${st.sid}&id=${id}${dlq ? '&dl=1' : ''}`;
const linkify = t => esc(t).replace(/https?:\/\/[^\s<]+/g, u => `<a data-u="${u}">${u}</a>`);
const fileIcon = n => { const e = (n.split('.').pop() || '').toLowerCase(); return /^(mp4|mov|mkv|avi|webm|m4v)$/.test(e) ? 'file-video' : /^(mp3|wav|m4a|aac|flac|ogg)$/.test(e) ? 'file-audio' : /^(zip|rar|7z|tar|gz)$/.test(e) ? 'file-archive' : /^(pdf|doc|docx|txt|rtf|xls|xlsx|ppt|pptx|md)$/.test(e) ? 'file-text' : 'file'; };
function dayLabel(ts) { const d = new Date(ts * 1000), t = new Date(); const y = new Date(t - 864e5); return d.toDateString() === t.toDateString() ? 'النهارده' : d.toDateString() === y.toDateString() ? 'امبارح' : d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' }); }
const hhmm = ts => new Date(ts * 1000).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' });
function renderChat() {
  const el = $('#chatList'); if (!el || curPage !== 'chat') return;
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  if (!chat.length && !uploads.length) {
    el.innerHTML = `<div class="chatEmpty">${ic('messages-square')}<p>ابعت نص أو لينك أو صور وملفات للكمبيوتر، وأي حاجة تتبعت من الكمبيوتر هتظهر هنا.</p></div>`;
  } else {
    let lastDay = '', html = '';
    chat.forEach((m, i) => {
      const dl = dayLabel(m.at); if (dl !== lastDay) { html += `<span class="day">${dl}</span>`; lastDay = dl; }
      const me = m.from === 'phone', who = me ? '' : 'الكمبيوتر · ';
      let body = '', acts = '';
      if (m.kind === 'text') {
        body = `<div class="bub">${linkify(m.text)}</div>`;
        const u = urlIn(m.text);
        acts = `<div class="bact">${u ? `<button data-open="${i}">${ic('external-link')}${me ? 'افتح على الكمبيوتر' : 'افتح'}</button>` : ''}<button data-copy="${i}">${ic('copy')}انسخ</button></div>`;
      } else if (m.img) {
        body = `<div class="bimg" data-view="${i}"><img loading="lazy" src="${fileUrl(m.id)}" alt=""></div>`;
        acts = `<div class="bact"><button data-dl="${i}">${ic('download')}${me ? 'نزّل تاني' : 'احفظ على الموبايل'}</button></div>`;
      } else {
        body = `<div class="bfile"><span class="fi">${ic(fileIcon(m.name))}</span><span class="fn"><b>${esc(m.name)}</b><small>${fsize(m.size)}${me ? ' · في Downloads / Aswany Remote' : ''}</small></span></div>`;
        acts = me ? '' : `<div class="bact"><button data-dl="${i}">${ic('download')}نزّل على الموبايل</button></div>`;
      }
      html += `<div class="msg ${me ? 'me' : 'pc'}">${body}${acts}<div class="meta">${who}${hhmm(m.at)}${me ? ' ✓' : ''}</div></div>`;
    });
    uploads.forEach(u => { html += `<div class="msg me"><div class="bfile"><span class="fi">${ic(fileIcon(u.name))}</span><span class="fn"><b>${esc(u.name)}</b><small>${u.err ? 'فشل الإرسال' : 'بيتبعت… ' + u.pct + '%'}</small><div class="upbar"><i style="width:${u.pct}%"></i></div></span></div></div>`; });
    el.innerHTML = html;
  }
  if (near || !el.dataset.init) { el.scrollTop = el.scrollHeight; el.dataset.init = 1; }
  $$('[data-u]', el).forEach(a => tap(a, () => openUrl(a.dataset.u)));
  $$('[data-open]', el).forEach(b => tap(b, () => { const m = chat[+b.dataset.open], u = urlIn(m.text); if (m.from === 'phone') { send({ t: 'open', url: u }); toast('اتفتح على الكمبيوتر'); } else openUrl(u); }));
  $$('[data-copy]', el).forEach(b => tap(b, () => { const t = chat[+b.dataset.copy].text; lastClip = t; save('lastClip', t); copyText(t); }));
  $$('[data-dl]', el).forEach(b => tap(b, () => { const m = chat[+b.dataset.dl]; dl(fileUrl(m.id, true), m.name); }));
  $$('[data-view]', el).forEach(b => tap(b, () => viewImage(chat[+b.dataset.view])));
  $$('img', el).forEach(img => img.addEventListener('load', () => { if (near) el.scrollTop = el.scrollHeight; }, { once: true }));
}
function viewImage(m) {
  $('#viewerImg').src = fileUrl(m.id); $('#viewer').classList.remove('hidden');
  const close = () => $('#viewer').classList.add('hidden');
  pushLayer(close);
  $('#viewerX').onclick = () => history.back();
  $('#viewerSave').onclick = () => dl(fileUrl(m.id, true), m.name);
}
function openChat() {
  unread = 0; drawBadge();
  $('#chatSub').textContent = st.hi ? st.hi.name + ' · متصل' : '';
  $('#chatList').dataset.init = '';
  renderChat();
  if (st.on) send({ t: 'chatlist', seq: chatSeq() });
}
$('#chatFiles').innerHTML = ic('folder-open'); $('#chatShot').innerHTML = ic('camera');
$('#attach').innerHTML = ic('paperclip'); $('#chatSend').innerHTML = ic('send');
$('#chatQuick').innerHTML = `<button class="chip" id="qClip">${ic('clipboard-paste')}ابعت الكليببورد</button><button class="chip" id="qGet">${ic('copy')}هات كليببورد الكمبيوتر</button><button class="chip" id="qShot">${ic('camera')}صوّر شاشة الكمبيوتر</button>`;
tap($('#chatShot'), () => { send({ t: 'chatshot' }); toast('بيصوّر الشاشة...'); });
tap($('#qShot'), () => { send({ t: 'chatshot' }); toast('بيصوّر الشاشة...'); });
tap($('#qGet'), () => send({ t: 'clip', op: 'get' }));
tap($('#qClip'), async () => {
  let t = '';
  try { t = (await nat('clipboardRead')).text || ''; } catch (e) { try { t = await navigator.clipboard.readText(); } catch (e2) {} }
  if (!t) { toast('مفيش حاجة منسوخة على الموبايل'); return; }
  send({ t: 'chat', s: t }); send({ t: 'clip', op: 'set', s: t, quiet: true });
});
tap($('#chatFiles'), () => { fsOpen = true; sheet('<div class="empty">...</div>'); send({ t: 'ls', path: load('fsLast', '') }); });
tap($('#attach'), () => $('#filePick').click());
const chatIn = $('#chatIn');
chatIn.addEventListener('input', () => { chatIn.style.height = 'auto'; chatIn.style.height = Math.min(chatIn.scrollHeight, 120) + 'px'; });
$('#composer').addEventListener('submit', e => { e.preventDefault(); sendChatText(); });
tap($('#chatSend'), sendChatText);
function sendChatText() {
  const t = chatIn.value.trim(); if (!t || !st.on) return;
  send({ t: 'chat', s: t }); chatIn.value = ''; chatIn.style.height = 'auto'; haptic(10);
}
$('#filePick').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length || !st.on) return;
  for (const f of files) {
    const u = { name: f.name, pct: 0 }; uploads.push(u); renderChat();
    try {
      await new Promise((res, rej) => {
        const x = new XMLHttpRequest();
        x.open('POST', `${base()}/upload?sid=${st.sid}&name=${encodeURIComponent(f.name)}`);
        x.upload.onprogress = ev => { if (ev.lengthComputable) { u.pct = Math.round(ev.loaded / ev.total * 100); const now = Date.now(); if (!u.t || now - u.t > 250) { u.t = now; renderChat(); } } };
        x.onload = () => x.status === 200 ? res() : rej(new Error(x.status)); x.onerror = () => rej(new Error('net')); x.send(f);
      });
      uploads.splice(uploads.indexOf(u), 1);
    } catch (err) { u.err = true; renderChat(); setTimeout(() => { uploads.splice(uploads.indexOf(u), 1); renderChat(); }, 4000); toast('فشل إرسال ' + f.name); }
    renderChat();
  }
  haptic(30);
});

/* ---------- PC file browser ---------- */
let fsOpen = false;
function renderFs(m) {
  if (!fsOpen || $('#sheetBg').classList.contains('hidden')) { fsOpen = false; return; }
  if (m.err && m.path) { toast(m.err); if (!$('#fsList')) send({ t: 'ls', path: '' }); return; }
  save('fsLast', m.path || '');
  const list = m.list || [];
  $('#sheet').innerHTML = `<h2>ملفات الكمبيوتر</h2><div class="fspath">${esc(m.path || 'اختار مكان')}</div>
    ${m.path ? `<button class="fsrow" data-up="1">${ic('arrow-up')}<span class="t">..</span></button>` : ''}
    <div id="fsList">${list.map((e, i) => `<button class="fsrow" data-i="${i}">${ic(e.d ? 'folder' : fileIcon(e.n))}<span class="t">${esc(e.n)}</span>${e.d ? '' : `<small>${fsize(e.s)}</small>`}</button>`).join('') || '<div class="empty">الفولدر فاضي</div>'}</div>
    ${m.more ? '<div class="empty">في ملفات أكتر — ادخل فولدر أصغر</div>' : ''}<div class="acts"><button class="btn alt" id="fsX">قفل</button></div>`;
  $('#sheet').scrollTop = 0;
  const up = $('#sheet [data-up]'); if (up) tap(up, () => send({ t: 'ls', path: m.parent || '' }));
  $$('#fsList .fsrow').forEach(b => tap(b, () => { const e = list[+b.dataset.i]; if (e.d) send({ t: 'ls', path: e.p }); else { dl(`${base()}/file?sid=${st.sid}&path=${encodeURIComponent(e.p)}`, e.n); haptic(15); } }));
  tap($('#fsX'), closeSheet);
}

/* ---------- settings page ---------- */
const sw = (id, on, title, sub) => `<button class="sw ${on ? 'on' : ''}" id="${id}"><span>${title}${sub ? `<small>${sub}</small>` : ''}</span><i class="tg"></i></button>`;
function renderSettings() {
  const el = $('#setBody'); const since = st.on ? '' : '';
  el.innerHTML = `${updBanner}
  <div class="card"><h3>${ic('laptop')}${esc(st.hi ? st.hi.name : '')}</h3>
    <div class="kv"><span>العنوان</span><b dir="ltr">${esc(st.pc ? st.pc.ip : '')}</b></div><div class="kv"><span>النظام</span><b>${isMac() ? 'ماك' : 'ويندوز'}</b></div><div class="kv"><span>سرعة الاستجابة</span><b dir="ltr">${st.ping ? st.ping + ' ms' : '—'}</b></div>
    <div class="row" style="margin-top:10px"><button class="btn alt block" id="dc">${ic('unplug')}اقطع الاتصال</button><button class="btn alt block" id="forget">${ic('trash-2')}انسى الكمبيوتر</button></div></div>
  <div class="card"><h3>${ic('sparkles')}لون التطبيق</h3><div class="chips" style="flex-wrap:wrap">${Object.entries(THEMES).map(([k, t]) => `<button class="chip ${S.theme === k ? 'on' : ''}" data-th="${k}"><i class="c" style="background:${t[0]}"></i>${t[2]}</button>`).join('')}<button class="chip ${S.theme === 'art' ? 'on' : ''}" data-th="art">${ic('image')}لون صورة الأغنية</button></div><p class="note">«لون صورة الأغنية» بيغيّر ألوان الميديا ولوحة اللمس حسب غلاف اللي شغال.</p></div>
  <div class="card"><h3>${ic('disc-3')}الميديا تفتح</h3><div class="chips"><button class="chip ${S.mediaPage ? '' : 'on'}" data-mp="0">${ic('rectangle-horizontal')}نص الشاشة مع لوحة اللمس</button><button class="chip ${S.mediaPage ? 'on' : ''}" data-mp="1">${ic('maximize-2')}صفحة كاملة</button></div><p class="note">وفي أي لوحة: اسحبها لفوق أوي تبقى صفحة كاملة، واسحب العنوان لتحت ترجع نص الشاشة.</p></div>
  <div class="card"><h3>${ic('mouse-pointer-2')}الماوس</h3>
    <div class="rng"><span>سرعة الماوس</span><input type="range" id="sSpeed" min="0.6" max="3.5" step="0.1" value="${S.speed}"></div>
    <div class="rng"><span>سرعة السكرول</span><input type="range" id="sScroll" min="0.3" max="3" step="0.1" value="${S.scroll}"></div>
    ${sw('oAccel', S.accel, 'تسارع الماوس', 'حركة سريعة = مسافة أكبر')}${sw('oNat', S.natural, 'سكرول طبيعي', 'المحتوى يمشي مع صباعك زي الموبايل')}${sw('oBtn', S.buttons, 'زراير الماوس تحت اللوحة')}${sw('oLefty', S.lefty, 'وضع الأشول', 'يعكس زراير الماوس وشريط السكرول')}${sw('oAirFlip', S.airFlip, 'اعكس اتجاه الماوس الهوائي', 'لو الماوس بيتحرك عكس حركة الموبايل')}</div>
  ${NATIVE ? `<div class="card"><h3>${ic('smartphone')}الموبايل</h3>
    ${sw('oVol', S.volkeys, 'زراير الصوت تتحكم في صوت الكمبيوتر', 'حتى والتطبيق في الخلفية')}${sw('oClip', S.clipSync, 'نسخ ولصق تلقائي', 'اللي تنسخه على الكمبيوتر يتنسخ على الموبايل، والعكس أول ما تفتح التطبيق')}
    ${sw('oCall', S.callPause, 'وقّف الميديا لما يجيلي تليفون', 'ويندوز: إيقاف مؤقت · ماك: كتم الصوت')}${sw('oCallR', S.callResume, 'كمّل بعد المكالمة')}${sw('oHap', S.haptic, 'اهتزاز عند اللمس')}${sw('oAwk', S.awake, 'الشاشة تفضل منورة وأنا متصل')}</div>` : ''}
  <div class="card"><h3>${ic('info')}عن التطبيق</h3><div class="kv"><span>الإصدار</span><b dir="ltr">1.${window.APP_BUILD || 0}</b></div>
    <button class="ghost" id="outH">${ic('globe')}التحكم من برّه البيت</button><p class="note">Mustafa Alaswany · mustafaalaswany.com</p></div>`;
  tap($('#dc'), () => { userLeft = true; disconnect(); });
  tap($('#forget'), () => { if (st.hi) { delete pcs[st.hi.id]; save('pcs', pcs); } userLeft = true; disconnect(); toast('اتمسح — هتحتاج كود ربط جديد المرة الجاية'); });
  tap($('#outH'), outsideHelp);
  $$('[data-mp]', el).forEach(b => tap(b, () => { S.mediaPage = b.dataset.mp === '1'; saveS(); renderSettings(); }));
  $$('[data-th]', el).forEach(b => tap(b, () => { S.theme = b.dataset.th; saveS(); applyTheme(); renderSettings(); }));
  $('#sSpeed').addEventListener('input', e => { S.speed = +e.target.value; saveS(); });
  $('#sScroll').addEventListener('input', e => { S.scroll = +e.target.value; saveS(); });
  const tog = (id, key, after) => { const b = $(id); if (b) tap(b, () => { S[key] = !S[key]; saveS(); b.classList.toggle('on', S[key]); if (after) after(); }); };
  tog('#oAccel', 'accel'); tog('#oNat', 'natural'); tog('#oBtn', 'buttons', padHint); tog('#oLefty', 'lefty', padHint); tog('#oAirFlip', 'airFlip');
  tog('#oVol', 'volkeys', nativeState); tog('#oClip', 'clipSync', () => { send({ t: 'sync', on: !!S.clipSync }); pushPhoneClip(); });
  tog('#oCall', 'callPause', callWatch); tog('#oCallR', 'callResume', callWatch); tog('#oHap', 'haptic'); tog('#oAwk', 'awake', nativeState);
  if ($('#updBtn')) tap($('#updBtn'), installUpdate);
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
      if (curPage === 'settings') renderSettings();
      updStarted = true; installUpdate();
    }
  }).catch(() => {});
}
checkAppUpdate(); setInterval(checkAppUpdate, 3600000);

/* ---------- boot ---------- */
document.addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea,.bub')) e.preventDefault(); });
padHint(); applyTheme();
if (WEB) { ['#manual', '#rescan', '#qrBtn', '#wolList', '#getPc'].forEach(s => $(s).classList.add('hidden')); $('#scanLabel').textContent = 'بيتصل...'; webConnect(); }
else showConnect();
})();
