package io.peakdistance.mobile;

import android.net.Uri;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.UUID;

import javax.net.ssl.HttpsURLConnection;

/** The renderer selects an operation; only native code constructs authenticated request URLs. */
final class AgentHttp {
    private static final int FILE_LIMIT = 12 * 1024 * 1024;
    private static final int JSON_LIMIT = 2 * FILE_LIMIT;
    private final Map<String, HttpsURLConnection> requests = new HashMap<>();
    private final Map<String, Progress> active = new HashMap<>();
    private final LinkedHashSet<String> cancelled = new LinkedHashSet<>();
    private boolean closed;

    private static final class Progress {
        final StringBuilder text = new StringBuilder();
        String status = "";
    }

    synchronized JSONObject progress(String id) throws Exception {
        Progress p = active.get(id);
        return p == null
                ? new JSONObject()
                : new JSONObject().put("status", p.status).put("text", p.text.toString());
    }

    synchronized boolean cancel(String id) {
        if (cancelled.size() >= 128) cancelled.remove(cancelled.iterator().next());
        cancelled.add(id);
        HttpsURLConnection c = requests.get(id);
        if (c != null) c.disconnect();
        return true;
    }

    synchronized void close() {
        closed = true;
        for (HttpsURLConnection c : requests.values()) c.disconnect();
        active.clear();
        cancelled.clear();
    }

    JSONObject legacy(JSONObject profile, JSONObject args) throws Exception {
        String path;
        switch (profile.getString("protocol")) {
            case "openai":
                path = "/chat/completions";
                break;
            case "anthropic":
                path = "/messages";
                break;
            case "gemini":
                path =
                        "/models/"
                                + Uri.encode(
                                        profile.getString("model").replaceFirst("^models/", ""))
                                + ":generateContent";
                break;
            default:
                throw new IllegalArgumentException("未知接口格式");
        }
        return execute(profile, args, path, "json", false);
    }

    JSONObject agent(JSONObject profile, JSONObject args) throws Exception {
        String provider = args.getString("provider");
        String op = args.getString("operation");
        String path;
        String format = "json";
        boolean stream = false;
        switch (op) {
            case "respond":
                if (provider.equals("gemini")) throw new IllegalArgumentException("接口不匹配");
                stream = args.getJSONObject("body").optBoolean("stream");
                path = "/responses";
                break;
            case "generate":
                if (!provider.equals("gemini")) throw new IllegalArgumentException("接口不匹配");
                stream = args.optBoolean("stream");
                path = geminiPath(args.getString("model"), stream);
                break;
            case "upload":
                if (provider.equals("gemini")) throw new IllegalArgumentException("此接口不接受文件上传");
                format = "upload";
                path = "/files";
                break;
            case "download":
                if (!provider.equals("openai")) throw new IllegalArgumentException("此接口不提供容器文件");
                format = "binary";
                path =
                        "/containers/"
                                + resourceId(args.getString("container"))
                                + "/files/"
                                + resourceId(args.getString("file"))
                                + "/content";
                break;
            case "deleteUpload":
                if (provider.equals("gemini")) throw new IllegalArgumentException("此接口不提供文件删除");
                format = "delete";
                path = "/files/" + resourceId(args.getString("file"));
                break;
            default:
                throw new IllegalArgumentException("未知模型操作");
        }
        return execute(profile, args, path, format, stream);
    }

    private static String resourceId(String id) {
        if (!id.matches("[A-Za-z0-9_-]{1,200}")) throw new IllegalArgumentException("服务商文件引用无效");
        return id;
    }

    private static String geminiPath(String model, boolean stream) {
        String id = model.replaceFirst("^models/", "");
        if (!id.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,199}"))
            throw new IllegalArgumentException("Gemini 模型 ID 无效");
        return "/models/"
                + Uri.encode(id)
                + (stream ? ":streamGenerateContent?alt=sse" : ":generateContent");
    }

    private JSONObject execute(
            JSONObject profile, JSONObject args, String path, String format, boolean stream)
            throws Exception {
        HttpsURLConnection c =
                (HttpsURLConnection) new URL(profile.getString("baseUrl") + path).openConnection();
        String id = args.getString("id");
        Progress progress = new Progress();
        synchronized (this) {
            if (closed || cancelled.contains(id)) throw new IOException("已停止");
            requests.put(id, c);
            active.put(id, progress);
        }
        try {
            c.setConnectTimeout(15000);
            c.setReadTimeout(180000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            String key = profile.getString("apiKey");
            switch (profile.getString("protocol")) {
                case "gemini":
                    c.setRequestProperty("x-goog-api-key", key);
                    break;
                case "anthropic":
                    c.setRequestProperty("anthropic-version", "2023-06-01");
                    c.setRequestProperty("x-api-key", key);
                    break;
                default:
                    c.setRequestProperty("Authorization", "Bearer " + key);
            }
            c.setRequestProperty("Accept", stream ? "text/event-stream" : "*/*");
            if (format.equals("binary")) c.setRequestMethod("GET");
            else if (format.equals("delete")) c.setRequestMethod("DELETE");
            else {
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                if (format.equals("upload")) upload(c, args);
                else {
                    c.setRequestProperty("Content-Type", "application/json");
                    byte[] payload =
                            args.getJSONObject("body").toString().getBytes(StandardCharsets.UTF_8);
                    c.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(payload);
                    }
                }
            }
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw httpError(c, code);
            if (format.equals("delete")) return new JSONObject();
            if (format.equals("binary"))
                return new JSONObject()
                        .put(
                                "base64",
                                Base64.encodeToString(
                                        read(c.getInputStream(), FILE_LIMIT), Base64.NO_WRAP))
                        .put("mime", c.getContentType());
            if (stream) return readStream(c, progress, args.optString("provider").equals("gemini"));
            return new JSONObject(
                    new String(read(c.getInputStream(), JSON_LIMIT), StandardCharsets.UTF_8));
        } catch (IOException e) {
            synchronized (this) {
                if (closed || cancelled.contains(id)) throw new IOException("已停止");
            }
            if (e instanceof java.net.SocketTimeoutException) throw new IOException("服务商响应超时，请重试");
            throw new IOException("AI 请求失败：" + (e.getMessage() == null ? "连接中断" : e.getMessage()));
        } finally {
            synchronized (this) {
                active.remove(id);
                requests.remove(id);
            }
            c.disconnect();
        }
    }

    static final class HttpFailure extends Exception {
        final JSONObject detail;
        HttpFailure(int status, String code, String message) throws org.json.JSONException {
            super(message);
            detail = new JSONObject().put("httpStatus", status).put("code", code).put("message", message);
        }
    }

    private static HttpFailure httpError(HttpURLConnection c, int code) throws org.json.JSONException {
        String summary;
        if (code == 401) summary = "服务商未能验证 API Key";
        else if (code == 403) summary = "服务商拒绝访问，请检查模型或账号权限";
        else if (code == 429) summary = "额度或请求频率受限，请稍后重试";
        else if (code == 413) summary = "文件或上下文超过服务商限制";
        else summary = "服务商请求失败（HTTP " + code + "）";
        String serviceCode = "";
        // Error bodies can echo submitted material or credentials. Only expose the structured code.
        try {
            JSONObject error =
                    new JSONObject(
                                    new String(
                                            read(c.getErrorStream(), 16384),
                                            StandardCharsets.UTF_8))
                            .optJSONObject("error");
            String slug = error == null ? "" : error.optString("code");
            if (slug.matches("[a-zA-Z0-9_]{1,64}")) serviceCode = slug;
        } catch (Exception ignored) {
            /* status alone is sufficient */
        }
        return new HttpFailure(code, serviceCode, serviceCode.isEmpty() ? summary : summary + " · " + serviceCode);
    }

    private static void upload(HttpsURLConnection c, JSONObject args) throws Exception {
        JSONObject file = args.getJSONObject("attachment");
        String name = file.getString("name").replaceAll("[\\x00-\\x1f\\x7f\"\\\\/]", "_");
        String mime = file.getString("mime");
        boolean spreadsheet =
                mime.equals("application/vnd.ms-excel") || mime.contains("spreadsheetml");
        String purpose =
                args.getString("provider").equals("deepseek") && !spreadsheet
                        ? "rich_layout_recognition"
                        : "user_data";
        if (!mime.matches("[a-zA-Z0-9.+_-]+/[a-zA-Z0-9.+_-]+")) mime = "application/octet-stream";
        String base64 = file.getString("base64");
        if (base64.length() > (FILE_LIMIT / 3 * 4))
            throw new IllegalArgumentException("单个文件超过 12 MiB");
        byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
        String boundary = "peak-" + UUID.randomUUID();
        byte[] head =
                ("--"
                                + boundary
                                + "\r\nContent-Disposition: form-data; name=\"purpose\"\r\n\r\n"
                                + purpose
                                + "\r\n--"
                                + boundary
                                + "\r\n"
                                + "Content-Disposition: form-data;"
                                + " name=\"expires_after[anchor]\"\r\n\r\n"
                                + "created_at\r\n"
                                + "--"
                                + boundary
                                + "\r\n"
                                + "Content-Disposition: form-data;"
                                + " name=\"expires_after[seconds]\"\r\n\r\n"
                                + "3600\r\n"
                                + "--"
                                + boundary
                                + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\""
                                + name
                                + "\"\r\nContent-Type: "
                                + mime
                                + "\r\n\r\n")
                        .getBytes(StandardCharsets.UTF_8);
        byte[] tail = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        c.setFixedLengthStreamingMode(head.length + bytes.length + tail.length);
        try (OutputStream out = c.getOutputStream()) {
            out.write(head);
            out.write(bytes);
            out.write(tail);
        }
    }

    private static byte[] read(InputStream stream, int limit) throws IOException {
        if (stream == null) return new byte[0];
        try (InputStream in = stream;
                ByteArrayOutputStream result = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) != -1; ) {
                if (result.size() + n > limit) throw new IOException("响应或文件超过手机接收限制");
                result.write(buf, 0, n);
            }
            return result.toByteArray();
        }
    }

    private JSONObject readStream(HttpsURLConnection c, Progress p, boolean gemini)
            throws Exception {
        JSONArray chunks = new JSONArray();
        boolean finished = false;
        try (BufferedReader reader =
                new BufferedReader(
                        new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            StringBuilder data = new StringBuilder();
            long consumed = 0;
            for (String line; ; ) {
                line = reader.readLine();
                if (line == null || line.isEmpty()) {
                    if (data.length() > 0) {
                        JSONObject event = new JSONObject(data.toString());
                        data.setLength(0);
                        if (gemini) {
                            if (event.has("error")) throw new IOException("Gemini 未能完成本轮请求");
                            chunks.put(event);
                            JSONArray candidates = event.optJSONArray("candidates");
                            JSONObject candidate =
                                    candidates == null ? null : candidates.optJSONObject(0);
                            JSONObject feedback = event.optJSONObject("promptFeedback");
                            finished |=
                                    (candidate != null
                                                    && !candidate
                                                            .optString("finishReason")
                                                            .isEmpty())
                                            || (feedback != null
                                                    && !feedback.optString("blockReason")
                                                            .isEmpty());
                            JSONObject content =
                                    candidate == null ? null : candidate.optJSONObject("content");
                            JSONArray parts =
                                    content == null ? null : content.optJSONArray("parts");
                            synchronized (this) {
                                for (int i = 0; parts != null && i < parts.length(); i++) {
                                    JSONObject part = parts.getJSONObject(i);
                                    if (!part.optBoolean("thought"))
                                        p.text.append(part.optString("text"));
                                }
                            }
                        } else {
                            String type = event.optString("type");
                            if (type.equals("response.completed"))
                                return event.getJSONObject("response");
                            if (type.equals("response.failed")
                                    || type.equals("response.incomplete")
                                    || type.equals("error"))
                                throw new IOException("服务商未能完成本轮请求（" + type + "）");
                            synchronized (this) {
                                if (type.equals("response.output_text.delta"))
                                    p.text.append(event.optString("delta"));
                                else if (type.contains("web_search") || type.contains("read_url"))
                                    p.status = "正在查阅网页";
                                else if (type.contains("code_interpreter")) p.status = "正在运行计算";
                                else if (type.contains("image_generation")) p.status = "正在生成图片";
                            }
                        }
                    }
                    if (line == null) break;
                } else if (line.startsWith("data:")) {
                    String value = line.substring(5).trim();
                    consumed += value.length();
                    if (consumed > JSON_LIMIT * 3L) throw new IOException("服务商返回的数据超过手机接收限制");
                    if (data.length() > 0) data.append('\n');
                    data.append(value);
                }
            }
        }
        if (gemini && finished) return new JSONObject().put("chunks", chunks);
        throw new IOException("服务商连接在回答完成前中断，请重试");
    }
}
