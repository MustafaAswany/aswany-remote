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
  ['home', 'chat', 'set'].forEach(x => $('#' + x + 'Tab').classList.toggle('on', x === t));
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
  $('#side').innerHTML = conns.length ? `<b><span class="dot"></span>${conns.length === 1 ? 'موبايل واحد متصل' : conns.length + ' موبايلات متصلة'}</b>${esc(conns[0].name)} · ${ago(conns[0].since)}`
    : `<b><span class="dot" style="background:var(--mut);box-shadow:none"></span>مفيش موبايل متصل</b>افتح التطبيق على الموبايل`;
  $('#conns').innerHTML = conns.length ? conns.map(c => `<div class="live"><span class="ph">${ic('smartphone')}</span><span class="who"><b>${esc(c.model || c.name)}</b><small>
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
  if (info.update) w += `<div class="warn">${ic('download')}<span class="sp">في تحديث جديد — هيتثبت لوحده أول ما الموبايل يقفل الاتصال.</span></div>`;
  if (!info.ips.length) w += `<div class="warn">${ic('wifi-off')}<span class="sp">الكمبيوتر مش متصل بأي شبكة.</span></div>`;
  $('#warns').innerHTML = w;
  document.querySelectorAll('[data-perm]').forEach(b => b.onclick = () => post('/api/perm?open=' + b.dataset.perm));
  // settings
  const nm = $('#name'); if (document.activeElement !== nm) nm.value = info.name;
  $('#verTxt').innerHTML = info.update ? `النسخة اللي عندك <b>${esc(info.ver)}</b> — <span style="color:var(--acc)">في نسخة أحدث جاهزة.</span>` : `النسخة اللي عندك <b>${esc(info.ver)}</b>. البرنامج بيشيك لوحده كل ساعة وبيحدّث نفسه لما مفيش موبايل متوصل.`;
  if (!updBusy) $('#updNow').textContent = info.update ? 'حدّث دلوقتي' : 'شيك على تحديث';
  $('#permCard').hidden = info.os !== 'darwin';
  $('#auto').checked = info.autostart; $('#openLan').checked = !!info.openLan;
  const d = info.devices || [];
  $('#devs').innerHTML = d.length ? d.map(x => `<div class="dev">${ic('smartphone')}<b>${esc(x.Name)}</b><small>${x.Online ? '<span style="color:var(--ok)">متصل دلوقتي</span>' : 'آخر مرة ' + new Date(x.Last * 1000).toLocaleDateString('ar-EG')}</small><button class="btn ghost" data-rm="${esc(x.ID)}">انسى</button></div>`).join('') : '<div class="empty">لسه مفيش موبايل مربوط.</div>';
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { info = await api('/api/revoke?id=' + encodeURIComponent(b.dataset.rm), { method: 'POST' }); render(); });
  $('#chatTitle').textContent = conns.length ? 'المشاركة مع ' + (conns[0].model || conns[0].name) : 'المشاركة';
  if (info.chatSeq > seq) pullChat();
}
async function refresh() { try { info = await api('/api/info'); render(); } catch (e) { $('#side').innerHTML = '<b>البرنامج مقفول</b>'; } }
$('#saveName').onclick = async () => { info = await api('/api/rename?name=' + encodeURIComponent($('#name').value), { method: 'POST' }); render(); };
$('#auto').onchange = async e => { info = await api('/api/autostart?on=' + (e.target.checked ? 1 : 0), { method: 'POST' }); render(); };
let updBusy = false;
$('#updNow').onclick = async () => {
  if (updBusy) return; updBusy = true; const b = $('#updNow');
  if (info.update) { b.textContent = 'بينزّل التحديث… البرنامج هيقفل ويفتح لوحده'; await post('/api/update'); return; }
  b.textContent = 'بيشيك…'; info = await api('/api/update?check=1', { method: 'POST' }); updBusy = false; render();
  if (!info.update) { b.textContent = 'عندك آخر نسخة ✓'; setTimeout(() => render(), 2500); }
};
$('#updSite').onclick = () => post('/api/openurl?u=' + encodeURIComponent(info.site));
$('#permReset').onclick = () => post('/api/perm?open=reset');
$('#openLan').onchange = async e => { info = await api('/api/open?on=' + (e.target.checked ? 1 : 0), { method: 'POST' }); render(); };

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

refresh(); pullChat(); setInterval(refresh, 2000);
if (location.hash === '#chat') show('chat');
