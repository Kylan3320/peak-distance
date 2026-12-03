package io.peakdistance.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;

/** Grants a viewer access to one immutable attachment selected by the user. */
public final class AttachmentProvider extends ContentProvider {
    static File directory(Context context) { return new File(context.getFilesDir(), "chat-attachments"); }

    static File file(Context context, String id) {
        if (id == null || !id.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("文件标识无效");
        return new File(directory(context), id);
    }

    static Uri uri(Context context, String id, String name, String mime) {
        return new Uri.Builder().scheme("content").authority(context.getPackageName() + ".attachments")
                .appendPath(id).appendPath(name).appendQueryParameter("mime", mime).build();
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(Uri uri) { return uri.getQueryParameter("mime"); }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("附件为只读");
        return ParcelFileDescriptor.open(file(getContext(), uri.getPathSegments().get(0)), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String order) {
        List<String> path = uri.getPathSegments();
        File file = file(getContext(), path.get(0));
        String[] columns = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor cursor = new MatrixCursor(columns);
        Object[] values = new Object[columns.length];
        for (int i = 0; i < columns.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(columns[i])) values[i] = path.get(1);
            if (OpenableColumns.SIZE.equals(columns[i])) values[i] = file.length();
        }
        cursor.addRow(values);
        return cursor;
    }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
