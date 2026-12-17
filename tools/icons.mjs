// Generates www/icons.js from lucide-static (run: node tools/icons.mjs <path-to-lucide-static/icons>)
import fs from 'fs';
const dir = process.argv[2];
const names = `mouse-pointer-2 keyboard layout-grid play pause skip-back skip-forward volume-2 volume-1 volume-x monitor ellipsis clipboard clipboard-paste upload link app-window power lock moon rotate-cw timer settings wifi wifi-off x check plus trash-2 chevron-left chevron-right chevron-up chevron-down search refresh-cw presentation mouse maximize cpu bell-ring send copy pencil corner-down-left delete rocket monitor-off zap smartphone laptop wand-sparkles zoom-in zoom-out rewind fast-forward captions square folder-open grip-vertical hand circle-stop arrow-left arrow-right arrow-up arrow-down scan-line battery-medium memory-stick log-out download info hourglass scissors undo-2 redo-2 text-select save layers scan clipboard-list smile square-x panel-right panel-left maximize-2 minimize-2 activity rectangle-horizontal picture-in-picture-2 rabbit turtle rotate-ccw circle-dot clapperboard chevrons-right circle-check music shuffle repeat heart globe eye-off history arrow-up-to-line arrow-down-to-line sun mouse-pointer-click pen-line eraser film audio-lines gauge messages-square message-circle paperclip image file file-text file-video file-audio file-archive external-link folder camera qr-code battery-charging battery-full battery-low grip-horizontal disc-3 radio volume repeat-2 sparkles move unplug plug-zap user-x house pointer circle-power list-start crosshair scan-search archive-restore gamepad-2 car-front truck circle-parking megaphone lightbulb arrow-big-left arrow-big-right triangle-alert key-round video fuel move-horizontal chevrons-up chevrons-down`.split(/\s+/);
const out = {};
for (const n of names) {
  const p = `${dir}/${n}.svg`;
  if (!fs.existsSync(p)) { console.error('missing', n); continue; }
  const s = fs.readFileSync(p, 'utf8');
  out[n] = s.slice(s.indexOf('>', s.indexOf('<svg')) + 1, s.lastIndexOf('</svg>')).replace(/\s*\n\s*/g, '');
}
// Custom icons drawn for the app (same 24px grid and stroke as lucide).
const num = (t) => `<text x="12" y="15.6" text-anchor="middle" font-size="7.6" font-weight="800" font-family="Cairo,system-ui,sans-serif" fill="currentColor" stroke="none">${t}</text>`;
out['back10'] = '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>' + num('10');
out['fwd10'] = '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>' + num('10');
out['playpause'] = '<path d="M3 5.5v13l8-6.5z"/><path d="M15 5v14"/><path d="M20 5v14"/>';
for (const f of ['../www/icons.js', '../pc/local/icons.js']) fs.writeFileSync(new URL(f, import.meta.url), 'window.ICONS=' + JSON.stringify(out) + ';\n');
console.log(Object.keys(out).length, 'icons');
