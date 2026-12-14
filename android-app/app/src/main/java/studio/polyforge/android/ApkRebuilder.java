package studio.polyforge.android;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

final class ApkRebuilder {
    private static final long ZIP_TIME = 315532800000L;
    private static final int PADDING_FIELD_ID = 0xd935;

    private ApkRebuilder() {
    }

    static void rebuild(Context context, File wwwDir, String entry, String applicationName,
                        File unsignedApk) throws IOException {
        try (InputStream asset = context.getAssets().open("template/web-shell.apk")) {
            rebuild(asset, wwwDir, entry, applicationName, unsignedApk);
        }
    }

    static void rebuild(InputStream asset, File wwwDir, String entry, String applicationName,
                        File unsignedApk) throws IOException {
        File parent = unsignedApk.getParentFile();
        if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) {
            throw new IOException("Unable to create APK build folder / 无法创建 APK 构建目录");
        }
        List<File> projectFiles = new ArrayList<>();
        collectFiles(wwwDir, projectFiles);
        Collections.sort(projectFiles, (left, right) ->
                relativePath(wwwDir, left).compareTo(relativePath(wwwDir, right)));
        if (projectFiles.isEmpty() || projectFiles.size() > ProjectStore.MAX_FILES) {
            throw new IOException("Imported project file count is invalid / 导入项目文件数量无效");
        }

        Set<String> names = new HashSet<>();
        try (ZipInputStream template = new ZipInputStream(asset);
             CountingOutputStream counted = new CountingOutputStream(new FileOutputStream(unsignedApk));
             ZipOutputStream output = new ZipOutputStream(counted, StandardCharsets.UTF_8)) {
            ZipEntry source;
            while ((source = template.getNextEntry()) != null) {
                String name = source.getName();
                validateZipName(name);
                if (name.equals("assets/www") || name.startsWith("assets/www/") || isOldSignature(name)) {
                    template.closeEntry();
                    continue;
                }
                byte[] data = readAll(template);
                if (name.equals("AndroidManifest.xml")) {
                    data = ManifestPatcher.patch(data, applicationName);
                }
                writeEntry(output, counted, names, name, data, source.isDirectory());
                template.closeEntry();
            }

            writeEntry(output, counted, names, "assets/www/", new byte[0], true);
            writeEntry(output, counted, names, "assets/www/polyforge-entry.txt",
                    (entry + "\n").getBytes(StandardCharsets.UTF_8), false);
            Set<String> directories = new HashSet<>();
            directories.add("assets/www/");
            long totalBytes = 0;
            for (File file : projectFiles) {
                String relative = relativePath(wwwDir, file);
                validateZipName(relative);
                long length = file.length();
                totalBytes += length;
                if (totalBytes > ProjectStore.MAX_BYTES) {
                    throw new IOException("Project size limit exceeded (50 MiB) / 项目超过 50 MiB 上限");
                }
                if (relative.equals("polyforge-entry.txt")) {
                    continue;
                }
                addParentDirectories(output, counted, names, directories, relative);
                writeEntry(output, counted, names, "assets/www/" + relative, readFile(file), false);
            }
            output.finish();
        }
    }

    private static void addParentDirectories(ZipOutputStream output, CountingOutputStream counted,
                                             Set<String> names, Set<String> directories,
                                             String relative) throws IOException {
        int slash = relative.indexOf('/');
        while (slash >= 0) {
            String directory = relative.substring(0, slash + 1);
            String zipName = "assets/www/" + directory;
            if (directories.add(zipName)) {
                writeEntry(output, counted, names, zipName, new byte[0], true);
            }
            slash = relative.indexOf('/', slash + 1);
        }
    }

    private static void writeEntry(ZipOutputStream output, CountingOutputStream counted,
                                   Set<String> names, String name, byte[] data,
                                   boolean directory) throws IOException {
        if (!names.add(name)) {
            if (directory) {
                return;
            }
            throw new IOException("Duplicate APK entry / APK 条目重复: " + name);
        }
        ZipEntry entry = new ZipEntry(name);
        entry.setTime(ZIP_TIME);
        entry.setMethod(ZipEntry.STORED);
        entry.setSize(data.length);
        entry.setCompressedSize(data.length);
        CRC32 crc = new CRC32();
        crc.update(data);
        entry.setCrc(crc.getValue());

        byte[] nameBytes = name.getBytes(StandardCharsets.UTF_8);
        int remainder = (int) ((counted.count + 30 + nameBytes.length) & 3L);
        int extraLength = (4 - remainder) & 3;
        if (extraLength != 0 && extraLength < 4) {
            extraLength += 4;
        }
        if (extraLength == 0) {
            entry.setExtra(null);
        } else {
            byte[] extra = new byte[extraLength];
            int payloadLength = extraLength - 4;
            extra[0] = (byte) (PADDING_FIELD_ID & 0xff);
            extra[1] = (byte) ((PADDING_FIELD_ID >> 8) & 0xff);
            extra[2] = (byte) (payloadLength & 0xff);
            extra[3] = (byte) ((payloadLength >> 8) & 0xff);
            entry.setExtra(extra);
        }
        output.putNextEntry(entry);
        if (!directory && data.length > 0) {
            output.write(data);
        }
        output.closeEntry();
    }

    private static boolean isOldSignature(String name) {
        String upper = name.toUpperCase(Locale.ROOT);
        if (upper.equals("META-INF/MANIFEST.MF")) {
            return true;
        }
        if (!upper.startsWith("META-INF/") || upper.indexOf('/', 9) >= 0) {
            return false;
        }
        return upper.endsWith(".SF") || upper.endsWith(".RSA") || upper.endsWith(".DSA")
                || upper.endsWith(".EC") || upper.endsWith(".MF");
    }

    private static void validateZipName(String name) throws IOException {
        if (name.isEmpty() || name.startsWith("/") || name.indexOf('\\') >= 0
                || name.indexOf('\0') >= 0) {
            throw new IOException("Unsafe APK path / APK 路径不安全: " + name);
        }
        String normalized = name.endsWith("/") ? name.substring(0, name.length() - 1) : name;
        for (String segment : normalized.split("/", -1)) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) {
                throw new IOException("Unsafe APK path / APK 路径不安全: " + name);
            }
        }
    }

    private static byte[] readAll(InputStream input) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[32 * 1024];
        int read;
        while ((read = input.read(buffer)) != -1) {
            output.write(buffer, 0, read);
        }
        return output.toByteArray();
    }

    private static byte[] readFile(File file) throws IOException {
        try (InputStream input = new FileInputStream(file)) {
            return readAll(input);
        }
    }

    private static void collectFiles(File directory, List<File> result) throws IOException {
        File[] files = directory.listFiles();
        if (files == null) {
            throw new IOException("Unable to read imported project / 无法读取导入项目");
        }
        for (File file : files) {
            if (file.isDirectory()) {
                collectFiles(file, result);
            } else if (file.isFile()) {
                result.add(file);
            }
        }
    }

    private static String relativePath(File root, File file) {
        return root.toURI().relativize(file.toURI()).getPath();
    }

    private static final class CountingOutputStream extends FilterOutputStream {
        long count;

        CountingOutputStream(OutputStream output) {
            super(output);
        }

        @Override
        public void write(int value) throws IOException {
            out.write(value);
            count++;
        }

        @Override
        public void write(byte[] data, int offset, int length) throws IOException {
            out.write(data, offset, length);
            count += length;
        }
    }
}
