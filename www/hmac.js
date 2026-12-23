// Shared by the phone app and the computer-to-computer window (pc/local/desk.html).
(function () {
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
window.hmacHex = window.__hmacHex = hmacHex; // the second name is used by the automated tests
})();
