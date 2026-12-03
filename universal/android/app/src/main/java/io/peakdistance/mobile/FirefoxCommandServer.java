package io.peakdistance.mobile;

import android.util.JsonReader;
import android.util.JsonToken;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** One fixed, authenticated HTTP operation for the Firefox extension background page. */
final class FirefoxCommandServer implements Closeable {
    static final int PORT = 48127;
    private static final String AUTHORITY = "127.0.0.1:" + PORT;
    private static final int MAX_HEADER = 8192, MAX_BODY = 256 * 1024;
    private static final int TAG_BYTES = 16;
    private static final int MAX_ENVELOPE = ((MAX_BODY + TAG_BYTES) * 4 + 2) / 3 + 128;
    private static final Base64.Encoder URL64 = Base64.getUrlEncoder().withoutPadding();
    private final ServerSocket listener;
    private final SecretKeySpec key;
    private final SecureRandom random = new SecureRandom();
    private final Handler handler;
    private final Runnable onSuccessfulReply;
    private final ThreadPoolExecutor workers =
            new ThreadPoolExecutor(0, 6, 20, TimeUnit.SECONDS, new SynchronousQueue<>());
    private final ScheduledThreadPoolExecutor deadlines = new ScheduledThreadPoolExecutor(1);
    private final Set<Socket> clients = ConcurrentHashMap.newKeySet();

    interface Handler {
        Answer run(FirefoxCommandServer source, JSONObject command) throws InterruptedException;
    }

    static final class Answer {
        final int code;
        final JSONObject body;

        Answer(int code, JSONObject body) {
            this.code = code;
            this.body = body;
        }

        static Answer message(int code, String status, String message) {
            try {
                return new Answer(
                        code, new JSONObject().put("status", status).put("message", message));
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
    }

    FirefoxCommandServer(String token, Handler handler, Runnable onSuccessfulReply) throws IOException {
        this.handler = handler;
        this.onSuccessfulReply = onSuccessfulReply;
        try {
            byte[] bytes = Base64.getUrlDecoder().decode(token);
            if (token.length() != 43 || bytes.length != 32) throw new IllegalArgumentException();
            key = new SecretKeySpec(bytes, "AES");
        } catch (IllegalArgumentException invalid) {
            throw new IOException("请撤销并重新生成 Firefox 配对码", invalid);
        }
        this.listener = new ServerSocket();
        deadlines.setRemoveOnCancelPolicy(true);
    }

    void listen(Runnable onBound) throws IOException {
        listener.setReuseAddress(true);
        listener.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORT), 8);
        onBound.run();
        while (!listener.isClosed()) {
            Socket client = listener.accept();
            clients.add(client);
            try {
                workers.execute(() -> serve(client));
            } catch (RejectedExecutionException busy) {
                clients.remove(client);
                closeSocket(client);
            }
        }
    }

    private void serve(Socket client) {
        ScheduledFuture<?> limit = null;
        try (Socket socket = client) {
            // Bound both trickle reads and stalled library operations.
            limit = deadlines.schedule(() -> closeSocket(socket), 8, TimeUnit.SECONDS);
            BufferedInputStream input = new BufferedInputStream(socket.getInputStream());
            Answer answer;
            Request request = null;
            try {
                request = open(readBody(input));
                JSONObject command = parseCommand(request.plain);
                limit.cancel(false);
                limit = deadlines.schedule(() -> closeSocket(socket), 10, TimeUnit.SECONDS);
                answer = handler.run(this, command);
            } catch (BadRequest rejected) {
                answer = Answer.message(rejected.code, "error", rejected.getMessage());
            } catch (JSONException malformed) {
                answer = Answer.message(400, "error", "学习操作格式有误");
            }
            byte[] body = answer.body.toString().getBytes(StandardCharsets.UTF_8);
            if (request != null) body = sealReply(request.iv, body);
            String headers =
                    "HTTP/1.1 "
                            + answer.code
                            + " "
                            + reason(answer.code)
                            + "\r\n"
                            + "Connection: close\r\n"
                            + "Cache-Control: no-store\r\n"
                            + "X-Content-Type-Options: nosniff\r\n"
                            + "Content-Type: application/json; charset=utf-8\r\n"
                            + "Content-Length: "
                            + body.length
                            + "\r\n\r\n";
            OutputStream output = socket.getOutputStream();
            output.write(headers.getBytes(StandardCharsets.US_ASCII));
            output.write(body);
            output.flush();
            String status = answer.body.optString("status");
            if (request != null && answer.code == 200 && ("ok".equals(status) || "saved".equals(status)))
                onSuccessfulReply.run();
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        } catch (IOException | RejectedExecutionException disconnected) {
            // A closed client cannot receive an acknowledgement. Firefox retains its pending save.
        } finally {
            if (limit != null) limit.cancel(false);
            clients.remove(client);
        }
    }

    private byte[] readBody(InputStream input) throws IOException, BadRequest {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        int tail = 0;
        while (tail != 0x0d0a0d0a) {
            int next = input.read();
            if (next < 0) throw new EOFException();
            if (buffer.size() >= MAX_HEADER) throw new BadRequest(431, "请求头过长");
            buffer.write(next);
            tail = (tail << 8) | next;
        }
        String[] lines = buffer.toString("US-ASCII").split("\r\n");
        if (lines.length == 0 || !lines[0].matches("POST /v1/commands HTTP/1\\.[01]"))
            throw new BadRequest(404, "无此接收入口");
        Map<String, String> headers = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            String line = lines[i];
            int colon = line.indexOf(':');
            if (colon <= 0) throw new BadRequest(400, "请求头格式有误");
            String key = line.substring(0, colon).toLowerCase(Locale.ROOT);
            if (headers.put(key, line.substring(colon + 1).trim()) != null)
                throw new BadRequest(400, "请求头重复");
        }
        String origin = headers.get("origin");
        if (!AUTHORITY.equals(headers.get("host"))
                || (origin != null && !origin.matches("moz-extension://[a-zA-Z0-9-]+")))
            throw new BadRequest(403, "接收来源无效");
        if (headers.containsKey("authorization")) throw unauthorized();
        if (!headers.getOrDefault("content-type", "")
                        .split(";", 2)[0]
                        .trim()
                        .equalsIgnoreCase("application/json")
                || headers.containsKey("transfer-encoding"))
            throw new BadRequest(415, "请发送 JSON 操作");
        String length = headers.getOrDefault("content-length", "");
        if (!length.matches("[0-9]{1,9}")) throw new BadRequest(400, "缺少有效请求长度");
        int size = Integer.parseInt(length);
        if (size > MAX_ENVELOPE) throw new BadRequest(413, "学习材料过长");
        byte[] body = new byte[size];
        new DataInputStream(input).readFully(body);
        return body;
    }

    private static final class Request {
        final String iv;
        final byte[] plain;

        Request(String iv, byte[] plain) {
            this.iv = iv;
            this.plain = plain;
        }
    }

    private static BadRequest unauthorized() {
        return new BadRequest(401, "无法验证此请求，请检查 Firefox 扩展中的配对码");
    }

    private Request open(byte[] body) throws BadRequest {
        // Before authentication, only consume the two string fields in the envelope.
        try (JsonReader reader =
                new JsonReader(
                        new InputStreamReader(
                                new ByteArrayInputStream(body), StandardCharsets.UTF_8))) {
            String iv = null, box = null;
            reader.beginObject();
            while (reader.hasNext()) {
                String field = reader.nextName();
                if (reader.peek() != JsonToken.STRING) throw unauthorized();
                if ("iv".equals(field) && iv == null) iv = reader.nextString();
                else if ("box".equals(field) && box == null) box = reader.nextString();
                else throw unauthorized();
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT
                    || iv == null
                    || iv.length() != 16
                    || iv.indexOf('=') >= 0
                    || box == null
                    || box.indexOf('=') >= 0) throw unauthorized();
            byte[] ciphertext = Base64.getUrlDecoder().decode(box);
            if (ciphertext.length < TAG_BYTES) throw unauthorized();
            if (ciphertext.length > MAX_BODY + TAG_BYTES) throw new BadRequest(413, "学习材料过长");
            byte[] plain =
                    crypt(
                            Cipher.DECRYPT_MODE,
                            Base64.getUrlDecoder().decode(iv),
                            "peak-distance:request:v1",
                            ciphertext);
            return new Request(iv, plain);
        } catch (GeneralSecurityException
                | IllegalArgumentException
                | IllegalStateException
                | IOException invalid) {
            throw unauthorized();
        }
    }

    private byte[] sealReply(String requestIv, byte[] plain) throws IOException {
        byte[] iv = new byte[12];
        random.nextBytes(iv);
        try {
            byte[] box =
                    crypt(Cipher.ENCRYPT_MODE, iv, "peak-distance:reply:v1:" + requestIv, plain);
            return new JSONObject()
                    .put("iv", URL64.encodeToString(iv))
                    .put("box", URL64.encodeToString(box))
                    .toString()
                    .getBytes(StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | JSONException failure) {
            // Never fall back to plaintext when producing an authenticated receipt.
            throw new IOException("无法加密回执", failure);
        }
    }

    private byte[] crypt(int mode, byte[] iv, String aad, byte[] bytes)
            throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, key, new GCMParameterSpec(TAG_BYTES * 8, iv));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return cipher.doFinal(bytes);
    }

    private static JSONObject parseCommand(byte[] body) throws JSONException, BadRequest {
        JSONObject command = new JSONObject(new String(body, StandardCharsets.UTF_8));
        if (!(command.opt("id") instanceof String)
                || !command.getString("id").matches("[a-zA-Z0-9_.:-]{1,128}")
                || !(command.opt("kind") instanceof String)
                || !command.getString("kind").matches("[a-zA-Z][a-zA-Z0-9_.:-]{0,63}")
                || command.optJSONObject("item") == null) throw new BadRequest(400, "学习操作格式有误");
        return command;
    }

    private static final class BadRequest extends Exception {
        final int code;

        BadRequest(int code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static String reason(int code) {
        switch (code) {
            case 200:
                return "OK";
            case 202:
                return "Accepted";
            case 401:
                return "Unauthorized";
            case 403:
                return "Forbidden";
            case 404:
                return "Not Found";
            case 413:
                return "Payload Too Large";
            case 415:
                return "Unsupported Media Type";
            case 431:
                return "Request Header Fields Too Large";
            case 503:
                return "Service Unavailable";
            default:
                return "Bad Request";
        }
    }

    @Override
    public void close() {
        try {
            listener.close();
        } catch (IOException ignored) {
        }
        workers.shutdownNow();
        for (Socket client : clients) closeSocket(client);
        deadlines.shutdownNow();
    }

    private static void closeSocket(Socket s) {
        try {
            s.close();
        } catch (IOException ignored) {
        }
    }
}
