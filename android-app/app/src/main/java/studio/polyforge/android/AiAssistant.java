package studio.polyforge.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class AiAssistant {
    static final String DEFAULT_BASE_URL = "https://api.openai.com/v1";
    static final String DEFAULT_MODEL = "gpt-4o-mini";

    private static final String PREFS = "polyforge_ai_secure";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "polyforge-ai-api-key";
    private static final String PREF_BASE_URL = "base_url";
    private static final String PREF_MODEL = "model";
    private static final String PREF_KEY_CIPHERTEXT = "key_ciphertext";
    private static final String PREF_KEY_IV = "key_iv";
    private static final int MAX_INSTRUCTION_BYTES = 32 * 1024;
    private static final int MAX_API_KEY_BYTES = 16 * 1024;
    private static final int MAX_REQUEST_BYTES = 14 * 1024 * 1024;
    private static final int MAX_RESPONSE_BYTES = 50 * 1024 * 1024;
    private static final int MAX_AI_FILES = 20;
    private static final int MAX_SUMMARY_CHARS = 4000;

    private final SharedPreferences preferences;

    AiAssistant(Context context) {
        preferences = context.getApplicationContext()
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    String getBaseUrl() {
        return preferences.getString(PREF_BASE_URL, DEFAULT_BASE_URL);
    }

    String getModel() {
        return preferences.getString(PREF_MODEL, DEFAULT_MODEL);
    }

    boolean hasApiKey() {
        return !preferences.getString(PREF_KEY_CIPHERTEXT, "").isEmpty()
                && !preferences.getString(PREF_KEY_IV, "").isEmpty();
    }

    void saveSettings(String rawBaseUrl, String rawModel, String apiKey, boolean clearKey)
            throws Exception {
        String baseUrl = normalizeBaseUrl(rawBaseUrl);
        String model = validateModel(rawModel);
        String newCiphertext = null;
        String newIv = null;
        if (!clearKey && apiKey != null && !apiKey.isEmpty()) {
            if (apiKey.getBytes(StandardCharsets.UTF_8).length > MAX_API_KEY_BYTES) {
                throw new IllegalArgumentException("API key is too long / API key 过长");
            }
            for (int i = 0; i < apiKey.length(); i++) {
                char character = apiKey.charAt(i);
                if (character < 33 || character > 126) {
                    throw new IllegalArgumentException(
                            "API key contains invalid characters / API key 包含无效字符");
                }
            }
            Encrypted encrypted = encrypt(apiKey);
            newCiphertext = encrypted.ciphertext;
            newIv = encrypted.iv;
        }
        SharedPreferences.Editor editor = preferences.edit()
                .putString(PREF_BASE_URL, baseUrl)
                .putString(PREF_MODEL, model);
        if (clearKey) {
            editor.remove(PREF_KEY_CIPHERTEXT).remove(PREF_KEY_IV);
        } else if (newCiphertext != null) {
            editor.putString(PREF_KEY_CIPHERTEXT, newCiphertext).putString(PREF_KEY_IV, newIv);
        }
        if (!editor.commit()) {
            throw new IOException("Unable to save AI settings / 无法保存 AI 设置");
        }
    }

    Preview generate(String instruction, String currentPath, String currentContent, String entry)
            throws Exception {
        if (instruction == null || instruction.trim().isEmpty()) {
            throw new IllegalArgumentException("Enter an AI instruction / 请输入 AI 指令");
        }
        if (instruction.getBytes(StandardCharsets.UTF_8).length > MAX_INSTRUCTION_BYTES) {
            throw new IOException("Instruction exceeds 32 KiB / 指令超过 32 KiB");
        }
        String path = ProjectStore.validateRelativePath(currentPath);
        if (currentContent == null
                || currentContent.getBytes(StandardCharsets.UTF_8).length > ProjectStore.MAX_TEXT_BYTES) {
            throw new IOException("Current file exceeds 2 MiB / 当前文件超过 2 MiB");
        }
        String baseUrl = normalizeBaseUrl(getBaseUrl());
        String model = validateModel(getModel());
        String apiKey = decryptApiKey();

        JSONObject user = new JSONObject();
        user.put("instruction", instruction);
        user.put("path", path);
        user.put("content", currentContent);
        if (entry != null && !entry.isEmpty()) {
            user.put("entry", ProjectStore.validateRelativePath(entry));
        }
        JSONObject system = new JSONObject();
        system.put("role", "system");
        system.put("content", "You are a coding assistant for a static Web project. Return only JSON "
                + "with schema {summary:string,files:[{path:string,content:string}]}. "
                + "Use safe relative paths and include complete file content. No Markdown.");
        JSONObject userMessage = new JSONObject();
        userMessage.put("role", "user");
        userMessage.put("content", user.toString());
        JSONObject request = new JSONObject();
        request.put("model", model);
        request.put("messages", new JSONArray().put(system).put(userMessage));
        byte[] requestBytes = request.toString().getBytes(StandardCharsets.UTF_8);
        if (requestBytes.length > MAX_REQUEST_BYTES) {
            throw new IOException("AI request exceeds 14 MiB / AI 请求超过 14 MiB");
        }

        HttpURLConnection connection = (HttpURLConnection) new URL(
                baseUrl + "/chat/completions").openConnection();
        try {
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(90000);
            connection.setInstanceFollowRedirects(false);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("Authorization", "Bearer " + apiKey);
            connection.setFixedLengthStreamingMode(requestBytes.length);
            try (OutputStream output = connection.getOutputStream()) {
                output.write(requestBytes);
            }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("AI service returned HTTP " + status
                        + " / AI 服务返回 HTTP " + status);
            }
            InputStream input = connection.getInputStream();
            byte[] responseBytes;
            try {
                responseBytes = readLimited(input, MAX_RESPONSE_BYTES);
            } finally {
                input.close();
            }
            try {
                return parsePreview(new String(responseBytes, StandardCharsets.UTF_8));
            } catch (JSONException error) {
                throw new IOException("AI returned invalid JSON or schema / AI 返回的 JSON 或结构无效");
            }
        } finally {
            connection.disconnect();
        }
    }

    private Preview parsePreview(String response) throws JSONException, IOException {
        JSONObject root = new JSONObject(response);
        JSONArray choices = root.getJSONArray("choices");
        if (choices.length() == 0) {
            throw new JSONException("Missing choices");
        }
        JSONObject message = choices.getJSONObject(0).getJSONObject("message");
        String content = requiredString(message, "content");
        String json = unwrapJson(content);
        JSONObject result = new JSONObject(json);
        String summary = requiredString(result, "summary");
        if (summary.length() > MAX_SUMMARY_CHARS) {
            throw new IOException("AI summary is too long / AI 摘要过长");
        }
        JSONArray outputFiles = result.getJSONArray("files");
        if (outputFiles.length() == 0 || outputFiles.length() > MAX_AI_FILES) {
            throw new IOException("AI must return between 1 and 20 files / AI 必须返回 1 到 20 个文件");
        }
        List<FileChange> files = new ArrayList<>();
        Set<String> paths = new HashSet<>();
        for (int i = 0; i < outputFiles.length(); i++) {
            JSONObject outputFile = outputFiles.getJSONObject(i);
            String path = ProjectStore.validateRelativePath(requiredString(outputFile, "path"));
            String fileContent = requiredString(outputFile, "content");
            if (fileContent.getBytes(StandardCharsets.UTF_8).length > ProjectStore.MAX_TEXT_BYTES) {
                throw new IOException("AI file exceeds 2 MiB / AI 文件超过 2 MiB: " + path);
            }
            if (!paths.add(path)) {
                throw new IOException("Duplicate AI output path / AI 输出路径重复: " + path);
            }
            files.add(new FileChange(path, fileContent));
        }
        return new Preview(summary, files);
    }

    private synchronized String decryptApiKey() throws GeneralSecurityException, IOException {
        String ciphertext = preferences.getString(PREF_KEY_CIPHERTEXT, "");
        String iv = preferences.getString(PREF_KEY_IV, "");
        if (ciphertext.isEmpty() || iv.isEmpty()) {
            throw new IOException("Configure an API key first / 请先配置 API key");
        }
        try {
            KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            if (!keyStore.containsAlias(KEY_ALIAS)) {
                throw new GeneralSecurityException("Missing secure key");
            }
            SecretKey key = (SecretKey) keyStore.getKey(KEY_ALIAS, null);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key,
                    new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            byte[] plain = cipher.doFinal(Base64.decode(ciphertext, Base64.NO_WRAP));
            return new String(plain, StandardCharsets.UTF_8);
        } catch (Exception error) {
            throw new GeneralSecurityException(
                    "Secure key storage is unavailable or the saved key cannot be decrypted; set the API key again / "
                            + "安全密钥存储不可用或已保存密钥无法解密，请重新设置 API key");
        }
    }

    private synchronized Encrypted encrypt(String apiKey) throws GeneralSecurityException {
        try {
            KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
            keyStore.load(null);
            if (!keyStore.containsAlias(KEY_ALIAS)) {
                KeyGenerator generator = KeyGenerator.getInstance(
                        KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
                generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
                        KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                        .setKeySize(256)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setUserAuthenticationRequired(false)
                        .build());
                generator.generateKey();
            }
            SecretKey key = (SecretKey) keyStore.getKey(KEY_ALIAS, null);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] ciphertext = cipher.doFinal(apiKey.getBytes(StandardCharsets.UTF_8));
            return new Encrypted(Base64.encodeToString(ciphertext, Base64.NO_WRAP),
                    Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP));
        } catch (Exception error) {
            throw new GeneralSecurityException(
                    "Secure AndroidKeyStore storage is unavailable / AndroidKeyStore 安全存储不可用");
        }
    }

    private static String normalizeBaseUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        while (value.endsWith("/")) {
            value = value.substring(0, value.length() - 1);
        }
        try {
            URI uri = new URI(value);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null
                    || uri.getUserInfo() != null || uri.getQuery() != null
                    || uri.getFragment() != null) {
                throw new IllegalArgumentException(
                        "AI base URL must be HTTPS / AI baseUrl 必须使用 HTTPS");
            }
            return value;
        } catch (URISyntaxException error) {
            throw new IllegalArgumentException(
                    "AI base URL is invalid; HTTPS is required / AI baseUrl 无效，必须使用 HTTPS");
        }
    }

    private static String validateModel(String raw) {
        String model = raw == null ? "" : raw.trim();
        if (model.isEmpty() || model.length() > 200) {
            throw new IllegalArgumentException(
                    "Model name is required and must be at most 200 characters / 模型名必填且不超过 200 字符");
        }
        return model;
    }

    private static String requiredString(JSONObject object, String name) throws JSONException {
        Object value = object.get(name);
        if (!(value instanceof String)) {
            throw new JSONException(name + " must be a string");
        }
        return (String) value;
    }

    private static String unwrapJson(String raw) throws JSONException {
        String value = raw.trim();
        if (!value.startsWith("```")) {
            return value;
        }
        int lineEnd = value.indexOf('\n');
        if (lineEnd < 0 || !value.substring(0, lineEnd).trim().equalsIgnoreCase("```json")) {
            throw new JSONException("Expected a JSON code fence");
        }
        int closing = value.lastIndexOf("```");
        if (closing <= lineEnd || !value.substring(closing + 3).trim().isEmpty()) {
            throw new JSONException("Unclosed JSON code fence");
        }
        return value.substring(lineEnd + 1, closing).trim();
    }

    private static byte[] readLimited(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[16 * 1024];
        int total = 0;
        int read;
        while ((read = input.read(buffer)) != -1) {
            if (read == 0) {
                continue;
            }
            total += read;
            if (total > limit) {
                throw new IOException("AI response exceeds 50 MiB / AI 响应超过 50 MiB");
            }
            output.write(buffer, 0, read);
        }
        return output.toByteArray();
    }

    static final class Preview {
        final String summary;
        final List<FileChange> files;

        Preview(String summary, List<FileChange> files) {
            this.summary = summary;
            this.files = files;
        }
    }

    static final class FileChange {
        final String path;
        final String content;

        FileChange(String path, String content) {
            this.path = path;
            this.content = content;
        }
    }

    private static final class Encrypted {
        final String ciphertext;
        final String iv;

        Encrypted(String ciphertext, String iv) {
            this.ciphertext = ciphertext;
            this.iv = iv;
        }
    }
}
