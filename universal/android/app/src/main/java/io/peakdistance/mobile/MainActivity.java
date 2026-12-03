package io.peakdistance.mobile;

import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;

import org.json.*;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;

/** Only the packaged learning library gets a privileged interface. Source pages open in Firefox. */
public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/ui/index.html";
    private final ExecutorService jobs = Executors.newCachedThreadPool();
    private FrameLayout frame;
    private WebView ui;
    private LearningServices services;
    private VoiceGateway voice;
    private PermissionRequest microphoneRequest;
    private LibraryFiles libraryFiles;
    private boolean webReady;
    private String shared;
    private final List<Runnable> afterPermission = new ArrayList<>();

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(250, 249, 246));
        getWindow().setNavigationBarColor(Color.rgb(250, 249, 246));
        frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(250, 249, 246));
        setContentView(frame);
        frame.setOnApplyWindowInsetsListener(
                (v, insets) -> {
                    frame.setPadding(
                            insets.getSystemWindowInsetLeft(),
                            insets.getSystemWindowInsetTop(),
                            insets.getSystemWindowInsetRight(),
                            insets.getSystemWindowInsetBottom());
                    return insets.consumeSystemWindowInsets();
                });
        getWindow()
                .getDecorView()
                .setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                                | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        services = new LearningServices(this);
        voice = new VoiceGateway(services);
        libraryFiles = new LibraryFiles(this);
        ui = new WebView(this);
        ui.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings = ui.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        ui.addJavascriptInterface(new Bridge(), "PeakHost");
        ui.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!webReady || !HOME.equals(ui.getUrl()) || !ORIGIN.equals(request.getOrigin().toString().replaceFirst("/$",""))
                        || !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                        || microphoneRequest != null) { request.deny(); return; }
                if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE}); return;
                }
                microphoneRequest=request;
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},48128);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if(microphoneRequest==request)microphoneRequest=null;
            }
        });
        ui.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(
                            WebView view, WebResourceRequest request) {
                        return !HOME.equals(request.getUrl().toString());
                    }

                    @Override
                    public WebResourceResponse shouldInterceptRequest(
                            WebView view, WebResourceRequest request) {
                        Uri uri = request.getUrl();
                        if (!"https".equals(uri.getScheme())
                                || !"appassets.androidplatform.net".equals(uri.getHost())) {
                            if (request.isForMainFrame()) return missing();
                            return null;
                        }
                        String path = uri.getPath();
                        if (path == null
                                || !path.startsWith("/ui/")
                                || path.contains("..")
                                || path.contains("\\")) return missing();
                        String mime =
                                path.endsWith(".js")
                                        ? "text/javascript"
                                        : path.endsWith(".css")
                                                ? "text/css"
                                                : path.endsWith(".wasm")
                                                        ? "application/wasm"
                                                        : path.endsWith(".html")
                                                                ? "text/html"
                                                                : path.endsWith(".png")
                                                                        ? "image/png"
                                                                        : "application/octet-stream";
                        try {
                            return new WebResourceResponse(
                                    mime,
                                    mime.startsWith("text/") ? "UTF-8" : null,
                                    getAssets().open(path.substring(1)));
                        } catch (IOException e) {
                            return missing();
                        }
                    }
                });
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0)
            WebView.setWebContentsDebuggingEnabled(true);
        frame.addView(ui, new FrameLayout.LayoutParams(-1, -1));
        if (state != null && state.containsKey("pendingShare")) {
            shared = state.getString("pendingShare");
        } else {
            receiveShare(getIntent());
        }
        ui.loadUrl(HOME);
    }

    private WebResourceResponse missing() {
        return new WebResourceResponse(
                "text/plain",
                "utf-8",
                404,
                "Not Found",
                Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0]));
    }

    private class Bridge {
        @JavascriptInterface
        public void request(int id, String method, String raw) {
            runOnUiThread(
                    () -> {
                        if (isDestroyed() || !HOME.equals(ui.getUrl())) return;
                        try {
                            JSONObject p = new JSONObject(raw);
                            if (method.startsWith("learning.") || method.startsWith("voice.")) {
                                jobs.execute(
                                        () -> {
                                            try {
                                                reply(id, method.startsWith("voice.") ? voice.handle(method,p) : services.handle(method, p), null);
                                            } catch (AgentHttp.HttpFailure e) {
                                                reply(id, null, e.detail);
                                            } catch (Exception e) {
                                                reply(
                                                        id,
                                                        null,
                                                        e.getMessage() == null
                                                                ? "服务请求失败"
                                                                : e.getMessage());
                                            }
                                        });
                                return;
                            }
                            if (method.startsWith("library.")
                                    && libraryFiles.handle(
                                            method, p, (value, error) -> reply(id, value, error)))
                                return;
                            Object result = true;
                            switch (method) {
                                case "open.link":
                                    startActivity(new Intent(Intent.ACTION_VIEW, source(p.getString("url"))).addCategory(Intent.CATEGORY_BROWSABLE));
                                    break;
                                case "ready":
                                    webReady = true;
                                    FirefoxReceiver.attach(MainActivity.this);
                                    result = shared == null ? "launcher" : "share";
                                    break;
                                case "finish":
                                    finish();
                                    break;
                                case "firefox.start":
                                case "firefox.pairing":
                                    Uri target =
                                            "firefox.pairing".equals(method)
                                                    ? null
                                                    : source(
                                                            p.optString(
                                                                    "url",
                                                                    "https://m.youtube.com/"));
                                    startFirefox(target, (value, error) -> reply(id, value, error));
                                    return;
                                case "firefox.status":
                                    result = FirefoxReceiver.status(MainActivity.this);
                                    break;
                                case "firefox.stop":
                                    FirefoxReceiver.stop();
                                    result = FirefoxReceiver.status(MainActivity.this);
                                    break;
                                case "firefox.revoke":
                                    FirefoxReceiver.revoke(MainActivity.this);
                                    result = FirefoxReceiver.status(MainActivity.this);
                                    break;
                                case "firefox.reply":
                                    FirefoxReceiver.reply(MainActivity.this, p);
                                    break;
                                case "firefox.copy":
                                    copyToken();
                                    break;
                                case "firefox.open":
                                    startFirefox(
                                            source(p.getString("url")),
                                            (value, error) -> reply(id, value, error));
                                    return;
                                default:
                                    throw new IllegalArgumentException("未知操作");
                            }
                            reply(id, result, null);
                            if ("ready".equals(method)) deliverShare();
                        } catch (Exception error) {
                            reply(
                                    id,
                                    null,
                                    error.getMessage() == null ? "操作失败" : error.getMessage());
                        }
                    });
        }
    }

    private void reply(int id, Object value, Object error) {
        runOnUiThread(
                () -> {
                    if (isDestroyed()) return;
                    JSONArray args =
                            new JSONArray()
                                    .put(id)
                                    .put(value == null ? JSONObject.NULL : value)
                                    .put(error == null ? JSONObject.NULL : error);
                    dispatch("reply", args);
                });
    }

    private void dispatch(String kind, Object message) {
        if ((!webReady && !"reply".equals(kind)) || isDestroyed()) return;
        String text =
                JSONObject.quote(message.toString())
                        .replace("\u2028", "\\u2028")
                        .replace("\u2029", "\\u2029");
        ui.evaluateJavascript("window.PD." + kind + "(JSON.parse(" + text + "))", null);
    }

    void onEvent(String type, JSONObject data) {
        runOnUiThread(() -> dispatch("event", new JSONArray().put(type).put(data)));
    }

    private static Uri source(String raw) {
        Uri uri = Uri.parse(raw).normalizeScheme();
        if (!("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                || uri.getHost() == null
                || uri.getUserInfo() != null
                || raw.indexOf('\\') >= 0
                || raw.chars().anyMatch(c -> c <= 32 || c == 127))
            throw new IllegalArgumentException("请选择有效的网页或视频链接");
        return uri;
    }

    private interface Started {
        void complete(JSONObject value, String error);
    }

    private void startFirefox(Uri destination, Started callback) {
        Intent browser =
                destination == null
                        ? null
                        : new Intent(Intent.ACTION_VIEW, destination)
                                .addCategory(Intent.CATEGORY_BROWSABLE)
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                .setPackage("org.mozilla.firefox");
        if (browser != null && browser.resolveActivity(getPackageManager()) == null) {
            callback.complete(null, "请先安装 Android 版 Firefox 正式版");
            return;
        }
        Runnable start =
                () ->
                        FirefoxReceiver.start(
                                this,
                                error -> {
                                    if (isDestroyed() || isFinishing()) return;
                                    if (error != null && browser == null) {
                                        callback.complete(null, error);
                                        return;
                                    }
                                    try {
                                        JSONObject state = FirefoxReceiver.status(this);
                                        if (browser == null)
                                            state.put("token", FirefoxReceiver.token(this));
                                        else {
                                            if (error != null)
                                                android.widget.Toast.makeText(this, "同步接收未启动 · " + error, android.widget.Toast.LENGTH_LONG).show();
                                            startActivity(browser);
                                        }
                                        callback.complete(state, null);
                                    } catch (ActivityNotFoundException missing) {
                                        callback.complete(null, "请先安装 Android 版 Firefox 正式版");
                                    } catch (JSONException impossible) {
                                        throw new IllegalStateException(impossible);
                                    }
                                });
        SharedPreferences prefs = getSharedPreferences("firefox-receiver-ui", MODE_PRIVATE);
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED
                && !prefs.getBoolean("notificationAsked", false)) {
            afterPermission.add(start);
            if (afterPermission.size() == 1)
                requestPermissions(
                        new String[] {android.Manifest.permission.POST_NOTIFICATIONS}, 48127);
        } else start.run();
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        if(request==48128){
            PermissionRequest pending=microphoneRequest;microphoneRequest=null;
            if(pending!=null){if(grants.length>0 && grants[0]==PackageManager.PERMISSION_GRANTED && HOME.equals(ui.getUrl())) pending.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE}); else pending.deny();}
            return;
        }
        if (request != 48127) return;
        getSharedPreferences("firefox-receiver-ui", MODE_PRIVATE)
                .edit()
                .putBoolean("notificationAsked", true)
                .apply();
        List<Runnable> waiting = new ArrayList<>(afterPermission);
        afterPermission.clear();
        for (Runnable action : waiting) action.run();
    }

    private void copyToken() throws IOException {
        String token = FirefoxReceiver.token(this);
        if (token.isEmpty()) throw new IllegalStateException("请先生成配对码");
        ClipData clip = ClipData.newPlainText("Peak Distance 配对码", token);
        PersistableBundle sensitive = new PersistableBundle();
        sensitive.putBoolean("android.content.extra.IS_SENSITIVE", true);
        clip.getDescription().setExtras(sensitive);
        getSystemService(android.content.ClipboardManager.class).setPrimaryClip(clip);
        FirefoxReceiver.copied(this);
    }

    private void receiveShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        Matcher links =
                Pattern.compile("https?://[^\\s<>\"）]+", Pattern.CASE_INSENSITIVE)
                        .matcher(text == null ? "" : text);
        shared = links.find() ? links.group() : "";
        // Activity recreation must not send the same URL back to Firefox again.
        setIntent(new Intent(this, MainActivity.class));
        deliverShare();
    }

    private void deliverShare() {
        if (!webReady || shared == null) return;
        String url = shared;
        shared = null;
        try {
            startFirefox(
                    source(url),
                    (value, error) -> {
                        if (error != null) shareError(error);
                    });
        } catch (IllegalArgumentException invalid) {
            shareError(invalid.getMessage());
        }
    }

    private void shareError(String message) {
        try {
            onEvent("invalidShare", new JSONObject().put("message", message));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putString("pendingShare", shared);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        receiveShare(intent);
    }

    @Override
    public void onBackPressed() {
        if (!webReady) {
            super.onBackPressed();
            return;
        }
        ui.evaluateJavascript(
                "window.PD.back()",
                answer -> {
                    if ("false".equals(answer)
                            && !(FirefoxReceiver.running() && moveTaskToBack(true))) finish();
                });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (!libraryFiles.onActivityResult(request, result, data))
            super.onActivityResult(request, result, data);
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (webReady && microphoneRequest == null) onEvent("agentVoice",new JSONObject());
    }

    @Override
    protected void onDestroy() {
        webReady = false;
        if (microphoneRequest!=null) {microphoneRequest.deny();microphoneRequest=null;}
        voice.close();
        services.close();
        jobs.shutdownNow();
        FirefoxReceiver.detach(this);
        afterPermission.clear();
        ui.removeJavascriptInterface("PeakHost");
        ui.destroy();
        super.onDestroy();
    }
}
