package studio.polyforge.android;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

final class ApkExporter {
    static final String APK_MIME = "application/vnd.android.package-archive";
    static final String ZIP_MIME = "application/zip";

    private ApkExporter() {
    }

    static Result export(Context context, File signedApk, String applicationName) throws IOException {
        return export(context, signedApk, applicationName, APK_MIME, ".apk");
    }

    static Result export(Context context, File source, String baseName, String mimeType, String extension)
            throws IOException {
        String fileName = fileName(baseName, extension);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return exportMediaStore(context, source, fileName, mimeType);
        }
        return exportLegacy(context, source, fileName);
    }

    private static Result exportMediaStore(Context context, File source, String fileName, String mimeType)
            throws IOException {
        ContentResolver resolver = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH,
                Environment.DIRECTORY_DOWNLOADS + "/PolyForge");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            throw new IOException("Unable to create Download/PolyForge output / 无法在 Download/PolyForge 创建输出");
        }
        boolean complete = false;
        try {
            try (InputStream input = new FileInputStream(source);
                 OutputStream output = resolver.openOutputStream(uri, "w")) {
                if (output == null) {
                    throw new IOException("Unable to open exported APK / 无法打开导出 APK");
                }
                copy(input, output);
            }
            ContentValues ready = new ContentValues();
            ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(uri, ready, null, null);
            complete = true;
            return new Result(uri, null, fileName);
        } finally {
            if (!complete) {
                resolver.delete(uri, null, null);
            }
        }
    }

    private static Result exportLegacy(Context context, File source, String fileName)
            throws IOException {
        if (!Environment.MEDIA_MOUNTED.equals(Environment.getExternalStorageState())) {
            throw new IOException("External storage is unavailable / 外部存储不可用");
        }
        File directory = new File(Environment.getExternalStoragePublicDirectory(
                Environment.DIRECTORY_DOWNLOADS), "PolyForge");
        if (!directory.isDirectory() && !directory.mkdirs()) {
            throw new IOException("Unable to create Download/PolyForge / 无法创建 Download/PolyForge");
        }
        File outputFile = new File(directory, fileName);
        File temporary = new File(directory, fileName + ".tmp");
        try (InputStream input = new FileInputStream(source);
             OutputStream output = new FileOutputStream(temporary)) {
            copy(input, output);
        } catch (IOException error) {
            temporary.delete();
            throw error;
        }
        if (outputFile.exists() && !outputFile.delete()) {
            temporary.delete();
            throw new IOException("Unable to replace previous APK / 无法替换旧 APK");
        }
        if (!temporary.renameTo(outputFile)) {
            temporary.delete();
            throw new IOException("Unable to finish APK export / 无法完成 APK 导出");
        }
        return new Result(PolyForgeExportProvider.uriFor(context, outputFile), outputFile, fileName);
    }

    private static String fileName(String baseName, String extension) {
        String clean = baseName.trim().replaceAll("[^\\p{L}\\p{N}._-]+", "_");
        clean = clean.replaceAll("^[._-]+|[._-]+$", "");
        if (clean.isEmpty()) {
            clean = "PolyForge-App";
        }
        if (clean.length() > 60) {
            clean = clean.substring(0, 60);
        }
        return clean + extension;
    }

    private static void copy(InputStream input, OutputStream output) throws IOException {
        byte[] buffer = new byte[32 * 1024];
        int read;
        while ((read = input.read(buffer)) != -1) {
            output.write(buffer, 0, read);
        }
        output.flush();
    }

    static final class Result {
        final Uri uri;
        final File legacyFile;
        final String fileName;

        Result(Uri uri, File legacyFile, String fileName) {
            this.uri = uri;
            this.legacyFile = legacyFile;
            this.fileName = fileName;
        }
    }
}
