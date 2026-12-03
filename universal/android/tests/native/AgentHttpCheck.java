package io.peakdistance.mobile;

import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.cert.Certificate;
import java.util.concurrent.*;

import javax.net.ssl.HttpsURLConnection;

/** Runs under Android app_process with an in-memory HTTPS handler and synthetic credentials. */
public final class AgentHttpCheck {
    private static byte[] incoming;
    private static boolean hold;
    private static int stubStatus = 200;
    private static Stub connection;
    private static CountDownLatch waiting;

    private static final class Stub extends HttpsURLConnection {
        final ByteArrayOutputStream posted = new ByteArrayOutputStream();
        final CountDownLatch released = new CountDownLatch(1);

        Stub(URL url) {
            super(url);
        }

        public void disconnect() {
            released.countDown();
        }

        public boolean usingProxy() {
            return false;
        }

        public void connect() {}

        public int getResponseCode() {
            return stubStatus;
        }

        public InputStream getErrorStream() { return new ByteArrayInputStream(incoming); }

        public String getCipherSuite() {
            return "";
        }

        public Certificate[] getLocalCertificates() {
            return null;
        }

        public Certificate[] getServerCertificates() {
            return null;
        }

        public OutputStream getOutputStream() {
            return posted;
        }

        public InputStream getInputStream() throws IOException {
            if (hold) {
                waiting.countDown();
                try {
                    if (!released.await(5, TimeUnit.SECONDS))
                        throw new IOException("cancellation timeout");
                } catch (InterruptedException e) {
                    throw new IOException(e);
                }
                throw new IOException("disconnected");
            }
            return new ByteArrayInputStream(incoming);
        }
    }

    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    private static void data(String text) {
        incoming = text.getBytes(StandardCharsets.UTF_8);
    }

    private static JSONObject request(String id, String provider, String op) throws Exception {
        return new JSONObject()
                .put("id", id)
                .put("provider", provider)
                .put("operation", op)
                .put("model", "gemini-3.8-flash")
                .put("stream", true)
                .put("body", new JSONObject().put("stream", true));
    }

    private static JSONObject profile(String protocol, String base) throws Exception {
        return new JSONObject()
                .put("protocol", protocol)
                .put("baseUrl", base)
                .put("apiKey", "test-only");
    }

    private static void fails(AgentHttp http, JSONObject profile, JSONObject args, String wanted)
            throws Exception {
        try {
            http.agent(profile, args);
            throw new AssertionError("accepted " + wanted);
        } catch (IOException e) {
            check(e.getMessage().contains(wanted));
        }
    }

    public static void main(String[] ignored) throws Exception {
        URL.setURLStreamHandlerFactory(
                proto ->
                        !proto.equals("https")
                                ? null
                                : new URLStreamHandler() {
                                    protected URLConnection openConnection(URL url) {
                                        return connection = new Stub(url);
                                    }
                                });
        AgentHttp http = new AgentHttp();
        JSONObject deep = profile("openai", "https://api.deepseek.com");
        JSONObject google = profile("gemini", "https://generativelanguage.googleapis.com/v1beta");
        JSONObject ai = profile("openai", "https://api.openai.com/v1");
        JSONObject respond = request("response", "deepseek", "respond");
        for (int status : new int[]{401, 403}) {
            stubStatus = status;
            String code = status == 401 ? "invalid_api_key" : "permission_denied";
            data(new JSONObject().put("error", new JSONObject().put("code", code)).toString());
            try {
                http.agent(deep, respond);
                throw new AssertionError("Missing HTTP failure");
            } catch (AgentHttp.HttpFailure failure) {
                check(failure.detail.getInt("httpStatus") == status);
                check(code.equals(failure.detail.getString("code")));
            }
        }
        stubStatus = 200;
        String search =
                "event: response.web_search_call.searching\r\n"
                    + "data: {\"type\":\"response.web_search_call.searching\"}\r\n\r\n";
        String partial = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"查😀\"}\n\n";
        data(
                search
                        + partial
                        + "data:"
                        + " {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n");
        check(http.agent(deep, respond).getString("status").equals("completed"));
        check(connection.getURL().toString().equals("https://api.deepseek.com/responses"));
        check(connection.getRequestProperty("Authorization").equals("Bearer test-only"));
        check(!connection.getInstanceFollowRedirects());

        data(search + partial);
        fails(http, deep, respond, "中断");
        data(search + partial + "data: {\"type\":\"response.failed\"}\n\n");
        fails(http, deep, respond, "response.failed");

        JSONObject gen = request("google", "gemini", "generate");
        String first = "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"中文\"}]}}]}\n\n";
        data(first);
        fails(http, google, gen, "中断");
        data(first + "data: {\"candidates\":[{\"finishReason\":\"STOP\"}]}\n\n");
        check(http.agent(google, gen).getJSONArray("chunks").length() == 2);
        check(connection.getRequestProperty("x-goog-api-key").equals("test-only"));
        check(connection.getURL().getQuery().equals("alt=sse"));

        JSONObject upload =
                request("upload", "deepseek", "upload")
                        .put(
                                "attachment",
                                new JSONObject()
                                        .put("mime", "application/vnd.ms-excel")
                                        .put("name", "记录.xls")
                                        .put("base64", "YWI="));
        data("{\"id\":\"file-api-a\"}");
        check(http.agent(deep, upload).getString("id").equals("file-api-a"));
        String multipart = connection.posted.toString("UTF-8");
        check(multipart.contains("\r\n\r\nuser_data\r\n"));
        check(multipart.indexOf("purpose") < multipart.indexOf("filename"));
        check(multipart.contains("expires_after[seconds]"));
        check(multipart.contains("\r\n\r\nab\r\n"));

        JSONObject download =
                request("download", "openai", "download")
                        .put("container", "cntr_1")
                        .put("file", "cfile_1");
        data("binary");
        check(http.agent(ai, download).getString("base64").equals("YmluYXJ5"));
        check(connection.getURL().getPath().equals("/v1/containers/cntr_1/files/cfile_1/content"));
        incoming = new byte[12 * 1024 * 1024 + 1];
        fails(http, ai, download, "超过");

        hold = true;
        waiting = new CountDownLatch(1);
        ExecutorService worker = Executors.newSingleThreadExecutor();
        Future<?> call =
                worker.submit(
                        () -> {
                            try {
                                fails(http, deep, respond, "已停止");
                            } catch (Exception e) {
                                throw new RuntimeException(e);
                            }
                        });
        check(waiting.await(5, TimeUnit.SECONDS));
        check(http.cancel("response"));
        call.get(5, TimeUnit.SECONDS);
        hold = false;
        http.cancel("early");
        fails(http, deep, request("early", "deepseek", "respond"), "已停止");
        http.close();
        worker.shutdownNow();
        System.out.println("Android native provider HTTP checks passed");
    }
}
