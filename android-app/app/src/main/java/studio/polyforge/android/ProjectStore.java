package studio.polyforge.android;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

final class ProjectStore {
    static final int MAX_FILES = 2000;
    static final long MAX_BYTES = 50L * 1024L * 1024L;
    static final int MAX_TEXT_BYTES = 2 * 1024 * 1024;

    private static final String TEMPLATE_INDEX = "<!doctype html>\n"
            + "<html lang=\"zh-CN\">\n<head>\n"
            + "  <meta charset=\"utf-8\">\n"
            + "  <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n"
            + "  <title>PolyForge 1.0 Web App</title>\n"
            + "  <link rel=\"stylesheet\" href=\"styles.css\">\n"
            + "</head>\n<body>\n"
            + "  <main class=\"shell\">\n"
            + "    <p class=\"eyebrow\">POLYFORGE 1.0</p>\n"
            + "    <h1>构建你的下一个想法 · Build your next idea</h1>\n"
            + "    <p>这个静态 Web 项目由 PolyForge 创建。编辑 HTML、CSS 和 JavaScript，然后构建 APK。<br>This static Web project was created by PolyForge. Edit HTML, CSS and JavaScript, then build an APK.</p>\n"
            + "    <button id=\"action\">开始创造 / Create</button>\n"
            + "    <p id=\"output\" aria-live=\"polite\"></p>\n"
            + "  </main>\n"
            + "  <script src=\"app.js\"></script>\n"
            + "</body>\n</html>\n";
    private static final String TEMPLATE_STYLES = ":root { color-scheme: dark; font-family: system-ui, sans-serif; }\n"
            + "* { box-sizing: border-box; }\n"
            + "body { margin: 0; min-height: 100vh; display: grid; place-items: center; color: #f4f5ff; background: radial-gradient(circle at 20% 10%, #20205a, #090b1a 55%); }\n"
            + ".shell { width: min(90%, 680px); padding: 48px; border: 1px solid #57508a; border-radius: 28px; background: #15182de8; box-shadow: 0 0 60px #22d3ee22; }\n"
            + ".eyebrow { color: #67e8f9; font-weight: 700; letter-spacing: .18em; }\n"
            + "h1 { font-size: clamp(36px, 8vw, 64px); line-height: 1.05; margin: 18px 0; background: linear-gradient(110deg, #67e8f9, #a78bfa); color: transparent; background-clip: text; }\n"
            + "p { color: #b8bedd; line-height: 1.7; }\n"
            + "button { border: 0; border-radius: 14px; padding: 14px 24px; color: white; font-weight: 700; background: linear-gradient(110deg, #0891b2, #7c3aed); cursor: pointer; }\n";
    private static final String TEMPLATE_SCRIPT = "const output = document.querySelector('#output');\n"
            + "document.querySelector('#action').addEventListener('click', () => {\n"
            + "  output.textContent = '你好，创造者！Hello, maker!';\n"
            + "});\n";

    private final Context context;
    private final File siteDir;
    private final File wwwDir;

    ProjectStore(Context context) {
        this.context = context.getApplicationContext();
        siteDir = new File(this.context.getFilesDir(), "imported-site");
        wwwDir = new File(siteDir, "www");
    }

    File getWwwDir() {
        return wwwDir;
    }

    boolean hasProject() {
        return wwwDir.isDirectory() && !htmlEntries().isEmpty();
    }

    ImportResult createBuiltInProject() throws IOException {
        File staging = new File(context.getFilesDir(), "import-staging");
        File stagingWww = new File(staging, "www");
        prepareStaging(staging, stagingWww);
        Stats stats = new Stats();
        try {
            writeTemplate(stagingWww, "index.html", TEMPLATE_INDEX, stats);
            writeTemplate(stagingWww, "styles.css", TEMPLATE_STYLES, stats);
            writeTemplate(stagingWww, "app.js", TEMPLATE_SCRIPT, stats);
            return finishImport(staging, stagingWww, stats, "index.html", true);
        } catch (IOException | RuntimeException error) {
            deleteRecursively(staging);
            throw error;
        }
    }

    List<String> listAllFiles() {
        List<String> files = new ArrayList<>();
        if (wwwDir.isDirectory()) {
            collectFiles(wwwDir, "", files);
        }
        Collections.sort(files, String.CASE_INSENSITIVE_ORDER);
        return files;
    }

    String readTextFile(String path) throws IOException {
        File target = resolveFile(path);
        if (!target.isFile()) {
            throw new IOException("Project file not found / 项目文件不存在: " + path);
        }
        if (target.length() > MAX_TEXT_BYTES) {
            throw new IOException("Text file exceeds the 2 MiB limit / 文本文件超过 2 MiB 上限");
        }
        byte[] data = Files.readAllBytes(target.toPath());
        if (data.length > MAX_TEXT_BYTES) {
            throw new IOException("Text file exceeds the 2 MiB limit / 文本文件超过 2 MiB 上限");
        }
        String text = new String(data, StandardCharsets.UTF_8);
        if (text.indexOf('\0') >= 0) {
            throw new IOException("Binary files cannot be edited as text / 二进制文件不能作为文本编辑");
        }
        return text;
    }

    void saveTextFile(String path, String content) throws IOException {
        String relative = validateRelativePath(path);
        byte[] data = textBytes(content);
        File target = resolveFile(relative);
        Stats stats = snapshotStats();
        boolean exists = target.exists();
        if (exists && !target.isFile()) {
            throw new IOException("A folder already uses this path / 此路径已被文件夹占用: " + relative);
        }
        if (!exists && stats.files.size() >= MAX_FILES) {
            throw new IOException("File limit exceeded (2000) / 文件数量超过上限（2000）");
        }
        long previousBytes = exists ? target.length() : 0;
        if (stats.bytes - previousBytes + data.length > MAX_BYTES) {
            throw new IOException("Project size limit exceeded (50 MiB) / 项目超过 50 MiB 上限");
        }
        writeTextAtomically(target, data);
    }

    void saveTextFiles(Map<String, String> changes) throws IOException {
        if (changes == null || changes.isEmpty()) {
            return;
        }
        Stats stats = snapshotStats();
        Set<String> validatedPaths = new HashSet<>();
        for (Map.Entry<String, String> change : changes.entrySet()) {
            String relative = validateRelativePath(change.getKey());
            if (!validatedPaths.add(relative)) {
                throw new IOException("Duplicate output path / 输出路径重复: " + relative);
            }
            byte[] data = textBytes(change.getValue());
            File target = resolveFile(relative);
            boolean exists = target.exists();
            if (exists && !target.isFile()) {
                throw new IOException("A folder already uses this path / 此路径已被文件夹占用: " + relative);
            }
            if (!exists) {
                stats.files.add(relative);
            }
            long previousBytes = exists ? target.length() : 0;
            stats.bytes = stats.bytes - previousBytes + data.length;
            if (stats.files.size() > MAX_FILES) {
                throw new IOException("File limit exceeded (2000) / 文件数量超过上限（2000）");
            }
            if (stats.bytes > MAX_BYTES) {
                throw new IOException("Project size limit exceeded (50 MiB) / 项目超过 50 MiB 上限");
            }
        }
        for (Map.Entry<String, String> change : changes.entrySet()) {
            saveTextFile(change.getKey(), change.getValue());
        }
    }

    void deleteFile(String path, String launchEntry) throws IOException {
        String relative = validateRelativePath(path);
        if (isProtectedFile(relative, launchEntry)) {
            throw new IOException("The launch file cannot be deleted / 不能删除启动文件: " + relative);
        }
        File target = resolveFile(relative);
        if (!target.isFile()) {
            throw new IOException("Project file not found / 项目文件不存在: " + relative);
        }
        if (!target.delete()) {
            throw new IOException("Unable to delete project file / 无法删除项目文件: " + relative);
        }
        File root = wwwDir.getCanonicalFile();
        File parent = target.getCanonicalFile().getParentFile();
        while (parent != null && !parent.equals(root)) {
            ensureInside(root, parent);
            if (!parent.delete()) {
                break;
            }
            parent = parent.getParentFile();
        }
    }

    static boolean isProtectedFile(String path, String launchEntry) {
        return path.equalsIgnoreCase("index.html") || path.equalsIgnoreCase("index.htm")
                || (launchEntry != null && !launchEntry.isEmpty() && path.equals(launchEntry));
    }

    static String validateRelativePath(String path) throws IOException {
        if (path == null || path.isEmpty() || path.indexOf('\\') >= 0 || path.indexOf('\0') >= 0
                || path.startsWith("/") || new File(path).isAbsolute()
                || (path.length() >= 2 && Character.isLetter(path.charAt(0)) && path.charAt(1) == ':')) {
            throw new IOException("Unsafe project path / 项目路径不安全");
        }
        String[] segments = path.split("/", -1);
        if (segments.length > 100) {
            throw new IOException("Project path is too deep / 项目路径嵌套过深");
        }
        StringBuilder normalized = new StringBuilder();
        for (String segment : segments) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) {
                throw new IOException("Unsafe project path / 项目路径不安全: " + path);
            }
            if (normalized.length() > 0) {
                normalized.append('/');
            }
            normalized.append(segment);
        }
        return normalized.toString();
    }

    private File resolveFile(String path) throws IOException {
        String relative = validateRelativePath(path);
        if (!wwwDir.isDirectory() && !wwwDir.mkdirs()) {
            throw new IOException("Unable to create private project storage / 无法创建私有项目存储");
        }
        File root = wwwDir.getCanonicalFile();
        File target = new File(root, relative);
        ensureInside(root, target);
        return target;
    }

    private static byte[] textBytes(String content) throws IOException {
        if (content == null) {
            throw new IOException("Text content is missing / 文本内容缺失");
        }
        byte[] data = content.getBytes(StandardCharsets.UTF_8);
        if (data.length > MAX_TEXT_BYTES) {
            throw new IOException("Text file exceeds the 2 MiB limit / 文本文件超过 2 MiB 上限");
        }
        return data;
    }

    private void writeTextAtomically(File target, byte[] data) throws IOException {
        File parent = target.getParentFile();
        if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) {
            throw new IOException("Unable to create project folder / 无法创建项目文件夹");
        }
        ensureInside(wwwDir, target);
        File temporary = File.createTempFile(".polyforge-", ".tmp", parent);
        boolean saved = false;
        try {
            try (FileOutputStream output = new FileOutputStream(temporary)) {
                output.write(data);
                output.getFD().sync();
            }
            if (!temporary.renameTo(target)) {
                throw new IOException("Unable to save project file / 无法保存项目文件");
            }
            saved = true;
        } finally {
            if (!saved) {
                temporary.delete();
            }
        }
    }

    private static void writeTemplate(File root, String name, String content, Stats stats)
            throws IOException {
        byte[] data = textBytes(content);
        if (stats.bytes + data.length > MAX_BYTES || stats.files.size() >= MAX_FILES) {
            throw new IOException("Built-in template exceeds project limits / 内置模板超过项目上限");
        }
        File target = new File(root, name);
        ensureInside(root, target);
        try (FileOutputStream output = new FileOutputStream(target)) {
            output.write(data);
            output.getFD().sync();
        }
        stats.files.add(name);
        stats.bytes += data.length;
    }

    private Stats snapshotStats() {
        Stats stats = new Stats();
        if (wwwDir.isDirectory()) {
            collectStats(wwwDir, "", stats);
        }
        return stats;
    }

    private static void collectStats(File directory, String relativeDir, Stats stats) {
        File[] files = directory.listFiles();
        if (files == null) {
            return;
        }
        for (File file : files) {
            String relative = relativeDir.isEmpty() ? file.getName() : relativeDir + "/" + file.getName();
            if (file.isDirectory()) {
                collectStats(file, relative, stats);
            } else if (file.isFile()) {
                stats.files.add(relative);
                stats.bytes += file.length();
            }
        }
    }

    private static void collectFiles(File directory, String relativeDir, List<String> result) {
        File[] files = directory.listFiles();
        if (files == null) {
            return;
        }
        Arrays.sort(files, Comparator.comparing(File::getName, String.CASE_INSENSITIVE_ORDER));
        for (File file : files) {
            String relative = relativeDir.isEmpty() ? file.getName() : relativeDir + "/" + file.getName();
            if (file.isDirectory()) {
                collectFiles(file, relative, result);
            } else if (file.isFile()) {
                result.add(relative);
            }
        }
    }

    ImportResult importHtml(Uri uri) throws IOException {
        persistReadPermission(uri);
        String name = displayName(uri);
        validateSegment(name);
        if (!isHtml(name)) {
            throw new IOException("Please choose an .html or .htm file / 请选择 .html 或 .htm 文件");
        }
        File staging = new File(context.getFilesDir(), "import-staging");
        File stagingWww = new File(staging, "www");
        prepareStaging(staging, stagingWww);
        Stats stats = new Stats();
        try {
            copyStream(uri, new File(stagingWww, name), name, stats);
            ImportResult result = finishImport(staging, stagingWww, stats, name, true);
            return result;
        } catch (IOException | RuntimeException error) {
            deleteRecursively(staging);
            throw error;
        }
    }

    /** Imports one file of any language. The file stays editable even when it cannot run on the phone. */
    ImportResult importFile(Uri uri) throws IOException {
        persistReadPermission(uri);
        String name = displayName(uri);
        validateSegment(name);
        File staging = new File(context.getFilesDir(), "import-staging");
        File stagingWww = new File(staging, "www");
        prepareStaging(staging, stagingWww);
        Stats stats = new Stats();
        try {
            copyStream(uri, new File(stagingWww, name), name, stats);
            return finishImport(staging, stagingWww, stats, name, false);
        } catch (IOException | RuntimeException error) {
            deleteRecursively(staging);
            throw error;
        }
    }

    ImportResult importTree(Uri treeUri) throws IOException {
        persistReadPermission(treeUri);
        File staging = new File(context.getFilesDir(), "import-staging");
        File stagingWww = new File(staging, "www");
        prepareStaging(staging, stagingWww);
        Stats stats = new Stats();
        try {
            String rootId = DocumentsContract.getTreeDocumentId(treeUri);
            copyChildren(treeUri, rootId, "", stagingWww, stagingWww, stats, 0);
            if (stats.files.isEmpty()) {
                throw new IOException("The selected folder is empty / 所选文件夹为空");
            }
            return finishImport(staging, stagingWww, stats, null, false);
        } catch (IOException | RuntimeException error) {
            deleteRecursively(staging);
            throw error;
        }
    }

    List<String> htmlEntries() {
        List<String> entries = new ArrayList<>();
        if (wwwDir.isDirectory()) {
            collectHtml(wwwDir, "", entries);
        }
        Collections.sort(entries, String.CASE_INSENSITIVE_ORDER);
        return entries;
    }

    static String preferredEntry(List<String> entries) {
        for (String entry : entries) {
            if (entry.equalsIgnoreCase("index.html") || entry.equalsIgnoreCase("index.htm")) {
                return entry;
            }
        }
        return entries.isEmpty() ? "" : entries.get(0);
    }

    private ImportResult finishImport(File staging, File stagingWww, Stats stats, String singleEntry,
                                      boolean requireHtml) throws IOException {
        List<String> entries = new ArrayList<>();
        collectHtml(stagingWww, "", entries);
        Collections.sort(entries, String.CASE_INSENSITIVE_ORDER);
        if (entries.isEmpty() && requireHtml) {
            throw new IOException("No HTML launch file was found / 未找到 HTML 启动文件");
        }
        String suggested = singleEntry != null && entries.contains(singleEntry)
                ? singleEntry : preferredEntry(entries);

        File backup = new File(context.getFilesDir(), "import-backup");
        deleteRecursively(backup);
        boolean hadOldSite = siteDir.exists();
        if (hadOldSite && !siteDir.renameTo(backup)) {
            throw new IOException("Unable to replace the previous project / 无法替换旧项目");
        }
        if (!staging.renameTo(siteDir)) {
            if (hadOldSite) {
                backup.renameTo(siteDir);
            }
            throw new IOException("Unable to save the imported project / 无法保存导入项目");
        }
        deleteRecursively(backup);
        return new ImportResult(stats.files.size(), stats.bytes, entries, suggested);
    }

    private void copyChildren(Uri treeUri, String parentId, String relativeDir, File root,
                              File destination, Stats stats, int depth) throws IOException {
        if (depth > 100) {
            throw new IOException("Folder nesting is too deep / 文件夹嵌套过深");
        }
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentId);
        String[] projection = {
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE
        };
        ContentResolver resolver = context.getContentResolver();
        try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
            if (cursor == null) {
                throw new IOException("Unable to read the selected folder / 无法读取所选文件夹");
            }
            while (cursor.moveToNext()) {
                String id = cursor.getString(0);
                String name = cursor.getString(1);
                String mime = cursor.getString(2);
                validateSegment(name);
                String relative = relativeDir.isEmpty() ? name : relativeDir + "/" + name;
                File target = new File(destination, name);
                ensureInside(root, target);
                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                    if (target.exists() && !target.isDirectory()) {
                        throw new IOException("Duplicate file and folder name / 文件与文件夹重名: " + relative);
                    }
                    if (!target.isDirectory() && !target.mkdirs()) {
                        throw new IOException("Unable to create folder / 无法创建文件夹: " + relative);
                    }
                    copyChildren(treeUri, id, relative, root, target, stats, depth + 1);
                } else {
                    Uri documentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, id);
                    copyStream(documentUri, target, relative, stats);
                }
            }
        }
    }

    private void copyStream(Uri source, File target, String relative, Stats stats) throws IOException {
        if (stats.files.size() >= MAX_FILES) {
            throw new IOException("File limit exceeded (2000) / 文件数量超过上限（2000）");
        }
        if (target.exists()) {
            throw new IOException("Duplicate imported path / 导入路径重复: " + relative);
        }
        File parent = target.getParentFile();
        if (parent == null || (!parent.isDirectory() && !parent.mkdirs())) {
            throw new IOException("Unable to create import folder / 无法创建导入目录");
        }
        ContentResolver resolver = context.getContentResolver();
        try (InputStream input = resolver.openInputStream(source);
             OutputStream output = new FileOutputStream(target)) {
            if (input == null) {
                throw new IOException("Unable to open imported file / 无法打开导入文件: " + relative);
            }
            byte[] buffer = new byte[32 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                if (read == 0) {
                    continue;
                }
                if (stats.bytes + read > MAX_BYTES) {
                    throw new IOException("Project size limit exceeded (50 MiB) / 项目超过 50 MiB 上限");
                }
                stats.bytes += read;
                output.write(buffer, 0, read);
            }
        } catch (IOException | RuntimeException error) {
            target.delete();
            throw error;
        }
        if (!stats.files.add(relative)) {
            target.delete();
            throw new IOException("Duplicate imported path / 导入路径重复: " + relative);
        }
    }

    private void persistReadPermission(Uri uri) {
        try {
            context.getContentResolver().takePersistableUriPermission(
                    uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException ignored) {
            // Some providers grant only a one-shot URI; the local copy is still authoritative.
        }
    }

    String displayName(Uri uri) throws IOException {
        try (Cursor cursor = context.getContentResolver().query(
                uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null) {
                    return name;
                }
            }
        }
        String name = uri.getLastPathSegment();
        if (name == null) {
            throw new IOException("The selected file has no name / 所选文件没有名称");
        }
        return name;
    }

    private static void prepareStaging(File staging, File stagingWww) throws IOException {
        deleteRecursively(staging);
        if (!stagingWww.mkdirs()) {
            throw new IOException("Unable to prepare local import storage / 无法准备本地导入存储");
        }
    }

    private static void collectHtml(File directory, String relativeDir, List<String> result) {
        File[] files = directory.listFiles();
        if (files == null) {
            return;
        }
        Arrays.sort(files, Comparator.comparing(File::getName, String.CASE_INSENSITIVE_ORDER));
        for (File file : files) {
            String relative = relativeDir.isEmpty() ? file.getName() : relativeDir + "/" + file.getName();
            if (file.isDirectory()) {
                collectHtml(file, relative, result);
            } else if (file.isFile() && isHtml(file.getName())) {
                result.add(relative);
            }
        }
    }

    private static boolean isHtml(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.endsWith(".html") || lower.endsWith(".htm");
    }

    private static void validateSegment(String name) throws IOException {
        if (name == null || name.isEmpty() || name.equals(".") || name.equals("..")
                || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 || name.indexOf('\0') >= 0) {
            throw new IOException("Unsafe imported file name / 导入文件名不安全: " + name);
        }
    }

    private static void ensureInside(File root, File target) throws IOException {
        String rootPath = root.getCanonicalPath() + File.separator;
        if (!target.getCanonicalPath().startsWith(rootPath)) {
            throw new IOException("Unsafe imported path / 导入路径不安全");
        }
    }

    static void deleteRecursively(File file) {
        if (file == null || !file.exists()) {
            return;
        }
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteRecursively(child);
            }
        }
        file.delete();
    }

    private static final class Stats {
        final Set<String> files = new HashSet<>();
        long bytes;
    }

    static final class ImportResult {
        final int fileCount;
        final long byteCount;
        final List<String> htmlEntries;
        final String suggestedEntry;

        ImportResult(int fileCount, long byteCount, List<String> htmlEntries, String suggestedEntry) {
            this.fileCount = fileCount;
            this.byteCount = byteCount;
            this.htmlEntries = htmlEntries;
            this.suggestedEntry = suggestedEntry;
        }
    }
}
