package io.peakdistance.mobile;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Message rows own the references. Identical payloads can safely be shared by multiple turns. */
final class ChatFiles {
    private static final int LIMIT = 12 * 1024 * 1024;
    private static final int PICK = 6731, SAVE = 6732;
    private final Activity activity;
    private LibraryFiles.Reply picker;
    private JSONObject saving;

    ChatFiles(Activity activity) { this.activity = activity; }
    private File file(String id) { return AttachmentProvider.file(activity, id); }

    interface Job { JSONObject run() throws Exception; }
    void run(LibraryFiles.Reply reply, Job job) {
        new Thread(() -> {
            try {
                JSONObject result = job.run();
                activity.runOnUiThread(() -> reply.finish(result, null));
            } catch (Exception error) {
                String reason = error.getMessage();
                activity.runOnUiThread(() -> reply.finish(null, reason == null ? "无法读写附件" : reason));
            }
        }, "PeakDistance-attachment").start();
    }

    boolean handle(String method, JSONObject p, LibraryFiles.Reply reply) {
        switch (method) {
            case "library.file.read":
                run(reply, () -> {
                    byte[] bytes = verified(p);
                    return new JSONObject().put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                });
                return true;
            case "library.file.store":
                run(reply, () -> {
                    String encoded = p.getString("base64");
                    if (encoded.length() > ((LIMIT + 2) / 3) * 4) throw new IOException("单个文件上限为 12 MiB");
                    byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                    return store(bytes, p.getString("name"), p.getString("mime"));
                });
                return true;
            case "library.file.prune":
                run(reply, () -> {
                    Set<String> keep = new HashSet<>();
                    JSONArray refs = p.getJSONArray("keep");
                    for (int i=0; i<refs.length(); i++) keep.add(refs.getString(i));
                    File[] entries = AttachmentProvider.directory(activity).listFiles();
                    if (entries != null) for (File f : entries)
                        if (!keep.contains(f.getName())) Files.deleteIfExists(f.toPath());
                    return new JSONObject();
                });
                return true;
            case "library.file.open":
                try {
                    String id = p.getString("id"), name = p.getString("name"), mime = p.getString("mime");
                    if (!file(id).isFile()) throw new IOException("附件不存在");
                    Uri uri = AttachmentProvider.uri(activity, id, name, mime);
                    Intent open = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    String page = p.optString("location").replaceFirst("(?i)^(?:page|p\\.?|第)\\s*", "").replaceFirst("页$", "").trim();
                    if ("application/pdf".equals(mime) && page.matches("[1-9][0-9]{0,5}")) {
                        open.setDataAndType(uri.buildUpon().fragment("page=" + page).build(), mime);
                        open.putExtra("page", Integer.parseInt(page));
                    }
                    activity.startActivity(open);
                    reply.finish(new JSONObject(), null);
                } catch (Exception error) { reply.finish(null, "无法打开这份文件，请选择另存后用对应应用查看"); }
                return true;
            case "library.file.pick":
            case "library.file.save":
                if (picker != null) { reply.finish(null, "请先完成当前文件选择"); return true; }
                picker = reply;
                boolean save = method.endsWith(".save");
                saving = save ? p : null;
                Intent intent = new Intent(save ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType(save ? p.optString("mime","application/octet-stream") : "*/*");
                if (save) intent.putExtra(Intent.EXTRA_TITLE, p.optString("name", "附件"));
                else intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try { activity.startActivityForResult(intent, save ? SAVE : PICK); }
                catch (RuntimeException error) { picker = null; saving = null; reply.finish(null, "无法打开系统文件选择器"); }
                return true;
            default: return false;
        }
    }

    boolean result(int code, int status, Intent data) {
        if (code != PICK && code != SAVE) return false;
        LibraryFiles.Reply reply = picker;
        JSONObject ref = saving;
        picker = null; saving = null;
        if (reply == null) return true;
        if (status != Activity.RESULT_OK || data == null) { reply.finish(new JSONObject(), null); return true; }
        run(reply, () -> {
            if (code == SAVE) {
                writeBytes(data.getData(), verified(ref));
                return new JSONObject().put("saved", true);
            }
            JSONArray refs = new JSONArray();
            Set<Uri> seen = new HashSet<>();
            int remaining = LIMIT, count = data.getClipData() == null ? 1 : data.getClipData().getItemCount();
            for (int i=0; i<count; i++) {
                Uri uri = data.getClipData() == null ? data.getData() : data.getClipData().getItemAt(i).getUri();
                if (uri == null || !seen.add(uri)) continue;
                String name = null;
                try (Cursor c = activity.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (c != null && c.moveToFirst()) name = c.getString(0);
                }
                byte[] bytes = readUri(uri, remaining);
                remaining -= bytes.length;
                refs.put(store(bytes, name, activity.getContentResolver().getType(uri)));
            }
            return new JSONObject().put("files", refs);
        });
        return true;
    }

    private static String hash(byte[] data, String name, String mime) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        digest.update(name.getBytes(StandardCharsets.UTF_8));
        digest.update((byte)0);
        digest.update(mime.getBytes(StandardCharsets.UTF_8));
        digest.update((byte)0);
        StringBuilder id = new StringBuilder(64);
        for (byte b : digest.digest(data)) id.append(String.format(Locale.ROOT,"%02x", b));
        return id.toString();
    }

    private byte[] readUri(Uri uri, int limit) throws IOException {
        try (InputStream in = activity.getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException("无法读取文件");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[32768];
            int n;
            while ((n = in.read(buffer)) != -1) {
                if (n > limit - out.size()) throw new IOException("所选文件合计超过 12 MiB");
                out.write(buffer,0,n);
            }
            return out.toByteArray();
        }
    }

    private byte[] verified(JSONObject ref) throws Exception {
        String id = ref.getString("id");
        File f = file(id);
        if (!f.isFile() || f.length() > LIMIT) throw new IOException("附件不存在或超过 12 MiB");
        byte[] bytes = Files.readAllBytes(f.toPath());
        if (ref.getLong("size") != bytes.length || !hash(bytes,ref.getString("name"),ref.getString("mime")).equals(id))
            throw new IOException("附件校验失败");
        return bytes;
    }

    private JSONObject store(byte[] bytes, String name, String mime) throws Exception {
        if (bytes.length > LIMIT) throw new IOException("单个文件上限为 12 MiB");
        name = name == null || name.trim().isEmpty() ? "附件" : name.replace((char)0, '_');
        mime = mime == null || mime.trim().isEmpty() ? "application/octet-stream" : mime.replace((char)0, '_');
        String id = hash(bytes, name, mime);
        JSONObject ref = new JSONObject().put("id",id).put("size",bytes.length).put("name",name).put("mime",mime);
        File dest = file(id);
        if (!dest.exists()) {
            File dir = dest.getParentFile();
            if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("无法创建附件目录");
            File tmp = File.createTempFile(".part-", "", dir);
            try {
                try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(bytes); out.getFD().sync(); }
                Files.move(tmp.toPath(), dest.toPath(), java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            } finally { Files.deleteIfExists(tmp.toPath()); }
        } else verified(ref);
        return ref;
    }

    void restore(Uri uri, JSONObject ref) throws Exception {
        byte[] bytes = readUri(uri, LIMIT);
        if (bytes.length != ref.getInt("size") || !hash(bytes,ref.getString("name"),ref.getString("mime")).equals(ref.getString("id")))
            throw new IOException("备份附件校验失败 · " + ref.getString("name"));
        store(bytes, ref.getString("name"), ref.getString("mime"));
    }

    void export(Uri uri, JSONObject ref) throws Exception {
        byte[] bytes = verified(ref);
        writeBytes(uri, bytes);
        if (!java.util.Arrays.equals(readUri(uri, LIMIT), bytes)) throw new IOException("导出附件校验失败");
    }

    private void writeBytes(Uri uri, byte[] bytes) throws IOException {
        try (OutputStream out = activity.getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new IOException("无法写入文件");
            out.write(bytes);
        }
    }
}
