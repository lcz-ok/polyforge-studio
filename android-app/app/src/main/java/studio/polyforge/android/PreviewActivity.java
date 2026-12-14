package studio.polyforge.android;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Runs a static Web page or a plain JavaScript file from the local project inside a sandboxed WebView.
 * Requests are served only from the project folder through a virtual HTTPS origin; everything else is blocked.
 */
public final class PreviewActivity extends Activity {
    private static final String EXTRA_ENTRY = "studio.polyforge.android.EXTRA_ENTRY";
    private static final int MAX_CONSOLE_LINES = 200;

    private WebView webView;
    private TextView titleView;
    private TextView consoleView;
    private ScrollView consoleScroll;
    private final Deque<String> consoleLines = new ArrayDeque<>();
    private File wwwDir;
    private String harnessScript = "";
    private boolean harnessModule;
    private boolean chinese;

    static void start(Activity from, String entry) {
        Intent intent = new Intent(from, PreviewActivity.class);
        intent.putExtra(EXTRA_ENTRY, entry);
        from.startActivity(intent);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        SharedPreferences preferences = getSharedPreferences("polyforge", MODE_PRIVATE);
        chinese = preferences.getBoolean("configured", false)
                ? preferences.getString("language", "zh").equals("zh")
                : Locale.getDefault().getLanguage().equals("zh");
        boolean cool = preferences.getString("theme", "cool").equals("cool");

        int background = cool ? Color.rgb(9, 11, 26) : Color.rgb(245, 246, 250);
        int card = cool ? Color.rgb(21, 24, 45) : Color.WHITE;
        int primary = cool ? Color.rgb(242, 244, 255) : Color.rgb(25, 28, 36);
        int secondary = cool ? Color.rgb(177, 183, 211) : Color.rgb(83, 89, 105);
        int divider = cool ? Color.rgb(66, 53, 107) : Color.rgb(220, 223, 232);
        int accent = cool ? Color.rgb(34, 211, 238) : Color.rgb(63, 81, 181);

        Window window = getWindow();
        window.setStatusBarColor(background);
        window.setNavigationBarColor(background);

        String entry = getIntent().getStringExtra(EXTRA_ENTRY);
        if (entry == null || !ProjectLanguage.isRunnableOnDevice(entry)) {
            Toast.makeText(this, t("此文件无法在手机上试运行", "This file cannot run on the phone"),
                    Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        wwwDir = new ProjectStore(this).getWwwDir();
        boolean script = ProjectLanguage.isScript(entry);
        harnessScript = script ? entry : "";
        harnessModule = entry.toLowerCase(Locale.ROOT).endsWith(".mjs");

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(background);
        setContentView(root);

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(16), dp(12), dp(12), dp(12));
        header.setBackgroundColor(card);
        titleView = new TextView(this);
        titleView.setText(entry);
        titleView.setTextColor(primary);
        titleView.setTextSize(14);
        titleView.setTypeface(Typeface.MONOSPACE);
        titleView.setMaxLines(1);
        titleView.setEllipsize(android.text.TextUtils.TruncateAt.MIDDLE);
        header.addView(titleView, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button close = new Button(this);
        close.setText(t("关闭", "Close"));
        close.setTextSize(13);
        close.setAllCaps(false);
        close.setTextColor(primary);
        GradientDrawable closeBackground = new GradientDrawable();
        closeBackground.setColor(card);
        closeBackground.setCornerRadius(dp(10));
        closeBackground.setStroke(dp(1), accent);
        close.setBackground(closeBackground);
        close.setOnClickListener(view -> finish());
        header.addView(close);
        root.addView(header);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.WHITE);
        root.addView(webView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

        TextView consoleTitle = new TextView(this);
        consoleTitle.setText(t("控制台", "Console"));
        consoleTitle.setTextColor(accent);
        consoleTitle.setTextSize(12);
        consoleTitle.setPadding(dp(16), dp(10), dp(16), dp(4));
        root.addView(consoleTitle);

        consoleScroll = new ScrollView(this);
        consoleScroll.setBackgroundColor(card);
        consoleView = new TextView(this);
        consoleView.setTextColor(secondary);
        consoleView.setTextSize(11);
        consoleView.setTypeface(Typeface.MONOSPACE);
        consoleView.setPadding(dp(16), dp(4), dp(16), dp(12));
        consoleView.setText(t("输出会显示在这里。", "Output will appear here."));
        consoleScroll.addView(consoleView);
        root.addView(consoleScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(132)));

        View border = new View(this);
        border.setBackgroundColor(divider);
        root.addView(border, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        configureWebView();
        webView.loadUrl(PreviewPath.ORIGIN + (script ? PreviewPath.HARNESS_PATH : "/" + PreviewPath.encodePath(entry)));
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setGeolocationEnabled(false);
        settings.setSaveFormData(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!"https".equals(url.getScheme()) || !PreviewPath.HOST.equals(url.getHost())) {
                    return response(403, "Blocked", "text/plain", "");
                }
                String path = url.getPath();
                if (PreviewPath.HARNESS_PATH.equals(path)) {
                    return response(200, "OK", "text/html", PreviewPath.harness(harnessScript, harnessModule));
                }
                File file = PreviewPath.resolve(wwwDir, path);
                if (file == null) return response(404, "Not Found", "text/plain", "");
                String mimeType = PreviewPath.mimeType(file.getName());
                Map<String, String> headers = new HashMap<>();
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                try {
                    return new WebResourceResponse(mimeType, PreviewPath.isText(mimeType) ? "UTF-8" : null,
                            200, "OK", headers, new FileInputStream(file));
                } catch (IOException error) {
                    return response(404, "Not Found", "text/plain", "");
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("https".equals(url.getScheme()) && PreviewPath.HOST.equals(url.getHost())) return false;
                Toast.makeText(PreviewActivity.this,
                        t("试运行已阻止访问外部地址", "The trial run blocked an external address"),
                        Toast.LENGTH_SHORT).show();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                appendConsole("[" + message.messageLevel() + "] " + message.message()
                        + " (" + message.lineNumber() + ")");
                return true;
            }
        });
    }

    private WebResourceResponse response(int status, String reason, String mimeType, String body) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        return new WebResourceResponse(mimeType, "UTF-8", status, reason, headers,
                new ByteArrayInputStream(body.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
    }

    private void appendConsole(String line) {
        consoleLines.addLast(line);
        while (consoleLines.size() > MAX_CONSOLE_LINES) consoleLines.removeFirst();
        StringBuilder text = new StringBuilder();
        for (String item : consoleLines) text.append(item).append('\n');
        consoleView.setText(text.toString());
        consoleScroll.post(() -> consoleScroll.fullScroll(View.FOCUS_DOWN));
    }

    private String t(String zh, String en) {
        return chinese ? zh : en;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
