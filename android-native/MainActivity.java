package com.aswany.remote;

import android.content.Intent;
import android.os.Bundle;
import android.view.KeyEvent;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativePlugin.class);
        super.onCreate(savedInstanceState);
        NativePlugin.takeShare(getIntent());
        NativePlugin.ensureCalls(getApplicationContext());
    }

    // Something was shared to the app while it was already open.
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (NativePlugin.takeShare(intent) && getBridge() != null) {
            getBridge().triggerWindowJSEvent("aswanyShare");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        NativePlugin.ensureCalls(getApplicationContext());
    }

    // While connected, the phone's volume buttons control the PC instead of the phone.
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (NativePlugin.volumeKeys && (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && getBridge() != null) {
                int dir = code == KeyEvent.KEYCODE_VOLUME_UP ? 1 : -1;
                getBridge().triggerWindowJSEvent("aswanyVolKey", "{\"dir\":" + dir + "}");
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }
}
