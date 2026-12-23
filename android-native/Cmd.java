package com.aswany.remote;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONObject;

/** One-shot authenticated commands to the paired PC, used by the widget and the call watcher. */
public class Cmd {

    public static final String PREFS = "aswany";

    static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x & 0xff));
        return sb.toString();
    }

    static String hmac(String key, byte[] data) throws Exception {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(key.getBytes("UTF-8"), "HmacSHA256"));
        return hex(m.doFinal(data));
    }

    static String http(String method, String url, byte[] body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(2500);
        c.setReadTimeout(4000);
        c.setRequestMethod(method);
        if (body != null) {
            c.setDoOutput(true);
            OutputStream o = c.getOutputStream();
            o.write(body);
            o.close();
        }
        int code = c.getResponseCode();
        if (code != 200) {
            c.disconnect();
            throw new Exception("http " + code);
        }
        InputStream in = c.getInputStream();
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[1024];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        in.close();
        c.disconnect();
        return bo.toString("UTF-8");
    }

    static boolean tryOnce(String ip, int port, String id, String token, String json) {
        try {
            String base = "http://" + ip + ":" + port;
            String nonce = http("GET", base + "/nonce", null).trim();
            byte[] body = json.getBytes("UTF-8");
            ByteArrayOutputStream signed = new ByteArrayOutputStream();
            signed.write((nonce + "\n").getBytes("UTF-8"));
            signed.write(body);
            String mac = hmac(token, signed.toByteArray());
            http("POST", base + "/cmd?id=" + id + "&n=" + nonce + "&mac=" + mac, body);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static List<InetAddress> broadcasts() {
        List<InetAddress> targets = new ArrayList<InetAddress>();
        try {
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
        } catch (Exception ignored) {}
        return targets;
    }

    /** Finds the paired PC again when its address changed. */
    static String findPc(String pcid, int port) {
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            byte[] q = "ASWANY_REMOTE?".getBytes("UTF-8");
            for (InetAddress t : broadcasts()) {
                try {
                    sock.send(new DatagramPacket(q, q.length, t, 8765));
                } catch (Exception ignored) {}
            }
            long end = System.currentTimeMillis() + 1200;
            byte[] buf = new byte[1024];
            while (true) {
                long left = end - System.currentTimeMillis();
                if (left <= 0) break;
                sock.setSoTimeout((int) left);
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                sock.receive(p);
                JSONObject o = new JSONObject(new String(p.getData(), 0, p.getLength(), "UTF-8"));
                if (pcid.equals(o.optString("id"))) return p.getAddress().getHostAddress();
            }
        } catch (Exception ignored) {
        } finally {
            if (sock != null) sock.close();
        }
        return null;
    }

    public static boolean hasTarget(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("token", "").length() > 0;
    }

    /** Blocking: call from a background thread. */
    public static boolean send(Context ctx, String json) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String ip = p.getString("ip", ""), id = p.getString("id", ""), token = p.getString("token", ""), pcid = p.getString("pcid", "");
        int port = p.getInt("port", 8765);
        if (ip.isEmpty() || token.isEmpty()) return false;
        if (tryOnce(ip, port, id, token, json)) return true;
        String found = findPc(pcid, port);
        if (found != null && !found.equals(ip)) {
            p.edit().putString("ip", found).apply();
            return tryOnce(found, port, id, token, json);
        }
        // Not on this network: try the address that works from outside (Tailscale).
        String wan = p.getString("wan", "");
        if (!wan.isEmpty() && !wan.equals(ip)) return tryOnce(wan, port, id, token, json);
        return false;
    }

    public static void sendAsync(final Context ctx, final String json) {
        final Context app = ctx.getApplicationContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                send(app, json);
            }
        }).start();
    }
}
