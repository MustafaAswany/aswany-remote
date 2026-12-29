package com.aswany.remote;

import android.content.ClipData;
import java.util.Map;
import android.net.wifi.WifiManager;
import android.content.ClipboardManager;
import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.WindowManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

@CapacitorPlugin(name = "AswanyNative")
public class NativePlugin extends Plugin {

    public static volatile boolean volumeKeys = false;

    /** Finds PCs running Aswany Remote on the Wi-Fi (see Finder). */
    @PluginMethod
    public void discover(final PluginCall call) {
        final int port = call.getInt("port", 8765);
        final int timeout = call.getInt("timeout", 2500);
        final String want = call.getString("want", "");
        final List<String> known = new ArrayList<String>();
        try {
            JSArray a = call.getArray("ips", new JSArray());
            for (int i = 0; i < a.length(); i++) known.add(a.getString(i));
        } catch (Exception ignored) {}
        new Thread(new Runnable() {
            @Override
            public void run() {
                // Without this lock many phones ignore packets that were not addressed to them.
                WifiManager.MulticastLock ml = null;
                try {
                    ml = wifi().createMulticastLock("aswany-find");
                    ml.setReferenceCounted(false);
                    ml.acquire();
                } catch (Exception ignored) {}
                List<String> shout = new ArrayList<String>(), nets = new ArrayList<String>();
                shout.add("255.255.255.255");
                try {
                    Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
                    while (ifs != null && ifs.hasMoreElements()) {
                        NetworkInterface ni = ifs.nextElement();
                        if (!ni.isUp() || ni.isLoopback()) continue;
                        for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                            if (ia.getBroadcast() == null) continue; // mobile data and VPNs have none
                            shout.add(ia.getBroadcast().getHostAddress());
                            String me = ia.getAddress().getHostAddress();
                            nets.add(me.substring(0, me.lastIndexOf('.')));
                        }
                    }
                } catch (Exception ignored) {}
                JSArray found = new JSArray();
                for (Map.Entry<String, String> e : Finder.find(port, timeout, shout, known, nets, want).entrySet()) {
                    try {
                        JSObject o = new JSObject(e.getValue());
                        o.put("ip", e.getKey());
                        found.put(o);
                    } catch (Exception ignored) {}
                }
                if (ml != null) try { ml.release(); } catch (Exception ignored) {}
                JSObject r = new JSObject();
                r.put("list", found);
                call.resolve(r);
            }
        }).start();
    }

    private WifiManager wifi() {
        return (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    }

    private WifiManager.WifiLock wifiLock = null;

    /** Keeps the phone's Wi-Fi from napping between touches while it controls a computer. */
    @PluginMethod
    public void steadyWifi(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        try {
            if (on && wifiLock == null) {
                int mode = android.os.Build.VERSION.SDK_INT >= 29 ? 4 /* FULL_LOW_LATENCY */ : 3 /* FULL_HIGH_PERF */;
                wifiLock = wifi().createWifiLock(mode, "aswany-remote");
                wifiLock.setReferenceCounted(false);
            }
            if (wifiLock != null) {
                if (on) wifiLock.acquire();
                else if (wifiLock.isHeld()) wifiLock.release();
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    // When the Wi-Fi has no internet, Android quietly sends apps through mobile data, and then the
    // PC next door cannot be reached. Tie the app to the Wi-Fi in that case only (never over a VPN).
    @PluginMethod
    public void useWifi(PluginCall call) {
        boolean bound = false;
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            cm.bindProcessToNetwork(null);
            android.net.NetworkCapabilities act = cm.getNetworkCapabilities(cm.getActiveNetwork());
            boolean fine = act != null && (act.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                || act.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN)
                || act.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET));
            if (!fine) {
                for (android.net.Network n : cm.getAllNetworks()) {
                    android.net.NetworkCapabilities c = cm.getNetworkCapabilities(n);
                    if (c != null && c.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)) {
                        bound = cm.bindProcessToNetwork(n);
                        break;
                    }
                }
            }
        } catch (Exception ignored) {}
        JSObject r = new JSObject();
        r.put("bound", bound);
        call.resolve(r);
    }

    @PluginMethod
    public void localIp(PluginCall call) {
        String ip = "";
        try {
            Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
            while (ifs != null && ifs.hasMoreElements()) {
                NetworkInterface ni = ifs.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> as = ni.getInetAddresses();
                while (as.hasMoreElements()) {
                    InetAddress a = as.nextElement();
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        if (ip.isEmpty() || ni.getName().startsWith("wlan")) ip = a.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {}
        JSObject r = new JSObject();
        r.put("ip", ip);
        call.resolve(r);
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        try {
            android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(call.getString("url", "")));
            i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("open failed");
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        try {
            android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(android.content.Intent.EXTRA_TEXT, call.getString("text", ""));
            android.content.Intent c = android.content.Intent.createChooser(i, call.getString("title", "Aswany Remote"));
            c.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(c);
            call.resolve();
        } catch (Exception e) {
            call.reject("share failed");
        }
    }

    // ---------- share target ----------

    private static String sharedText = null;
    private static final ArrayList<android.net.Uri> sharedUris = new ArrayList<android.net.Uri>();

    /** Remembers what another app shared with us. Returns true if the intent was a share. */
    public static synchronized boolean takeShare(android.content.Intent in) {
        if (in == null || in.getAction() == null) return false;
        if ((in.getFlags() & android.content.Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        String a = in.getAction();
        try {
            if (android.content.Intent.ACTION_SEND.equals(a)) {
                android.net.Uri u = in.getParcelableExtra(android.content.Intent.EXTRA_STREAM);
                if (u != null) {
                    sharedUris.add(u);
                } else {
                    CharSequence t = in.getCharSequenceExtra(android.content.Intent.EXTRA_TEXT);
                    if (t != null) sharedText = t.toString();
                }
            } else if (android.content.Intent.ACTION_SEND_MULTIPLE.equals(a)) {
                ArrayList<android.net.Uri> l = in.getParcelableArrayListExtra(android.content.Intent.EXTRA_STREAM);
                if (l != null) sharedUris.addAll(l);
            } else {
                return false;
            }
        } catch (Exception e) {
            return false;
        }
        in.setAction(android.content.Intent.ACTION_MAIN);
        return true;
    }

    @PluginMethod
    public void getShared(PluginCall call) {
        JSObject r = new JSObject();
        synchronized (NativePlugin.class) {
            r.put("text", sharedText == null ? "" : sharedText);
            r.put("files", sharedUris.size());
            sharedText = null;
        }
        call.resolve(r);
    }

    private String displayName(android.net.Uri u) {
        String name = null;
        try {
            android.database.Cursor c = getContext().getContentResolver().query(u, new String[] { android.provider.OpenableColumns.DISPLAY_NAME }, null, null, null);
            if (c != null) {
                if (c.moveToFirst()) name = c.getString(0);
                c.close();
            }
        } catch (Exception ignored) {}
        if (name == null || name.isEmpty()) name = u.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "file";
        return name;
    }

    /** Streams the shared files straight to the PC's /upload endpoint. */
    @PluginMethod
    public void uploadShared(final PluginCall call) {
        final String base = call.getString("base", "");
        final String sid = call.getString("sid", "");
        final ArrayList<android.net.Uri> list;
        synchronized (NativePlugin.class) {
            list = new ArrayList<android.net.Uri>(sharedUris);
            sharedUris.clear();
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                int sent = 0;
                for (android.net.Uri u : list) {
                    java.net.HttpURLConnection c = null;
                    try {
                        String url = base + "/upload?sid=" + sid + "&name=" + java.net.URLEncoder.encode(displayName(u), "UTF-8").replace("+", "%20");
                        c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                        c.setRequestMethod("POST");
                        c.setDoOutput(true);
                        c.setChunkedStreamingMode(65536);
                        c.setConnectTimeout(5000);
                        java.io.InputStream in = getContext().getContentResolver().openInputStream(u);
                        java.io.OutputStream out = c.getOutputStream();
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                        out.close();
                        in.close();
                        if (c.getResponseCode() == 200) sent++;
                    } catch (Exception ignored) {
                    } finally {
                        if (c != null) c.disconnect();
                    }
                }
                JSObject r = new JSObject();
                r.put("sent", sent);
                call.resolve(r);
            }
        }).start();
    }

    // ---------- downloads, updates ----------

    /** Saves a file from the computer into the phone's Downloads (streams it, works with plain http). */
    @PluginMethod
    public void download(final PluginCall call) {
        final String url = call.getString("url", "");
        final String name = call.getString("name", "file").replaceAll("[\\\\/:*?\"<>|]", "_");
        new Thread(new Runnable() {
            @Override
            public void run() {
                java.net.HttpURLConnection c = null;
                try {
                    c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(60000);
                    if (c.getResponseCode() != 200) throw new Exception("http " + c.getResponseCode());
                    String mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(android.webkit.MimeTypeMap.getFileExtensionFromUrl(name.replace(" ", "_")).toLowerCase());
                    if (mime == null) mime = c.getContentType() != null ? c.getContentType().split(";")[0] : "application/octet-stream";
                    android.net.Uri out;
                    java.io.OutputStream os;
                    if (Build.VERSION.SDK_INT >= 29) {
                        android.content.ContentValues v = new android.content.ContentValues();
                        v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
                        v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mime);
                        v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.os.Environment.DIRECTORY_DOWNLOADS + "/Aswany Remote");
                        out = getContext().getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                        if (out == null) throw new Exception("insert");
                        os = getContext().getContentResolver().openOutputStream(out);
                    } else {
                        java.io.File dir = new java.io.File(getContext().getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS), "Aswany Remote");
                        dir.mkdirs();
                        java.io.File f = new java.io.File(dir, name);
                        os = new java.io.FileOutputStream(f);
                        out = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                    }
                    java.io.InputStream in = c.getInputStream();
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
                    os.close();
                    in.close();
                    JSObject r = new JSObject();
                    r.put("uri", out.toString());
                    r.put("mime", mime);
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject("download failed");
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        }).start();
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        try {
            android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW);
            i.setDataAndType(android.net.Uri.parse(call.getString("uri", "")), call.getString("mime", "*/*"));
            i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(android.content.Intent.createChooser(i, "افتح بـ"));
            call.resolve();
        } catch (Exception e) {
            call.reject("no app");
        }
    }

    @PluginMethod
    public void volumeSession(PluginCall call) {
        if (call.getBoolean("on", false)) VolumeService.start(getContext().getApplicationContext(), call.getInt("vol", 50), call.getString("name", ""));
        else VolumeService.stop(getContext().getApplicationContext());
        call.resolve();
    }

    @PluginMethod
    public void setRemoteVolume(PluginCall call) {
        int v = call.getInt("vol", -1);
        if (v >= 0) VolumeService.setVolume(v);
        call.resolve();
    }

    /** Downloads the new APK and opens Android's installer (Android always asks the user to confirm). */
    @PluginMethod
    public void installUpdate(final PluginCall call) {
        final String url = call.getString("url", "");
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    java.io.File f = new java.io.File(getContext().getCacheDir(), "AswanyRemote-update.apk");
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(30000);
                    if (c.getResponseCode() != 200) throw new Exception("http");
                    java.io.InputStream in = c.getInputStream();
                    java.io.FileOutputStream out = new java.io.FileOutputStream(f);
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                    out.close();
                    in.close();
                    c.disconnect();
                    if (f.length() < 500000) throw new Exception("too small");
                    android.net.Uri uri = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
                    android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_VIEW);
                    i.setDataAndType(uri, "application/vnd.android.package-archive");
                    i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION | android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    getActivity().startActivity(i);
                    call.resolve();
                } catch (Exception e) {
                    call.reject("update failed");
                }
            }
        }).start();
    }

    // ---------- widget target, Wake-on-LAN, calls ----------

    @PluginMethod
    public void saveTarget(PluginCall call) {
        getContext().getSharedPreferences(Cmd.PREFS, Context.MODE_PRIVATE).edit()
            .putString("ip", call.getString("ip", ""))
            .putString("wan", call.getString("wan", ""))
            .putInt("port", call.getInt("port", 8765))
            .putString("id", call.getString("id", ""))
            .putString("token", call.getString("token", ""))
            .putString("pcid", call.getString("pcid", ""))
            .putString("name", call.getString("name", ""))
            .apply();
        call.resolve();
    }

    @PluginMethod
    public void wol(final PluginCall call) {
        final JSArray macs = call.getArray("macs", new JSArray());
        new Thread(new Runnable() {
            @Override
            public void run() {
                DatagramSocket sock = null;
                try {
                    sock = new DatagramSocket();
                    sock.setBroadcast(true);
                    for (int m = 0; m < macs.length(); m++) {
                        String[] parts = macs.getString(m).split("[:-]");
                        if (parts.length != 6) continue;
                        byte[] pkt = new byte[102];
                        for (int i = 0; i < 6; i++) pkt[i] = (byte) 0xff;
                        for (int r = 1; r <= 16; r++) for (int i = 0; i < 6; i++) pkt[r * 6 + i] = (byte) Integer.parseInt(parts[i], 16);
                        for (int round = 0; round < 3; round++) {
                            for (InetAddress t : Cmd.broadcasts()) {
                                try {
                                    sock.send(new DatagramPacket(pkt, pkt.length, t, 9));
                                    sock.send(new DatagramPacket(pkt, pkt.length, t, 7));
                                } catch (Exception ignored) {}
                            }
                        }
                    }
                    call.resolve();
                } catch (Exception e) {
                    call.reject("wol failed");
                } finally {
                    if (sock != null) sock.close();
                }
            }
        }).start();
    }

    private static android.telephony.PhoneStateListener callListener = null;
    private static boolean callPaused = false;

    /** Starts watching for phone calls if the user turned the option on and granted the permission. */
    @SuppressWarnings("deprecation")
    public static void ensureCalls(final Context app) {
        final android.content.SharedPreferences p = app.getSharedPreferences(Cmd.PREFS, Context.MODE_PRIVATE);
        if (!p.getBoolean("callPause", false) || callListener != null) return;
        if (androidx.core.content.ContextCompat.checkSelfPermission(app, android.Manifest.permission.READ_PHONE_STATE) != android.content.pm.PackageManager.PERMISSION_GRANTED) return;
        new android.os.Handler(android.os.Looper.getMainLooper()).post(new Runnable() {
            @Override
            public void run() {
                if (callListener != null) return;
                try {
                    callListener = new android.telephony.PhoneStateListener() {
                        @Override
                        public void onCallStateChanged(int state, String number) {
                            if (!p.getBoolean("callPause", false)) return;
                            if (state != android.telephony.TelephonyManager.CALL_STATE_IDLE) {
                                if (!callPaused) {
                                    callPaused = true;
                                    Cmd.sendAsync(app, "{\"t\":\"pause\",\"on\":true}");
                                }
                            } else if (callPaused) {
                                callPaused = false;
                                if (p.getBoolean("callResume", false)) Cmd.sendAsync(app, "{\"t\":\"pause\",\"on\":false}");
                            }
                        }
                    };
                    android.telephony.TelephonyManager tm = (android.telephony.TelephonyManager) app.getSystemService(Context.TELEPHONY_SERVICE);
                    tm.listen(callListener, android.telephony.PhoneStateListener.LISTEN_CALL_STATE);
                } catch (Exception e) {
                    callListener = null;
                }
            }
        });
    }

    @PluginMethod
    public void watchCalls(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        getContext().getSharedPreferences(Cmd.PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("callPause", on)
            .putBoolean("callResume", call.getBoolean("resume", false))
            .apply();
        boolean granted = androidx.core.content.ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.READ_PHONE_STATE) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        if (on && !granted) {
            androidx.core.app.ActivityCompat.requestPermissions(getActivity(), new String[] { android.Manifest.permission.READ_PHONE_STATE }, 7001);
        }
        ensureCalls(getContext().getApplicationContext());
        JSObject r = new JSObject();
        r.put("granted", granted);
        call.resolve(r);
    }

    @PluginMethod
    public void setVolumeKeys(PluginCall call) {
        volumeKeys = call.getBoolean("on", false);
        call.resolve();
    }

    @PluginMethod
    public void keepAwake(final PluginCall call) {
        final boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                call.resolve();
            }
        });
    }

    // Driving mode holds the screen sideways so tilting the phone like a wheel never flips it.
    @PluginMethod
    public void setOrientation(final PluginCall call) {
        final String mode = call.getString("mode", "free");
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                int o = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
                if ("landscape".equals(mode)) {
                    int rot = getActivity().getWindowManager().getDefaultDisplay().getRotation();
                    o = rot == android.view.Surface.ROTATION_270
                        ? android.content.pm.ActivityInfo.SCREEN_ORIENTATION_REVERSE_LANDSCAPE
                        : android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE;
                } else if ("wide".equals(mode)) { // sideways, whichever side is up
                    o = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
                }
                getActivity().setRequestedOrientation(o);
                call.resolve();
            }
        });
    }

    // Hides Android's bars and uses the strip beside the camera, so the PC's picture gets the whole phone.
    // A swipe from the edge still shows the bars for a moment.
    @PluginMethod
    @SuppressWarnings("deprecation")
    public void immersive(final PluginCall call) {
        final boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    android.view.Window w = getActivity().getWindow();
                    if (Build.VERSION.SDK_INT >= 28) {
                        WindowManager.LayoutParams lp = w.getAttributes();
                        lp.layoutInDisplayCutoutMode = on
                            ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                            : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                        w.setAttributes(lp);
                    }
                    if (Build.VERSION.SDK_INT >= 30) {
                        android.view.WindowInsetsController c = w.getDecorView().getWindowInsetsController();
                        if (c != null) {
                            if (on) {
                                c.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                                c.hide(android.view.WindowInsets.Type.systemBars());
                            } else {
                                c.show(android.view.WindowInsets.Type.systemBars());
                            }
                        }
                    } else {
                        w.getDecorView().setSystemUiVisibility(on
                            ? android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            : 0);
                    }
                } catch (Exception ignored) {}
                call.resolve();
            }
        });
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void vibrate(PluginCall call) {
        int ms = call.getInt("ms", 12);
        try {
            Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) {
                if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
                else v.vibrate(ms);
            }
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void clipboardRead(final PluginCall call) {
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                String t = "";
                try {
                    ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                        CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(getContext());
                        if (cs != null) t = cs.toString();
                    }
                } catch (Exception ignored) {}
                JSObject r = new JSObject();
                r.put("text", t);
                call.resolve(r);
            }
        });
    }

    @PluginMethod
    public void clipboardWrite(final PluginCall call) {
        final String text = call.getString("text", "");
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    ClipboardManager cm = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                    cm.setPrimaryClip(ClipData.newPlainText("Aswany Remote", text));
                    call.resolve();
                } catch (Exception e) {
                    call.reject("clipboard failed");
                }
            }
        });
    }
}
