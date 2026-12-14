package studio.polyforge.android;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Locale;

/** Read-only provider for files that PolyForge exported to Download/PolyForge (APK and ZIP). */
public final class PolyForgeExportProvider extends ContentProvider {
    private static final String PATH = "export";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final String ZIP_MIME = "application/zip";

    static Uri uriFor(Context context, File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(context.getPackageName() + ".export")
                .appendPath(PATH)
                .appendPath(file.getName())
                .build();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public String getType(Uri uri) {
        return uri.getLastPathSegment() != null && uri.getLastPathSegment().toLowerCase(Locale.ROOT).endsWith(".zip")
                ? ZIP_MIME : APK_MIME;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) {
            throw new FileNotFoundException("Read only");
        }
        File file = resolve(uri);
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        File file;
        try {
            file = resolve(uri);
        } catch (FileNotFoundException error) {
            return null;
        }
        String[] columns = projection == null
                ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}
                : projection;
        MatrixCursor cursor = new MatrixCursor(columns, 1);
        MatrixCursor.RowBuilder row = cursor.newRow();
        for (String column : columns) {
            if (OpenableColumns.DISPLAY_NAME.equals(column)) {
                row.add(file.getName());
            } else if (OpenableColumns.SIZE.equals(column)) {
                row.add(file.length());
            } else {
                row.add(null);
            }
        }
        return cursor;
    }

    private File resolve(Uri uri) throws FileNotFoundException {
        if (getContext() == null || !"content".equals(uri.getScheme())
                || !(getContext().getPackageName() + ".export").equals(uri.getAuthority())
                || uri.getPathSegments().size() != 2
                || !PATH.equals(uri.getPathSegments().get(0))) {
            throw new FileNotFoundException("Invalid export URI");
        }
        String name = uri.getPathSegments().get(1);
        String lower = name.toLowerCase(Locale.ROOT);
        if (!(lower.endsWith(".apk") || lower.endsWith(".zip"))
                || name.contains("/") || name.contains("\\") || name.equals(".") || name.equals("..")) {
            throw new FileNotFoundException("Invalid export name");
        }
        File directory = new File(Environment.getExternalStoragePublicDirectory(
                Environment.DIRECTORY_DOWNLOADS), "PolyForge");
        File file = new File(directory, name);
        try {
            if (!file.getCanonicalPath().startsWith(directory.getCanonicalPath() + File.separator)
                    || !file.isFile()) {
                throw new FileNotFoundException("Export not found");
            }
        } catch (IOException error) {
            throw new FileNotFoundException("Export not found");
        }
        return file;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] args) {
        throw new UnsupportedOperationException();
    }
}
