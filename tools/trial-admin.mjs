// Trial only: a phone meets an administrator window. argv[2] = helper that reports/moves the mouse.
import { execFileSync, spawn } from 'node:child_process';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const info = await (await fetch('http://127.0.0.1:8765/api/info')).json(), got = [];
const ws = new WebSocket('ws://127.0.0.1:8765/ws');
ws.onmessage = e => { if (typeof e.data !== 'string') return; const m = JSON.parse(e.data); got.push(m); if (m.t === 'hi') ws.send(JSON.stringify({ t: 'pair', id: 'trial-phone', name: 'Trial', pin: info.pin })); };
const send = m => ws.send(JSON.stringify(m)), last = t => got.filter(m => m.t === t).pop(), at = () => execFileSync('C:\\tt\\t.exe', ['look'], { encoding: 'utf8' }).trim();
const mouse = async l => { const a = at(); send({ t: 'm', x: a.includes('x=1') ? 37 : 41, y: 23 }); await sleep(500); const b = at(); console.log(`>> ${l}: ${b} | phone mouse moves: ${a.split('at ')[1] !== b.split('at ')[1]} | adm=${last('app')?.adm ?? last('ok')?.adm}`); };
await sleep(1500); await mouse('normal');
spawn('cmd', ['/c', 'start', 'taskmgr'], { detached: true }); await sleep(8000); await mouse('administrator Task Manager in front');
send({ t: 'k', k: ['ctrl', 'shift', 'esc'] }); await sleep(1500); console.log('>> asked for Task Manager while that one is open:', JSON.stringify(last('say') || null));
send({ t: 'unblock' }); await sleep(7000); console.log('>> unblocked', JSON.stringify(last('unblocked'))); await mouse('after the way out');
try { execFileSync('taskkill', ['/F', '/IM', 'Taskmgr.exe']); } catch (e) {} await sleep(1500);
send({ t: 'k', k: ['ctrl', 'shift', 'esc'] }); await sleep(7000); await mouse('Task Manager opened from the phone');
process.exit(0);
