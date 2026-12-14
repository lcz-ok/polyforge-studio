package studio.polyforge.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.TextView;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int REQUEST_HTML = 41;
    private static final int REQUEST_TREE = 42;
    private static final int REQUEST_FILE = 43;
    private static final int REQUEST_PE = 44;
    private static final int REQUEST_STORAGE = 53;
    private static final int IMPORT_HTML = 1;
    private static final int IMPORT_TREE = 2;
    private static final int IMPORT_FILE = 3;
    private static final String APK_MIME = "application/vnd.android.package-archive";

    private SharedPreferences preferences;
    private ExecutorService executor;
    private ProjectStore projectStore;
    private ApkBuilder apkBuilder;
    private AiAssistant aiAssistant;
    private boolean chinese;
    private boolean cool;
    private boolean busy;

    private Spinner entrySpinner;
    private EditText appNameInput;
    private TextView projectStatus;
    private TextView packagePreview;
    private TextView statusText;
    private Button createProjectButton;
    private Button importHtmlButton;
    private Button importFolderButton;
    private Button newFileButton;
    private Button aiSettingsButton;
    private Button buildButton;
    private Button shareButton;
    private Button installButton;
    private LinearLayout fileListView;
    private ProgressBar progressBar;
    private ApkBuilder.Result lastBuild;
    private ApkExporter.Result lastPackage;
    private Runnable pendingStorageAction;
    private List<String> currentEntries = new ArrayList<>();
    private List<String> currentFiles = new ArrayList<>();
    private List<String> currentBuildEntries = new ArrayList<>();

    private Button importFileButton;
    private Button previewButton;
    private Spinner buildEntrySpinner;
    private Button exportPackageButton;
    private Button sharePackageButton;
    private Button analyzePeButton;
    private TextView peResult;

    private AlertDialog editorDialog;
    private Button editorAiButton;
    private boolean editorIsNew;
    private boolean editorIsProtected;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        preferences = getSharedPreferences("polyforge", MODE_PRIVATE);
        executor = Executors.newSingleThreadExecutor();
        projectStore = new ProjectStore(this);
        apkBuilder = new ApkBuilder(this, projectStore);
        aiAssistant = new AiAssistant(this);
        chinese = preferences.getBoolean("configured", false)
                ? preferences.getString("language", "zh").equals("zh")
                : Locale.getDefault().getLanguage().equals("zh");
        cool = preferences.getString("theme", "cool").equals("cool");
        if (preferences.getBoolean("configured", false)) {
            showMain();
        } else {
            showSetup();
        }
    }

    private String t(String zh, String en) {
        return chinese ? zh : en;
    }

    private void showSetup() {
        applyWindowColors();
        LinearLayout content = scrollContent();
        TextView eyebrow = text("POLYFORGE 1.0  ·  ANDROID", 13, accent2(), true);
        content.addView(eyebrow, margins(0, 36, 0, 8));

        TextView title = text("PolyForge 1.0", 38, primaryText(), true);
        content.addView(title);
        TextView subtitle = text(t("编写代码、AI 帮写，在手机上试运行项目，导出 APK 与 Windows 构建包，并只读分析 PE 文件",
                "Write code, use AI assistance, trial-run projects on the phone, export APKs and Windows build packages, and analyze PE files read-only"),
                18, secondaryText(), false);
        subtitle.setPadding(0, dp(10), 0, dp(28));
        content.addView(subtitle);

        LinearLayout card = card(content);
        card.addView(text(t("首次启动设置", "First-launch setup"), 22, primaryText(), true));
        card.addView(spaced(text(t("界面语言", "Interface language"), 15, secondaryText(), false)));
        Spinner language = new Spinner(this);
        language.setPadding(dp(12), 0, dp(12), 0);
        language.setBackground(roundRect(cardColor(), dividerColor(), 12));
        language.setAdapter(adapter(Arrays.asList("中文", "English")));
        language.setSelection(chinese ? 0 : 1);
        card.addView(language, matchWrap());
        language.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                boolean selected = position == 0;
                if (selected != chinese) {
                    chinese = selected;
                    showSetup();
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        TextView themeLabel = spaced(text(t("视觉主题", "Visual theme"), 15, secondaryText(), false));
        card.addView(themeLabel);
        Spinner theme = new Spinner(this);
        theme.setPadding(dp(12), 0, dp(12), 0);
        theme.setBackground(roundRect(cardColor(), dividerColor(), 12));
        theme.setAdapter(adapter(Arrays.asList(
                t("炫酷 · 霓虹深色", "Cool · Neon dark"),
                t("简洁 · 清爽浅色", "Simple · Clean light"))));
        theme.setSelection(cool ? 0 : 1);
        card.addView(theme, matchWrap());
        theme.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                boolean selected = position == 0;
                if (selected != cool) {
                    cool = selected;
                    showSetup();
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        Button start = button(t("开始使用", "Get started"), true);
        card.addView(start, margins(0, 24, 0, 0));
        start.setOnClickListener(view -> {
            preferences.edit()
                    .putBoolean("configured", true)
                    .putString("language", chinese ? "zh" : "en")
                    .putString("theme", cool ? "cool" : "simple")
                    .apply();
            showMain();
        });

        TextView privacy = text(t("项目编辑、APK 打包和 Release 签名在设备本地进行。AI 仅在你主动请求时通过 HTTPS 发送当前文件。",
                "Project editing, APK packaging and Release signing happen on this device. AI sends only the current file over HTTPS when you explicitly request it."),
                14, secondaryText(), false);
        privacy.setLineSpacing(0, 1.3f);
        content.addView(privacy, margins(4, 24, 4, 24));
    }

    private void showMain() {
        applyWindowColors();
        editorDialog = null;
        editorAiButton = null;
        LinearLayout content = scrollContent();
        View accentBar = new View(this);
        accentBar.setBackground(gradient());
        content.addView(accentBar, new LinearLayout.LayoutParams(dp(64), dp(5)));
        TextView title = text("PolyForge 1.0", 34, primaryText(), true);
        content.addView(title, margins(0, 14, 0, 0));
        content.addView(text(t("多语言项目 · 手机试运行 · APK 与 Windows 构建包 · PE 只读分析",
                "Polyglot projects · On-device trial run · APK & Windows build packages · Read-only PE lab"),
                17, secondaryText(), false));
        TextView badge = text(t("本地 APK 签名  ·  离线沙盒试运行  ·  可选 HTTPS AI",
                "LOCAL APK SIGNING  ·  OFFLINE SANDBOX RUN  ·  OPTIONAL HTTPS AI"),
                12, accent2(), true);
        content.addView(badge, margins(0, 12, 0, 20));

        LinearLayout projectCard = card(content);
        projectCard.addView(text(t("1. 新建、导入、编辑与试运行项目", "1. Create, import, edit & trial-run a project"),
                21, primaryText(), true));
        TextView importDescription = text(t("新建内置 HTML/CSS/JS 模板，或通过系统 SAF 导入单个文件/整个文件夹。静态 Web 与 JavaScript 可在手机沙盒内试运行；Python、C/C++、Go、Rust、C# 等语言可以导入、编辑并导出为 Windows 构建包。",
                "Create the built-in HTML/CSS/JS template, or import one file or a whole folder through SAF. Static Web and JavaScript can run in an on-device sandbox; Python, C/C++, Go, Rust, and C# can be imported, edited, and exported as a Windows build package."),
                14, secondaryText(), false);
        importDescription.setLineSpacing(0, 1.25f);
        projectCard.addView(importDescription, margins(0, 8, 0, 16));
        createProjectButton = button(t("新建 Web 项目", "New Web project"), true);
        projectCard.addView(createProjectButton);
        importHtmlButton = button(t("导入单个 HTML", "Import single HTML"), false);
        projectCard.addView(importHtmlButton, margins(0, 10, 0, 0));
        importFolderButton = button(t("导入项目文件夹", "Import a project folder"), false);
        projectCard.addView(importFolderButton, margins(0, 10, 0, 0));
        importFileButton = button(t("导入任意语言文件", "Import a file of any language"), false);
        projectCard.addView(importFileButton, margins(0, 10, 0, 0));
        previewButton = button(t("试运行项目", "Trial-run the project"), true);
        projectCard.addView(previewButton, margins(0, 10, 0, 0));
        TextView previewNote = text(t("试运行在离线沙盒中进行：只读取项目文件夹，阻止一切外部网络请求。",
                "The trial run happens in an offline sandbox: only the project folder is served and every external request is blocked."),
                13, secondaryText(), false);
        previewNote.setLineSpacing(0, 1.25f);
        projectCard.addView(previewNote, margins(0, 10, 0, 0));
        createProjectButton.setOnClickListener(view -> requestCreateProject());
        importHtmlButton.setOnClickListener(view -> openHtml());
        importFolderButton.setOnClickListener(view -> openTree());
        importFileButton.setOnClickListener(view -> openFile());
        previewButton.setOnClickListener(view -> requestPreview());

        projectStatus = text("", 14, secondaryText(), false);
        projectStatus.setLineSpacing(0, 1.2f);
        projectCard.addView(projectStatus, margins(0, 18, 0, 8));
        projectCard.addView(text(t("HTML 启动文件", "HTML launch file"), 15, primaryText(), true));
        entrySpinner = new Spinner(this);
        entrySpinner.setPadding(dp(12), 0, dp(12), 0);
        entrySpinner.setBackground(roundRect(cardColor(), dividerColor(), 12));
        entrySpinner.setPopupBackgroundDrawable(roundRect(cardColor(), dividerColor(), 12));
        projectCard.addView(entrySpinner, margins(0, 8, 0, 0));
        entrySpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (position >= 0 && position < currentEntries.size()) {
                    preferences.edit().putString("entry", currentEntries.get(position)).apply();
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });

        projectCard.addView(spaced(text(t("项目文件 · 点击编辑", "Project files · Tap to edit"),
                15, primaryText(), true)));
        fileListView = new LinearLayout(this);
        fileListView.setOrientation(LinearLayout.VERTICAL);
        projectCard.addView(fileListView, margins(0, 8, 0, 0));
        newFileButton = button(t("新建文件", "New file"), false);
        projectCard.addView(newFileButton, margins(0, 12, 0, 0));
        aiSettingsButton = button(t("AI 设置", "AI settings"), false);
        projectCard.addView(aiSettingsButton, margins(0, 10, 0, 0));
        newFileButton.setOnClickListener(view -> showNewFileDialog());
        aiSettingsButton.setOnClickListener(view -> showAiSettings());

        LinearLayout appCard = card(content);
        appCard.addView(text(t("2. 应用信息与 Release 签名", "2. App identity & Release signing"),
                21, primaryText(), true));
        appCard.addView(spaced(text(t("应用名", "Application name"), 15, primaryText(), true)));
        appNameInput = new EditText(this);
        appNameInput.setSingleLine(true);
        appNameInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        appNameInput.setTextColor(primaryText());
        appNameInput.setHintTextColor(secondaryText());
        appNameInput.setHint(t("显示在系统启动器中的名称", "Name shown in the system launcher"));
        appNameInput.setBackground(roundRect(cardColor(), dividerColor(), 12));
        appNameInput.setPadding(dp(16), dp(12), dp(16), dp(12));
        appNameInput.setText(preferences.getString("appName", ""));
        appCard.addView(appNameInput, margins(0, 8, 0, 0));
        packagePreview = text("", 13, secondaryText(), false);
        packagePreview.setTypeface(Typeface.MONOSPACE);
        packagePreview.setLineSpacing(0, 1.2f);
        appCard.addView(packagePreview, margins(0, 10, 0, 12));
        appNameInput.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence value, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence value, int start, int before, int count) {
                updatePackagePreview();
                preferences.edit().putString("appName", value.toString()).apply();
            }
            @Override public void afterTextChanged(Editable value) { }
        });

        TextView signing = text(t("Android Keystore 会在首次构建时本地生成 RSA-3072 Release 签名身份。私钥不可导出，自签名证书仅保存在应用私有存储；后续构建复用同一身份，确保更新兼容。",
                "The first build creates a local RSA-3072 Release identity in Android Keystore. The private key is non-exportable; the self-signed certificate stays in private app storage. Every later build reuses this identity for update compatibility."),
                14, secondaryText(), false);
        signing.setLineSpacing(0, 1.3f);
        appCard.addView(signing, margins(0, 12, 0, 0));
        TextView limits = text(t("APK 构建仅支持静态 HTML/CSS/JavaScript；其他语言可以导入、编辑并导出为 Windows 构建包。每个文本文件不超过 2 MiB；项目上限为 2000 个文件、总计 50 MiB。",
                "APK builds support static HTML/CSS/JavaScript only; other languages can be imported, edited, and exported as a Windows build package. Each text file is limited to 2 MiB; projects are limited to 2,000 files and 50 MiB total."),
                14, secondaryText(), false);
        limits.setLineSpacing(0, 1.3f);
        appCard.addView(limits, margins(0, 14, 0, 0));

        LinearLayout buildCard = card(content);
        buildCard.addView(text(t("3. 构建、验签并导出 APK", "3. Build, verify & export the APK"),
                21, primaryText(), true), margins(0, 0, 0, 14));
        buildButton = button(t("构建、验签并导出 APK", "Build, verify & export APK"), true);
        buildCard.addView(buildButton);
        buildCard.addView(text(t("输出位置：Download/PolyForge", "Output: Download/PolyForge"),
                14, secondaryText(), false), margins(0, 12, 0, 0));
        progressBar = new ProgressBar(this);
        progressBar.setIndeterminate(true);
        progressBar.setIndeterminateTintList(ColorStateList.valueOf(accent2()));
        buildCard.addView(progressBar, margins(0, 16, 0, 0));
        statusText = text(t("准备就绪。请新建或导入项目。", "Ready. Create or import a project to begin."),
                14, primaryText(), false);
        statusText.setLineSpacing(0, 1.25f);
        buildCard.addView(statusText, margins(0, 12, 0, 0));
        buildButton.setOnClickListener(view -> requestBuild());

        LinearLayout packageCard = card(content);
        packageCard.addView(text(t("4. 打包电脑软件（Windows 构建包）", "4. Package for Windows (build package)"),
                21, primaryText(), true));
        TextView packageDescription = text(t("手机无法运行 Windows 编译器，因此这里导出的是“构建包”：源码、清单、导入说明和可选的 GitHub Actions 工作流。把压缩包交给 Windows 上的 PolyForge 1.0 导入并构建 EXE，或上传到 GitHub 由工作流在云端构建。应用名使用上方的“应用名”。",
                "A phone cannot run Windows compilers, so this exports a build package: sources, a manifest, import instructions, and an optional GitHub Actions workflow. Import the ZIP in PolyForge 1.0 on Windows to build the EXE, or upload it to GitHub and let the workflow build in the cloud. The application name above is reused."),
                14, secondaryText(), false);
        packageDescription.setLineSpacing(0, 1.3f);
        packageCard.addView(packageDescription, margins(0, 8, 0, 16));
        packageCard.addView(spaced(text(t("电脑构建启动文件", "Startup file for the Windows build"),
                15, primaryText(), true)));
        buildEntrySpinner = new Spinner(this);
        buildEntrySpinner.setPadding(dp(12), 0, dp(12), 0);
        buildEntrySpinner.setBackground(roundRect(cardColor(), dividerColor(), 12));
        buildEntrySpinner.setPopupBackgroundDrawable(roundRect(cardColor(), dividerColor(), 12));
        packageCard.addView(buildEntrySpinner, matchWrap());
        buildEntrySpinner.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override
            public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (position >= 0 && position < currentBuildEntries.size()) {
                    preferences.edit().putString("buildEntry", currentBuildEntries.get(position)).apply();
                }
            }

            @Override
            public void onNothingSelected(AdapterView<?> parent) {
            }
        });
        exportPackageButton = button(t("导出 Windows 构建包", "Export Windows build package"), true);
        packageCard.addView(exportPackageButton, margins(0, 14, 0, 0));
        sharePackageButton = button(t("分享构建包", "Share build package"), false);
        packageCard.addView(sharePackageButton, margins(0, 10, 0, 0));
        packageCard.addView(text(t("输出位置：Download/PolyForge", "Output: Download/PolyForge"),
                14, secondaryText(), false), margins(0, 12, 0, 0));
        exportPackageButton.setOnClickListener(view -> requestExportPackage());
        sharePackageButton.setOnClickListener(view -> sharePackage());

        LinearLayout peCard = card(content);
        peCard.addView(text(t("5. Windows EXE 逆向分析（只读）", "5. Windows EXE reverse-engineering lab (read-only)"),
                21, primaryText(), true));
        TextView peDescription = text(t("选择 EXE 或 DLL，解析 PE 头、节表、导入导出表、调试与签名目录、字符串和哈希。文件只在本机读取，不执行、不修改、不脱壳、不上传。单个文件上限 512 MiB。",
                "Choose an EXE or DLL to parse PE headers, sections, import and export tables, debug and security directories, strings, and hashes. The file is read locally and is never executed, modified, unpacked, or uploaded. Files are limited to 512 MiB."),
                14, secondaryText(), false);
        peDescription.setLineSpacing(0, 1.3f);
        peCard.addView(peDescription, margins(0, 8, 0, 16));
        analyzePeButton = button(t("选择 EXE / DLL 并分析", "Choose EXE / DLL and analyze"), true);
        peCard.addView(analyzePeButton);
        analyzePeButton.setOnClickListener(view -> openPePicker());
        peResult = text(t("分析结果会显示在这里。", "The analysis report will appear here."),
                12, primaryText(), false);
        peResult.setTypeface(Typeface.MONOSPACE);
        peResult.setLineSpacing(0, 1.25f);
        peResult.setTextIsSelectable(true);
        peResult.setPadding(dp(14), dp(14), dp(14), dp(14));
        peResult.setBackground(roundRect(backgroundColor(), dividerColor(), 10));
        peCard.addView(peResult, margins(0, 14, 0, 0));

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        shareButton = button(t("系统分享", "Share"), false);
        installButton = button(t("安装 APK", "Install APK"), true);
        LinearLayout.LayoutParams actionParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        actions.addView(shareButton, actionParams);
        LinearLayout.LayoutParams installParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        installParams.setMargins(dp(12), 0, 0, 0);
        actions.addView(installButton, installParams);
        content.addView(actions, margins(0, 16, 0, 36));
        shareButton.setOnClickListener(view -> shareApk());
        installButton.setOnClickListener(view -> installApk());

        busy = false;
        lastBuild = null;
        lastPackage = null;
        refreshEntries(ProjectStore.preferredEntry(projectStore.htmlEntries()));
        updatePackagePreview();
        updateControls();
    }

    private void requestCreateProject() {
        if (busy) {
            return;
        }
        if (!projectStore.listAllFiles().isEmpty()) {
            new AlertDialog.Builder(this)
                    .setTitle(t("新建 Web 项目", "New Web project"))
                    .setMessage(t("新建模板会替换当前项目。是否继续？", "The new template replaces the current project. Continue?"))
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(t("替换并新建", "Replace & create"), (dialog, which) -> createProjectInBackground())
                    .show();
        } else {
            createProjectInBackground();
        }
    }

    private void createProjectInBackground() {
        if (busy) {
            return;
        }
        setBusy(true, t("正在创建内置 Web 模板…", "Creating the built-in Web template…"));
        executor.execute(() -> {
            try {
                ProjectStore.ImportResult result = projectStore.createBuiltInProject();
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastBuild = null;
                    lastPackage = null;
                    preferences.edit().putString("entry", result.suggestedEntry).apply();
                    refreshEntries(result.suggestedEntry);
                    projectStatus.setText(t("已创建内置模板：index.html、styles.css、app.js",
                            "Built-in template created: index.html, styles.css, app.js"));
                    setStatus(t("Web 项目已创建，可点击文件开始编辑。", "Web project created. Tap a file to start editing."));
                    setBusy(false, null);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    refreshEntries(ProjectStore.preferredEntry(projectStore.htmlEntries()));
                    showError(messageOf(error));
                });
            }
        });
    }

    private void openHtml() {
        if (busy) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/html");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_HTML);
        } catch (ActivityNotFoundException error) {
            showError(t("没有可用的系统文件选择器", "No system file picker is available"));
        }
    }

    private void openTree() {
        if (busy) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_TREE);
        } catch (ActivityNotFoundException error) {
            showError(t("没有可用的系统文件夹选择器", "No system folder picker is available"));
        }
    }

    private void openFile() {
        if (busy) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_FILE);
        } catch (ActivityNotFoundException error) {
            showError(t("没有可用的系统文件选择器", "No system file picker is available"));
        }
    }

    private void openPePicker() {
        if (busy) {
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(intent, REQUEST_PE);
        } catch (ActivityNotFoundException error) {
            showError(t("没有可用的系统文件选择器", "No system file picker is available"));
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            return;
        }
        if (requestCode == REQUEST_HTML) {
            importInBackground(data.getData(), IMPORT_HTML);
        } else if (requestCode == REQUEST_TREE) {
            importInBackground(data.getData(), IMPORT_TREE);
        } else if (requestCode == REQUEST_FILE) {
            importInBackground(data.getData(), IMPORT_FILE);
        } else if (requestCode == REQUEST_PE) {
            analyzePe(data.getData());
        }
    }

    private void importInBackground(Uri uri, int mode) {
        if (busy) {
            return;
        }
        setBusy(true, mode == IMPORT_TREE
                ? t("正在通过 SAF 递归复制项目文件夹…", "Recursively copying the project folder through SAF…")
                : mode == IMPORT_HTML
                ? t("正在复制 HTML 文件…", "Copying the HTML file…")
                : t("正在复制文件…", "Copying the file…"));
        executor.execute(() -> {
            try {
                ProjectStore.ImportResult result;
                if (mode == IMPORT_TREE) {
                    result = projectStore.importTree(uri);
                } else if (mode == IMPORT_HTML) {
                    result = projectStore.importHtml(uri);
                } else {
                    result = projectStore.importFile(uri);
                }
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastBuild = null;
                    lastPackage = null;
                    preferences.edit().putString("entry", result.suggestedEntry).apply();
                    refreshEntries(result.suggestedEntry);
                    String size = String.format(Locale.getDefault(), "%.2f",
                            result.byteCount / 1024.0 / 1024.0);
                    projectStatus.setText(t("导入完成：" + result.fileCount + " 个文件，" + size
                                    + " MiB，" + result.htmlEntries.size() + " 个 HTML 启动文件",
                            "Imported " + result.fileCount + " files, " + size + " MiB, "
                                    + result.htmlEntries.size() + " HTML launch files"));
                    setStatus(result.htmlEntries.isEmpty()
                            ? t("项目已就绪。可以试运行脚本、编辑文件或导出 Windows 构建包。",
                            "Project ready. You can trial-run scripts, edit files, or export a Windows build package.")
                            : t("项目已就绪，可以试运行或构建 APK。", "Project ready. You can trial-run it or build the APK."));
                    setBusy(false, null);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    refreshEntries(ProjectStore.preferredEntry(projectStore.htmlEntries()));
                    showError(messageOf(error));
                });
            }
        });
    }

    private void refreshEntries(String preferred) {
        if (entrySpinner == null) {
            return;
        }
        currentEntries = projectStore.htmlEntries();
        entrySpinner.setAdapter(adapter(currentEntries));
        int selection = 0;
        String saved = preferences.getString("entry", "");
        String desired = currentEntries.contains(saved) ? saved : preferred;
        for (int i = 0; i < currentEntries.size(); i++) {
            if (currentEntries.get(i).equals(desired)) {
                selection = i;
                break;
            }
        }
        if (!currentEntries.isEmpty()) {
            entrySpinner.setSelection(selection);
            preferences.edit().putString("entry", currentEntries.get(selection)).apply();
        } else {
            preferences.edit().remove("entry").apply();
        }
        refreshFileList();
        refreshBuildEntries();
        if (projectStatus != null) {
            if (currentFiles.isEmpty()) {
                projectStatus.setText(t("尚未新建或导入项目", "No project created or imported"));
            } else {
                projectStatus.setText(t("本地项目 · " + currentFiles.size() + " 个文件 · "
                                + currentEntries.size() + " 个 HTML 启动文件 · "
                                + currentBuildEntries.size() + " 个可构建启动文件",
                        "Local project · " + currentFiles.size() + " files · "
                                + currentEntries.size() + " HTML launch files · "
                                + currentBuildEntries.size() + " buildable startup files"));
            }
        }
        updateControls();
    }

    private void refreshBuildEntries() {
        if (buildEntrySpinner == null) {
            return;
        }
        currentBuildEntries = ProjectLanguage.buildEntries(currentFiles);
        buildEntrySpinner.setAdapter(adapter(currentBuildEntries));
        String saved = preferences.getString("buildEntry", "");
        String detected = ProjectLanguage.suggestEntry(currentFiles, ProjectLanguage.detectLanguage(currentFiles));
        String desired = currentBuildEntries.contains(saved) ? saved : detected;
        if (!currentBuildEntries.isEmpty()) {
            int selection = Math.max(0, currentBuildEntries.indexOf(desired));
            buildEntrySpinner.setSelection(selection);
            preferences.edit().putString("buildEntry", currentBuildEntries.get(selection)).apply();
        } else {
            preferences.edit().remove("buildEntry").apply();
        }
    }

    private void refreshFileList() {
        if (fileListView == null) {
            return;
        }
        currentFiles = projectStore.listAllFiles();
        fileListView.removeAllViews();
        if (currentFiles.isEmpty()) {
            fileListView.addView(text(t("暂无文件", "No files"), 14, secondaryText(), false));
            return;
        }
        for (String path : currentFiles) {
            TextView row = text(path, 14, accent2(), false);
            row.setTypeface(Typeface.MONOSPACE);
            row.setPadding(dp(14), dp(13), dp(14), dp(13));
            row.setBackground(roundRect(cardColor(), dividerColor(), 10));
            row.setOnClickListener(view -> openFileEditor(path, false));
            fileListView.addView(row, margins(0, 0, 0, 6));
        }
    }

    private void showNewFileDialog() {
        if (busy) {
            return;
        }
        LinearLayout container = dialogContainer();
        container.addView(text(t("输入安全的相对路径，例如 js/main.js。保存编辑内容时创建文件。",
                "Enter a safe relative path, for example js/main.js. The file is created when you save the editor."),
                14, secondaryText(), false));
        EditText pathInput = input("", t("新文件路径", "New file path"), false);
        container.addView(pathInput, margins(0, 12, 0, 0));
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(t("新建文件", "New file"))
                .setView(container)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(t("打开编辑器", "Open editor"), null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(view -> {
                    String raw = pathInput.getText().toString().trim();
                    try {
                        String path = ProjectStore.validateRelativePath(raw);
                        if (currentFiles.contains(path)) {
                            pathInput.setError(t("文件已存在，请从列表打开", "File exists; open it from the list"));
                            return;
                        }
                        dialog.dismiss();
                        showFileEditor(path, "", true);
                    } catch (Exception error) {
                        pathInput.setError(messageOf(error));
                    }
                }));
        dialog.show();
    }

    private void openFileEditor(String path, boolean isNew) {
        if (busy) {
            return;
        }
        if (isNew) {
            showFileEditor(path, "", true);
            return;
        }
        setBusy(true, t("正在打开文件…", "Opening file…"));
        executor.execute(() -> {
            try {
                String content = projectStore.readTextFile(path);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    showFileEditor(path, content, false);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    showError(messageOf(error));
                });
            }
        });
    }

    private void showFileEditor(String path, String content, boolean isNew) {
        LinearLayout container = dialogContainer();
        EditText editor = new EditText(this);
        editor.setTextColor(primaryText());
        editor.setHintTextColor(secondaryText());
        editor.setTextSize(14);
        editor.setTypeface(Typeface.MONOSPACE);
        editor.setGravity(Gravity.TOP | Gravity.START);
        editor.setPadding(dp(16), dp(16), dp(16), dp(16));
        editor.setBackground(roundRect(backgroundColor(), dividerColor(), 12));
        editor.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        editor.setMinLines(14);
        editor.setMinimumHeight(dp(380));
        editor.setVerticalScrollBarEnabled(true);
        editor.setHorizontalScrollBarEnabled(true);
        editor.setText(content);
        editor.setSelection(0);
        container.addView(editor, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(420)));
        Button aiButton = button(t("AI 帮写当前文件", "AI assist current file"), false);
        container.addView(aiButton, margins(0, 12, 0, 0));

        boolean protectedFile = ProjectStore.isProtectedFile(path, selectedEntry());
        if (protectedFile && !isNew) {
            container.addView(text(t("当前启动文件或根目录 index 不可删除。",
                    "The current launch file or root index cannot be deleted."),
                    13, secondaryText(), false), margins(0, 10, 0, 0));
        }
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(isNew ? t("新建文件 · ", "New file · ") + path : path)
                .setView(container)
                .setPositiveButton(t("保存", "Save"), null)
                .setNegativeButton(android.R.string.cancel, null)
                .setNeutralButton(t("删除当前文件", "Delete current file"), null)
                .create();
        dialog.setCanceledOnTouchOutside(false);
        editorDialog = dialog;
        editorAiButton = aiButton;
        editorIsNew = isNew;
        editorIsProtected = protectedFile;
        dialog.setOnDismissListener(ignored -> {
            if (editorDialog == dialog) {
                editorDialog = null;
                editorAiButton = null;
            }
        });
        dialog.setOnShowListener(ignored -> {
            if (dialog.getWindow() != null) {
                dialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT);
            }
            if (isNew) {
                dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setVisibility(View.GONE);
            }
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
                if (busy) {
                    return;
                }
                String updated = editor.getText().toString();
                dialog.dismiss();
                saveFileInBackground(path, updated);
            });
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(view -> {
                if (busy || isNew || protectedFile) {
                    return;
                }
                new AlertDialog.Builder(this)
                        .setTitle(t("删除当前文件", "Delete current file"))
                        .setMessage(t("确定删除 " + path + " 吗？", "Delete " + path + "?"))
                        .setNegativeButton(android.R.string.cancel, null)
                        .setPositiveButton(t("删除", "Delete"), (confirm, which) -> {
                            dialog.dismiss();
                            deleteFileInBackground(path);
                        })
                        .show();
            });
            aiButton.setOnClickListener(view -> {
                if (!busy) {
                    showAiPrompt(path, editor.getText().toString());
                }
            });
            updateControls();
        });
        dialog.show();
    }

    private void saveFileInBackground(String path, String content) {
        if (busy) {
            return;
        }
        final String launchEntry = selectedEntry();
        setBusy(true, t("正在安全保存文件…", "Saving file securely…"));
        executor.execute(() -> {
            try {
                projectStore.saveTextFile(path, content);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastBuild = null;
                    lastPackage = null;
                    refreshEntries(launchEntry);
                    projectStatus.setText(t("已保存 " + path + " · 共 " + currentFiles.size() + " 个文件",
                            "Saved " + path + " · " + currentFiles.size() + " files total"));
                    setStatus(t("文件已保存，启动文件列表已刷新。", "File saved; launch file list refreshed."));
                    setBusy(false, null);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    refreshEntries(launchEntry);
                    showError(messageOf(error));
                });
            }
        });
    }

    private void deleteFileInBackground(String path) {
        if (busy) {
            return;
        }
        final String launchEntry = selectedEntry();
        setBusy(true, t("正在删除文件…", "Deleting file…"));
        executor.execute(() -> {
            try {
                projectStore.deleteFile(path, launchEntry);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastBuild = null;
                    lastPackage = null;
                    refreshEntries(launchEntry);
                    projectStatus.setText(t("已删除 " + path + " · 剩余 " + currentFiles.size() + " 个文件",
                            "Deleted " + path + " · " + currentFiles.size() + " files remain"));
                    setStatus(t("文件已删除，启动文件列表已刷新。", "File deleted; launch file list refreshed."));
                    setBusy(false, null);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    refreshEntries(launchEntry);
                    showError(messageOf(error));
                });
            }
        });
    }

    private void showAiSettings() {
        if (busy) {
            return;
        }
        LinearLayout container = dialogContainer();
        container.addView(text(t("OpenAI-compatible 接口，仅允许 HTTPS。密钥由 AndroidKeyStore AES/GCM 加密，绝不明文保存或回显。",
                "OpenAI-compatible endpoint; HTTPS only. The key is encrypted with AndroidKeyStore AES/GCM and is never stored in plaintext or echoed."),
                14, secondaryText(), false));
        container.addView(spaced(text(t("Base URL", "Base URL"), 14, primaryText(), true)));
        EditText baseUrlInput = input(aiAssistant.getBaseUrl(), AiAssistant.DEFAULT_BASE_URL, false);
        baseUrlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        container.addView(baseUrlInput, margins(0, 6, 0, 0));
        container.addView(spaced(text(t("模型", "Model"), 14, primaryText(), true)));
        EditText modelInput = input(aiAssistant.getModel(), AiAssistant.DEFAULT_MODEL, false);
        container.addView(modelInput, margins(0, 6, 0, 0));
        container.addView(spaced(text(t("API key", "API key"), 14, primaryText(), true)));
        EditText keyInput = input("", aiAssistant.hasApiKey()
                ? t("已保存密钥；留空保留", "Saved key; leave blank to keep it")
                : t("输入 API key（不会回显）", "Enter API key (never echoed)"), true);
        container.addView(keyInput, margins(0, 6, 0, 0));
        CheckBox clearKey = new CheckBox(this);
        clearKey.setText(t("清除已保存的 API key", "Clear saved API key"));
        clearKey.setTextColor(primaryText());
        container.addView(clearKey, margins(0, 12, 0, 0));

        ScrollView scroll = new ScrollView(this);
        scroll.addView(container);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(t("AI 设置", "AI settings"))
                .setView(scroll)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(t("安全保存", "Save securely"), null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(view -> {
                    if (busy) {
                        return;
                    }
                    String baseUrl = baseUrlInput.getText().toString();
                    String model = modelInput.getText().toString();
                    String key = keyInput.getText().toString();
                    boolean clear = clearKey.isChecked();
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(false);
                    setBusy(true, t("正在加密并保存 AI 设置…", "Encrypting and saving AI settings…"));
                    executor.execute(() -> {
                        try {
                            aiAssistant.saveSettings(baseUrl, model, key, clear);
                            runOnUiThread(() -> {
                                if (isDestroyed()) return;
                                dialog.dismiss();
                                setBusy(false, null);
                                setStatus(t("AI 设置已安全保存。", "AI settings saved securely."));
                            });
                        } catch (Exception error) {
                            runOnUiThread(() -> {
                                if (isDestroyed()) return;
                                setBusy(false, null);
                                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(true);
                                showError(messageOf(error));
                            });
                        }
                    });
                }));
        dialog.show();
    }

    private void showAiPrompt(String path, String currentContent) {
        if (busy) {
            return;
        }
        if (!aiAssistant.hasApiKey()) {
            setStatus(t("请先配置并安全保存 API key。", "Configure and securely save an API key first."));
            showAiSettings();
            return;
        }
        LinearLayout container = dialogContainer();
        container.addView(text(t("仅发送你的指令和当前文件 " + path + "；不会上传整个项目。生成结果先预览，不会自动写入。",
                "Only your instruction and current file " + path + " are sent; never the whole project. Results are previewed and never auto-applied."),
                14, secondaryText(), false));
        EditText instructionInput = new EditText(this);
        instructionInput.setTextColor(primaryText());
        instructionInput.setHintTextColor(secondaryText());
        instructionInput.setHint(t("例如：改进布局并补充交互", "For example: improve the layout and add interaction"));
        instructionInput.setMinLines(4);
        instructionInput.setGravity(Gravity.TOP | Gravity.START);
        instructionInput.setPadding(dp(14), dp(14), dp(14), dp(14));
        instructionInput.setBackground(roundRect(backgroundColor(), dividerColor(), 12));
        container.addView(instructionInput, margins(0, 14, 0, 0));
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle(t("AI 帮写当前文件", "AI assist current file"))
                .setView(container)
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(t("生成预览", "Generate preview"), null)
                .create();
        dialog.setOnShowListener(ignored -> dialog.getButton(AlertDialog.BUTTON_POSITIVE)
                .setOnClickListener(view -> {
                    String instruction = instructionInput.getText().toString();
                    if (instruction.trim().isEmpty()) {
                        instructionInput.setError(t("请输入指令", "Enter an instruction"));
                        return;
                    }
                    if (busy) {
                        return;
                    }
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);
                    dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(false);
                    final String launchEntry = selectedEntry();
                    setBusy(true, t("正在通过 HTTPS 请求 AI 预览…", "Requesting an AI preview over HTTPS…"));
                    executor.execute(() -> {
                        try {
                            AiAssistant.Preview preview = aiAssistant.generate(
                                    instruction, path, currentContent, launchEntry);
                            runOnUiThread(() -> {
                                if (isDestroyed()) return;
                                setBusy(false, null);
                                dialog.dismiss();
                                showAiPreview(preview);
                            });
                        } catch (Exception error) {
                            runOnUiThread(() -> {
                                if (isDestroyed()) return;
                                setBusy(false, null);
                                dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
                                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setEnabled(true);
                                showError(messageOf(error));
                            });
                        }
                    });
                }));
        dialog.show();
    }

    private void showAiPreview(AiAssistant.Preview preview) {
        LinearLayout container = dialogContainer();
        container.addView(text(t("摘要", "Summary"), 16, primaryText(), true));
        TextView summary = text(preview.summary, 14, secondaryText(), false);
        summary.setLineSpacing(0, 1.25f);
        container.addView(summary, margins(0, 8, 0, 16));
        container.addView(text(t("涉及路径：" + preview.files.size() + " 个文件",
                "Paths: " + preview.files.size() + " files"), 15, primaryText(), true));
        for (AiAssistant.FileChange file : preview.files) {
            TextView path = text(file.path, 14, accent2(), true);
            path.setTypeface(Typeface.MONOSPACE);
            container.addView(path, margins(0, 14, 0, 4));
            int length = Math.min(file.content.length(), 3000);
            String excerpt = file.content.substring(0, length);
            if (length < file.content.length()) {
                excerpt += t("\n… 内容预览已截断 …", "\n… Content preview truncated …");
            }
            TextView content = text(excerpt, 12, secondaryText(), false);
            content.setTypeface(Typeface.MONOSPACE);
            content.setPadding(dp(12), dp(12), dp(12), dp(12));
            content.setBackground(roundRect(backgroundColor(), dividerColor(), 10));
            container.addView(content);
        }
        container.addView(text(t("尚未修改任何项目文件。只有点击“应用变更”才会写入。",
                "No project file has changed. Files are written only when you tap “Apply changes”."),
                13, secondaryText(), false), margins(0, 18, 0, 0));
        ScrollView scroll = new ScrollView(this);
        scroll.addView(container);
        new AlertDialog.Builder(this)
                .setTitle(t("AI 变更预览 · 尚未写入", "AI change preview · Not applied"))
                .setView(scroll)
                .setNegativeButton(t("关闭", "Close"), null)
                .setPositiveButton(t("应用变更", "Apply changes"), (dialog, which) -> applyAiChanges(preview))
                .show();
    }

    private void applyAiChanges(AiAssistant.Preview preview) {
        if (busy) {
            return;
        }
        if (preview.files.isEmpty()) {
            setStatus(t("AI 没有返回文件变更。", "AI returned no file changes."));
            return;
        }
        Map<String, String> changes = new LinkedHashMap<>();
        for (AiAssistant.FileChange file : preview.files) {
            changes.put(file.path, file.content);
        }
        final String launchEntry = selectedEntry();
        setBusy(true, t("正在应用已确认的 AI 变更…", "Applying confirmed AI changes…"));
        executor.execute(() -> {
            try {
                projectStore.saveTextFiles(changes);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    if (editorDialog != null) {
                        editorDialog.dismiss();
                    }
                    lastBuild = null;
                    lastPackage = null;
                    refreshEntries(launchEntry);
                    projectStatus.setText(t("AI 已应用 " + changes.size() + " 个文件 · 项目共 "
                                    + currentFiles.size() + " 个文件",
                            "AI applied " + changes.size() + " files · Project has "
                                    + currentFiles.size() + " files"));
                    setStatus(t("已应用的变更完成，启动文件列表已刷新。",
                            "Confirmed changes applied; launch file list refreshed."));
                    setBusy(false, null);
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    refreshEntries(launchEntry);
                    showError(messageOf(error));
                });
            }
        });
    }

    private String selectedEntry() {
        if (entrySpinner == null) {
            return "";
        }
        Object selected = entrySpinner.getSelectedItem();
        return selected == null ? "" : selected.toString();
    }

    private void updatePackagePreview() {
        if (packagePreview == null || appNameInput == null) {
            return;
        }
        String name = appNameInput.getText().toString().trim();
        String value = name.isEmpty() ? "studio.polyforge.app.<hash>" : ManifestPatcher.packageNameFor(name);
        packagePreview.setText(t("稳定派生包名：", "Stable derived package: ") + value);
    }

    private void withStoragePermission(Runnable action) {
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            pendingStorageAction = action;
            requestPermissions(new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE}, REQUEST_STORAGE);
            return;
        }
        action.run();
    }

    private String selectedBuildEntry() {
        if (buildEntrySpinner == null) {
            return "";
        }
        Object selected = buildEntrySpinner.getSelectedItem();
        return selected == null ? "" : selected.toString();
    }

    private void requestPreview() {
        if (busy) {
            return;
        }
        String entry = currentEntries.isEmpty() ? ProjectLanguage.preferredScript(currentFiles) : selectedEntry();
        if (!ProjectLanguage.isRunnableOnDevice(entry)) {
            new AlertDialog.Builder(this)
                    .setTitle(t("此语言无法在手机上试运行", "This language cannot run on the phone"))
                    .setMessage(t("手机沙盒只能运行静态 HTML/CSS/JavaScript。Python、C/C++、Go、Rust、C# 等需要编译器或解释器：请在 Windows 上用 PolyForge 1.0 构建并运行，或先导出 Windows 构建包。",
                            "The phone sandbox can only run static HTML/CSS/JavaScript. Python, C/C++, Go, Rust, and C# need a compiler or interpreter: build and run them with PolyForge 1.0 on Windows, or export a Windows build package first."))
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(t("导出 Windows 构建包", "Export Windows build package"),
                            (dialog, which) -> requestExportPackage())
                    .show();
            return;
        }
        PreviewActivity.start(this, entry);
    }

    private void requestExportPackage() {
        if (busy) {
            return;
        }
        String name = appNameInput.getText().toString().trim();
        String entry = selectedBuildEntry();
        if (name.isEmpty() || name.length() > 80) {
            showError(t("请先填写不超过 80 个字符的应用名", "Enter an application name of up to 80 characters first"));
            return;
        }
        if (entry.isEmpty() || !ProjectLanguage.isBuildable(ProjectLanguage.languageForFile(entry))) {
            showError(t("项目里没有可构建的启动文件（Python、C、C++、HTML、Go、Rust 或 C#）。",
                    "The project has no buildable startup file (Python, C, C++, HTML, Go, Rust, or C#)."));
            return;
        }
        withStoragePermission(this::exportPackage);
    }

    private void exportPackage() {
        if (busy || appNameInput == null) {
            return;
        }
        final String name = appNameInput.getText().toString().trim();
        final String entry = selectedBuildEntry();
        final String language = ProjectLanguage.languageForFile(entry);
        preferences.edit().putString("appName", name).putString("buildEntry", entry).apply();
        setBusy(true, t("正在生成 Windows 构建包…", "Creating the Windows build package…"));
        executor.execute(() -> {
            File archive = null;
            try {
                archive = File.createTempFile("polyforge-package-", ".zip", getCacheDir());
                WindowsPackage.write(projectStore.getWwwDir(), projectStore.listAllFiles(),
                        name, language, entry, archive);
                ApkExporter.Result exported = ApkExporter.export(this, archive,
                        name + "-windows-package", ApkExporter.ZIP_MIME, ".zip");
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastPackage = exported;
                    setBusy(false, null);
                    setStatus(t("Windows 构建包已导出：Download/PolyForge/" + exported.fileName
                                    + "\n请在 Windows 上的 PolyForge 1.0 中导入并构建 EXE。",
                            "Windows build package exported: Download/PolyForge/" + exported.fileName
                                    + "\nImport it in PolyForge 1.0 on Windows to build the EXE."));
                    new AlertDialog.Builder(this)
                            .setTitle(t("构建包已导出", "Build package exported"))
                            .setMessage(t("文件已导出到：\nDownload/PolyForge/", "Exported to:\nDownload/PolyForge/")
                                    + exported.fileName
                                    + t("\n\n手机不能直接生成 EXE；请在 Windows 上的 PolyForge 1.0 导入，或上传到 GitHub 由工作流构建。",
                                    "\n\nA phone cannot produce the EXE directly. Import the package in PolyForge 1.0 on Windows, or upload it to GitHub and let the workflow build it."))
                            .setPositiveButton(android.R.string.ok, null)
                            .show();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    setStatus(t("导出失败，未生成构建包。", "Export failed; no build package was produced."));
                    showError(messageOf(error));
                });
            } finally {
                if (archive != null) {
                    archive.delete();
                }
            }
        });
    }

    private void sharePackage() {
        if (busy || lastPackage == null) {
            return;
        }
        Intent share = new Intent(Intent.ACTION_SEND);
        share.setType(ApkExporter.ZIP_MIME);
        share.putExtra(Intent.EXTRA_STREAM, lastPackage.uri);
        share.setClipData(ClipData.newRawUri("ZIP", lastPackage.uri));
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(Intent.createChooser(share, t("分享 Windows 构建包", "Share Windows build package")));
        } catch (ActivityNotFoundException error) {
            showError(t("没有可用的分享应用", "No sharing app is available"));
        }
    }

    private void analyzePe(Uri uri) {
        if (busy) {
            return;
        }
        setBusy(true, t("正在读取并解析 PE 文件…", "Reading and parsing the PE file…"));
        executor.execute(() -> {
            PeFileLoader.Loaded loaded = null;
            try {
                loaded = PeFileLoader.load(this, uri, getCacheDir());
                PeAnalyzer.FileSource source = new PeAnalyzer.FileSource(loaded.file);
                PeAnalyzer.Report report;
                try {
                    report = PeAnalyzer.analyze(source, loaded.name, loaded.md5, loaded.sha256);
                } finally {
                    source.close();
                }
                final String text = PeReportText.format(report, chinese);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    peResult.setText(text);
                    setBusy(false, null);
                    setStatus(t("PE 分析完成：" + report.fileName, "PE analysis complete: " + report.fileName));
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    setBusy(false, null);
                    setStatus(t("PE 分析失败。", "PE analysis failed."));
                    showError(peMessage(error));
                });
            } finally {
                if (loaded != null) {
                    loaded.file.delete();
                }
            }
        });
    }

    private String peMessage(Throwable error) {
        if (error instanceof PeAnalyzer.PeException) {
            String code = ((PeAnalyzer.PeException) error).code;
            if (code.equals("PE_NOT_PE")) return t("这不是 Windows PE 文件。", "This is not a Windows PE file.");
            if (code.equals("PE_INVALID")) return t("PE 结构无效或已损坏。", "The PE structure is invalid or damaged.");
            if (code.equals("PE_TRUNCATED")) return t("PE 文件被截断。", "The PE file is truncated.");
            if (code.equals("PE_UNSUPPORTED")) return t("不支持的 PE 变体。", "This PE variant is not supported.");
            if (code.equals("PE_TOO_LARGE")) {
                return t("文件超过 PE 分析上限（512 MiB）。", "The file exceeds the 512 MiB PE analysis limit.");
            }
        }
        return messageOf(error);
    }

    private void requestBuild() {
        if (busy) {
            return;
        }
        withStoragePermission(this::startBuild);
    }

    private void startBuild() {
        if (busy || appNameInput == null || entrySpinner == null) {
            return;
        }
        final String name = appNameInput.getText().toString().trim();
        final String entry = selectedEntry();
        try {
            ManifestPatcher.validateApplicationName(name);
            if (!currentEntries.contains(entry)) {
                throw new IllegalArgumentException(t("请选择 HTML 启动文件", "Choose an HTML launch file"));
            }
        } catch (IllegalArgumentException error) {
            showError(messageOf(error));
            return;
        }
        preferences.edit().putString("appName", name).putString("entry", entry).apply();
        setBusy(true, t("正在准备本地构建…", "Preparing the local build…"));
        executor.execute(() -> {
            try {
                ApkBuilder.Result result = apkBuilder.build(name, entry, stage ->
                        runOnUiThread(() -> {
                            if (!isDestroyed()) {
                                setStatus(stageText(stage));
                            }
                        }));
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastBuild = result;
                    setBusy(false, null);
                    setStatus(t("APK 已完成真实 v2/v3 验签并导出（v1 按需）。\nDownload/PolyForge/" + result.fileName
                                    + "\n包名：" + result.packageName,
                            "APK passed actual v2/v3 verification and was exported (v1 as needed).\nDownload/PolyForge/"
                                    + result.fileName + "\nPackage: " + result.packageName));
                    new AlertDialog.Builder(this)
                            .setTitle(t("APK 构建成功", "APK built successfully"))
                            .setMessage(t("签名验证已通过，文件已导出到：\nDownload/PolyForge/",
                                    "Signature verification passed. Exported to:\nDownload/PolyForge/")
                                    + result.fileName)
                            .setPositiveButton(android.R.string.ok, null)
                            .show();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    lastBuild = null;
                    setBusy(false, null);
                    setStatus(t("构建失败，未生成成功结果。", "Build failed; no success result was produced."));
                    showError(messageOf(error));
                });
            }
        });
    }

    private String stageText(ApkBuilder.Stage stage) {
        switch (stage) {
            case PACKAGING:
                return t("正在注入文件并修补二进制 Manifest…", "Injecting files and patching the binary manifest…");
            case SIGNING:
                return t("正在使用本地 AndroidKeyStore 身份进行 Release 签名…",
                        "Signing Release APK with the local AndroidKeyStore identity…");
            case VERIFYING:
                return t("正在验证 APK 的 v2/v3 签名（v1 按需）…",
                        "Verifying APK v2/v3 signatures (v1 as needed)…");
            case EXPORTING:
                return t("正在导出到 Download/PolyForge…", "Exporting to Download/PolyForge…");
            default:
                return t("正在构建…", "Building…");
        }
    }

    private void shareApk() {
        if (busy || lastBuild == null) {
            return;
        }
        Intent share = new Intent(Intent.ACTION_SEND);
        share.setType(APK_MIME);
        share.putExtra(Intent.EXTRA_STREAM, lastBuild.uri);
        share.setClipData(ClipData.newRawUri("APK", lastBuild.uri));
        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(Intent.createChooser(share, t("分享已签名 APK", "Share signed APK")));
        } catch (ActivityNotFoundException error) {
            showError(t("没有可用的分享应用", "No sharing app is available"));
        }
    }

    private void installApk() {
        if (busy || lastBuild == null) {
            return;
        }
        if (!getPackageManager().canRequestPackageInstalls()) {
            new AlertDialog.Builder(this)
                    .setTitle(t("允许安装未知来源应用", "Allow installs from unknown sources"))
                    .setMessage(t("系统会管理未知来源授权。请在设置中允许 PolyForge，然后返回并再次点击“安装 APK”。",
                            "Android manages unknown-source access. Allow PolyForge in system settings, then return and tap “Install APK” again."))
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(t("打开系统设置", "Open system settings"), (dialog, which) -> {
                        Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:" + getPackageName()));
                        startActivity(settings);
                    })
                    .show();
            return;
        }
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(lastBuild.uri, APK_MIME);
        install.setClipData(ClipData.newRawUri("APK", lastBuild.uri));
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivity(install);
        } catch (ActivityNotFoundException error) {
            showError(t("系统安装器不可用", "The system package installer is unavailable"));
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_STORAGE) {
            Runnable action = pendingStorageAction;
            pendingStorageAction = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                if (action != null) {
                    action.run();
                }
            } else {
                showError(t("需要存储权限才能写入 Download/PolyForge",
                        "Storage permission is required to write Download/PolyForge"));
            }
        }
    }

    private void setBusy(boolean value, String message) {
        busy = value;
        if (message != null) {
            setStatus(message);
        }
        updateControls();
    }

    private void setStatus(String message) {
        if (statusText != null) {
            statusText.setText(message);
        }
    }

    private void updateControls() {
        if (buildButton == null) {
            return;
        }
        createProjectButton.setEnabled(!busy);
        importHtmlButton.setEnabled(!busy);
        importFolderButton.setEnabled(!busy);
        importFileButton.setEnabled(!busy);
        previewButton.setEnabled(!busy && !currentFiles.isEmpty());
        newFileButton.setEnabled(!busy);
        aiSettingsButton.setEnabled(!busy);
        appNameInput.setEnabled(!busy);
        entrySpinner.setEnabled(!busy && !currentEntries.isEmpty());
        buildEntrySpinner.setEnabled(!busy && !currentBuildEntries.isEmpty());
        buildButton.setEnabled(!busy && !currentEntries.isEmpty());
        exportPackageButton.setEnabled(!busy && !currentBuildEntries.isEmpty());
        sharePackageButton.setEnabled(!busy && lastPackage != null);
        analyzePeButton.setEnabled(!busy);
        shareButton.setEnabled(!busy && lastBuild != null);
        installButton.setEnabled(!busy && lastBuild != null);
        progressBar.setVisibility(busy ? View.VISIBLE : View.GONE);
        setAlpha(createProjectButton);
        setAlpha(importHtmlButton);
        setAlpha(importFolderButton);
        setAlpha(importFileButton);
        setAlpha(previewButton);
        setAlpha(newFileButton);
        setAlpha(aiSettingsButton);
        setAlpha(buildButton);
        setAlpha(exportPackageButton);
        setAlpha(sharePackageButton);
        setAlpha(analyzePeButton);
        setAlpha(shareButton);
        setAlpha(installButton);
        updateEditorControls();
    }

    private void updateEditorControls() {
        if (editorDialog == null || !editorDialog.isShowing()) {
            return;
        }
        Button save = editorDialog.getButton(AlertDialog.BUTTON_POSITIVE);
        Button delete = editorDialog.getButton(AlertDialog.BUTTON_NEUTRAL);
        if (save != null) {
            save.setEnabled(!busy);
            setAlpha(save);
        }
        if (delete != null) {
            delete.setEnabled(!busy && !editorIsNew && !editorIsProtected);
            setAlpha(delete);
        }
        if (editorAiButton != null) {
            editorAiButton.setEnabled(!busy);
            setAlpha(editorAiButton);
        }
    }

    private static void setAlpha(View view) {
        view.setAlpha(view.isEnabled() ? 1f : 0.45f);
    }

    private void showError(String detail) {
        setStatus(t("操作失败。请检查错误详情。", "Operation failed. Check the error details."));
        new AlertDialog.Builder(this)
                .setTitle(t("PolyForge 无法完成操作", "PolyForge could not complete the operation"))
                .setMessage(detail)
                .setPositiveButton(android.R.string.ok, null)
                .show();
    }

    private static String messageOf(Throwable error) {
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? error.getClass().getSimpleName() : message;
    }

    private EditText input(String value, String hint, boolean password) {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setTextColor(primaryText());
        input.setHintTextColor(secondaryText());
        input.setHint(hint);
        input.setText(value);
        input.setBackground(roundRect(backgroundColor(), dividerColor(), 12));
        input.setPadding(dp(14), dp(12), dp(14), dp(12));
        if (password) {
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        }
        return input;
    }

    private LinearLayout dialogContainer() {
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(22), dp(8), dp(22), dp(8));
        return container;
    }

    private ArrayAdapter<String> adapter(List<String> values) {
        return new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, values) {
            @Override
            public View getView(int position, View convertView, ViewGroup parent) {
                View view = super.getView(position, convertView, parent);
                styleAdapterView(view);
                return view;
            }

            @Override
            public View getDropDownView(int position, View convertView, ViewGroup parent) {
                View view = super.getDropDownView(position, convertView, parent);
                styleAdapterView(view);
                return view;
            }

            private void styleAdapterView(View view) {
                TextView label = view.findViewById(android.R.id.text1);
                label.setTextColor(primaryText());
                label.setTextSize(15);
                label.setPadding(dp(16), dp(14), dp(16), dp(14));
                view.setBackgroundColor(cardColor());
            }
        };
    }

    private LinearLayout scrollContent() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(backgroundColor());
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padding = dp(22);
        content.setPadding(padding, padding, padding, padding);
        scroll.addView(content, new ScrollView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(scroll);
        return content;
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(18), dp(18), dp(18), dp(18));
        card.setBackground(roundRect(cardColor(), dividerColor(), 18));
        parent.addView(card, margins(0, 0, 0, 16));
        return card;
    }

    private TextView text(String value, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setGravity(Gravity.START);
        if (bold) {
            view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        }
        return view;
    }

    private TextView spaced(TextView view) {
        view.setPadding(0, dp(22), 0, dp(8));
        return view;
    }

    private Button button(String value, boolean primary) {
        Button button = new Button(this);
        button.setText(value);
        button.setTextSize(15);
        button.setAllCaps(false);
        button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setGravity(Gravity.CENTER);
        button.setPadding(dp(12), dp(10), dp(12), dp(10));
        button.setTextColor(primary ? Color.WHITE : primaryText());
        button.setBackground(primary ? gradient() : roundRect(cardColor(), accent2(), 12));
        return button;
    }

    private GradientDrawable gradient() {
        GradientDrawable drawable = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                cool ? new int[]{Color.rgb(34, 211, 238), Color.rgb(139, 92, 246)}
                        : new int[]{Color.rgb(63, 81, 181), Color.rgb(63, 81, 181)});
        drawable.setCornerRadius(dp(12));
        return drawable;
    }

    private GradientDrawable roundRect(int fill, int stroke, int radiusDp) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(fill);
        drawable.setCornerRadius(dp(radiusDp));
        drawable.setStroke(dp(1), stroke);
        return drawable;
    }

    private LinearLayout.LayoutParams margins(int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        params.setMargins(dp(left), dp(top), dp(right), dp(bottom));
        return params;
    }

    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void applyWindowColors() {
        Window window = getWindow();
        window.setStatusBarColor(backgroundColor());
        window.setNavigationBarColor(backgroundColor());
        if (!cool) {
            window.getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        } else {
            window.getDecorView().setSystemUiVisibility(0);
        }
    }

    private int backgroundColor() {
        return cool ? Color.rgb(9, 11, 26) : Color.rgb(245, 246, 250);
    }

    private int cardColor() {
        return cool ? Color.rgb(21, 24, 45) : Color.WHITE;
    }

    private int primaryText() {
        return cool ? Color.rgb(242, 244, 255) : Color.rgb(25, 28, 36);
    }

    private int secondaryText() {
        return cool ? Color.rgb(177, 183, 211) : Color.rgb(83, 89, 105);
    }

    private int dividerColor() {
        return cool ? Color.rgb(66, 53, 107) : Color.rgb(220, 223, 232);
    }

    private int accent2() {
        return cool ? Color.rgb(34, 211, 238) : Color.rgb(63, 81, 181);
    }

    @Override
    protected void onDestroy() {
        if (isFinishing()) {
            executor.shutdownNow();
        }
        super.onDestroy();
    }
}
