package com.aswany.remote;

import android.content.ClipData;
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

    /** Finds PCs running Aswany Remote on the Wi-Fi with a UDP broadcast. */
    @PluginMethod
    public void discover(final PluginCall call) {
        final int port = call.getInt("port", 8765);
        final int timeout = call.getInt("timeout", 1100);
        new Thread(new Runnable() {
            @Override
            public void run() {
                JSArray found = new JSArray();
                Set<String> seen = new HashSet<String>();
                DatagramSocket sock = null;
                try {
                    sock = new DatagramSocket();
                    sock.setBroadcast(true);
                    byte[] q = "ASWANY_REMOTE?".getBytes("UTF-8");
                    List<InetAddress> targets = new ArrayList<InetAddress>();
                    targets.add(InetAddress.getByName("255.255.255.255"));
                    Enumeration<NetworkInterface> ifs = NetworkInterface.getNetworkInterfaces();
                    while (ifs != null && ifs.hasMoreElements()) {
                        NetworkInterface ni = ifs.nextElement();
                        try {
                            if (!ni.isUp() || ni.isLoopback()) continue;
                            for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                                InetAddress b = ia.getBroadcast();
                                if (b != null) targets.add(b);
                            }
                        } catch (Exception ignored) {}
                    }
                    for (int round = 0; round < 2; round++) {
                        for (InetAddress t : targets) {
                            try {
                                sock.send(new DatagramPacket(q, q.length, t, port));
                            } catch (Exception ignored) {}
                        }
                    }
                    long end = System.currentTimeMillis() + timeout;
                    byte[] buf = new byte[1024];
                    while (true) {
                        long left = end - System.currentTimeMillis();
                        if (left <= 0) break;
                        sock.setSoTimeout((int) left);
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        try {
                            sock.receive(p);
                        } catch (SocketTimeoutException e) {
                            break;
                        }
                        String ip = p.getAddress().getHostAddress();
                        String s = new String(p.getData(), 0, p.getLength(), "UTF-8");
                        if (!s.startsWith("{") || seen.contains(ip)) continue;
                        try {
                            JSObject o = new JSObject(s);
                            o.put("ip", ip);
                            found.put(o);
                            seen.add(ip);
                        } catch (Exception ignored) {}
                    }
                } catch (Exception ignored) {
                } finally {
                    if (sock != null) sock.close();
                }
                JSObject r = new JSObject();
                r.put("list", found);
                call.resolve(r);
            }
        }).start();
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
