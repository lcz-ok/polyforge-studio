package studio.polyforge.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

public class WindowsPackageTest {
    private static Map<String, String> readZip(File archive) throws IOException {
        Map<String, String> entries = new LinkedHashMap<>();
        try (ZipFile zip = new ZipFile(archive)) {
            java.util.Enumeration<? extends ZipEntry> items = zip.entries();
            while (items.hasMoreElements()) {
                ZipEntry entry = items.nextElement();
                try (InputStream input = zip.getInputStream(entry)) {
                    entries.put(entry.getName(), new String(readAll(input), StandardCharsets.UTF_8));
                }
            }
        }
        return entries;
    }

    private static byte[] readAll(InputStream input) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = input.read(buffer)) != -1) out.write(buffer, 0, read);
        return out.toByteArray();
    }

    private static String readEntry(File archive, String name) throws IOException {
        try (ZipFile zip = new ZipFile(archive)) {
            ZipEntry entry = zip.getEntry(name);
            if (entry == null) return null;
            try (InputStream input = zip.getInputStream(entry)) {
                return new String(readAll(input), StandardCharsets.UTF_8);
            }
        }
    }

    @Test
    public void writesSourcesManifestReadmeAndWorkflow() throws Exception {
        File root = Files.createTempDirectory("polyforge-package-").toFile();
        File www = new File(root, "www");
        File source = new File(www, "src");
        assertTrue(source.mkdirs());
        Files.write(new File(www, "main.py").toPath(), "print(\"hello\")\n".getBytes(StandardCharsets.UTF_8));
        Files.write(new File(source, "helper.py").toPath(), "VALUE = 42\n".getBytes(StandardCharsets.UTF_8));
        File archive = new File(root, "package.zip");
        try {
            List<String> files = Arrays.asList("main.py", "src/helper.py");
            WindowsPackage.write(www, files, "Demo App", "python", "main.py", archive);
            Map<String, String> entries = readZip(archive);
            assertEquals(Arrays.asList(WindowsPackage.MANIFEST_NAME, WindowsPackage.README_NAME,
                    WindowsPackage.WORKFLOW_PATH, "main.py", "src/helper.py"), new ArrayList<>(entries.keySet()));
            String manifest = entries.get(WindowsPackage.MANIFEST_NAME);
            assertTrue(manifest.contains("\"format\": \"polyforge-package\""));
            assertTrue(manifest.contains("\"version\": 1"));
            assertTrue(manifest.contains("\"name\": \"Demo App\""));
            assertTrue(manifest.contains("\"language\": \"python\""));
            assertTrue(manifest.contains("\"entry\": \"main.py\""));
            assertTrue(manifest.contains("\"src/helper.py\""));
            assertTrue(manifest.contains("\"generator\": \"PolyForge Android 3.0\""));
            assertEquals("print(\"hello\")\n", entries.get("main.py"));
            assertEquals("VALUE = 42\n", entries.get("src/helper.py"));
            assertTrue(entries.get(WindowsPackage.README_NAME).contains("PolyForge 1.0 on Windows"));
            assertTrue(entries.get(WindowsPackage.README_NAME).contains("在 Windows 上使用 PolyForge 1.0"));
            assertTrue(entries.get(WindowsPackage.WORKFLOW_PATH).contains("actions/setup-python@v5"));
            assertTrue(entries.get(WindowsPackage.WORKFLOW_PATH).contains("--name demo-app \"main.py\""));
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void refusesReservedNamesAndUnbuildableProjects() throws Exception {
        File root = Files.createTempDirectory("polyforge-package-").toFile();
        File www = new File(root, "www");
        assertTrue(www.mkdirs());
        Files.write(new File(www, "main.py").toPath(), "print(1)".getBytes(StandardCharsets.UTF_8));
        File archive = new File(root, "package.zip");
        try {
            try {
                WindowsPackage.write(www, Arrays.asList("main.py", WindowsPackage.MANIFEST_NAME),
                        "Demo", "python", "main.py", archive);
                fail("expected a reserved-name failure");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().contains("reserved file name"));
            }
            try {
                WindowsPackage.write(www, Collections.singletonList("main.py"), "Demo", "text", "", archive);
                fail("expected an unbuildable-project failure");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().contains("buildable startup file"));
            }
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void keepsProjectFilesThatAlreadyUseTheReadmeOrWorkflowNames() throws Exception {
        File root = Files.createTempDirectory("polyforge-package-").toFile();
        File www = new File(root, "www");
        File workflows = new File(www, ".github/workflows");
        assertTrue(workflows.mkdirs());
        Files.write(new File(www, "index.html").toPath(), "<h1>Hi</h1>".getBytes(StandardCharsets.UTF_8));
        Files.write(new File(www, WindowsPackage.README_NAME).toPath(), "mine".getBytes(StandardCharsets.UTF_8));
        Files.write(new File(workflows, "polyforge-windows-exe.yml").toPath(), "name: mine".getBytes(StandardCharsets.UTF_8));
        File archive = new File(root, "package.zip");
        try {
            WindowsPackage.write(www, Arrays.asList("index.html", WindowsPackage.README_NAME,
                    WindowsPackage.WORKFLOW_PATH), "Site", "web", "index.html", archive);
            assertEquals("mine", readEntry(archive, WindowsPackage.README_NAME));
            assertEquals("name: mine", readEntry(archive, WindowsPackage.WORKFLOW_PATH));
            assertTrue(readEntry(archive, WindowsPackage.MANIFEST_NAME).contains("\"entry\": \"index.html\""));
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void omitsTheWorkflowForUnsafeStartupPaths() throws Exception {
        File root = Files.createTempDirectory("polyforge-package-").toFile();
        File www = new File(root, "www");
        assertTrue(www.mkdirs());
        Files.write(new File(www, "main$app.py").toPath(), "print(1)".getBytes(StandardCharsets.UTF_8));
        File archive = new File(root, "package.zip");
        try {
            assertTrue(WindowsPackage.isWorkflowSafe("my app.py"));
            assertTrue(WindowsPackage.isWorkflowSafe("src/main-file.py"));
            assertFalse(WindowsPackage.isWorkflowSafe("../x.py"));
            assertFalse(WindowsPackage.isWorkflowSafe("a\"b.py"));
            assertFalse(WindowsPackage.isWorkflowSafe("main$app.py"));
            assertFalse(WindowsPackage.isWorkflowSafe("ü.py"));
            assertFalse(WindowsPackage.isWorkflowSafe("-rf.py"));
            WindowsPackage.write(www, Collections.singletonList("main$app.py"), "Demo", "python", "main$app.py", archive);
            assertNull(readEntry(archive, WindowsPackage.WORKFLOW_PATH));
            assertTrue(readEntry(archive, WindowsPackage.README_NAME).contains("No workflow was generated"));
            assertTrue(readEntry(archive, WindowsPackage.MANIFEST_NAME).contains("\"entry\": \"main$app.py\""));
        } finally {
            deleteRecursively(root);
        }
    }

    @Test
    public void generatesToolchainSpecificWorkflows() {
        assertTrue(WindowsPackage.workflow("c", "main.c", "demo", Collections.singletonList("main.c"))
                .contains("cl /O2 /Fe:demo.exe \"main.c\""));
        assertTrue(WindowsPackage.workflow("cpp", "main.cpp", "demo", Collections.singletonList("main.cpp"))
                .contains("cl /O2 /EHsc /Fe:demo.exe \"main.cpp\""));
        assertTrue(WindowsPackage.workflow("cpp", "main.cpp", "demo", Arrays.asList("main.cpp", "CMakeLists.txt"))
                .contains("cmake --build build --config Release"));
        assertTrue(WindowsPackage.workflow("go", "cmd/app/main.go", "demo", Arrays.asList("cmd/app/main.go", "go.mod"))
                .contains("go build -trimpath -o demo.exe \"./cmd/app\""));
        assertTrue(WindowsPackage.workflow("go", "main.go", "demo", Collections.singletonList("main.go"))
                .contains("go build -trimpath -o demo.exe \"main.go\""));
        assertTrue(WindowsPackage.workflow("rust", "src/main.rs", "demo", Arrays.asList("src/main.rs", "Cargo.toml"))
                .contains("cargo build --release"));
        assertTrue(WindowsPackage.workflow("rust", "main.rs", "demo", Collections.singletonList("main.rs"))
                .contains("rustc -O -o demo.exe \"main.rs\""));
        assertTrue(WindowsPackage.workflow("csharp", "Program.cs", "demo", Arrays.asList("Program.cs", "app.csproj"))
                .contains("dotnet publish \"app.csproj\""));
        String generated = WindowsPackage.workflow("csharp", "Program.cs", "demo", Collections.singletonList("Program.cs"));
        assertTrue(generated.contains("PolyForge.Generated.csproj"));
        assertTrue(generated.contains("Set-Content -Encoding UTF8 PolyForge.Generated.csproj"));
        String web = WindowsPackage.workflow("web", "index.html", "demo", Arrays.asList("index.html", "app.js"));
        assertTrue(web.contains("npx electron-builder --win nsis --x64"));
        assertTrue(web.contains("wrapper/main.cjs"));
        assertTrue(web.contains("path.join(__dirname, ''site'', \"index.html\")"));
        assertNull(WindowsPackage.workflow("text", "notes.txt", "demo", Collections.singletonList("notes.txt")));
    }

    @Test
    public void escapesJsonAndDerivesSlugs() {
        assertEquals("\"a\\\"b\\\\c\\u0001\"", WindowsPackage.json("a\"b\\c\u0001"));
        assertEquals("hello-my-app", WindowsPackage.slug("  Hello My App!  "));
        assertEquals("my-app", WindowsPackage.slug("你好"));
        assertEquals("cafe", WindowsPackage.slug("Café"));
        String manifest = WindowsPackage.manifest("My \"App\"", "python", "main.py",
                Collections.singletonList("main.py"), "2026-12-13T15:00:00Z");
        assertTrue(manifest.contains("\"name\": \"My \\\"App\\\"\""));
        assertTrue(manifest.contains("\"createdAt\": \"2026-12-13T15:00:00Z\""));
    }

    private static void deleteRecursively(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        file.delete();
    }
}
