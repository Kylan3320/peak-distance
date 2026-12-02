package io.peakdistance.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.Map;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

/** Called solely by the packaged learning page. The YouTube WebView has no learning bridge. */
final class LearningServices {
    private static final String ALIAS = "peakdistance.ai.services.v1";
    private final SharedPreferences prefs;
    private final Map<String, HttpsURLConnection> requests = new HashMap<>();
    private final LinkedHashSet<String> earlyStops = new LinkedHashSet<>();
    private boolean closed;

    LearningServices(Context context) {
        prefs = context.getSharedPreferences("learning-services", Context.MODE_PRIVATE);
    }

    Object handle(String method, JSONObject args) throws Exception {
        switch (method) {
            case "learning.services":
                return publicState(read());
            case "learning.save":
                return save(args);
            case "learning.clear":
                return clear(args.getString("provider"));
            case "learning.ask":
                return ask(args);
            case "learning.cancel":
                return cancel(args.getString("id"));
            case "learning.reference":
                return reference(args.getString("url"));
            default:
                throw new IllegalArgumentException("未知学习服务");
        }
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        KeyGenerator generator =
                KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(
                new KeyGenParameterSpec.Builder(
                                ALIAS,
                                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .build());
        return generator.generateKey();
    }

    private synchronized JSONObject read() throws Exception {
        String saved = prefs.getString("profiles", null);
        if (saved == null)
            return new JSONObject().put("active", "openai").put("profiles", new JSONObject());
        try {
            String[] parts = saved.split("\\.", 2);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(
                    Cipher.DECRYPT_MODE,
                    key(),
                    new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new JSONObject(
                    new String(
                            cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)),
                            StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new IOException("无法读取手机上保存的 AI 配置");
        }
    }

    private void write(JSONObject services) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] encrypted = cipher.doFinal(services.toString().getBytes(StandardCharsets.UTF_8));
        String envelope =
                Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
                        + "."
                        + Base64.encodeToString(encrypted, Base64.NO_WRAP);
        if (!prefs.edit().putString("profiles", envelope).commit())
            throw new IOException("保存 AI 配置失败");
    }

    /** Only the presence of a saved key may cross back into the local renderer. */
    private JSONObject publicState(JSONObject state) throws Exception {
        JSONObject profiles = state.getJSONObject("profiles");
        for (Iterator<String> it = profiles.keys(); it.hasNext(); ) {
            JSONObject profile = profiles.getJSONObject(it.next());
            boolean configured = !profile.optString("apiKey").isEmpty();
            profile.remove("apiKey");
            profile.put("configured", configured);
        }
        return state;
    }

    private synchronized JSONObject save(JSONObject args) throws Exception {
        String provider = args.getString("provider");
        JSONObject next = new JSONObject(args.getJSONObject("profile").toString());
        String protocol = next.getString("protocol");
        URI base = endpoint(next.getString("baseUrl"));
        if (!provider.matches("openai|anthropic|gemini|deepseek|glm|kimi|custom")
                || !protocol.matches("openai|anthropic|gemini"))
            throw new IllegalArgumentException("请选择服务商与接口格式");
        JSONObject state = read();
        JSONObject profiles = state.getJSONObject("profiles");
        JSONObject old = profiles.optJSONObject(provider);
        String secret = args.optString("newKey").trim();
        if (secret.isEmpty()
                && old != null
                && protocol.equals(old.optString("protocol"))
                && base.equals(new URI(old.getString("baseUrl")))) secret = old.optString("apiKey");
        if (secret.length() > 4096 || secret.contains("\r") || secret.contains("\n"))
            throw new IllegalArgumentException("API Key 格式有误");
        if (args.optBoolean("requireKey") && secret.isEmpty())
            throw new IllegalArgumentException("请为这个接口输入 API Key");
        next.remove("configured");
        next.put("apiKey", secret);
        profiles.put(provider, next);
        state.put("active", provider);
        write(state);
        return publicState(state);
    }

    private synchronized JSONObject clear(String provider) throws Exception {
        JSONObject state = read();
        JSONObject profile = state.getJSONObject("profiles").optJSONObject(provider);
        if (profile != null) {
            profile.remove("apiKey");
            write(state);
        }
        return publicState(state);
    }

    private static URI endpoint(String raw) throws Exception {
        URI uri = new URI(raw);
        if (!"https".equals(uri.getScheme())
                || uri.getHost() == null
                || uri.getUserInfo() != null
                || uri.getQuery() != null
                || uri.getFragment() != null)
            throw new IllegalArgumentException("请填写有效的 HTTPS API 地址");
        return uri;
    }

    private HttpsURLConnection connection(URL url, int timeout) throws IOException {
        HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(9000);
        c.setReadTimeout(timeout);
        return c;
    }

    /**
     * URL and authentication are derived from the same stored profile. A redirect never gets a key.
     */
    private JSONObject ask(JSONObject args) throws Exception {
        JSONObject state = read();
        String provider = state.getString("active");
        JSONObject p = state.getJSONObject("profiles").optJSONObject(provider);
        if (p == null || p.optString("apiKey").isEmpty())
            throw new IllegalStateException("请先配置 API Key");
        JSONObject config = args.getJSONObject("profile");
        for (String field :
                new String[] {"baseUrl", "protocol", "model", "reasoningEffort", "serviceTier"}) {
            if (!p.optString(field).equals(config.optString(field)))
                throw new IllegalStateException("模型配置已更新，请重试");
        }
        if (!provider.equals(args.getString("provider")))
            throw new IllegalStateException("服务商已更改，请重试");
        String protocol = p.getString("protocol");
        String model = p.getString("model");
        String path;
        switch (protocol) {
            case "anthropic":
                path = "/messages";
                break;
            case "gemini":
                path =
                        "/models/"
                                + android.net.Uri.encode(model.replaceFirst("^models/", ""))
                                + ":generateContent";
                break;
            case "openai":
                path = "/chat/completions";
                break;
            default:
                throw new IllegalArgumentException("未知接口格式");
        }
        URL url = new URL(endpoint(p.getString("baseUrl")).toASCIIString() + path);
        HttpsURLConnection c = connection(url, 90000);
        String id = args.getString("id");
        synchronized (this) {
            if (closed) throw new IOException("服务已关闭");
            if (earlyStops.remove(id)) throw new IOException("已停止");
            requests.put(id, c);
        }
        try {
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Accept", "application/json");
            String secret = p.getString("apiKey");
            if (protocol.equals("anthropic")) {
                c.setRequestProperty("anthropic-version", "2023-06-01");
                c.setRequestProperty("x-api-key", secret);
            } else if (protocol.equals("gemini")) c.setRequestProperty("x-goog-api-key", secret);
            else c.setRequestProperty("Authorization", "Bearer " + secret);
            byte[] body = args.getJSONObject("body").toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body);
            }
            int status = c.getResponseCode();
            if (status == 401 || status == 403)
                throw new IllegalStateException("服务商拒绝授权，请检查 API Key 或模型权限");
            if (status == 429) throw new IllegalStateException("额度或请求频率受限，请稍后重试");
            if (status < 200 || status >= 300)
                throw new IllegalStateException("服务商请求失败（HTTP " + status + "），请核对接口和模型");
            return new JSONObject(readBody(c, 2 * 1024 * 1024));
        } catch (IOException e) {
            throw new IOException("无法连接 AI 服务或请求已超时，请检查网络后重试");
        } finally {
            synchronized (this) {
                requests.remove(id);
            }
            c.disconnect();
        }
    }

    private synchronized boolean cancel(String id) {
        HttpsURLConnection c = requests.get(id);
        if (c != null) {
            c.disconnect();
        } else if (!closed) {
            // The cancel job can run before a queued request has decrypted its profile.
            if (earlyStops.size() >= 64) earlyStops.remove(earlyStops.iterator().next());
            earlyStops.add(id);
        }
        return true;
    }

    synchronized void close() {
        closed = true;
        for (HttpsURLConnection c : requests.values()) c.disconnect();
        requests.clear();
        earlyStops.clear();
    }

    /** Read-only endpoints used by the desktop dictionary and regular translation routes. */
    private JSONObject reference(String raw) throws Exception {
        URI uri = new URI(raw);
        String host = uri.getHost();
        String path = uri.getPath();
        if (!"https".equals(uri.getScheme())
                || uri.getUserInfo() != null
                || uri.getPort() != -1
                || !("dict.youdao.com".equals(host) && "/jsonapi".equals(path)
                        || "dictionary.cambridge.org".equals(host)
                                && path.startsWith("/dictionary/english-chinese-simplified/")
                        || "translate.googleapis.com".equals(host)
                                && "/translate_a/single".equals(path)))
            throw new IllegalArgumentException("未知查询来源");
        HttpsURLConnection c = connection(uri.toURL(), 12000);
        try {
            int status = c.getResponseCode();
            return new JSONObject()
                    .put("status", status)
                    .put("retryAfter", c.getHeaderField("Retry-After"))
                    .put("body", status >= 200 && status < 300 ? readBody(c, 3 * 1024 * 1024) : "");
        } catch (IOException e) {
            throw new IOException("无法连接查询服务，请检查网络后重试");
        } finally {
            c.disconnect();
        }
    }

    private static String readBody(HttpsURLConnection c, int limit) throws IOException {
        try (InputStream in = c.getInputStream();
                ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            for (int size; (size = in.read(buffer)) != -1; ) {
                if (out.size() + size > limit) throw new IOException("响应过大");
                out.write(buffer, 0, size);
            }
            return out.toString("UTF-8");
        }
    }
}
