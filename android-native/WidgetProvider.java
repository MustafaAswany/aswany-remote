package com.aswany.remote;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.widget.RemoteViews;
import android.widget.Toast;

/** Home-screen widget: quick PC actions without opening the app. */
public class WidgetProvider extends AppWidgetProvider {

    static final String ACTION = "com.aswany.remote.WIDGET_CMD";

    private static void bind(Context ctx, RemoteViews v, int viewId, String cmd, int code) {
        Intent i = new Intent(ctx, WidgetProvider.class);
        i.setAction(ACTION);
        i.putExtra("cmd", cmd);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(viewId, pi);
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.aswany_widget);
            bind(ctx, v, R.id.w_play, "play", 1);
            bind(ctx, v, R.id.w_voldown, "voldown", 2);
            bind(ctx, v, R.id.w_volup, "volup", 3);
            bind(ctx, v, R.id.w_mute, "mute", 4);
            bind(ctx, v, R.id.w_lock, "lock", 5);
            bind(ctx, v, R.id.w_off, "off1h", 6);
            mgr.updateAppWidget(id, v);
        }
    }

    @Override
    public void onReceive(final Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (!ACTION.equals(intent.getAction())) return;
        final String cmd = intent.getStringExtra("cmd");
        if (cmd == null) return;
        final String json;
        final String done;
        if (cmd.equals("lock")) {
            json = "{\"t\":\"pow\",\"op\":\"lock\"}";
            done = "الكمبيوتر اتقفل";
        } else if (cmd.equals("off1h")) {
            json = "{\"t\":\"pow\",\"op\":\"off\",\"after\":3600}";
            done = "الكمبيوتر هيطفي بعد ساعة";
        } else {
            json = "{\"t\":\"k\",\"k\":[\"" + cmd + "\"]}";
            done = null;
        }
        final Context app = ctx.getApplicationContext();
        final PendingResult pr = goAsync();
        new Thread(new Runnable() {
            @Override
            public void run() {
                final String msg;
                if (!Cmd.hasTarget(app)) msg = "افتح Aswany Remote واتصل بالكمبيوتر مرة الأول";
                else if (Cmd.send(app, json)) msg = done;
                else msg = "مش لاقي الكمبيوتر — اتأكد إنه شغال وعلى نفس الواي فاي";
                if (msg != null) {
                    new Handler(Looper.getMainLooper()).post(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(app, msg, Toast.LENGTH_SHORT).show();
                        }
                    });
                }
                pr.finish();
            }
        }).start();
    }
}
