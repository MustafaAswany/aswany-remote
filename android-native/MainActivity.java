package com.aswany.remote;

import android.os.Bundle;
import android.view.KeyEvent;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativePlugin.class);
        super.onCreate(savedInstanceState);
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
