// Acts as a phone: pairs, asks the running program to restart itself (twice, like a nervous double
// tap), then reconnects by itself. Passes when exactly one new copy is running on the same port.
// Usage: node tools/test-restart.mjs <process name>    (Node 22+)
import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
const HOST = '127.0.0.1:8765', NAME = process.argv[2], ID = 'restart-test-phone';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const die = m => { console.log('::error::restart test: ' + m); process.exit(1); };
const pids = () => {
  try {
    return (process.platform === 'win32'
      ? [...execFileSync('tasklist', ['/FI', `IMAGENAME eq ${NAME}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).matchAll(/^"[^"]+","(\d+)"/gm)].map(m => m[1])
      : execFileSync('pgrep', ['-x', NAME], { encoding: 'utf8' }).trim().split('\n')).sort();
  } catch (e) { return []; }
};
let token = '';
// Connects like the phone does and resolves with the open line once the PC said "ok".
const phone = pin => new Promise((yes, no) => {
  const ws = new WebSocket(`ws://${HOST}/ws`), got = [];
  const t = setTimeout(() => { ws.close(); no(new Error('no answer')); }, 5000);
  ws.onerror = ws.onclose = () => { clearTimeout(t); no(new Error('closed')); };
  ws.onmessage = e => {
    if (typeof e.data !== 'string') return;
    const m = JSON.parse(e.data); got.push(m);
    if (m.t === 'hi') ws.send(JSON.stringify(token ? { t: 'auth', id: ID, mac: createHmac('sha256', token).update(m.nonce).digest('hex') } : { t: 'pair', id: ID, name: 'Test phone', pin }));
    if (m.t === 'paired') token = m.token;
    if (m.t === 'bad' || m.t === 'unknown') { clearTimeout(t); no(new Error('refused: ' + m.t)); }
    if (m.t === 'ok') { clearTimeout(t); yes({ ws, got, hello: m }); }
  };
});
const info = await (await fetch(`http://${HOST}/api/info`)).json();
const a = await phone(info.pin).catch(e => die('pairing: ' + e.message)), before = pids();
if (!a.hello.rs) die('the program does not offer a restart');
if (before.length !== 1) die('expected one copy before, found ' + before.length);
const cut = new Promise(r => { a.ws.onclose = r; }), t0 = Date.now();
a.ws.send('{"t":"restart"}'); a.ws.send('{"t":"restart"}');
await Promise.race([cut, sleep(20000).then(() => die('the old copy never let go'))]);
const said = a.got.filter(m => m.t === 'restartok');
if (said.length !== 1 || !said[0].ok) die('answer was ' + JSON.stringify(said));
let b; while (!b) { if (Date.now() - t0 > 30000) die('the phone could not get back in'); b = await phone().catch(() => sleep(250)); }
const back = ((Date.now() - t0) / 1000).toFixed(1);
b.ws.onclose = () => die('the phone got in, then was dropped again');
await sleep(3000);
const after = pids();
if (after.length !== 1 || after[0] === before[0]) die(`copies: ${before} -> ${after}`);
b.ws.onclose = null; b.ws.close();
console.log(`restart test passed: process ${before} -> ${after}, phone back after ${back}s`);
process.exit(0);
