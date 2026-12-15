package com.aswany.remote;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.VolumeProvider;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

/**
 * Lets the phone's own volume buttons change the computer's volume even when the app is in the
 * background or the screen is off: a media session that plays "remotely", like Chromecast apps do.
 */
public class VolumeService extends Service {

    static volatile VolumeService inst;
    static volatile int curVol = 50;
    static volatile String pcName = "";

    private MediaSession session;
    private VolumeProvider provider;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable push = new Runnable() {
        @Override
        public void run() {
            Cmd.sendAsync(getApplicationContext(), "{\"t\":\"mc\",\"op\":\"vol\",\"v\":" + curVol + "}");
        }
    };

    public static void start(Context ctx, int vol, String name) {
        curVol = clamp(vol);
        pcName = name == null ? "" : name;
        Intent i = new Intent(ctx, VolumeService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {}
    }

    public static void stop(Context ctx) {
        try {
            ctx.stopService(new Intent(ctx, VolumeService.class));
        } catch (Exception ignored) {}
    }

    public static void setVolume(final int v) {
        curVol = clamp(v);
        final VolumeService s = inst;
        if (s != null && s.provider != null) {
            s.handler.post(new Runnable() {
                @Override
                public void run() {
                    s.provider.setCurrentVolume(curVol);
                }
            });
        }
    }

    static int clamp(int v) { return Math.max(0, Math.min(100, v)); }

    private void changed(int v) {
        curVol = clamp(v);
        provider.setCurrentVolume(curVol);
        handler.removeCallbacks(push);
        handler.postDelayed(push, 90);
    }

    private Notification note() {
        String ch = "aswany_remote";
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && nm != null && nm.getNotificationChannel(ch) == null) {
            NotificationChannel c = new NotificationChannel(ch, "التحكم في الكمبيوتر", NotificationManager.IMPORTANCE_LOW);
            c.setShowBadge(false);
            nm.createNotificationChannel(c);
        }
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, ch) : new Notification.Builder(this);
        return b.setSmallIcon(android.R.drawable.ic_lock_silent_mode_off)
            .setContentTitle("Aswany Remote")
            .setContentText(pcName.isEmpty() ? "زراير الصوت بتتحكم في الكمبيوتر" : "متصل بـ " + pcName + " — زراير الصوت بتتحكم في صوته")
            .setContentIntent(pi)
            .setOngoing(true)
            .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(7, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(7, note());
        } catch (Exception e) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (session == null) {
            session = new MediaSession(this, "AswanyRemote");
            provider = new VolumeProvider(VolumeProvider.VOLUME_CONTROL_ABSOLUTE, 100, curVol) {
                @Override
                public void onSetVolumeTo(int volume) { changed(volume); }

                @Override
                public void onAdjustVolume(int direction) { if (direction != 0) changed(curVol + direction * 4); }
            };
            session.setPlaybackToRemote(provider);
            session.setPlaybackState(new PlaybackState.Builder().setState(PlaybackState.STATE_PLAYING, 0, 1f).setActions(PlaybackState.ACTION_PLAY_PAUSE).build());
            session.setActive(true);
        } else {
            provider.setCurrentVolume(curVol);
        }
        inst = this;
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        inst = null;
        handler.removeCallbacks(push);
        if (session != null) {
            session.setActive(false);
            session.release();
            session = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
