package io.peakdistance.mobile;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.*;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;

/** The service owns the listener. Only the ready, packaged WebView may acknowledge a write. */
public final class FirefoxReceiver extends Service {
    private static final String CHANNEL = "firefox-learning", STOP = "stopFirefoxReceiver";
    private static final long SESSION_MS = TimeUnit.HOURS.toMillis(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final List<Consumer<String>> starters = new ArrayList<>();
    // Service lifecycle, host and command ownership are serialized on the main looper.
    private static FirefoxReceiver service;
    private static MainActivity host;
    private static boolean requested;
    private static final Map<String, CompletableFuture<FirefoxCommandServer.Answer>> pending =
            new HashMap<>();
    private FirefoxCommandServer server;
    private boolean bound;
    private long until;

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("firefox-pairing", MODE_PRIVATE);
    }

    static String token(Context context) {
        return preferences(context).getString("token", "");
    }

    static boolean running() {
        return service != null && service.bound;
    }

    static void copied(Context context) throws IOException {
        if (!preferences(context).edit().putBoolean("copied", true).commit())
            throw new IOException("无法保存配对进度，请重试");
        publish(context);
    }

    static JSONObject status(Context context) {
        try {
            return new JSONObject()
                    .put("running", running())
                    .put("paired", !token(context).isEmpty())
                    .put("copied", preferences(context).getBoolean("copied", false))
                    .put("connected", preferences(context).getBoolean("connected", false));
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static void start(MainActivity context, Consumer<String> done) {
        if (host != context || context.isFinishing()) {
            done.accept("请在学习库就绪后启动接收");
            return;
        }
        if (token(context).isEmpty()) {
            byte[] bytes = new byte[32];
            new SecureRandom().nextBytes(bytes);
            String key =
                    Base64.encodeToString(
                            bytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
            if (!preferences(context).edit().putString("token", key).commit()) {
                done.accept("无法保存 Firefox 配对码");
                return;
            }
        }
        if (service != null && service.bound) {
            service.renew();
            done.accept(null);
            return;
        }
        starters.add(done);
        if (requested) return;
        requested = true;
        try {
            context.startForegroundService(new Intent(context, FirefoxReceiver.class));
        } catch (RuntimeException denied) {
            requested = false;
            finishStart("请回到 Peak Distance 后启动 Firefox 接收");
        }
    }

    static void stop() {
        requested = false;
        finishStart("Firefox 接收已停止");
        if (service != null) service.end();
    }

    static void revoke(Context context) throws IOException {
        stop();
        if (!preferences(context).edit().clear().commit()) throw new IOException("无法撤销配对");
        publish(context);
    }

    static void attach(MainActivity activity) {
        if (host != activity) failPending();
        host = activity;
    }

    static void detach(MainActivity activity) {
        if (host == activity) {
            host = null;
            stop();
        }
    }

    static void reply(MainActivity activity, JSONObject response) throws JSONException {
        if (host != activity) return;
        String id = response.getString("id");
        String state = response.getString("status");
        if (!state.matches("ok|saved|pending|error")) throw new JSONException("未知接收结果");
        JSONObject body =
                new JSONObject()
                        .put("status", state)
                        .put("data", response.opt("data"))
                        .put("message", response.optString("message", null));
        CompletableFuture<FirefoxCommandServer.Answer> task = pending.remove(id);
        if (task != null)
            task.complete(
                    new FirefoxCommandServer.Answer("pending".equals(state) ? 202 : 200, body));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        service = this;
        NotificationChannel channel =
                new NotificationChannel(
                        CHANNEL, "Firefox 学习接收", NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    private Notification notification() {
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent show =
                PendingIntent.getActivity(
                        this,
                        0,
                        new Intent(this, MainActivity.class)
                                .addFlags(
                                        Intent.FLAG_ACTIVITY_CLEAR_TOP
                                                | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                        flags);
        PendingIntent stopAction =
                PendingIntent.getService(
                        this, 1, new Intent(this, FirefoxReceiver.class).setAction(STOP), flags);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_firefox_receiver)
                .setContentTitle("正在接收 Firefox 学习记录")
                .setContentText("本次接收持续两小时，可随时停止")
                .setContentIntent(show)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null, "停止接收", stopAction).build())
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            stop();
            return START_NOT_STICKY;
        }
        try {
            startForeground(48127, notification());
        } catch (IllegalStateException | SecurityException denied) {
            finishStart("请回到 Peak Distance 后启动 Firefox 接收");
            stop();
            return START_NOT_STICKY;
        }
        if (!requested || token(this).isEmpty()) {
            end();
            return START_NOT_STICKY;
        }
        if (server != null) return START_NOT_STICKY;
        try {
            String issuedToken = token(this);
            FirefoxCommandServer opening =
                    new FirefoxCommandServer(issuedToken, this::dispatch,
                            () -> MAIN.post(() -> confirmConnection(issuedToken)));
            server = opening;
            new Thread(
                            () -> {
                                try {
                                    opening.listen(
                                            () ->
                                                    MAIN.post(
                                                            () -> {
                                                                if (server != opening) return;
                                                                bound = true;
                                                                renew();
                                                                publish(this);
                                                                finishStart(null);
                                                            }));
                                } catch (IOException failure) {
                                    MAIN.post(
                                            () -> {
                                                if (server != opening) return;
                                                finishStart("无法监听本机 48127 端口，请检查端口是否已占用");
                                                stop();
                                            });
                                }
                            },
                            "Firefox learning receiver")
                    .start();
        } catch (IOException error) {
            finishStart("无法创建本机接收服务");
            stop();
        }
        return START_NOT_STICKY;
    }

    private void confirmConnection(String issuedToken) {
        SharedPreferences prefs = preferences(this);
        if (!issuedToken.equals(token(this)) || prefs.getBoolean("connected", false)) return;
        if (prefs.edit().putBoolean("connected", true).commit()) publish(this);
    }

    private void renew() {
        until = SystemClock.elapsedRealtime() + SESSION_MS;
        AlarmManager alarms = getSystemService(AlarmManager.class);
        alarms.set(AlarmManager.ELAPSED_REALTIME, until, "Firefox learning session", expire, MAIN);
    }

    private final AlarmManager.OnAlarmListener expire = () -> {
        if (bound && SystemClock.elapsedRealtime() >= until) stop();
    };

    private FirefoxCommandServer.Answer dispatch(FirefoxCommandServer source, JSONObject command)
            throws InterruptedException {
        String id = command.optString("id");
        CompletableFuture<FirefoxCommandServer.Answer> result = new CompletableFuture<>();
        MAIN.post(
                () -> {
                    if (result.isDone()) return;
                    if (source == server && bound && SystemClock.elapsedRealtime() >= until) stop();
                    if (source != server || !bound || host == null || host.isFinishing()) {
                        result.complete(unavailable());
                    } else if ("ping".equals(command.optString("kind"))) {
                        result.complete(FirefoxCommandServer.Answer.message(200, "ok", null));
                    } else if (pending.containsKey(id)) {
                        result.complete(
                                FirefoxCommandServer.Answer.message(202, "pending", "正在处理此操作"));
                    } else {
                        pending.put(id, result);
                        host.onEvent("firefoxCommand", command);
                    }
                });
        try {
            return result.get(8, TimeUnit.SECONDS);
        } catch (ExecutionException | TimeoutException timeout) {
            return unavailable();
        } finally {
            result.cancel(false);
            MAIN.post(() -> pending.remove(id, result));
        }
    }

    private static FirefoxCommandServer.Answer unavailable() {
        return FirefoxCommandServer.Answer.message(503, "pending", "请打开 Peak Distance 学习库后重试");
    }

    private static void failPending() {
        for (CompletableFuture<FirefoxCommandServer.Answer> task : pending.values())
            task.complete(unavailable());
        pending.clear();
    }

    private static void publish(Context context) {
        if (host != null) host.onEvent("firefoxStatus", status(context));
    }

    private static void finishStart(String error) {
        List<Consumer<String>> waiting = new ArrayList<>(starters);
        starters.clear();
        for (Consumer<String> callback : waiting) callback.accept(error);
    }

    private void release() {
        if (bound) getSystemService(AlarmManager.class).cancel(expire);
        bound = false;
        failPending();
        if (server != null) server.close();
        server = null;
        publish(this);
    }

    private void end() {
        release();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (server != null) {
            release();
            requested = false;
            finishStart("Firefox 接收服务已停止");
        }
        if (service == this) service = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
