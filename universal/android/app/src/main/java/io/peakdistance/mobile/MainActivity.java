package io.peakdistance.mobile;

import android.app.Activity;
import android.content.*;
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

/** Only the packaged learning page gets a privileged interface. YouTube has its own WebView. */
public final class MainActivity extends Activity implements YouTubePlayer.Listener {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String HOME = ORIGIN + "/ui/index.html";
    private final ExecutorService jobs = Executors.newCachedThreadPool();
    private FrameLayout frame;
    private WebView ui;
    private YouTubePlayer player;
    private LearningServices services;
    private LibraryFiles libraryFiles;
    private String mode = "home";
    private boolean webReady, overlay, full, paused;
    private double slotHeight, browseInset;
    private JSONObject shared;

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
                            full ? 0 : insets.getSystemWindowInsetTop(),
                            insets.getSystemWindowInsetRight(),
                            insets.getSystemWindowInsetBottom());
                    return insets.consumeSystemWindowInsets();
                });
        updateBars();
        services = new LearningServices(this);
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
        player = new YouTubePlayer(this, this);
        frame.addView(ui, new FrameLayout.LayoutParams(-1, -1));
        frame.addView(player.view(), new FrameLayout.LayoutParams(-1, 1));
        player.view().setVisibility(View.GONE);
        receiveShare(getIntent());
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

    private void updateBars() {
        int flags =
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                        | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        if (full)
            flags |=
                    View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        getWindow().getDecorView().setSystemUiVisibility(flags);
    }

    private void layoutPlayer() {
        boolean search = "search".equals(mode), watch = "watch".equals(mode);
        View media = player.view();
        if (!watch && !search) {
            media.setVisibility(View.GONE);
            return;
        }
        int height =
                search
                        ? -1
                        : Math.max(
                                1,
                                (int)
                                        Math.round(
                                                slotHeight
                                                        * getResources()
                                                                .getDisplayMetrics()
                                                                .density));
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) media.getLayoutParams();
        int top = search ? (int) Math.round(browseInset * getResources().getDisplayMetrics().density) : 0;
        if (lp.height != height || lp.topMargin != top) {
            lp.height = height;
            lp.topMargin = top;
            media.setLayoutParams(lp);
        }
        media.setVisibility(View.VISIBLE);
        if (overlay && watch) ui.bringToFront();
        else media.bringToFront();
    }

    private class Bridge {
        @JavascriptInterface
        public void request(int id, String method, String raw) {
            runOnUiThread(
                    () -> {
                        if (isDestroyed() || !HOME.equals(ui.getUrl())) return;
                        try {
                            JSONObject p = new JSONObject(raw);
                            if (method.startsWith("learning.")) {
                                jobs.execute(
                                        () -> {
                                            try {
                                                reply(id, services.handle(method, p), null);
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
                                case "ready":
                                    webReady = true;
                                    result = shared == null ? "launcher" : "share";
                                    break;
                                case "finish":
                                    finish();
                                    break;
                                case "layout":
                                    if ("search".equals(mode) && "home".equals(p.getString("mode")))
                                        player.closeBrowse();
                                    mode = p.getString("mode");
                                    overlay = p.optBoolean("overlay");
                                    slotHeight = p.optDouble("height", 0);
                                    browseInset = p.optDouble("browseInset", 0);
                                    if (full != p.optBoolean("full")) {
                                        full = p.optBoolean("full");
                                        updateBars();
                                        frame.requestApplyInsets();
                                    }
                                    layoutPlayer();
                                    break;
                                case "search":
                                    player.browse(p.getString("query"));
                                    break;
                                case "browse":
                                    if (p.optBoolean("fromResults")) player.browseHomeFromWatch();
                                    else player.browse("");
                                    break;
                                case "restoreSearch":
                                    result = player.restoreSearch();
                                    break;
                                case "open":
                                    player.open(p.getString("videoId"));
                                    break;
                                case "language":
                                    player.language(p.getString("language"));
                                    break;
                                case "control":
                                    if (!paused || !"play".equals(p.optString("action")))
                                        player.command(
                                                p.getString("action"), p.optDouble("seconds", 0));
                                    break;
                                case "copy":
                                    android.content.ClipboardManager cb =
                                            (android.content.ClipboardManager)
                                                    getSystemService(CLIPBOARD_SERVICE);
                                    cb.setPrimaryClip(
                                            ClipData.newPlainText("YouTube", p.getString("url")));
                                    break;
                                case "external":
                                    Uri external = Uri.parse(p.getString("url"));
                                    if (!"https".equals(external.getScheme())
                                            && !"http".equals(external.getScheme()))
                                        throw new IllegalArgumentException("来源地址无效");
                                    startActivity(new Intent(Intent.ACTION_VIEW, external));
                                    break;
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

    private void reply(int id, Object value, String error) {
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

    @Override
    public void onSelection(String id) {
        JSONObject data = new JSONObject();
        try {
            data.put("videoId", id);
            data.put("entry", "search");
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        onEvent("selected", data);
    }

    @Override
    public void onEvent(String type, JSONObject data) {
        runOnUiThread(() -> dispatch("event", new JSONArray().put(type).put(data)));
    }

    private void receiveShare(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        JSONObject item = new JSONObject();
        try {
            Matcher links =
                    Pattern.compile("https?://[^\\s<>\"）]+").matcher(text == null ? "" : text);
            while (links.find()) {
                Uri url = Uri.parse(links.group().replaceAll("[,，。)]+$", ""));
                String host = url.getHost();
                if (host == null) continue;
                List<String> parts = url.getPathSegments();
                String id = null;
                if (host.equalsIgnoreCase("youtu.be") && parts.size() == 1) id = parts.get(0);
                if (Arrays.asList(
                                        "youtube.com",
                                        "www.youtube.com",
                                        "m.youtube.com",
                                        "music.youtube.com")
                                .contains(host.toLowerCase(Locale.ROOT))
                        && "/watch".equals(url.getPath())) id = url.getQueryParameter("v");
                if (id == null || !id.matches("[a-zA-Z0-9_-]{11}")) continue;
                item.put("videoId", id);
                item.put("entry", "share");
                String t = url.getQueryParameter("t");
                if (t == null) t = url.getQueryParameter("start");
                if (t != null) {
                    Matcher m =
                            Pattern.compile("(?:(\\d{1,5})h)?(?:(\\d{1,7})m)?(\\d{1,9})?s?")
                                    .matcher(t);
                    if (m.matches() && !t.isEmpty()) {
                        long sec = 0;
                        for (int i = 1; i <= 3; i++)
                            sec = sec * 60 + (m.group(i) == null ? 0 : Long.parseLong(m.group(i)));
                        item.put("seconds", sec);
                    }
                }
                break;
            }
        } catch (JSONException | IllegalArgumentException e) {
            item = new JSONObject();
        }
        shared = item;
        deliverShare();
    }

    private void deliverShare() {
        if (!webReady || shared == null) return;
        JSONObject item = shared;
        shared = null;
        onEvent(item.has("videoId") ? "selected" : "invalidShare", item);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        receiveShare(intent);
    }

    @Override
    public void onBackPressed() {
        if ("search".equals(mode) && player.back()) return;
        if (!webReady) {
            super.onBackPressed();
            return;
        }
        ui.evaluateJavascript(
                "window.PD.back()",
                answer -> {
                    if ("false".equals(answer)) finish();
                });
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (!libraryFiles.onActivityResult(request, result, data))
            super.onActivityResult(request, result, data);
    }

    @Override
    protected void onPause() {
        paused = true;
        player.pause();
        onEvent("background", new JSONObject());
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        paused = false;
        if (player != null) player.resume();
    }

    @Override
    protected void onDestroy() {
        webReady = false;
        services.close();
        jobs.shutdownNow();
        player.destroy();
        ui.removeJavascriptInterface("PeakHost");
        ui.destroy();
        super.onDestroy();
    }
}
