package com.aswany.remote;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Finds PCs running Aswany Remote. Plain Java, so it can be tested off the phone.
 * One shout is not enough on a noisy Wi-Fi: broadcasts are never re-sent by the router and get lost.
 * So it keeps asking, and also asks the known addresses directly (those the Wi-Fi does re-send),
 * then every address of the network, and at the same time listens for the PC calling out.
 */
public class Finder {

    static final int BEACON_PORT = 8766;

    /** Returns address -> reply (JSON text). Stops early when the PC with id `want` answers. */
    static Map<String, String> find(int port, int timeout, List<String> shout, List<String> known, List<String> nets, String want) {
        Map<String, String> found = new LinkedHashMap<String, String>();
        DatagramSocket sock = null;
        try {
            sock = open();
            byte[] q = "ASWANY_REMOTE?".getBytes("UTF-8");
            byte[] buf = new byte[1500];
            long start = System.currentTimeMillis(), end = start + timeout, next = start;
            int round = 0;
            while (true) {
                long now = System.currentTimeMillis();
                if (now >= end) break;
                if (now >= next) {
                    for (String t : shout) ask(sock, q, t, port);
                    for (String t : known) ask(sock, q, t, port);
                    if (found.isEmpty() && (round == 1 || round == 5)) {
                        for (String n : nets) for (int i = 1; i < 255; i++) ask(sock, q, n + "." + i, port);
                    }
                    round++;
                    next = now + 250;
                }
                sock.setSoTimeout((int) Math.max(1, Math.min(next, end) - System.currentTimeMillis()));
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                try {
                    sock.receive(p);
                } catch (SocketTimeoutException e) {
                    continue;
                } catch (java.io.IOException e) {
                    continue; // "port unreachable" from some other device
                }
                String s = new String(p.getData(), 0, p.getLength(), "UTF-8");
                if (!s.startsWith("{") || !s.contains("aswany-remote")) continue;
                String ip = p.getAddress().getHostAddress();
                boolean fresh = found.put(ip, s) == null;
                if (want != null && !want.isEmpty()) {
                    if (s.contains("\"id\":\"" + want + "\"")) break;
                } else if (fresh) {
                    end = Math.min(end, System.currentTimeMillis() + 600); // a little longer for other PCs
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (sock != null) sock.close();
        }
        return found;
    }

    private static DatagramSocket open() throws Exception {
        DatagramSocket s;
        try {
            s = new DatagramSocket(null);
            s.setReuseAddress(true);
            s.bind(new InetSocketAddress(BEACON_PORT));
        } catch (Exception e) {
            s = new DatagramSocket(); // port taken: still works, just without hearing the PC call out
        }
        s.setBroadcast(true);
        return s;
    }

    private static void ask(DatagramSocket s, byte[] q, String ip, int port) {
        try {
            s.send(new DatagramPacket(q, q.length, InetAddress.getByName(ip), port));
        } catch (Exception ignored) {}
    }
}
