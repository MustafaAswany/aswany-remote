// Applies our native additions to the Android project that `npx cap add android` generates.
// usage: node tools/patch-android.mjs <buildNumber>
import fs from 'fs';
import path from 'path';
const build = parseInt(process.argv[2] || '1', 10);
const root = 'android/app/src/main';
const javaDir = path.join(root, 'java/com/aswany/remote');
fs.mkdirSync(javaDir, { recursive: true });
for (const f of fs.readdirSync('android-native').filter(f => f.endsWith('.java'))) fs.copyFileSync(path.join('android-native', f), path.join(javaDir, f));
fs.cpSync('android-native/res', path.join(root, 'res'), { recursive: true });

const mf = path.join(root, 'AndroidManifest.xml');
let m = fs.readFileSync(mf, 'utf8');
const must = (cond, what) => { if (!cond) { console.error('patch failed: ' + what); process.exit(1); } };
if (!m.includes('usesCleartextTraffic')) { must(m.includes('<application'), 'application tag'); m = m.replace('<application', '<application\n        android:usesCleartextTraffic="true"'); }
if (!m.includes('windowSoftInputMode')) { must(/<activity\b/.test(m), 'activity tag'); m = m.replace(/<activity\b/, '<activity\n            android:windowSoftInputMode="adjustResize"'); }
if (!m.includes('android.intent.action.SEND"')) {
  must(m.includes('</activity>'), 'activity end');
  m = m.replace('</activity>', `    <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND_MULTIPLE" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="*/*" />
            </intent-filter>
        </activity>

        <service android:name=".VolumeService" android:exported="false" android:foregroundServiceType="mediaPlayback" />

        <receiver android:name=".WidgetProvider" android:exported="true" android:label="Aswany Remote">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/aswany_widget_info" />
        </receiver>`);
}
if (!m.includes('android.hardware.camera')) {
  m = m.replace('</manifest>', `    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.telephony" android:required="false" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />
</manifest>`);
}
for (const p of ['VIBRATE', 'ACCESS_NETWORK_STATE', 'ACCESS_WIFI_STATE', 'CHANGE_WIFI_MULTICAST_STATE', 'WAKE_LOCK', 'INTERNET', 'CAMERA', 'READ_PHONE_STATE', 'REQUEST_INSTALL_PACKAGES', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'POST_NOTIFICATIONS']) {
  if (!m.includes(`android.permission.${p}"`)) m = m.replace('</manifest>', `    <uses-permission android:name="android.permission.${p}" />\n</manifest>`);
}
fs.writeFileSync(mf, m);

const gf = 'android/app/build.gradle';
let g = fs.readFileSync(gf, 'utf8');
must(/versionCode \d+/.test(g) && /versionName "[^"]*"/.test(g), 'version fields');
g = g.replace(/versionCode \d+/, `versionCode ${build}`).replace(/versionName "[^"]*"/, `versionName "1.${build}"`);
fs.writeFileSync(gf, g);
console.log('android patched, build', build);
