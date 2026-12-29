// Aswany Remote — the computer's own window (served on 127.0.0.1 only).
const $ = s => document.querySelector(s);
const ic = n => `<svg class="ic" viewBox="0 0 24 24">${(window.ICONS || {})[n] || ''}</svg>`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fsize = n => n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n > 1024 ? Math.round(n / 1024) + ' KB' : (n || 0) + ' B';
const icons = root => (root || document).querySelectorAll('[data-i]').forEach(e => { if (!e.dataset.done) { e.insertAdjacentHTML('afterbegin', ic(e.dataset.i)); e.dataset.done = 1; } });
const api = async (path, opt) => (await fetch(path, opt)).json();
const post = (path, body) => fetch(path, { method: 'POST', body });
const openUrl = u => post('/api/openurl?u=' + encodeURIComponent(u));
icons();

let info = null, ipSel = '', tab = 'home', chat = [], seq = 0, unread = 0, lastQR = '';
document.querySelectorAll('.nav').forEach(b => b.onclick = () => show(b.dataset.t));
function show(t) {
  tab = t;
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  ['home', 'chat', 'ctl', 'set'].forEach(x => $('#' + x + 'Tab').classList.toggle('on', x === t));
  if (t === 'ctl') scanPeers();
  if (t === 'chat') { unread = 0; drawUnread(); renderChat(true); $('#chatIn').focus(); }
}
$('#site').onclick = e => { e.preventDefault(); openUrl(info ? info.site : 'https://mustafaaswany.github.io/aswany-remote/'); };
$('#me').onclick = e => { e.preventDefault(); openUrl('https://mustafaalaswany.com'); };

/* ---------- status ---------- */
const ago = s => { const m = Math.max(0, Math.floor((Date.now() / 1000 - s) / 60)); return m < 1 ? 'لسه حالاً' : m < 60 ? `من ${m} دقيقة` : `من ${Math.floor(m / 60)} ساعة`; };
function render() {
  if (!ipSel || !info.ips.includes(ipSel)) ipSel = info.ips[0] || '';
  $('#ver').textContent = 'إصدار ' + info.ver;
  const conns = info.connected || [];
  $('#side').innerHTML = conns.length ? `<b><span class="dot"></span>${conns.length > 1 ? conns.length + ' أجهزة متصلة' : conns[0].kind === 'pc' ? 'كمبيوتر متصل' : 'موبايل واحد متصل'}</b>${esc(conns[0].name)} · ${ago(conns[0].since)}`
    : `<b><span class="dot" style="background:var(--mut);box-shadow:none"></span>مفيش موبايل متصل</b>افتح التطبيق على الموبايل`;
  $('#conns').innerHTML = conns.length ? conns.map(c => `<div class="live"><span class="ph">${ic(c.kind === 'pc' ? 'laptop' : 'smartphone')}</span><span class="who"><b>${esc(c.model || c.name)}</b><small>
      <span>${ic('wifi')} <span dir="ltr">${esc(c.ip)}</span></span>${c.batt >= 0 ? `<span>${ic(c.chg ? 'battery-charging' : 'battery-medium')} ${c.batt}%${c.chg ? ' بيشحن' : ''}</span>` : ''}<span class="ago">${ic('timer')} ${ago(c.since)}</span></small></span>
      <button class="btn alt" data-kick="${esc(c.id)}">${ic('unplug')}اقطع الاتصال</button><button class="btn ghost" data-forget="${esc(c.id)}">${ic('trash-2')}انسى</button></div>`).join('')
    : `<div class="none"><span class="ph">${ic('smartphone')}</span><span><b>مفيش موبايل متصل دلوقتي</b><br><span class="mut">افتح Aswany Remote على الموبايل — هيلاقي الكمبيوتر ده لوحده.</span></span></div>`;
  document.querySelectorAll('[data-kick]').forEach(b => b.onclick = async () => { info = await api('/api/kick?id=' + encodeURIComponent(b.dataset.kick), { method: 'POST' }); setTimeout(refresh, 400); });
  document.querySelectorAll('[data-forget]').forEach(b => b.onclick = async () => { if (!confirm('تشيل الموبايل ده من الأجهزة المربوطة؟ هيحتاج كود من جديد.')) return; info = await api('/api/revoke?id=' + encodeURIComponent(b.dataset.forget), { method: 'POST' }); setTimeout(refresh, 400); });
  $('#pin').textContent = info.locked ? 'مقفول دقيقتين' : info.pin.slice(0, 3) + ' ' + info.pin.slice(3);
  $('#pin').style.fontSize = info.locked ? '22px' : '';
  $('#ipTxt').textContent = ipSel ? ipSel + (info.port !== 8765 ? ':' + info.port : '') : 'مفيش شبكة';
  $('#ipPick').innerHTML = info.ips.length > 1 ? 'الشبكة: <select id="ipSel">' + info.ips.map(i => `<option ${i === ipSel ? 'selected' : ''}>${i}</option>`).join('') + '</select>' : '';
  const s = $('#ipSel'); if (s) s.onchange = () => { ipSel = s.value; render(); };
  const q = `http://${ipSel}:${info.port}/#k=${info.key}`;
  if (ipSel && q !== lastQR) { lastQR = q; const g = qrcode(0, 'M'); g.addData(q); g.make(); $('#qr').innerHTML = g.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
  let w = '';
  if (info.os === 'darwin' && info.perm) {
    if (!info.perm.ax) w += `<div class="warn">${ic('hand')}<span class="sp">لازم تسمح للبرنامج يتحكم في الماوس والكيبورد: فعّل Aswany Remote في <b>Accessibility</b>.</span><button class="btn" data-perm="ax">افتح الإعدادات</button></div>`;
    if (!info.perm.screen) w += `<div class="warn">${ic('monitor')}<span class="sp">عشان تشوف الشاشة من الموبايل: فعّله في <b>Screen Recording</b> وبعدها اقفل البرنامج وافتحه.</span><button class="btn alt" data-perm="screen">افتح الإعدادات</button></div>`;
  }
  if (info.w24) w += `<div class="warn">${ic('wifi')}<span class="sp"><b>الاتصال بالموبايل ممكن يقطع:</b> اللاب على واي فاي 2.4 جيجا وموصّل بشاشة خارجية، وكابل الشاشة بيشوش على التردد ده. وصّل اللاب بشبكة <b>5 جيجا</b> من نفس الراوتر، أو بكابل نت.</span></div>`;
  if (!info.ips.length) w += `<div class="warn">${ic('wifi-off')}<span class="sp">الكمبيوتر مش متصل بأي شبكة.</span></div>`;
  $('#warns').innerHTML = w;
  document.querySelectorAll('[data-perm]').forEach(b => b.onclick = () => post('/api/perm?open=' + b.dataset.perm));
  // settings
  const nm = $('#name'); if (document.activeElement !== nm) nm.value = info.name;
  $('#permCard').hidden = info.os !== 'darwin';
  $('#auto').checked = info.autostart; $('#openLan').checked = !!info.openLan;
  const d = info.devices || [];
  $('#devs').innerHTML = d.length ? d.map(x => `<div class="dev">${ic('smartphone')}<b>${esc(x.Name)}</b><small>${x.Online ? '<span style="color:var(--ok)">متصل دلوقتي</span>' : 'آخر مرة ' + new Date(x.Last * 1000).toLocaleDateString('ar-EG')}</small><button class="btn ghost" data-rm="${esc(x.ID)}">انسى</button></div>`).join('') : '<div class="empty">لسه مفيش موبايل مربوط.</div>';
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { info = await api('/api/revoke?id=' + encodeURIComponent(b.dataset.rm), { method: 'POST' }); render(); });
  $('#chatTitle').textContent = conns.length ? 'المشاركة مع ' + (conns[0].model || conns[0].name) : 'المشاركة';
  drawUpd();
  if (info.chatSeq > seq) pullChat();
}

/* ---------- updates: every step is shown, and the result is said out loud ---------- */
const mb = n => (n / 1048576).toFixed(1);
const updBusy = () => info && info.upd && ['checking', 'downloading', 'confirm', 'installing'].includes(info.upd.st);
let updSeen = '';
function updView(home) {
  const u = info.upd || { st: 'idle' }, ver = `<b dir="ltr">${esc(info.ver)}</b>`;
  const box = (cls, icon, title, text, extra) => `<div class="upd ${cls}">${icon === 'spin' ? '<span class="spin"></span>' : ic(icon)}<div class="ub"><b>${title}</b>${text ? `<p>${text}</p>` : ''}${extra || ''}</div></div>`;
  const btns = (...b) => `<div class="row ubtn">${b.join('')}</div>`;
  const go = t => `<button class="btn" data-u="go">${t}</button>`, site = '<button class="btn ghost" data-u="site">نزّلها بإيدك</button>', chk = '<button class="btn alt" data-u="check">شيك على تحديث</button>', ok = '<button class="btn alt" data-u="ok">تمام</button>';
  const to = `<b dir="ltr">${esc(u.to || '')}</b>`;
  switch (u.st) {
    case 'checking': return home ? '' : box('', 'spin', 'بيشيك على تحديث…', `نسختك دلوقتي ${ver}`);
    case 'available': return box('new', 'download', `في نسخة جديدة ${to}`, `نسختك دلوقتي ${ver}. التحديث بياخد أقل من دقيقة، والبرنامج هيقفل ويفتح لوحده.`, btns(go('حدّث دلوقتي')));
    case 'downloading': { const p = u.size ? Math.min(100, Math.round((u.got || 0) / u.size * 100)) : 0;
      return box('new', 'spin', `بينزّل النسخة ${to}`, '', `<div class="bar"><i style="width:${p}%"></i></div><p class="unum"><span>${p}%</span><span dir="ltr">${u.size ? mb(u.got || 0) + ' / ' + mb(u.size) + ' MB' : ''}</span></p>`); }
    case 'confirm': return box('new', 'hand', 'وافق على رسالة ويندوز', 'ظهرت رسالة بتسأل تسمح للبرنامج يعمل تغييرات. دوس Yes عشان التحديث يتثبت.');
    case 'installing': return box('new', 'spin', `بيثبّت النسخة ${to}`, 'البرنامج هيقفل ويفتح لوحده بعد ثواني. سيب النافذة دي مفتوحة.');
    case 'done': return box('ok', 'circle-check', `التحديث اتثبت`, `كنت على <b dir="ltr">${esc(u.from || '')}</b> ودلوقتي على ${ver}.`, btns(ok));
    case 'failed': return box('bad', 'triangle-alert', u.to ? `التحديث لنسخة ${to} ماكملش` : 'معرفش يشيك على التحديث', `${esc(u.err)}<br>نسختك ${ver} لسه شغالة عادي.`, btns(u.to ? go('جرّب تاني') : '<button class="btn" data-u="check">جرّب تاني</button>', site));
    case 'latest': return home ? '' : box('ok', 'circle-check', 'عندك آخر نسخة', `نسختك ${ver}`, btns(chk));
    default: return home ? '' : box('', 'download', `نسختك ${ver}`, 'البرنامج بيشيك كل ساعة، وبيحدّث نفسه لما مفيش موبايل متصل.', btns(chk));
  }
}
function drawUpd() {
  const key = JSON.stringify([info.upd, info.ver]);
  if (key === updSeen) return; updSeen = key;
  $('#updSet').innerHTML = updView(false); $('#updHome').innerHTML = updView(true);
  document.querySelectorAll('[data-u]').forEach(b => b.onclick = async () => {
    const a = b.dataset.u;
    if (a === 'site') return openUrl(info.site);
    if (a === 'check') { info.upd = { st: 'checking' }; drawUpd(); }
    if (a === 'go') { info.upd = { st: 'checking' }; drawUpd(); show('set'); }
    try { info = await api('/api/update' + (a === 'check' ? '?check=1' : a === 'ok' ? '?ok=1' : ''), { method: 'POST' }); render(); } catch (e) {}
    loop();
  });
}

/* ---------- keeping the window in step with the program ---------- */
let goneAt = 0, wasUpd = false, myVer = '', loopT = 0;
function drawGone() {
  const g = $('#gone'), s = (Date.now() - goneAt) / 1000;
  if (!goneAt || s < 2.5) { if (!goneAt) g.hidden = true; return; }
  const upd = wasUpd && s < 45, v = info ? info.ver : '';
  g.hidden = false;
  g.innerHTML = upd ? `<div class="gbox"><span class="spin"></span><b>بيعيد تشغيل البرنامج بالنسخة الجديدة…</b><p>ثواني وهيرجع لوحده.</p></div>`
    : `<div class="gbox">${ic('unplug')}<b>البرنامج مقفول</b><p>${wasUpd ? 'قفل عشان يتحدّث وماردش يفتح لوحده. ' : ''}افتح <b>Aswany Remote</b> من قايمة البرامج، والنافذة دي هترجع تشتغل لوحدها.</p></div>`;
  $('#side').innerHTML = '<b>البرنامج مقفول</b>';
}
async function refresh() {
  try {
    const n = await api('/api/info');
    if (myVer && n.ver !== myVer) { try { sessionStorage.setItem('tab', tab); } catch (e) {} location.reload(); return; } // a new version answers: load its window too
    myVer = n.ver; info = n; goneAt = 0; wasUpd = updBusy();
    if (n.go) show(n.go);
    render();
  } catch (e) { if (!goneAt) goneAt = Date.now(); }
  drawGone();
}
async function loop() { clearTimeout(loopT); const me = loopT = -1; await refresh(); if (loopT === me) loopT = setTimeout(loop, goneAt || updBusy() ? 400 : 2000); }
$('#saveName').onclick = async () => { info = await api('/api/rename?name=' + encodeURIComponent($('#name').value), { method: 'POST' }); render(); };
$('#auto').onchange = async e => { info = await api('/api/autostart?on=' + (e.target.checked ? 1 : 0), { method: 'POST' }); render(); };
$('#permReset').onclick = () => post('/api/perm?open=reset');
$('#openLan').onchange = async e => { info = await api('/api/open?on=' + (e.target.checked ? 1 : 0), { method: 'POST' }); render(); };

/* ---------- controlling another computer ---------- */
let peers = [], scanning = false;
function drawPeers(err) {
  $('#peers').innerHTML = (err ? `<div class="warn">${ic('triangle-alert')}<span class="sp">${esc(err)}</span></div>` : '')
    + (peers.length ? peers.map((p, i) => `<div class="dev peer">${ic('laptop')}<b>${esc(p.name)}<small dir="ltr">${esc(p.ip)}</small></b>${p.on ? '' : `<small>مش متاح دلوقتي</small><button class="btn ghost" data-pf="${i}">انسى</button>`}<button class="btn${p.on ? '' : ' alt'}" data-pc="${i}">${ic('monitor')}اتحكم</button></div>`).join('')
      : `<div class="empty">${scanning ? 'بيدوّر على الشبكة…' : 'مفيش كمبيوتر ظاهر. افتح Aswany Remote على الكمبيوتر التاني، واتأكد إنه على نفس الواي فاي.'}</div>`);
  document.querySelectorAll('[data-pc]').forEach(b => b.onclick = () => { const p = peers[b.dataset.pc]; control(p.ip, p.port, b); });
  document.querySelectorAll('[data-pf]').forEach(b => b.onclick = async () => { await post('/api/peers/forget?id=' + encodeURIComponent(peers[b.dataset.pf].id)); scanPeers(); });
}
async function scanPeers() {
  if (scanning) return;
  scanning = true; $('#peerScan').disabled = true; drawPeers();
  try { peers = (await api('/api/peers', { method: 'POST' })).list || []; } catch (e) {}
  scanning = false; $('#peerScan').disabled = false; drawPeers();
}
async function control(ip, port, b) {
  b.disabled = true;
  let r = {}; try { r = await api(`/api/control?ip=${encodeURIComponent(ip)}&port=${port || 8765}`, { method: 'POST' }); } catch (e) {}
  b.disabled = false; drawPeers(r.err || '');
}
$('#peerScan').onclick = scanPeers;
$('#peerForm').onsubmit = e => {
  e.preventDefault();
  const m = /^\s*([\d.]+)(?::(\d+))?\s*$/.exec($('#peerIp').value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  control(m ? m[1] : '', m && m[2], e.target.querySelector('button'));
};

/* ---------- chat ---------- */
const linkify = t => esc(t).replace(/https?:\/\/[^\s<]+/g, u => `<a data-u="${u}">${u}</a>`);
const fileIcon = n => { const e = (n.split('.').pop() || '').toLowerCase(); return /^(mp4|mov|mkv|avi|webm|m4v)$/.test(e) ? 'file-video' : /^(mp3|wav|m4a|aac|flac|ogg)$/.test(e) ? 'file-audio' : /^(zip|rar|7z)$/.test(e) ? 'file-archive' : /^(pdf|doc|docx|txt|xls|xlsx|ppt|pptx)$/.test(e) ? 'file-text' : 'file'; };
const hhmm = ts => new Date(ts * 1000).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' });
const uploads = [];
async function pullChat() {
  const r = await api('/api/chat?since=' + seq);
  let fromPhone = 0;
  (r.list || []).forEach(m => { if (!chat.some(x => x.id === m.id)) { chat.push(m); if (m.from === 'phone' && seq) fromPhone++; } seq = Math.max(seq, m.seq); });
  if (fromPhone && tab !== 'chat') { unread += fromPhone; drawUnread(); }
  renderChat();
}
function drawUnread() { const u = $('#unread'); u.hidden = !unread; u.textContent = unread; }
function renderChat(force) {
  const el = $('#chatList');
  const near = force || el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  if (!chat.length && !uploads.length) { el.innerHTML = `<div class="empty" style="margin:auto;text-align:center;max-width:360px">${ic('messages-square')}<br>ابعت نص أو لينك أو اسحب صور وملفات هنا، وهتوصل الموبايل. واللي يتبعت من الموبايل هيظهر هنا.</div>`; return; }
  el.innerHTML = chat.map((m, i) => {
    const me = m.from === 'pc';
    let body, acts = '';
    if (m.kind === 'text') {
      body = `<div class="bub">${linkify(m.text)}</div>`;
      acts = `<div class="acts"><button data-copy="${i}">${ic('copy')}انسخ</button>${/https?:\/\//.test(m.text) ? `<button data-open-url="${i}">${ic('external-link')}افتح</button>` : ''}</div>`;
    } else if (m.img) {
      body = `<div class="img" data-open="${i}"><img src="/api/chat/file?id=${m.id}" loading="lazy"></div>`;
      acts = `<div class="acts"><button data-open="${i}">${ic('external-link')}افتح</button><button data-reveal="${i}">${ic('folder-open')}وريني في الفولدر</button></div>`;
    } else {
      body = `<div class="file"><span class="fi">${ic(fileIcon(m.name))}</span><span><b>${esc(m.name)}</b><small>${fsize(m.size)}${me ? '' : ' · في Downloads / Aswany Remote'}</small></span></div>`;
      acts = `<div class="acts"><button data-open="${i}">${ic('external-link')}افتح</button><button data-reveal="${i}">${ic('folder-open')}وريني في الفولدر</button></div>`;
    }
    return `<div class="msg ${me ? 'me' : 'ph2'}">${body}${acts}<div class="meta">${me ? 'الكمبيوتر' : esc(m.dev || 'الموبايل')} · ${hhmm(m.at)}</div></div>`;
  }).join('') + uploads.map(u => `<div class="msg me up"><div class="file"><span class="fi">${ic(fileIcon(u.name))}</span><span><b>${esc(u.name)}</b><small>بيتبعت…</small></span></div></div>`).join('');
  el.querySelectorAll('[data-u]').forEach(a => a.onclick = () => openUrl(a.dataset.u));
  el.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => { navigator.clipboard.writeText(chat[+b.dataset.copy].text); b.lastChild.textContent = 'اتنسخ'; });
  el.querySelectorAll('[data-open-url]').forEach(b => b.onclick = () => openUrl((/https?:\/\/\S+/.exec(chat[+b.dataset.openUrl].text) || [''])[0]));
  el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => post('/api/chat/open?id=' + chat[+b.dataset.open].id));
  el.querySelectorAll('[data-reveal]').forEach(b => b.onclick = () => post('/api/chat/reveal?id=' + chat[+b.dataset.reveal].id));
  if (near) { el.scrollTop = el.scrollHeight; el.querySelectorAll('img').forEach(img => img.addEventListener('load', () => { el.scrollTop = el.scrollHeight; }, { once: true })); }
}
$('#composer').onsubmit = async e => {
  e.preventDefault(); const t = $('#chatIn').value.trim(); if (!t) return;
  $('#chatIn').value = ''; await post('/api/chat/text', t); pullChat();
};
$('#attach').onclick = () => $('#files').click();
$('#files').onchange = () => { sendFiles([...$('#files').files]); $('#files').value = ''; };
async function sendFiles(list) {
  for (const f of list) {
    const u = { name: f.name }; uploads.push(u); renderChat(true);
    try { await post('/api/chat/file?name=' + encodeURIComponent(f.name), f); } catch (e) {}
    uploads.splice(uploads.indexOf(u), 1);
    await pullChat();
  }
}
const list = $('#chatList');
['dragenter', 'dragover'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (tab !== 'chat') show('chat'); list.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => document.addEventListener(ev, e => { e.preventDefault(); if (ev === 'drop' || !e.relatedTarget) list.classList.remove('over'); }));
document.addEventListener('drop', e => { if (e.dataTransfer && e.dataTransfer.files.length) sendFiles([...e.dataTransfer.files]); });
$('#shotBtn').onclick = async () => { await post('/api/chat/shot'); setTimeout(pullChat, 600); };
$('#clearBtn').onclick = async () => { if (!confirm('تمسح كل المحادثة؟ (الملفات اللي جت من الموبايل هتفضل في Downloads)')) return; await post('/api/chat/clear'); chat = []; seq = 0; renderChat(); };

loop(); pullChat();
try { const t = sessionStorage.getItem('tab'); if (t) { sessionStorage.removeItem('tab'); show(t); } } catch (e) {}
if (location.hash === '#chat') show('chat');
