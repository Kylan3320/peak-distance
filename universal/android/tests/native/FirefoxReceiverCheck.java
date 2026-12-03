package io.peakdistance.mobile;

import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Runs on Android's real socket and JSON implementations without installing an APK or opening a
 * library.
 */
public final class FirefoxReceiverCheck {
    private static final String HOST = "127.0.0.1:" + FirefoxCommandServer.PORT;
    private static final String ITEM =
            "{\"id\":\"check-1\",\"kind\":\"save\",\"item\":{\"text\":\"原句\"}}";

    private static String send(String request, String headers, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        try (Socket socket = new Socket("127.0.0.1", FirefoxCommandServer.PORT)) {
            socket.setSoTimeout(4000);
            OutputStream output = socket.getOutputStream();
            output.write(
                    (request
                                    + " HTTP/1.1\r\n"
                                    + headers
                                    + "\r\nContent-Type: application/json\r\nContent-Length: "
                                    + bytes.length
                                    + "\r\n\r\n")
                            .getBytes(StandardCharsets.US_ASCII));
            output.write(bytes);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[2048];
            int read;
            while ((read = socket.getInputStream().read(chunk)) != -1) buffer.write(chunk, 0, read);
            return buffer.toString("UTF-8");
        }
    }

    private static JSONObject body(String reply, int code) throws Exception {
        String[] parts = reply.split("\r\n\r\n", 2);
        if (!parts[0].startsWith("HTTP/1.1 " + code + " ")
                || parts[0].contains("Access-Control-Allow-Origin"))
            throw new AssertionError(parts[0]);
        return new JSONObject(parts[1]);
    }

    private static final Base64.Encoder URL64 = Base64.getUrlEncoder().withoutPadding();
    private static final SecureRandom RANDOM = new SecureRandom();

    private static byte[] random(int size) {
        byte[] bytes = new byte[size];
        RANDOM.nextBytes(bytes);
        return bytes;
    }

    private static byte[] crypt(byte[] key, int mode, byte[] iv, String aad, byte[] input)
            throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return cipher.doFinal(input);
    }

    private static JSONObject encrypt(byte[] key, String plain) throws Exception {
        byte[] iv = random(12);
        byte[] box =
                crypt(
                        key,
                        Cipher.ENCRYPT_MODE,
                        iv,
                        "peak-distance:request:v1",
                        plain.getBytes(StandardCharsets.UTF_8));
        return new JSONObject()
                .put("iv", URL64.encodeToString(iv))
                .put("box", URL64.encodeToString(box));
    }

    private static JSONObject decrypt(byte[] key, JSONObject envelope, String requestIv)
            throws Exception {
        if (envelope.length() != 2
                || envelope.getString("iv").length() != 16
                || envelope.getString("box").contains("="))
            throw new AssertionError("invalid reply envelope");
        byte[] plain =
                crypt(
                        key,
                        Cipher.DECRYPT_MODE,
                        Base64.getUrlDecoder().decode(envelope.getString("iv")),
                        "peak-distance:reply:v1:" + requestIv,
                        Base64.getUrlDecoder().decode(envelope.getString("box")));
        return new JSONObject(new String(plain, StandardCharsets.UTF_8));
    }

    public static void main(String[] args) throws Exception {
        String request = "POST /v1/commands", host = "Host: " + HOST;
        byte[] key = random(32);
        String token = URL64.encodeToString(key);
        AtomicInteger calls = new AtomicInteger();
        CountDownLatch delivered = new CountDownLatch(1), commit = new CountDownLatch(1),
                confirmed = new CountDownLatch(1);
        FirefoxCommandServer server =
                new FirefoxCommandServer(
                        token,
                        (source, command) -> {
                            calls.incrementAndGet();
                            if (!"原句".equals(command.optJSONObject("item").optString("text")))
                                throw new AssertionError(command);
                            delivered.countDown();
                            if (!commit.await(3, TimeUnit.SECONDS))
                                throw new AssertionError("no commit");
                            return FirefoxCommandServer.Answer.message(200, "saved", "已入库");
                        }, confirmed::countDown);
        CountDownLatch bound = new CountDownLatch(1);
        Thread listener =
                new Thread(
                        () -> {
                            try {
                                server.listen(bound::countDown);
                            } catch (SocketException closed) {
                                if (bound.getCount() != 0) throw new AssertionError(closed);
                            } catch (IOException error) {
                                throw new AssertionError(error);
                            }
                        });
        listener.start();
        try {
            if (!bound.await(3, TimeUnit.SECONDS)) throw new AssertionError("请在 APK 停止接收后运行测试");
            JSONObject valid = encrypt(key, ITEM);
            body(send(request, host, ITEM), 401);
            body(send(request, host + "\r\nAuthorization: Bearer " + token, valid.toString()), 401);
            body(send(request, host + "\r\nOrigin: https://example.org", valid.toString()), 403);
            body(send(request, host.replace(HOST, "example.org"), valid.toString()), 403);
            body(send("OPTIONS /v1/commands", host, ""), 404);
            body(send(request, host, encrypt(random(32), ITEM).toString()), 401);
            JSONObject tampered = new JSONObject(valid.toString());
            byte[] modified = Base64.getUrlDecoder().decode(tampered.getString("box"));
            modified[0] ^= 1;
            body(
                    send(
                            request,
                            host,
                            tampered.put("box", URL64.encodeToString(modified)).toString()),
                    401);
            JSONObject malformed = encrypt(key, "{}");
            JSONObject innerError = body(send(request, host, malformed.toString()), 400);
            if (!"error"
                    .equals(
                            decrypt(key, innerError, malformed.getString("iv"))
                                    .getString("status")))
                throw new AssertionError("invalid command should receive an encrypted error");
            char[] over = new char[256 * 1024 + 1];
            Arrays.fill(over, 'a');
            body(send(request, host, encrypt(key, new String(over)).toString()), 413);
            if (calls.get() != 0 || confirmed.getCount() == 0)
                throw new AssertionError("invalid requests must not confirm pairing");
            FutureTask<String> save =
                    new FutureTask<>(
                            () ->
                                    send(
                                            request,
                                            host
                                                    + "\r\n"
                                                    + "Origin:"
                                                    + " moz-extension://a928057c-b925-4e42-b402-61821b0cd874",
                                            valid.toString()));
            new Thread(save).start();
            if (!delivered.await(2, TimeUnit.SECONDS) || save.isDone())
                throw new AssertionError("premature acknowledgement");
            commit.countDown();
            JSONObject envelope = body(save.get(3, TimeUnit.SECONDS), 200);
            JSONObject receipt = decrypt(key, envelope, valid.getString("iv"));
            if (!confirmed.await(1, TimeUnit.SECONDS)) throw new AssertionError("unconfirmed receipt");
            if (!"saved".equals(receipt.getString("status"))
                    || !"已入库".equals(receipt.getString("message")))
                throw new AssertionError("reply mismatch");
            try {
                decrypt(key, envelope, malformed.getString("iv"));
                throw new AssertionError("receipt accepted for a different request");
            } catch (GeneralSecurityException expected) {
            }
            if (envelope.getString("iv").equals(innerError.getString("iv")))
                throw new AssertionError("response IV reused");
            if (calls.get() != 1) throw new AssertionError("dispatch count");
        } finally {
            server.close();
            listener.join(2000);
        }
        try (ServerSocket rebound = new ServerSocket()) {
            rebound.setReuseAddress(true);
            rebound.bind(new InetSocketAddress("127.0.0.1", FirefoxCommandServer.PORT));
        }
        System.out.println("Android loopback receiver checks passed");
    }
}
