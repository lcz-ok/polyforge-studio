package studio.polyforge.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class PreviewPathTest {
    private static File fixture() throws IOException {
        File root = Files.createTempDirectory("polyforge-preview-").toFile();
        File source = new File(root, "src");
        assertTrue(source.mkdirs());
        Files.write(new File(root, "index.html").toPath(), "<h1>Hi</h1>".getBytes(StandardCharsets.UTF_8));
        Files.write(new File(source, "app.js").toPath(), "console.log(1)".getBytes(StandardCharsets.UTF_8));
        return root;
    }

    private static void deleteRecursively(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        file.delete();
    }

    @Test
    public void resolvesOnlyRegularFilesInsideTheProject() throws Exception {
        File root = fixture();
        try {
            assertNotNull(PreviewPath.resolve(root, "/index.html"));
            assertNotNull(PreviewPath.resolve(root, "/src/app.js"));
            assertNotNull(PreviewPath.resolve(root, "index.html"));
            assertNull(PreviewPath.resolve(root, "/"));
            assertNull(PreviewPath.resolve(root, ""));
            assertNull(PreviewPath.resolve(root, null));
            assertNull(PreviewPath.resolve(root, "/src"));
            assertNull(PreviewPath.resolve(root, "/missing.js"));
            assertNull(PreviewPath.resolve(root, "/../secret"));
            assertNull(PreviewPath.resolve(root, "/src/../../secret"));
            assertNull(PreviewPath.resolve(root, "/src/./app.js"));
            assertNull(PreviewPath.resolve(root, "/src\\app.js"));
            assertNull(PreviewPath.resolve(root, "/src/app.js\0"));
            File outside = new File(root.getParentFile(), "outside.txt");
            Files.write(outside.toPath(), "secret".getBytes(StandardCharsets.UTF_8));
            try {
                assertNull(PreviewPath.resolve(root, "/../" + outside.getName()));
            } finally {
                outside.delete();
            }
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void mapsCommonWebTypesAndEncodesPaths() {
        assertEquals("text/html", PreviewPath.mimeType("index.html"));
        assertEquals("text/css", PreviewPath.mimeType("styles.CSS"));
        assertEquals("text/javascript", PreviewPath.mimeType("app.mjs"));
        assertEquals("image/svg+xml", PreviewPath.mimeType("logo.svg"));
        assertEquals("font/woff2", PreviewPath.mimeType("font.woff2"));
        assertEquals("application/octet-stream", PreviewPath.mimeType("data.bin"));
        assertTrue(PreviewPath.isText("text/html"));
        assertTrue(PreviewPath.isText("image/svg+xml"));
        assertFalse(PreviewPath.isText("image/png"));

        assertEquals("src/a%20b/%C3%BC.js", PreviewPath.encodePath("src/a b/ü.js"));
        assertEquals("a-b_c.d~e/f", PreviewPath.encodePath("a-b_c.d~e/f"));
    }

    @Test
    public void buildsAnEscapedHarnessForScripts() {
        String classic = PreviewPath.harness("src/main.js", false);
        assertTrue(classic.contains("src=\"/src/main.js\""));
        assertTrue(classic.contains("<script src="));
        assertTrue(classic.contains("&lt;") || !classic.contains("<script>"));
        String module = PreviewPath.harness("a b.mjs", true);
        assertTrue(module.contains("<script type=\"module\" src=\"/a%20b.mjs\">"));
        String hostile = PreviewPath.harness("x\"><script>alert(1)</script>.js", false);
        assertFalse(hostile.contains("<script>alert(1)</script>"));
        assertTrue(hostile.contains("&quot;&gt;&lt;script&gt;"));
        assertEquals("&amp;&lt;&gt;&quot;&#39;", PreviewPath.escapeHtml("&<>\"'"));
    }
}
