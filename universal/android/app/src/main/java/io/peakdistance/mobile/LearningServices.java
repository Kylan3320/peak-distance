package io.peakdistance.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Called solely by the packaged learning page. The YouTube WebView has no learning bridge. */
final class LearningServices {
    private static final String ALIAS = "peakdistance.ai.services.v1";
    private final SharedPreferences prefs;
    private final AgentHttp http = new AgentHttp();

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
            case "learning.default":
                return setDefault(args.getString("provider"));
            case "learning.restorePreferences":
                return restorePreferences(args);
            case "learning.agent":
                {
                    JSONObject profile = selectedOfficialProfile(args.getString("provider"));
                    checkProfile(profile, args.getJSONObject("profile"));
                    return http.agent(profile, args);
                }
            case "learning.progress":
                return http.progress(args.getString("id"));
            case "learning.ask":
                return ask(args);
            case "learning.cancel":
                return http.cancel(args.getString("id"));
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
        if (args.optBoolean("makeDefault", true)) state.put("active", provider);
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

    private synchronized JSONObject setDefault(String provider) throws Exception {
        if (!provider.matches("openai|anthropic|gemini|deepseek|glm|kimi|custom"))
            throw new IllegalArgumentException("请选择服务商");
        JSONObject state = read();
        state.put("active", provider);
        write(state);
        return publicState(state);
    }

    private synchronized JSONObject restorePreferences(JSONObject args) throws Exception {
        JSONObject state = read();
        AgentPreferences.restore(state, args);
        write(state);
        return publicState(state);
    }

    private JSONObject selectedProfile(String provider) throws Exception {
        JSONObject profile = read().getJSONObject("profiles").optJSONObject(provider);
        if (profile == null || profile.optString("apiKey").isEmpty())
            throw new IllegalStateException("请先为所选服务商配置 API Key");
        endpoint(profile.getString("baseUrl"));
        return profile;
    }

    // Native-only. Credentials are resolved with the endpoint from the same encrypted profile.
    JSONObject selectedOfficialProfile(String provider) throws Exception {
        JSONObject profile = selectedProfile(provider);
        String protocol = provider.equals("gemini") ? "gemini" : "openai";
        String base;
        switch (provider) {
            case "openai":
                base = "https://api.openai.com/v1";
                break;
            case "deepseek":
                base = "https://api.deepseek.com";
                break;
            case "gemini":
                base = "https://generativelanguage.googleapis.com/v1beta";
                break;
            default:
                throw new IllegalArgumentException("这项工具需要官方服务商接口");
        }
        if (!base.equals(profile.getString("baseUrl"))
                || !protocol.equals(profile.getString("protocol")))
            throw new IllegalArgumentException("这项工具需要所选服务商的官方 API 地址与接口格式");
        return profile;
    }

    private static void checkProfile(JSONObject profile, JSONObject requested) {
        for (String field :
                new String[] {"baseUrl", "protocol", "model", "reasoningEffort", "serviceTier"}) {
            if (!profile.optString(field).equals(requested.optString(field)))
                throw new IllegalStateException("模型配置已更新，请重试");
        }
    }

    private JSONObject ask(JSONObject args) throws Exception {
        JSONObject profile = selectedProfile(args.getString("provider"));
        checkProfile(profile, args.getJSONObject("profile"));
        return http.legacy(profile, args);
    }

    void close() {
        http.close();
    }
}
