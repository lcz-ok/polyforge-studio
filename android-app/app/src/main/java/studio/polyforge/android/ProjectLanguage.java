package studio.polyforge.android;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * Language and startup-file rules shared by the project importer, the trial runner,
 * and the Windows build-package exporter. Kept free of Android APIs so it can be unit tested.
 */
final class ProjectLanguage {
    static final String TEXT = "text";

    private static final List<String> BUILDABLE = Arrays.asList(
            "python", "cpp", "c", "go", "rust", "csharp", "web");

    private ProjectLanguage() {
    }

    static String languageForFile(String path) {
        String extension = extensionOf(path);
        if (extension.equals(".py") || extension.equals(".pyw")) return "python";
        if (extension.equals(".c")) return "c";
        if (extension.equals(".cc") || extension.equals(".cpp") || extension.equals(".cxx")
                || extension.equals(".c++")) return "cpp";
        if (extension.equals(".html") || extension.equals(".htm")) return "web";
        if (extension.equals(".go")) return "go";
        if (extension.equals(".rs")) return "rust";
        if (extension.equals(".cs")) return "csharp";
        if (extension.equals(".java")) return "java";
        if (extension.equals(".kt") || extension.equals(".kts")) return "kotlin";
        if (extension.equals(".rb")) return "ruby";
        if (extension.equals(".php")) return "php";
        if (extension.equals(".swift")) return "swift";
        if (extension.equals(".sh") || extension.equals(".bash")) return "shell";
        if (extension.equals(".sql")) return "sql";
        if (extension.equals(".md")) return "markdown";
        if (extension.equals(".yaml") || extension.equals(".yml")) return "yaml";
        if (extension.equals(".js") || extension.equals(".mjs") || extension.equals(".cjs")
                || extension.equals(".css") || extension.equals(".json") || extension.equals(".ts")
                || extension.equals(".tsx") || extension.equals(".jsx") || extension.equals(".svg")) {
            return "web";
        }
        return TEXT;
    }

    static boolean isBuildable(String language) {
        return BUILDABLE.contains(language);
    }

    static boolean isEntryCandidate(String path, String language) {
        String extension = extensionOf(path);
        if (language.equals("python")) return extension.equals(".py") || extension.equals(".pyw");
        if (language.equals("c")) return extension.equals(".c");
        if (language.equals("cpp")) return extension.equals(".cc") || extension.equals(".cpp")
                || extension.equals(".cxx") || extension.equals(".c++");
        if (language.equals("web")) return extension.equals(".html") || extension.equals(".htm");
        if (language.equals("go")) return extension.equals(".go");
        if (language.equals("rust")) return extension.equals(".rs");
        if (language.equals("csharp")) return extension.equals(".cs");
        return false;
    }

    static String suggestEntry(List<String> files, String language) {
        List<String> candidates = new ArrayList<>();
        for (String file : files) {
            if (isEntryCandidate(file, language)) candidates.add(file);
        }
        for (String preferred : preferredNames(language)) {
            for (String candidate : candidates) {
                if (candidate.equalsIgnoreCase(preferred)) return candidate;
            }
        }
        candidates.sort((left, right) -> {
            int depth = Integer.compare(left.split("/").length, right.split("/").length);
            return depth != 0 ? depth : left.compareTo(right);
        });
        return candidates.isEmpty() ? "" : candidates.get(0);
    }

    private static List<String> preferredNames(String language) {
        if (language.equals("web")) {
            return Arrays.asList("index.html", "index.htm", "src/index.html", "public/index.html", "dist/index.html");
        }
        if (language.equals("python")) {
            return Arrays.asList("main.py", "app.py", "__main__.py", "src/main.py", "src/app.py");
        }
        if (language.equals("go")) return Arrays.asList("main.go", "cmd/main.go", "src/main.go");
        if (language.equals("rust")) return Arrays.asList("src/main.rs", "main.rs");
        if (language.equals("csharp")) return Arrays.asList("Program.cs", "program.cs", "src/Program.cs");
        if (language.equals("c")) return Arrays.asList("main.c", "src/main.c");
        return Arrays.asList("main.cpp", "main.cc", "src/main.cpp", "src/main.cc");
    }

    /** Detects the buildable language of a project, or {@link #TEXT} when nothing can be built. */
    static String detectLanguage(List<String> files) {
        boolean cmake = files.contains("CMakeLists.txt");
        if (cmake) {
            if (!suggestEntry(files, "cpp").isEmpty()) return "cpp";
            if (!suggestEntry(files, "c").isEmpty()) return "c";
        }
        for (String language : BUILDABLE) {
            if (!suggestEntry(files, language).isEmpty()) return language;
        }
        return TEXT;
    }

    /** Every file that can be the startup file of a buildable Windows project. */
    static List<String> buildEntries(List<String> files) {
        List<String> entries = new ArrayList<>();
        for (String file : files) {
            String language = languageForFile(file);
            if (isBuildable(language) && isEntryCandidate(file, language)) entries.add(file);
        }
        return entries;
    }

    static boolean isHtml(String path) {
        String extension = extensionOf(path);
        return extension.equals(".html") || extension.equals(".htm");
    }

    static boolean isScript(String path) {
        String extension = extensionOf(path);
        return extension.equals(".js") || extension.equals(".mjs");
    }

    /** Static Web pages and plain JavaScript files can run in the on-device sandbox. */
    static boolean isRunnableOnDevice(String path) {
        return path != null && (isHtml(path) || isScript(path));
    }

    static String preferredScript(List<String> files) {
        for (String preferred : Arrays.asList("main.js", "app.js", "index.js", "main.mjs", "app.mjs", "index.mjs")) {
            for (String file : files) {
                if (file.equalsIgnoreCase(preferred) || file.equalsIgnoreCase("src/" + preferred)) return file;
            }
        }
        for (String file : files) {
            if (isScript(file) && !file.contains("/")) return file;
        }
        for (String file : files) {
            if (isScript(file)) return file;
        }
        return "";
    }

    private static String extensionOf(String path) {
        if (path == null) return "";
        int slash = path.lastIndexOf('/');
        String name = slash >= 0 ? path.substring(slash + 1) : path;
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot).toLowerCase(Locale.ROOT);
    }
}
