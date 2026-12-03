package io.peakdistance.mobile;

import android.app.Activity;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.RandomAccessFile;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Locale;
import java.util.stream.Stream;
import org.json.JSONObject;

/** Run as app_process on an emulator. Uses a private temporary tree, without installing an APK. */
public final class AttachmentStoreCheck {
    private static class TestHost extends Activity {
        final File dir;
        TestHost(Context context, File dir) { this.dir = dir; attachBaseContext(context); }
        @Override public File getFilesDir() { return dir; }
    }

    private static JSONObject ref(byte[] bytes, String name, String mime) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        digest.update((name + (char)0 + mime + (char)0).getBytes(StandardCharsets.UTF_8));
        StringBuilder id = new StringBuilder();
        for (byte b : digest.digest(bytes)) id.append(String.format(Locale.ROOT, "%02x", b));
        return new JSONObject().put("id", id.toString()).put("name",name).put("mime",mime).put("size",bytes.length);
    }

    public static void main(String[] args) throws Exception {
        Looper.prepareMainLooper();
        Class<?> activityThread = Class.forName("android.app.ActivityThread");
        Object thread = activityThread.getMethod("systemMain").invoke(null);
        Context system = (Context)activityThread.getMethod("getSystemContext").invoke(thread);
        Path work = Files.createTempDirectory(new File("/data/local/tmp").toPath(), "pd-files-");
        try {
            TestHost host = new TestHost(system, work.toFile());
            ChatFiles files = new ChatFiles(host);
            byte[] bytes = {0,1,2,(byte)255,(byte)128,13,10};
            JSONObject ref = ref(bytes,"对照表.bin","application/octet-stream");
            File input = work.resolve("input").toFile(), output = work.resolve("output").toFile();
            Files.write(input.toPath(), bytes);
            files.restore(Uri.fromFile(input), ref);
            files.export(Uri.fromFile(output), ref);
            if (!Arrays.equals(bytes, Files.readAllBytes(output.toPath()))) throw new AssertionError("Export bytes changed");
            Files.write(input.toPath(),new byte[bytes.length]);
            try { files.restore(Uri.fromFile(input), ref); throw new AssertionError("Tampering accepted"); }
            catch (IOException expected) { if (!expected.getMessage().contains("校验")) throw expected; }
            try (RandomAccessFile large = new RandomAccessFile(input,"rw")) { large.setLength(12*1024*1024+1); }
            try { files.restore(Uri.fromFile(input), ref); throw new AssertionError("Over-limit file accepted"); }
            catch (IOException expected) { if (!expected.getMessage().contains("12 MiB")) throw expected; }
            files.export(Uri.fromFile(output), ref);
            AttachmentProvider reader = new AttachmentProvider();
            reader.attachInfo(host, null);
            Uri uri = AttachmentProvider.uri(host, ref.getString("id"), ref.getString("name"), ref.getString("mime"));
            try (Cursor cursor = reader.query(uri,null,null,null,null)) {
                if (!cursor.moveToFirst() || !ref.getString("name").equals(cursor.getString(cursor.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME)))) throw new AssertionError("Wrong viewer filename");
            }
            try (ParcelFileDescriptor pfd = reader.openFile(uri,"r")) {
                if (pfd.getStatSize() != bytes.length) throw new AssertionError("Wrong viewer length");
            }
            try { reader.openFile(uri,"w"); throw new AssertionError("Viewer could modify private bytes"); }
            catch (FileNotFoundException expected) { }
            System.out.println("Android attachment bytes, read-only viewer, size cap and interrupted/corrupt restore passed.");
        } finally {
            try (Stream<Path> paths = Files.walk(work)) {
                for (Path path : (Iterable<Path>)paths.sorted(Comparator.reverseOrder())::iterator) Files.delete(path);
            }
        }
    }
}
