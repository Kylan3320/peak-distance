package io.peakdistance.mobile;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;

/** Public YouTube WebViews have no JavaScript interface or access to local assets. */
public final class YouTubePlayer {
    public interface Listener {
        void onSelection(String videoId);

        void onEvent(String type, JSONObject payload);
    }

    private final Activity activity;
    private final Listener listener;
    private final FrameLayout frame;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final String searchScript;
    private final String watchScript;
    private final ArrayList<String> commands = new ArrayList<>();
    private WebView results;
    private WebView watch;
    private View notice;
    private String videoId = "";
    private String language = "zh-Hans";
    private int generation;
    private boolean searching;
    private boolean installed;
    private boolean destroyed;
    private boolean backgroundPause;
    private JSONObject captionBatch;

    public YouTubePlayer(Activity a, Listener l) {
        activity = a;
        listener = l;
        frame = new FrameLayout(a);
        frame.setBackgroundColor(Color.BLACK);
        searchScript = asset("player/search.js");
        watchScript = asset("player/subtitles.js") + "\n;" + asset("player/watch.js");
    }

    public View view() {
        return frame;
    }

    public void browse(String query) {
        if (destroyed) return;
        stopWatch();
        closeBrowse();
        hideNotice();
        searching = true;
        results = browser(true);
        Uri.Builder url = Uri.parse("https://m.youtube.com/").buildUpon();
        if (!query.isEmpty()) url.path("/results").appendQueryParameter("search_query", query);
        results.loadUrl(url.build().toString());
    }

    public void closeBrowse() {
        searching = false;
        WebView previous = results;
        results = null;
        dispose(previous);
    }

    public boolean restoreSearch() {
        if (destroyed || results == null) return false;
        stopWatch();
        hideNotice();
        searching = true;
        results.setVisibility(View.VISIBLE);
        results.onResume();
        return true;
    }

    public void browseHomeFromWatch() {
        if (restoreSearch()) results.loadUrl("https://m.youtube.com/");
        else browse("");
    }

    public void open(String id) {
        if (destroyed || id == null || !id.matches("[A-Za-z0-9_-]{11}")) return;
        stopWatch();
        if (results != null) {
            results.evaluateJavascript(
                    "document.querySelectorAll('video,audio').forEach(v=>v.pause())", null);
            results.onPause();
            results.setVisibility(View.GONE);
        }
        hideNotice();
        searching = false;
        backgroundPause = false;
        videoId = id;
        watch = browser(false);
        watch.loadUrl("https://m.youtube.com/watch?v=" + id);
    }

    public void command(String action, double seconds) {
        if (destroyed || searching || watch == null || !Double.isFinite(seconds)) return;
        if ("reload".equals(action)) {
            hideNotice();
            watch.reload();
            return;
        }
        switch (action) {
            case "play":
                backgroundPause = false;
                break;
            case "pause":
                break;
            case "seek":
            case "stopAt":
            case "retry":
                break;
            default:
                return;
        }
        String js = "window.peakWatch.command(" + JSONObject.quote(action) + "," + seconds + ")";
        if (installed) watch.evaluateJavascript(js, null);
        else commands.add(js);
    }

    /** The learning host supplies its current comprehension language. */
    public void language(String tag) {
        if (tag == null || !tag.matches("[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*")) return;
        language = Locale.forLanguageTag(tag).toLanguageTag();
        if (installed && watch != null)
            watch.evaluateJavascript(
                    "window.peakWatch.language(" + JSONObject.quote(language) + ")", null);
    }

    public void pause() {
        backgroundPause = true;
        if (watch != null) {
            if (installed) watch.evaluateJavascript("window.peakWatch.suspend(true)", null);
            else command("pause", 0);
            watch.evaluateJavascript(
                    "document.querySelectorAll('video,audio').forEach(v=>v.pause())", null);
            watch.onPause();
        }
        if (searching && results != null) {
            results.evaluateJavascript(
                    "document.querySelectorAll('video,audio').forEach(v=>v.pause())", null);
            results.onPause();
        }
    }

    /** Resume page lifecycle only. Playback still needs a user action. */
    public void resume() {
        if (destroyed) return;
        if (watch != null) watch.onResume();
        if (searching && results != null) results.onResume();
        if (backgroundPause && watch != null && installed)
            watch.evaluateJavascript(
                    "window.peakWatch.command('pause',0);window.peakWatch.suspend(false)", null);
        backgroundPause = false;
    }

    public boolean back() {
        if (!searching || results == null || !results.canGoBack()) return false;
        results.goBack();
        return true;
    }

    public void destroy() {
        destroyed = true;
        stopWatch();
        dispose(results);
        results = null;
        hideNotice();
    }

    private void stopWatch() {
        generation++;
        installed = false;
        captionBatch = null;
        commands.clear();
        main.removeCallbacksAndMessages(null);
        dispose(watch);
        watch = null;
        videoId = "";
    }

    private void dispose(WebView view) {
        if (view == null) return;
        view.stopLoading();
        view.onPause();
        frame.removeView(view);
        view.destroy();
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView browser(boolean isSearch) {
        WebView web = new WebView(activity);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(isSearch);
        web.setBackgroundColor(Color.BLACK);
        web.setWebChromeClient(
                new WebChromeClient() {
                    @Override
                    public void onShowCustomView(View custom, CustomViewCallback callback) {
                        callback.onCustomViewHidden();
                        if (!isSearch && web == watch) {
                            try {
                                emit("fullscreen", new JSONObject());
                            } catch (JSONException impossible) {
                                throw new AssertionError(impossible);
                            }
                        }
                    }
                });
        web.setWebViewClient(new Client(isSearch));
        frame.addView(web, new FrameLayout.LayoutParams(-1, -1));
        return web;
    }

    private boolean youtube(Uri uri) {
        String host = uri.getHost();
        return "https".equals(uri.getScheme())
                && ("m.youtube.com".equals(host)
                        || "www.youtube.com".equals(host)
                        || "youtube.com".equals(host));
    }

    private String selected(Uri uri) {
        if (!youtube(uri) || !"/watch".equals(uri.getPath())) return null;
        String id = uri.getQueryParameter("v");
        return id != null && id.matches("[A-Za-z0-9_-]{11}") ? id : null;
    }

    private final class Client extends WebViewClient {
        final boolean isSearch;

        Client(boolean isSearch) {
            this.isSearch = isSearch;
        }

        boolean active(WebView web) {
            return !destroyed && (isSearch ? searching && web == results : web == watch);
        }

        boolean opensBrowseHome(WebView web, Uri uri) {
            if (isSearch || !youtube(uri) || !"/".equals(uri.getPath())) return false;
            main.post(() -> {
                if (active(web)) listener.onEvent("browseHome", new JSONObject());
            });
            return true;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            if (!active(web)) return true;
            Uri uri = request.getUrl();
            if (opensBrowseHome(web, uri)) return true;
            String id = selected(uri);
            if (id != null) {
                if (!isSearch && id.equals(videoId)) return false;
                // Let WebView finish this callback before the host swaps or destroys the view.
                main.post(
                        () -> {
                            if (active(web)) listener.onSelection(id);
                        });
                return true;
            }
            String host = uri.getHost();
            if ("https".equals(uri.getScheme())
                    && ("consent.youtube.com".equals(host) || "consent.google.com".equals(host)))
                return false;
            return !(isSearch && youtube(uri));
        }

        @Override
        public void onPageStarted(WebView web, String url, android.graphics.Bitmap icon) {
            if (!active(web)) return;
            hideNotice();
            if (!isSearch) {
                generation++;
                installed = false;
                captionBatch = null;
                main.removeCallbacksAndMessages(null);
                try {
                    emit("loading", new JSONObject());
                } catch (JSONException impossible) {
                    throw new AssertionError(impossible);
                }
            }
        }

        @Override
        public void doUpdateVisitedHistory(WebView web, String url, boolean reload) {
            if (!active(web)) return;
            Uri uri = Uri.parse(url);
            if (opensBrowseHome(web, uri)) return;
            String id = selected(uri);
            if (id == null || (!isSearch && id.equals(videoId))) return;
            // pushState navigation without a regular anchor.
            if (isSearch && web.canGoBack()) web.goBack();
            main.post(
                    () -> {
                        if (active(web)) listener.onSelection(id);
                    });
        }

        @Override
        public void onPageCommitVisible(WebView web, String url) {
            attach(web, url);
        }

        @Override
        public void onPageFinished(WebView web, String url) {
            attach(web, url);
        }

        void attach(WebView web, String url) {
            if (!active(web)) return;
            Uri uri = Uri.parse(url);
            if (isSearch) {
                if (youtube(uri)) web.evaluateJavascript(searchScript, null);
                return;
            }
            if (installed || notice != null || !videoId.equals(selected(uri))) return;
            int token = generation;
            String init =
                    watchScript
                            + "\n;window.peakInstallStudyPlayer("
                            + JSONObject.quote(videoId)
                            + ","
                            + JSONObject.quote(language)
                            + ");Boolean(window.peakWatch && window.peakWatch.videoId==="
                            + JSONObject.quote(videoId)
                            + ")";
            web.evaluateJavascript(
                    init,
                    result -> {
                        if (!active(web) || generation != token || installed) return;
                        if (!"true".equals(result)) {
                            showNotice(web, "播放器初始化失败，请更新 Android System WebView 后重试");
                            return;
                        }
                        installed = true;
                        for (String cmd : commands) web.evaluateJavascript(cmd, null);
                        commands.clear();
                        if (backgroundPause)
                            web.evaluateJavascript("window.peakWatch.suspend(true)", null);
                        poll(web, token);
                    });
        }

        @Override
        public void onReceivedError(
                WebView web, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && active(web)) showNotice(web, "无法连接 YouTube，请检查网络");
        }

        @Override
        public void onReceivedHttpError(
                WebView web, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame() && active(web))
                showNotice(web, "YouTube 页面请求失败（HTTP " + response.getStatusCode() + "）");
        }
    }

    private void poll(WebView web, int token) {
        if (destroyed || watch != web || generation != token) return;
        web.evaluateJavascript(
                "window.peakWatch && window.peakWatch.sample()",
                result -> {
                    if (destroyed || watch != web || token != generation) return;
                    boolean more = false;
                    try {
                        if (result != null && result.startsWith("{")) {
                            JSONObject packet = new JSONObject(result);
                            for (String type :
                                    new String[] {"meta", "time", "error", "fullscreen"}) {
                                JSONObject event = packet.optJSONObject(type);
                                if (event != null) {
                                    if ("error".equals(type) && event.optBoolean("unavailable"))
                                        showNotice(web, event.optString("message"));
                                    else emit(type, event);
                                }
                            }
                            JSONObject chunk = packet.optJSONObject("captions");
                            if (chunk != null) more = collect(chunk);
                        }
                    } catch (JSONException error) {
                        emitProblem("播放器返回了无法解析的数据");
                    }
                    if (watch == web && generation == token)
                        main.postDelayed(() -> poll(web, token), more ? 0 : 150);
                });
    }

    private boolean collect(JSONObject chunk) throws JSONException {
        if (chunk.optInt("offset") == 0) {
            captionBatch = new JSONObject();
            for (String key :
                    new String[] {
                        "status",
                        "trackId",
                        "trackLang",
                        "trackKind",
                        "message",
                        "translationSource",
                        "revision",
                        "targetLanguage",
                        "platformPending"
                    }) {
                if (chunk.has(key)) captionBatch.put(key, chunk.get(key));
            }
            captionBatch.put("cues", new JSONArray());
            captionBatch.put("units", new JSONArray());
            captionBatch.put("rawBlocks", new JSONArray());
        }
        if (captionBatch == null) return false;
        for (String field : new String[] {"cues", "units", "rawBlocks"}) {
            JSONArray from = chunk.optJSONArray(field), to = captionBatch.getJSONArray(field);
            if (from != null) for (int i = 0; i < from.length(); i++) to.put(from.get(i));
        }
        if (!chunk.optBoolean("last")) return true;
        JSONObject complete = captionBatch;
        captionBatch = null;
        emit("captions", complete);
        return false;
    }

    private void emit(String type, JSONObject payload) throws JSONException {
        payload.put("videoId", videoId);
        listener.onEvent(type, payload);
    }

    private void emitProblem(String message) {
        try {
            emit("error", new JSONObject().put("message", message));
        } catch (JSONException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private void showNotice(WebView web, String message) {
        hideNotice();
        LinearLayout panel = new LinearLayout(activity);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setBackgroundColor(0xff202124);
        TextView label = new TextView(activity);
        label.setTextColor(Color.WHITE);
        label.setText(message);
        panel.addView(label);
        Button retry = new Button(activity);
        retry.setText("重新加载");
        retry.setOnClickListener(
                v -> {
                    hideNotice();
                    web.reload();
                });
        panel.addView(retry);
        if (web == watch && !videoId.isEmpty()) {
            Button original = new Button(activity);
            original.setText("在 YouTube 中打开");
            original.setOnClickListener(
                    v -> {
                        try {
                            activity.startActivity(
                                    new Intent(
                                            Intent.ACTION_VIEW,
                                            Uri.parse(
                                                    "https://www.youtube.com/watch?v=" + videoId)));
                        } catch (ActivityNotFoundException e) {
                            label.setText("没有可打开 YouTube 链接的应用");
                        }
                    });
            panel.addView(original);
        }
        notice = panel;
        frame.addView(panel, new FrameLayout.LayoutParams(-1, -1));
        if (web == watch) emitProblem(message);
    }

    private void hideNotice() {
        if (notice != null) frame.removeView(notice);
        notice = null;
    }

    private String asset(String name) {
        try (InputStream in = activity.getAssets().open(name);
                ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException error) {
            throw new IllegalStateException("Missing packaged player script: " + name, error);
        }
    }
}
