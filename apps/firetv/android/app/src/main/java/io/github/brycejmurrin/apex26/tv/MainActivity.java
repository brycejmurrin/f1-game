package io.github.brycejmurrin.apex26.tv;

import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/**
 * Fire TV host for the live site (capacitor.config.json server.url).
 *
 * Remote Back: the activity would otherwise swallow it, so it is offered to the page first as a
 * cancelable keydown on the focused element: key "GoBack", keyCode 4 (Amazon's Fire TV web-app
 * Back values). A page that calls preventDefault() owns it. Otherwise WebView history goes back,
 * and with no history the app goes to the background like any TV app (the Home button always works).
 */
public class MainActivity extends BridgeActivity {
    static final String BACK_JS =
        "(function(){try{var t=document.activeElement||document.body||document;"
            + "var e=new KeyboardEvent('keydown',{key:'GoBack',code:'GoBack',keyCode:4,which:4,bubbles:true,cancelable:true});"
            + "return t.dispatchEvent(e)?'unhandled':'handled';}catch(x){return 'unhandled';}})()";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        hideSystemBars();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                final WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web == null) {
                    moveTaskToBack(true);
                    return;
                }
                web.evaluateJavascript(BACK_JS, result -> {
                    if (result != null && result.contains("handled") && !result.contains("unhandled")) return;
                    if (web.canGoBack()) web.goBack();
                    else moveTaskToBack(true);
                });
            }
        });
    }

    /** Immersive: the bars come back on a swipe, a dialog or the IME; re-hide on every regained focus (G462). */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    private void hideSystemBars() {
        WindowInsetsControllerCompat bars =
            new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
        bars.hide(WindowInsetsCompat.Type.systemBars());
        bars.setSystemBarsBehavior(
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
