package app.mdhub.android;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import android.window.OnBackInvokedDispatcher;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * MDhub for Android — a shell over MDhub served by the server: opens the editor full screen and stores nothing itself.
 * New features come from the server, no need to reinstall the APK. The server address is entered on first launch and
 * changed via the "Change server" shortcut (long press on the icon) or from the "Server unavailable" screen.
 */
public class MainActivity extends Activity {
    static final String ACTION_SETUP = "app.mdhub.android.SETUP";
    // default address — MDHUB_ANDROID_SERVER from .env at build time (build.mjs writes Defaults.java); empty — the field is empty
    static final String DEFAULT_SERVER = Defaults.SERVER;
    private static final int REQ_FILE = 1;
    private static final int BG = 0xFF1C1C1C, PANEL = 0xFF222222, LINE = 0xFF3A3A3A, TEXT = 0xFFD4D4D4, DIM = 0xFF8F8F8F,
            HI = 0xFFF2F2F2, ACCENT = 0xFFC8F031, INK = 0xFF151B00, RED = 0xFFEC6A6A;

    private FrameLayout root;
    private WebView web;
    private ProgressBar progress;
    private View setupView, offlineView;
    private EditText serverInput;
    private TextView setupError, offlineText;
    private String server;
    private ValueCallback<Uri[]> fileCallback;
    private Uri captureUri;
    private long lastBack;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setBackgroundDrawable(new ColorDrawable(BG));
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        configureWeb();
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(android.content.res.ColorStateList.valueOf(ACCENT));
        progress.setVisibility(View.GONE);
        root.addView(progress, new FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP));

        setupView = buildSetup();
        offlineView = buildOffline();
        root.addView(setupView, new FrameLayout.LayoutParams(-1, -1));
        root.addView(offlineView, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        setupBars();                            // after setContentView: before it there is no window (DecorView) yet

        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }

        server = prefs().getString("server", null);
        if (state != null && server != null) web.restoreState(state);
        route(getIntent(), state == null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        route(intent, true);
    }

    /** What to show: the address setup (first launch, "Change server" shortcut) or MDhub. */
    private void route(Intent intent, boolean load) {
        boolean setup = intent != null && ACTION_SETUP.equals(intent.getAction());
        if (server == null || setup) showSetup();
        else if (load) open();
    }

    // ---------- screens ----------
    private void setupBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            // edge to edge: system bars and keyboard are handled as root padding (on Android 15+ there is no other way)
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getDecorView().getWindowInsetsController();
            if (c != null) c.setSystemBarsAppearance(0, WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                return WindowInsets.CONSUMED;
            });
        } else {
            getWindow().setStatusBarColor(BG);
            getWindow().setNavigationBarColor(BG);
        }
    }

    private View buildSetup() {
        LinearLayout box = column();
        box.addView(title("MDhub"));
        TextView hint = text(getString(R.string.setup_hint), DIM, 15);
        box.addView(hint, lp(-1, -2, 0, 14, 0, 18));
        TextView label = text(getString(R.string.setup_label), DIM, 13);
        box.addView(label, lp(-1, -2, 0, 0, 0, 6));
        serverInput = new EditText(this);
        serverInput.setSingleLine(true);
        serverInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        serverInput.setImeOptions(EditorInfo.IME_ACTION_GO);
        serverInput.setTextColor(HI);
        serverInput.setHintTextColor(DIM);
        serverInput.setHint(DEFAULT_SERVER.isEmpty() ? "https://mdhub.example.com" : DEFAULT_SERVER);
        serverInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        serverInput.setPadding(dp(12), dp(10), dp(12), dp(10));
        serverInput.setBackground(rounded(BG, LINE));
        serverInput.setOnEditorActionListener((v, id, e) -> { if (id == EditorInfo.IME_ACTION_GO) { saveServer(); return true; } return false; });
        box.addView(serverInput, lp(-1, -2, 0, 0, 0, 0));
        setupError = text("", RED, 14);
        box.addView(setupError, lp(-1, -2, 0, 8, 0, 12));
        box.addView(button(getString(R.string.setup_connect), true, v -> saveServer()), lp(-1, dp(46), 0, 0, 0, 0));
        return center(box);
    }

    private View buildOffline() {
        LinearLayout box = column();
        box.addView(title(getString(R.string.offline_title)));
        offlineText = text("", DIM, 15);
        box.addView(offlineText, lp(-1, -2, 0, 12, 0, 22));
        box.addView(button(getString(R.string.offline_retry), true, v -> open()), lp(-1, dp(46), 0, 0, 0, 10));
        box.addView(button(getString(R.string.offline_change), false, v -> showSetup()), lp(-1, dp(46), 0, 0, 0, 0));
        return center(box);
    }

    private void showSetup() {
        serverInput.setText(server != null ? server : DEFAULT_SERVER);
        serverInput.setSelection(serverInput.getText().length());
        setupError.setText("");
        offlineView.setVisibility(View.GONE);
        setupView.setVisibility(View.VISIBLE);
    }

    private void showOffline(String why) {
        if (setupView.getVisibility() == View.VISIBLE) return;
        offlineText.setText((server != null ? server + "\n\n" : "") + why + "\n" + getString(R.string.offline_check));
        progress.setVisibility(View.GONE);
        offlineView.setVisibility(View.VISIBLE);
    }

    /** Address from the field: https is required (sign-in persists only over HTTPS), "site.com" is expanded to https://site.com. */
    private void saveServer() {
        String s = serverInput.getText().toString().trim();
        if (s.isEmpty()) s = DEFAULT_SERVER;
        if (s.isEmpty()) { setupError.setText(getString(R.string.err_empty)); return; }
        if (!s.matches("(?i)^[a-z][a-z0-9+.-]*://.*")) s = "https://" + s;
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        Uri u = Uri.parse(s);
        if (!"https".equalsIgnoreCase(u.getScheme())) { setupError.setText(getString(R.string.err_https)); return; }
        if (u.getHost() == null || !u.getHost().contains(".")) { setupError.setText(getString(R.string.err_host)); return; }
        server = "https://" + u.getHost().toLowerCase() + (u.getPort() > 0 ? ":" + u.getPort() : "");
        prefs().edit().putString("server", server).apply();
        setupView.setVisibility(View.GONE);
        hideKeyboard();
        web.clearHistory();
        open();
    }

    private void open() {
        offlineView.setVisibility(View.GONE);
        setupView.setVisibility(View.GONE);
        web.loadUrl(server + "/");
    }

    // ---------- WebView ----------
    private void configureWeb() {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // MDhub keeps tabs and settings in localStorage
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(true);      // window.open (external links) → onCreateWindow → the phone's browser
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " MDhubApp/" + versionName());
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);               // MDhub session — a 30-day cookie, survives restarts
        cm.setAcceptThirdPartyCookies(web, false);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return openOutside(req.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showOffline(getString(R.string.err_network, err.getDescription()));
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse resp) {
                if (req.isForMainFrame() && resp.getStatusCode() >= 500) showOffline(getString(R.string.err_status, resp.getStatusCode()));
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();                   // certificate failed validation — no exceptions
                showOffline(getString(R.string.err_cert));
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int p) {
                progress.setProgress(p);
                progress.setVisibility(p < 100 ? View.VISIBLE : View.GONE);
            }

            @Override
            public boolean onCreateWindow(WebView view, boolean dialog, boolean gesture, Message msg) {
                // new window (window.open, target=_blank): catch the URL with a temporary WebView and open it in the phone's browser
                WebView tmp = new WebView(MainActivity.this);
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                        openInBrowser(req.getUrl());
                        v.destroy();
                        return true;
                    }
                });
                ((WebView.WebViewTransport) msg.obj).setWebView(tmp);
                msg.sendToTarget();
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                return chooseFiles(cb, params);
            }
        });
    }

    /** A link within MDhub stays in the app; another site, email, phone number — goes outside. */
    private boolean openOutside(Uri url) {
        String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase();
        Uri home = server != null ? Uri.parse(server) : null;
        boolean same = home != null && "https".equals(scheme) && home.getHost() != null && home.getHost().equalsIgnoreCase(url.getHost());
        if (same) return false;
        openInBrowser(url);
        return true;
    }

    private void openInBrowser(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (Exception e) {
            Toast.makeText(this, getString(R.string.no_app, url), Toast.LENGTH_SHORT).show();
        }
    }

    // ---------- images: file picker and camera photo ----------
    private boolean chooseFiles(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams params) {
        if (fileCallback != null) fileCallback.onReceiveValue(null);
        fileCallback = cb;
        Intent pick = params.createIntent();
        if (params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        Intent chooser = Intent.createChooser(pick, getString(R.string.pick_image));
        boolean images = false;
        for (String t : params.getAcceptTypes()) if (t.isEmpty() || t.startsWith("image")) images = true;
        captureUri = null;
        if (images) {
            captureUri = CaptureProvider.newUri(this);
            Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            cam.putExtra(MediaStore.EXTRA_OUTPUT, captureUri);
            cam.setClipData(ClipData.newRawUri("", captureUri));
            cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cam});
        }
        try {
            startActivityForResult(chooser, REQ_FILE);
            return true;
        } catch (Exception e) {
            fileCallback = null;
            return false;
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req != REQ_FILE || fileCallback == null) { super.onActivityResult(req, result, data); return; }
        Uri[] out = null;
        if (result == RESULT_OK) {
            List<Uri> uris = new ArrayList<>();
            if (data != null && data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
            } else if (data != null && data.getData() != null) {
                uris.add(data.getData());
            } else if (captureUri != null && CaptureProvider.fileOf(this, captureUri).length() > 0) {
                uris.add(captureUri);           // camera photo: the camera wrote it to our URI
            }
            // a camera with its own "result" returns our URI in clipData — don't send an empty photo
            uris.removeIf(u -> u == null || (u.equals(captureUri) && CaptureProvider.fileOf(this, captureUri).length() == 0));
            if (!uris.isEmpty()) out = uris.toArray(new Uri[0]);
        }
        fileCallback.onReceiveValue(out);
        fileCallback = null;
    }

    // ---------- "Back" ----------
    /**
     * MDhub first: a dialog or menu is open — close it (Esc); on a narrow screen with a document open — show the tree.
     * Then the WebView history, and on the first screen — exit on the second press.
     */
    private void handleBack() {
        if (setupView.getVisibility() == View.VISIBLE && server != null) { setupView.setVisibility(View.GONE); return; }
        if (offlineView.getVisibility() == View.VISIBLE || setupView.getVisibility() == View.VISIBLE) { exitOnSecond(); return; }
        String js = "(function(){var o=document.querySelector('#overlay:not([hidden]),.menu,.pmenu');"
                + "if(o){(document.activeElement||document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return 'esc';}"
                + "var a=document.getElementById('app'),b=document.getElementById('btn-tree');"
                + "if(a&&b&&innerWidth<=760&&a.classList.contains('no-tree')){b.click();return 'tree';}return 'none';})()";
        web.evaluateJavascript(js, r -> {
            if (r != null && (r.contains("esc") || r.contains("tree"))) return;
            if (web.canGoBack()) web.goBack();
            else exitOnSecond();
        });
    }

    private void exitOnSecond() {
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) { finish(); return; }
        lastBack = now;
        Toast.makeText(this, getString(R.string.back_again), Toast.LENGTH_SHORT).show();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();                           // Android before 13; on 13+ — OnBackInvokedCallback
    }

    @Override
    public boolean onKeyDown(int code, KeyEvent e) {
        if (code == KeyEvent.KEYCODE_BACK && Build.VERSION.SDK_INT < 33) { handleBack(); return true; }
        return super.onKeyDown(code, e);
    }

    // ---------- lifecycle ----------
    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();    // session to disk, so it survives the app being unloaded
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    // ---------- helpers ----------
    private SharedPreferences prefs() { return getSharedPreferences("mdhub", Context.MODE_PRIVATE); }

    private String versionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; } catch (Exception e) { return "?"; }
    }

    private void hideKeyboard() {
        android.view.inputmethod.InputMethodManager imm = (android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(serverInput.getWindowToken(), 0);
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22), dp(24), dp(22), dp(24));
        box.setBackground(rounded(PANEL, LINE));
        return box;
    }

    private View center(View box) {
        FrameLayout wrap = new FrameLayout(this);
        wrap.setBackgroundColor(BG);
        wrap.setVisibility(View.GONE);
        wrap.setClickable(true);
        FrameLayout.LayoutParams p = new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER);
        p.setMargins(dp(20), 0, dp(20), 0);
        wrap.addView(box, p);
        return wrap;
    }

    private TextView title(String s) {
        TextView t = text(s, HI, 22);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private TextView text(String s, int color, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(color);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        return t;
    }

    private Button button(String s, boolean primary, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(primary ? INK : HI);
        b.setBackground(rounded(primary ? ACCENT : PANEL, primary ? ACCENT : LINE));
        b.setStateListAnimator(null);
        b.setOnClickListener(click);
        return b;
    }

    private GradientDrawable rounded(int fill, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(8));
        d.setStroke(dp(1), stroke);
        return d;
    }

    private LinearLayout.LayoutParams lp(int w, int h, int l, int t, int r, int b) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.setMargins(dp(l), dp(t), dp(r), dp(b));
        return p;
    }
}
