package studio.polyforge.android;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Maps sandbox URLs of the on-device trial runner to project files.
 * Only files inside the project folder are served. Free of Android APIs so it can be unit tested.
 */
final class PreviewPath {
    static final String HOST = "polyforge.preview";
    static final String ORIGIN = "https://" + HOST;
    static final String HARNESS_PATH = "/__polyforge_harness.html";

    private PreviewPath() {
    }

    /** Resolves a URL path such as {@code /src/app.js} to a regular file inside {@code wwwDir}. */
    static File resolve(File wwwDir, String urlPath) {
        if (urlPath == null || urlPath.isEmpty() || urlPath.indexOf('\\') >= 0 || urlPath.indexOf('\0') >= 0) {
            return null;
        }
        String path = urlPath.startsWith("/") ? urlPath.substring(1) : urlPath;
        if (path.isEmpty()) return null;
        for (String segment : path.split("/", -1)) {
            if (segment.isEmpty() || segment.equals(".") || segment.equals("..")) return null;
        }
        File target = new File(wwwDir, path);
        try {
            String root = wwwDir.getCanonicalPath() + File.separator;
            if (!target.getCanonicalPath().startsWith(root) || !target.isFile()) return null;
        } catch (IOException error) {
            return null;
        }
        return target;
    }

    static String mimeType(String name) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript";
        if (lower.endsWith(".json")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".bmp")) return "image/bmp";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".otf")) return "font/otf";
        if (lower.endsWith(".txt") || lower.endsWith(".md")) return "text/plain";
        if (lower.endsWith(".xml")) return "application/xml";
        if (lower.endsWith(".wasm")) return "application/wasm";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".wav")) return "audio/wav";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".pdf")) return "application/pdf";
        return "application/octet-stream";
    }

    static boolean isText(String mimeType) {
        return mimeType.startsWith("text/") || mimeType.equals("application/json")
                || mimeType.equals("application/xml") || mimeType.equals("image/svg+xml")
                || mimeType.equals("application/javascript");
    }

    /** Percent-encodes each path segment; {@code /} separators are preserved. */
    static String encodePath(String path) {
        StringBuilder out = new StringBuilder();
        byte[] bytes = path.getBytes(StandardCharsets.UTF_8);
        for (byte item : bytes) {
            int value = item & 0xff;
            boolean unreserved = (value >= 'A' && value <= 'Z') || (value >= 'a' && value <= 'z')
                    || (value >= '0' && value <= '9') || value == '-' || value == '_' || value == '.'
                    || value == '~' || value == '/';
            if (unreserved) {
                out.append((char) value);
            } else {
                out.append('%').append(String.format(Locale.ROOT, "%02X", value));
            }
        }
        return out.toString();
    }

    static String escapeHtml(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&#39;");
    }

    /** Minimal page that loads a plain JavaScript file inside the sandbox origin. */
    static String harness(String scriptPath, boolean module) {
        String encoded = encodePath(scriptPath.startsWith("/") ? scriptPath.substring(1) : scriptPath);
        return "<!doctype html><html><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>PolyForge</title>"
                + "<style>body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#0b0e1a;color:#e8ecff}"
                + "p{color:#9aa3c7}code{color:#67e8f9}</style></head><body>"
                + "<p>PolyForge · <code>" + escapeHtml(scriptPath) + "</code></p>"
                + "<div id=\"output\"></div>"
                + "<script" + (module ? " type=\"module\"" : "") + " src=\"/" + encoded + "\"></script>"
                + "</body></html>";
    }
}
