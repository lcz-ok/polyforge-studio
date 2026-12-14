package studio.polyforge.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class ProjectLanguageTest {
    @Test
    public void detectsLanguagesByExtension() {
        assertEquals("python", ProjectLanguage.languageForFile("main.py"));
        assertEquals("python", ProjectLanguage.languageForFile("tool.PYW"));
        assertEquals("c", ProjectLanguage.languageForFile("program.c"));
        assertEquals("cpp", ProjectLanguage.languageForFile("main.CPP"));
        assertEquals("web", ProjectLanguage.languageForFile("index.html"));
        assertEquals("go", ProjectLanguage.languageForFile("main.go"));
        assertEquals("rust", ProjectLanguage.languageForFile("src/main.rs"));
        assertEquals("csharp", ProjectLanguage.languageForFile("Program.cs"));
        assertEquals("web", ProjectLanguage.languageForFile("app.js"));
        assertEquals("java", ProjectLanguage.languageForFile("Main.java"));
        assertEquals("text", ProjectLanguage.languageForFile("notes.txt"));
        assertEquals("text", ProjectLanguage.languageForFile("Makefile"));
    }

    @Test
    public void onlyBuildableLanguagesHaveStartupCandidates() {
        assertTrue(ProjectLanguage.isBuildable("python"));
        assertTrue(ProjectLanguage.isBuildable("web"));
        assertFalse(ProjectLanguage.isBuildable("java"));
        assertFalse(ProjectLanguage.isBuildable(ProjectLanguage.TEXT));
        assertTrue(ProjectLanguage.isEntryCandidate("main.py", "python"));
        assertFalse(ProjectLanguage.isEntryCandidate("styles.css", "web"));
        assertTrue(ProjectLanguage.isEntryCandidate("index.htm", "web"));
        assertFalse(ProjectLanguage.isEntryCandidate("main.py", "go"));
    }

    @Test
    public void suggestsConventionalStartupFiles() {
        assertEquals("main.py", ProjectLanguage.suggestEntry(
                Arrays.asList("src/app.py", "main.py", "README.txt"), "python"));
        assertEquals("src/main.rs", ProjectLanguage.suggestEntry(
                Arrays.asList("other.rs", "src/main.rs"), "rust"));
        assertEquals("Program.cs", ProjectLanguage.suggestEntry(
                Arrays.asList("Other.cs", "Program.cs"), "csharp"));
        assertEquals("index.html", ProjectLanguage.suggestEntry(
                Arrays.asList("page.htm", "index.html"), "web"));
        assertEquals("", ProjectLanguage.suggestEntry(Collections.singletonList("notes.txt"), "python"));
    }

    @Test
    public void detectsProjectLanguagesLikeTheDesktopApp() {
        assertEquals("python", ProjectLanguage.detectLanguage(Arrays.asList("main.py", "index.html")));
        assertEquals("web", ProjectLanguage.detectLanguage(Arrays.asList("app.js", "index.html")));
        assertEquals("c", ProjectLanguage.detectLanguage(Arrays.asList("CMakeLists.txt", "main.c")));
        assertEquals("cpp", ProjectLanguage.detectLanguage(Arrays.asList("CMakeLists.txt", "main.cpp")));
        assertEquals("go", ProjectLanguage.detectLanguage(Collections.singletonList("cmd/app/main.go")));
        assertEquals(ProjectLanguage.TEXT, ProjectLanguage.detectLanguage(Arrays.asList("notes.txt", "Main.java")));
    }

    @Test
    public void listsBuildableStartupFilesAndRunnableScripts() {
        List<String> files = Arrays.asList("main.py", "helper.py", "index.html", "app.js", "notes.txt", "Main.java");
        assertEquals(Arrays.asList("main.py", "helper.py", "index.html"),
                ProjectLanguage.buildEntries(files));
        assertTrue(ProjectLanguage.isRunnableOnDevice("index.html"));
        assertTrue(ProjectLanguage.isRunnableOnDevice("src/app.mjs"));
        assertFalse(ProjectLanguage.isRunnableOnDevice("main.py"));
        assertFalse(ProjectLanguage.isRunnableOnDevice(null));
        assertEquals("app.js", ProjectLanguage.preferredScript(files));
        assertEquals("src/main.js", ProjectLanguage.preferredScript(
                Arrays.asList("src/util.js", "src/main.js")));
        assertEquals("", ProjectLanguage.preferredScript(Collections.singletonList("main.py")));
    }
}
