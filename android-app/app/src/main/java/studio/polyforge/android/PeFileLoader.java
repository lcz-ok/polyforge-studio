package studio.polyforge.android;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/** Copies a picked file into private cache storage and hashes it, so PE analysis never touches the original. */
final class PeFileLoader {
    private PeFileLoader() {
    }

    static final class Loaded {
        final File file;
        final String name;
        final long size;
        final String md5;
        final String sha256;

        Loaded(File file, String name, long size, String md5, String sha256) {
            this.file = file;
            this.name = name;
            this.size = size;
            this.md5 = md5;
            this.sha256 = sha256;
        }
    }

    static Loaded load(Context context, Uri uri, File cacheDirectory) throws IOException {
        ContentResolver resolver = context.getContentResolver();
        String name = displayName(resolver, uri);
        File target = new File(cacheDirectory, "pe-analysis-" + System.nanoTime() + ".bin");
        MessageDigest md5;
        MessageDigest sha256;
        try {
            md5 = MessageDigest.getInstance("MD5");
            sha256 = MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException impossible) {
            throw new IOException("Digest algorithm unavailable / 摘要算法不可用");
        }
        long size = 0;
        boolean complete = false;
        try (InputStream input = resolver.openInputStream(uri);
             OutputStream output = new FileOutputStream(target)) {
            if (input == null) {
                throw new IOException("Unable to open the selected file / 无法打开所选文件");
            }
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                size += read;
                if (size > PeAnalyzer.MAX_BYTES) {
                    throw new IOException("PE analysis is limited to 512 MiB / PE 分析上限为 512 MiB");
                }
                md5.update(buffer, 0, read);
                sha256.update(buffer, 0, read);
                output.write(buffer, 0, read);
            }
            complete = true;
        } finally {
            if (!complete) {
                target.delete();
            }
        }
        return new Loaded(target, name, size, PeAnalyzer.toHex(md5.digest()), PeAnalyzer.toHex(sha256.digest()));
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (RuntimeException ignored) {
            // Some providers reject the query; the path segment is a safe fallback.
        }
        String fallback = uri.getLastPathSegment();
        return fallback == null || fallback.isEmpty() ? "unknown" : fallback;
    }
}
