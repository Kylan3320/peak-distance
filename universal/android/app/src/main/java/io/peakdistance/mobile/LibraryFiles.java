package io.peakdistance.mobile;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.UUID;

/**
 * One user-selected SAF tree per transfer. The private learning database stays in the local
 * WebView.
 */
final class LibraryFiles {
    interface Reply {
        void finish(JSONObject result, String error);
    }

    private static final int PICK_TREE = 6730;
    private static final String IDENTITY = ".peak-distance/identity.json";
    private static final String MANIFEST = ".peak-distance/backup.json";
    private final Activity activity;
    private final ChatFiles attachments;
    private Reply pending;
    private JSONObject exportFiles;
    private String selectedKind;

    LibraryFiles(Activity activity) {
        this.activity = activity;
        attachments = new ChatFiles(activity);
    }

    boolean handle(String method, JSONObject payload, Reply reply) {
        if (method.startsWith("library.file.")) return attachments.handle(method, payload, reply);
        boolean exporting = "library.export".equals(method);
        if (!exporting && !"library.restore".equals(method)) return false;
        if (pending != null) {
            reply.finish(null, "请先完成当前文件夹操作");
            return true;
        }
        exportFiles = exporting ? payload.optJSONObject("files") : null;
        if (exporting && (exportFiles == null || !exportFiles.has(IDENTITY))) {
            reply.finish(null, "无法生成完整学习库");
            return true;
        }
        pending = reply;
        selectedKind = payload.optString("kind");
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (exporting) intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            activity.startActivityForResult(intent, PICK_TREE);
        } catch (RuntimeException error) {
            finish(null, "无法打开系统文件夹选择器");
        }
        return true;
    }

    private void finish(JSONObject result, String error) {
        Reply reply = pending;
        pending = null;
        exportFiles = null;
        selectedKind = null;
        if (reply != null) reply.finish(result, error);
    }

    boolean onActivityResult(int requestCode, int resultCode, Intent data) {
        if (attachments.result(requestCode, resultCode, data)) return true;
        if (requestCode != PICK_TREE) return false;
        if (pending == null) return true;
        if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
            finish(new JSONObject(), null);
            return true;
        }
        Uri tree = data.getData();
        JSONObject files = exportFiles;
        String kind = selectedKind;
        new Thread(
                        () -> {
                            try {
                                String id = DocumentsContract.getTreeDocumentId(tree);
                                JSONObject result = new JSONObject();
                                if (files != null) {
                                    String name =
                                            "Peak Distance-"
                                                    + ("learning".equals(kind) ? "学习数据-" : "usage".equals(kind) ? "使用数据-" : "")
                                                    + UUID.randomUUID().toString().substring(0, 8);
                                    Uri root =
                                            create(
                                                    document(tree, id),
                                                    Document.MIME_TYPE_DIR,
                                                    name);
                                    writeLibrary(files, root);
                                    result.put("folder", name);
                                } else {
                                    JSONObject restored = new JSONObject();
                                    Map<String, Uri> assets = new HashMap<>();
                                    readDirectory(tree, id, "", restored, assets, kind);
                                    if ("usage".equals(kind) && restored.has(MANIFEST)) {
                                        JSONObject manifest = new JSONObject(restored.getString(MANIFEST));
                                        if ("usage".equals(manifest.optString("kind"))) {
                                            JSONArray refs = manifest.getJSONArray("assets");
                                            for (int i = 0; i < refs.length(); i++) {
                                                JSONObject ref = refs.getJSONObject(i);
                                                Uri binary = assets.get(ref.getString("id"));
                                                if (binary == null) throw new IOException("备份缺少附件 · " + ref.optString("name"));
                                                attachments.restore(binary, ref);
                                            }
                                        }
                                    }
                                    result.put("files", restored);
                                }
                                activity.runOnUiThread(() -> finish(result, null));
                            } catch (Exception e) {
                                String reason = e.getMessage();
                                activity.runOnUiThread(
                                        () ->
                                                finish(
                                                        null,
                                                        "无法读写所选学习库"
                                                                + (reason == null
                                                                        ? ""
                                                                        : " · " + reason)));
                            }
                        },
                        "PeakDistance-vault")
                .start();
        return true;
    }

    private static Uri document(Uri tree, String id) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, id);
    }

    private Uri create(Uri parent, String mime, String name) throws IOException {
        Uri uri =
                DocumentsContract.createDocument(activity.getContentResolver(), parent, mime, name);
        if (uri == null) throw new IOException(name);
        try (Cursor c =
                activity.getContentResolver()
                        .query(
                                uri,
                                new String[] {Document.COLUMN_DISPLAY_NAME},
                                null,
                                null,
                                null)) {
            if (c == null || !c.moveToFirst() || !name.equals(c.getString(0)))
                throw new IOException("所选位置不支持学习库文件名 " + name);
        }
        return uri;
    }

    private void writeLibrary(JSONObject files, Uri root) throws Exception {
        Map<String, Uri> directories = new HashMap<>();
        directories.put("", root);
        // A partial export without an identity cannot be mistaken for a restorable vault.
        for (Iterator<String> it = files.keys(); it.hasNext(); ) {
            String path = it.next();
            if (!IDENTITY.equals(path)) writeFile(directories, path, files.getString(path));
        }
        if (files.has(MANIFEST)) {
            JSONArray refs = new JSONObject(files.getString(MANIFEST)).optJSONArray("assets");
            if (refs != null && refs.length() > 0) {
                Uri assetRoot = create(root, Document.MIME_TYPE_DIR, "附件");
                for (int i = 0; i < refs.length(); i++) {
                    JSONObject ref = refs.getJSONObject(i);
                    String id = ref.getString("id");
                    AttachmentProvider.file(activity, id);
                    Uri dir = create(assetRoot, Document.MIME_TYPE_DIR, id);
                    String safeName = ref.getString("name").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
                    if (safeName.isEmpty() || safeName.equals(".") || safeName.equals("..")) safeName = "附件";
                    if (safeName.length() > 96) safeName = safeName.substring(safeName.length() - 96);
                    attachments.export(create(dir, ref.getString("mime"), safeName), ref);
                }
            }
        }
        writeFile(directories, IDENTITY, files.getString(IDENTITY));
    }

    private static void checkName(String name) throws IOException {
        if (name.isEmpty()
                || ".".equals(name)
                || "..".equals(name)
                || name.indexOf('/') >= 0
                || name.indexOf('\\') >= 0
                || name.indexOf(0) >= 0) throw new IOException("无法识别学习库路径");
    }

    private void writeFile(Map<String, Uri> directories, String path, String text)
            throws IOException {
        String[] parts = path.split("/", -1);
        String folder = "";
        Uri parent = directories.get(folder);
        for (int i = 0; i < parts.length; i++) {
            String name = parts[i];
            checkName(name);
            if (i < parts.length - 1) {
                folder += name + "/";
                Uri child = directories.get(folder);
                if (child == null) {
                    child = create(parent, Document.MIME_TYPE_DIR, name);
                    directories.put(folder, child);
                }
                parent = child;
            } else {
                String mime = name.endsWith(".json") ? "application/json" : "text/markdown";
                Uri file = create(parent, mime, name);
                byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
                try (OutputStream out = activity.getContentResolver().openOutputStream(file, "w")) {
                    if (out == null) throw new IOException(path);
                    out.write(bytes);
                }
                if (!Arrays.equals(bytes, readFile(file))) throw new IOException("文件校验失败 " + path);
            }
        }
    }

    private byte[] readFile(Uri uri) throws IOException {
        try (InputStream in = activity.getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException("无法读取文件");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[32768];
            int count;
            while ((count = in.read(buffer)) != -1) out.write(buffer, 0, count);
            return out.toByteArray();
        }
    }

    private void readDirectory(Uri tree, String id, String prefix, JSONObject files, Map<String, Uri> assets, String kind)
            throws Exception {
        ContentResolver resolver = activity.getContentResolver();
        Uri listing = DocumentsContract.buildChildDocumentsUriUsingTree(tree, id);
        String[] columns = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE
        };
        try (Cursor c = resolver.query(listing, columns, null, null, null)) {
            if (c == null) throw new IOException("无法列出文件夹 " + prefix);
            while (c.moveToNext()) {
                String child = c.getString(0);
                String name = c.getString(1);
                boolean dir = Document.MIME_TYPE_DIR.equals(c.getString(2));
                if ("附件/".equals(prefix)) {
                    if (dir && name.matches("[a-f0-9]{64}")) readDirectory(tree, child, prefix + name + "/", files, assets, kind);
                    continue;
                }
                if (prefix.startsWith("附件/")) {
                    if (!dir && assets.put(prefix.substring(3, prefix.length()-1), document(tree, child)) != null)
                        throw new IOException("备份附件标识重复");
                    continue;
                }
                if (prefix.isEmpty()) {
                    if (dir && "附件".equals(name) && "usage".equals(kind)) {
                        readDirectory(tree, child, "附件/", files, assets, kind);
                        continue;
                    }
                    if ("learning".equals(kind) && Arrays.asList("对话","材料","偏好.md").contains(name)) continue;
                    if ("usage".equals(kind) && Arrays.asList("词汇","句子","生词本.md","句子.md","知识点.md").contains(name)) continue;
                    if (dir
                            && !Arrays.asList("词汇", "句子", "对话", "材料", ".peak-distance")
                                    .contains(name)) continue;
                    if (!dir && !Arrays.asList("生词本.md", "句子.md", "知识点.md", "偏好.md").contains(name))
                        continue;
                } else if (!dir
                        && !(name.endsWith(".md")
                                || prefix.startsWith(".peak-distance/")
                                        && name.endsWith(".json"))) {
                    continue;
                }
                checkName(name);
                String path = prefix + name;
                if (dir) readDirectory(tree, child, path + "/", files, assets, kind);
                else {
                    if (files.has(path)) throw new IOException("重复文件 " + path);
                    files.put(
                            path,
                            new String(readFile(document(tree, child)), StandardCharsets.UTF_8));
                }
            }
        }
    }
}
