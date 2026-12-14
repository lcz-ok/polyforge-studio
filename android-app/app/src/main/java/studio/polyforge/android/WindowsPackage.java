package studio.polyforge.android;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.Normalizer;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Builds the "Windows build package" that the phone exports for a desktop or cloud build.
 * A phone cannot run Windows compilers, so the package carries the sources, a manifest,
 * import instructions, and an optional GitHub Actions workflow template.
 * Free of Android APIs so it can be unit tested.
 */
final class WindowsPackage {
    static final String MANIFEST_NAME = "polyforge-package.json";
    static final String README_NAME = "README-POLYFORGE.md";
    static final String WORKFLOW_PATH = ".github/workflows/polyforge-windows-exe.yml";
    static final String GENERATOR = "PolyForge Android 3.0";
    static final long MAX_TOTAL_BYTES = 50L * 1024L * 1024L;
    private static final long ZIP_TIME = 315532800000L;

    private WindowsPackage() {
    }

    static String slug(String value) {
        String normalized = Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFKD)
                .replaceAll("[\\u0300-\\u036f]", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (normalized.length() > 48) normalized = normalized.substring(0, 48).replaceAll("-+$", "");
        return normalized.isEmpty() ? "my-app" : normalized;
    }

    /** Only conservative startup paths are embedded in the generated workflow. */
    static boolean isWorkflowSafe(String entry) {
        return entry != null && !entry.isEmpty() && entry.matches("[A-Za-z0-9._/ -]+")
                && !entry.startsWith("-") && !entry.contains("//") && !entry.contains("..");
    }

    static String json(String value) {
        StringBuilder out = new StringBuilder("\"");
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            if (character == '"' || character == '\\') out.append('\\').append(character);
            else if (character < 0x20) out.append(String.format(Locale.ROOT, "\\u%04x", (int) character));
            else out.append(character);
        }
        return out.append('"').toString();
    }

    private static String powerShellQuoted(String value) {
        return "'" + value.replace("'", "''") + "'";
    }

    static String manifest(String appName, String language, String entry, List<String> files, String createdAt) {
        StringBuilder out = new StringBuilder();
        out.append("{\n");
        out.append("  \"format\": \"polyforge-package\",\n");
        out.append("  \"version\": 1,\n");
        out.append("  \"name\": ").append(json(appName)).append(",\n");
        out.append("  \"language\": ").append(json(language)).append(",\n");
        out.append("  \"entry\": ").append(json(entry)).append(",\n");
        out.append("  \"files\": [");
        for (int index = 0; index < files.size(); index++) {
            out.append(index == 0 ? "\n    " : ",\n    ").append(json(files.get(index)));
        }
        out.append(files.isEmpty() ? "],\n" : "\n  ],\n");
        out.append("  \"createdAt\": ").append(json(createdAt)).append(",\n");
        out.append("  \"generator\": ").append(json(GENERATOR)).append("\n");
        out.append("}\n");
        return out.toString();
    }

    static String readme(String appName, String language, String entry, int fileCount, boolean workflow) {
        StringBuilder out = new StringBuilder();
        out.append("# ").append(appName).append(" — PolyForge Windows build package\n\n");
        out.append("This package was exported from PolyForge Android 3.0. A phone cannot run Windows compilers,\n");
        out.append("so the EXE is built either by PolyForge 1.0 on a Windows PC or by the included GitHub Actions workflow.\n\n");
        out.append("## Option A — PolyForge 1.0 on Windows\n\n");
        out.append("1. Copy this .zip to a Windows PC and install PolyForge 1.0.\n");
        out.append("2. In the source panel choose **Import build package** and select this .zip.\n");
        out.append("3. Choose the Windows EXE target and press **Start build**.\n\n");
        out.append("## Option B — GitHub Actions (no Windows PC needed)\n\n");
        if (workflow) {
            out.append("1. Create a GitHub repository and upload the extracted files, including `.github/workflows`.\n");
            out.append("2. Push to `main` or `master`, or start the workflow manually.\n");
            out.append("3. Download the EXE from the workflow run's Artifacts.\n\n");
            out.append("The workflow is a convenience template. PolyForge has not executed it on a GitHub runner for you;\n");
            out.append("check the run log if a toolchain version has changed.\n\n");
        } else {
            out.append("No workflow was generated for this startup path, so use Option A.\n\n");
        }
        out.append("## Package contents\n\n");
        out.append("- `").append(MANIFEST_NAME).append("` — manifest (language: ").append(language)
                .append(", startup file: `").append(entry).append("`)\n");
        out.append("- `").append(README_NAME).append("` — this file\n");
        if (workflow) out.append("- `").append(WORKFLOW_PATH).append("` — optional cloud build template\n");
        out.append("- ").append(fileCount).append(" project files\n\n");
        out.append("---\n\n");
        out.append("# ").append(appName).append(" — PolyForge Windows 构建包\n\n");
        out.append("此构建包由 PolyForge Android 3.0 导出。手机无法运行 Windows 编译器，因此 EXE 需要在 Windows 电脑上由\n");
        out.append("PolyForge 1.0 构建，或由附带的 GitHub Actions 工作流在云端构建。\n\n");
        out.append("## 方式 A — 在 Windows 上使用 PolyForge 1.0\n\n");
        out.append("1. 把这个 .zip 复制到 Windows 电脑，并安装 PolyForge 1.0。\n");
        out.append("2. 在左侧“项目源码”面板选择 **导入构建包**，选中这个 .zip。\n");
        out.append("3. 选择 Windows EXE 目标，点击 **开始构建**。\n\n");
        out.append("## 方式 B — GitHub Actions（无需 Windows 电脑）\n\n");
        if (workflow) {
            out.append("1. 创建 GitHub 仓库并上传解压后的全部文件（包括 `.github/workflows`）。\n");
            out.append("2. 推送到 `main` 或 `master`，或手动启动工作流。\n");
            out.append("3. 在工作流运行页面的 Artifacts 中下载 EXE。\n\n");
            out.append("该工作流是便利模板，PolyForge 没有替你在 GitHub 运行器上执行过；如果工具链版本变化，请查看运行日志。\n\n");
        } else {
            out.append("当前启动路径未生成工作流，请使用方式 A。\n\n");
        }
        out.append("## 包内容\n\n");
        out.append("- `").append(MANIFEST_NAME).append("` — 清单（语言：").append(language)
                .append("，启动文件：`").append(entry).append("`）\n");
        out.append("- `").append(README_NAME).append("` — 本文件\n");
        if (workflow) out.append("- `").append(WORKFLOW_PATH).append("` — 可选的云端构建模板\n");
        out.append("- ").append(fileCount).append(" 个项目文件\n");
        return out.toString();
    }

    private static String uploadStep(String slug, String path) {
        return "      - uses: actions/upload-artifact@v4\n"
                + "        with:\n"
                + "          name: " + slug + "-windows-exe\n"
                + "          path: " + path + "\n"
                + "          if-no-files-found: error\n";
    }

    /**
     * Generates a GitHub Actions workflow that builds the startup file on windows-latest.
     * Returns {@code null} when the startup path cannot be embedded safely.
     */
    static String workflow(String language, String entry, String slug, List<String> files) {
        if (!isWorkflowSafe(entry)) return null;
        boolean hasCMake = files.contains("CMakeLists.txt");
        boolean hasGoMod = files.contains("go.mod");
        boolean hasCargo = files.contains("Cargo.toml");
        String csproj = "";
        for (String file : files) {
            if (file.toLowerCase(Locale.ROOT).endsWith(".csproj")
                    && (csproj.isEmpty() || file.split("/").length < csproj.split("/").length)) {
                csproj = file;
            }
        }
        StringBuilder out = new StringBuilder();
        out.append("name: Build Windows EXE\n");
        out.append("on:\n");
        out.append("  workflow_dispatch:\n");
        out.append("  push:\n");
        out.append("    branches: [main, master]\n");
        out.append("permissions:\n");
        out.append("  contents: read\n");
        out.append("jobs:\n");
        out.append("  build:\n");
        out.append("    runs-on: windows-latest\n");
        out.append("    steps:\n");
        out.append("      - uses: actions/checkout@v4\n");

        if (language.equals("python")) {
            out.append("      - uses: actions/setup-python@v5\n");
            out.append("        with:\n");
            out.append("          python-version: '3.12'\n");
            out.append("      - name: Install PyInstaller\n");
            out.append("        run: python -m pip install --upgrade pip pyinstaller\n");
            out.append("      - name: Build\n");
            out.append("        run: |\n");
            out.append("          python -m PyInstaller --noconfirm --clean --onefile --name ")
                    .append(slug).append(" \"").append(entry).append("\"\n");
            out.append(uploadStep(slug, "dist/" + slug + ".exe"));
        } else if (language.equals("c") || language.equals("cpp")) {
            if (hasCMake) {
                out.append("      - name: Configure\n");
                out.append("        run: |\n");
                out.append("          cmake -S . -B build -DCMAKE_BUILD_TYPE=Release\n");
                out.append("      - name: Build\n");
                out.append("        run: |\n");
                out.append("          cmake --build build --config Release\n");
                out.append(uploadStep(slug, "build/Release/*.exe"));
            } else {
                out.append("      - name: Build\n");
                out.append("        run: |\n");
                out.append("          $vs = & \"${env:ProgramFiles(x86)}\\Microsoft Visual Studio\\Installer\\vswhere.exe\""
                        + " -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64"
                        + " -property installationPath\n");
                out.append("          Set-Content -Encoding ASCII build.bat '@echo off'\n");
                out.append("          Add-Content -Encoding ASCII build.bat \"call `\"$vs\\VC\\Auxiliary\\Build\\vcvars64.bat`\"\"\n");
                out.append("          Add-Content -Encoding ASCII build.bat ")
                        .append(powerShellQuoted("cl /O2" + (language.equals("cpp") ? " /EHsc" : "")
                                + " /Fe:" + slug + ".exe \"" + entry + "\"")).append('\n');
                out.append("          Add-Content -Encoding ASCII build.bat 'exit /b %errorlevel%'\n");
                out.append("          cmd /c build.bat\n");
                out.append(uploadStep(slug, slug + ".exe"));
            }
        } else if (language.equals("go")) {
            String target = entry;
            if (hasGoMod) {
                int slash = entry.lastIndexOf('/');
                target = slash < 0 ? "." : "./" + entry.substring(0, slash);
            }
            out.append("      - uses: actions/setup-go@v5\n");
            out.append("        with:\n");
            out.append("          go-version: stable\n");
            out.append("      - name: Build\n");
            out.append("        run: |\n");
            out.append("          go build -trimpath -o ").append(slug).append(".exe \"").append(target).append("\"\n");
            out.append(uploadStep(slug, slug + ".exe"));
        } else if (language.equals("rust")) {
            out.append("      - name: Build\n");
            out.append("        run: |\n");
            if (hasCargo) {
                out.append("          cargo build --release\n");
                out.append(uploadStep(slug, "target/release/*.exe"));
            } else {
                out.append("          rustc -O -o ").append(slug).append(".exe \"").append(entry).append("\"\n");
                out.append(uploadStep(slug, slug + ".exe"));
            }
        } else if (language.equals("csharp")) {
            out.append("      - uses: actions/setup-dotnet@v4\n");
            out.append("        with:\n");
            out.append("          dotnet-version: '8.0.x'\n");
            String project = csproj;
            if (project.isEmpty()) {
                out.append("      - name: Create project file\n");
                out.append("        run: |\n");
                out.append("          ").append(powerShellQuoted("<Project Sdk=\"Microsoft.NET.Sdk\"><PropertyGroup>"
                        + "<OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework>"
                        + "<ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable>"
                        + "</PropertyGroup></Project>"))
                        .append(" | Set-Content -Encoding UTF8 PolyForge.Generated.csproj\n");
                project = "PolyForge.Generated.csproj";
            }
            out.append("      - name: Build\n");
            out.append("        run: |\n");
            out.append("          dotnet publish \"").append(project).append("\" -c Release -r win-x64")
                    .append(" --self-contained true -p:PublishSingleFile=true -p:AssemblyName=").append(slug)
                    .append(" --output out\n");
            out.append(uploadStep(slug, "out/" + slug + ".exe"));
        } else if (language.equals("web")) {
            String mainScript = "const { app, BrowserWindow } = require('electron'); "
                    + "const path = require('node:path'); "
                    + "app.whenReady().then(() => { "
                    + "const win = new BrowserWindow({ width: 1200, height: 800, autoHideMenuBar: true, "
                    + "webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } }); "
                    + "win.loadFile(path.join(__dirname, 'site', " + json(entry) + ")); "
                    + "}); "
                    + "app.on('window-all-closed', () => app.quit());";
            String appIdSuffix = slug.replace("-", "");
            if (appIdSuffix.isEmpty() || Character.isDigit(appIdSuffix.charAt(0))) appIdSuffix = "app" + appIdSuffix;
            String packageJson = "{\"name\":\"" + slug + "\",\"productName\":\"" + slug
                    + "\",\"version\":\"1.0.0\",\"private\":true,\"main\":\"main.cjs\""
                    + ",\"devDependencies\":{\"electron\":\"^45.7.0\",\"electron-builder\":\"^26.18.0\"}"
                    + ",\"build\":{\"appId\":\"studio.polyforge." + appIdSuffix + "\",\"productName\":\"" + slug
                    + "\",\"files\":[\"main.cjs\",\"site/**/*\"],\"win\":{\"target\":[\"nsis\"]}"
                    + ",\"nsis\":{\"oneClick\":false,\"allowToChangeInstallationDirectory\":true}}}";
            out.append("      - uses: actions/setup-node@v4\n");
            out.append("        with:\n");
            out.append("          node-version: '22'\n");
            out.append("      - name: Create Electron wrapper\n");
            out.append("        run: |\n");
            out.append("          New-Item -ItemType Directory -Force -Path wrapper/site | Out-Null\n");
            out.append("          Get-ChildItem -Force | Where-Object { $_.Name -notin @('wrapper', '.github', '.git') } "
                    + "| ForEach-Object { Copy-Item $_.FullName -Destination wrapper/site -Recurse -Force }\n");
            out.append("          ").append(powerShellQuoted(mainScript)).append(" | Set-Content -Encoding UTF8 wrapper/main.cjs\n");
            out.append("          ").append(powerShellQuoted(packageJson)).append(" | Set-Content -Encoding UTF8 wrapper/package.json\n");
            out.append("      - name: Install dependencies\n");
            out.append("        working-directory: wrapper\n");
            out.append("        run: npm install --no-audit --no-fund\n");
            out.append("      - name: Package Windows installer\n");
            out.append("        working-directory: wrapper\n");
            out.append("        run: npx electron-builder --win nsis --x64\n");
            out.append(uploadStep(slug, "wrapper/dist/*.exe"));
        } else {
            return null;
        }
        return out.toString();
    }

    private static void putText(ZipOutputStream zip, String name, String text) throws IOException {
        ZipEntry entry = new ZipEntry(name);
        entry.setTime(ZIP_TIME);
        zip.putNextEntry(entry);
        zip.write(text.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    static void write(File wwwDir, List<String> files, String appName, String language, String entry, File output)
            throws IOException {
        if (files.contains(MANIFEST_NAME)) {
            throw new IOException("The project already contains the reserved file name " + MANIFEST_NAME
                    + " / 项目已包含保留文件名 " + MANIFEST_NAME);
        }
        if (language == null || !ProjectLanguage.isBuildable(language) || entry == null || entry.isEmpty()) {
            throw new IOException("Choose a buildable startup file / 请选择可构建的启动文件");
        }
        String slug = slug(appName);
        String createdAt = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString();
        String workflow = workflow(language, entry, slug, files);
        File parent = output.getParentFile();
        if (parent != null && !parent.isDirectory() && !parent.mkdirs()) {
            throw new IOException("Unable to create the package folder / 无法创建构建包目录");
        }
        try (OutputStream stream = new FileOutputStream(output);
             ZipOutputStream zip = new ZipOutputStream(stream, StandardCharsets.UTF_8)) {
            zip.setLevel(Deflater.DEFAULT_COMPRESSION);
            putText(zip, MANIFEST_NAME, manifest(appName, language, entry, files, createdAt));
            if (!files.contains(README_NAME)) {
                putText(zip, README_NAME, readme(appName, language, entry, files.size(), workflow != null));
            }
            if (workflow != null && !files.contains(WORKFLOW_PATH)) {
                putText(zip, WORKFLOW_PATH, workflow);
            }
            long total = 0;
            for (String relative : new ArrayList<>(files)) {
                File source = new File(wwwDir, relative);
                if (!source.isFile()) continue;
                total += source.length();
                if (total > MAX_TOTAL_BYTES) {
                    throw new IOException("Project size limit exceeded (50 MiB) / 项目超过 50 MiB 上限");
                }
                ZipEntry item = new ZipEntry(relative);
                item.setTime(ZIP_TIME);
                zip.putNextEntry(item);
                Files.copy(source.toPath(), zip);
                zip.closeEntry();
            }
        }
    }
}
