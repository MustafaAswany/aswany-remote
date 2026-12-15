// Applies our native additions to the Android project that `npx cap add android` generates.
// usage: node tools/patch-android.mjs <buildNumber>
import fs from 'fs';
import path from 'path';
const build = parseInt(process.argv[2] || '1', 10);
const root = 'android/app/src/main';
const javaDir = path.join(root, 'java/com/aswany/remote');
fs.mkdirSync(javaDir, { recursive: true });
for (const f of ['MainActivity.java', 'NativePlugin.java']) fs.copyFileSync(path.join('android-native', f), path.join(javaDir, f));

const mf = path.join(root, 'AndroidManifest.xml');
let m = fs.readFileSync(mf, 'utf8');
const must = (cond, what) => { if (!cond) { console.error('patch failed: ' + what); process.exit(1); } };
if (!m.includes('usesCleartextTraffic')) { must(m.includes('<application'), 'application tag'); m = m.replace('<application', '<application\n        android:usesCleartextTraffic="true"'); }
if (!m.includes('screenOrientation')) { must(/<activity\b/.test(m), 'activity tag'); m = m.replace(/<activity\b/, '<activity\n            android:screenOrientation="portrait"\n            android:windowSoftInputMode="adjustResize"'); }
for (const p of ['VIBRATE', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'INTERNET']) {
  if (!m.includes(`android.permission.${p}"`)) m = m.replace('</manifest>', `    <uses-permission android:name="android.permission.${p}" />\n</manifest>`);
}
fs.writeFileSync(mf, m);

const gf = 'android/app/build.gradle';
let g = fs.readFileSync(gf, 'utf8');
must(/versionCode \d+/.test(g) && /versionName "[^"]*"/.test(g), 'version fields');
g = g.replace(/versionCode \d+/, `versionCode ${build}`).replace(/versionName "[^"]*"/, `versionName "1.${build}"`);
fs.writeFileSync(gf, g);
console.log('android patched, build', build);
