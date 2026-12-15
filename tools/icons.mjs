// Generates www/icons.js from lucide-static (run: node tools/icons.mjs <path-to-lucide-static/icons>)
import fs from 'fs';
const dir = process.argv[2];
const names = `mouse-pointer-2 keyboard layout-grid play pause skip-back skip-forward volume-2 volume-1 volume-x monitor ellipsis clipboard clipboard-paste upload link app-window power lock moon rotate-cw timer settings wifi wifi-off x check plus trash-2 chevron-left chevron-right chevron-up chevron-down search refresh-cw presentation mouse maximize cpu bell-ring send copy pencil corner-down-left delete rocket monitor-off zap smartphone laptop wand-sparkles zoom-in zoom-out rewind fast-forward captions square folder-open grip-vertical hand circle-stop arrow-left arrow-right arrow-up arrow-down scan-line battery-medium memory-stick log-out download info hourglass`.split(/\s+/);
const out = {};
for (const n of names) {
  const p = `${dir}/${n}.svg`;
  if (!fs.existsSync(p)) { console.error('missing', n); continue; }
  const s = fs.readFileSync(p, 'utf8');
  out[n] = s.slice(s.indexOf('>', s.indexOf('<svg')) + 1, s.lastIndexOf('</svg>')).replace(/\s*\n\s*/g, '');
}
fs.writeFileSync(new URL('../www/icons.js', import.meta.url), 'window.ICONS=' + JSON.stringify(out) + ';\n');
console.log(Object.keys(out).length, 'icons');
