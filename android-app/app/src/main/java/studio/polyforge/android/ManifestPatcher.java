package studio.polyforge.android;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;

final class ManifestPatcher {
    static final String PACKAGE_PLACEHOLDER =
            "studio.polyforge.app.template.placeholder.package.name.reserved.for.polyforge";
    static final String LABEL_PLACEHOLDER =
            "PolyForge_Android_Label_Placeholder_7F3A9C_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_RESERVED";

    private static final int RES_STRING_POOL_TYPE = 0x0001;
    private static final int UTF8_FLAG = 1 << 8;

    private ManifestPatcher() {
    }

    static void validateApplicationName(String applicationName) {
        if (applicationName == null || applicationName.isEmpty()
                || applicationName.length() >= LABEL_PLACEHOLDER.length()
                || applicationName.indexOf('\0') >= 0) {
            throw new IllegalArgumentException("Application name must be non-empty and shorter than "
                    + LABEL_PLACEHOLDER.length() + " UTF-16 code units / 应用名必须非空且少于 "
                    + LABEL_PLACEHOLDER.length() + " 个 UTF-16 编码单元");
        }
    }

    static String packageNameFor(String applicationName) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(applicationName.trim().getBytes(StandardCharsets.UTF_8));
            StringBuilder value = new StringBuilder("studio.polyforge.app.");
            for (int i = 0; i < 8; i++) {
                value.append(String.format(java.util.Locale.US, "%02x", hash[i] & 0xff));
            }
            return value.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static byte[] patch(byte[] manifest, String applicationName) {
        validateApplicationName(applicationName);
        String packageName = packageNameFor(applicationName);
        if (packageName.length() >= PACKAGE_PLACEHOLDER.length()) {
            throw new IllegalArgumentException("Package replacement must be shorter than placeholder / 包名必须短于占位符");
        }
        if (manifest.length < 16 || u16(manifest, 0) != 0x0003) {
            throw new IllegalArgumentException("Template manifest is not binary Android XML / 模板清单不是二进制 Android XML");
        }
        int pool = u16(manifest, 2);
        if (pool < 0 || pool + 28 > manifest.length || u16(manifest, pool) != RES_STRING_POOL_TYPE) {
            throw new IllegalArgumentException("Android StringPool is missing / 未找到 Android StringPool");
        }
        boolean utf8 = (s32(manifest, pool + 16) & UTF8_FLAG) != 0;
        int headerSize = u16(manifest, pool + 2);
        int chunkSize = s32(manifest, pool + 4);
        int stringCount = s32(manifest, pool + 8);
        int stringsStart = s32(manifest, pool + 20);
        if (headerSize < 28 || chunkSize < headerSize || pool + chunkSize > manifest.length
                || stringCount < 0 || stringsStart < headerSize || stringsStart >= chunkSize
                || pool + headerSize + stringCount * 4L > manifest.length) {
            throw new IllegalArgumentException("Invalid Android StringPool / Android StringPool 无效");
        }

        int packageReplacements = 0;
        int labelReplacements = 0;
        int offsets = pool + headerSize;
        int strings = pool + stringsStart;
        int poolEnd = pool + chunkSize;
        for (int i = 0; i < stringCount; i++) {
            int relative = s32(manifest, offsets + i * 4);
            int position = strings + relative;
            if (relative < 0 || position < strings || position >= poolEnd) {
                throw new IllegalArgumentException("Invalid StringPool offset / StringPool 偏移无效");
            }

            String value;
            int valueStart;
            int valueEnd;
            Length utf8First = null;
            Length utf8Second = null;
            Length utf16Length = null;
            if (utf8) {
                utf8First = readUtf8Length(manifest, position, poolEnd);
                utf8Second = readUtf8Length(manifest, position + utf8First.byteCount, poolEnd);
                valueStart = position + utf8First.byteCount + utf8Second.byteCount;
                valueEnd = valueStart + utf8Second.value;
                if (valueEnd >= poolEnd || valueEnd >= manifest.length || manifest[valueEnd] != 0) {
                    throw new IllegalArgumentException("Invalid UTF-8 StringPool string / UTF-8 StringPool 字符串无效");
                }
                value = new String(manifest, valueStart, utf8Second.value, StandardCharsets.UTF_8);
            } else {
                utf16Length = readUtf16Length(manifest, position, poolEnd);
                valueStart = position + utf16Length.byteCount;
                long end = valueStart + utf16Length.value * 2L;
                if (end > Integer.MAX_VALUE) {
                    throw new IllegalArgumentException("Invalid UTF-16 StringPool string / UTF-16 StringPool 字符串无效");
                }
                valueEnd = (int) end;
                if (valueEnd + 1 >= poolEnd || valueEnd + 1 >= manifest.length
                        || manifest[valueEnd] != 0 || manifest[valueEnd + 1] != 0) {
                    throw new IllegalArgumentException("Invalid UTF-16 StringPool string / UTF-16 StringPool 字符串无效");
                }
                value = new String(manifest, valueStart, utf16Length.value * 2, StandardCharsets.UTF_16LE);
            }

            String replacement = null;
            if (PACKAGE_PLACEHOLDER.equals(value)) {
                replacement = packageName;
                packageReplacements++;
            } else if (LABEL_PLACEHOLDER.equals(value)) {
                replacement = applicationName;
                labelReplacements++;
            }
            if (replacement == null) {
                continue;
            }

            if (utf8) {
                if (utf8First.byteCount != 1 || utf8Second.byteCount != 1) {
                    throw new IllegalArgumentException("Unexpected UTF-8 placeholder length encoding / UTF-8 占位符长度编码异常");
                }
                byte[] encoded = replacement.getBytes(StandardCharsets.UTF_8);
                if (encoded.length >= utf8Second.value || encoded.length > 127 || replacement.length() > 127) {
                    throw new IllegalArgumentException("UTF-8 replacement must be shorter than placeholder / UTF-8 替换文本必须短于占位符");
                }
                manifest[position] = (byte) replacement.length();
                manifest[position + utf8First.byteCount] = (byte) encoded.length;
                Arrays.fill(manifest, valueStart, valueEnd + 1, (byte) 0);
                System.arraycopy(encoded, 0, manifest, valueStart, encoded.length);
            } else {
                if (utf16Length.byteCount != 2 || replacement.length() >= utf16Length.value) {
                    throw new IllegalArgumentException("UTF-16 replacement must be shorter than placeholder / UTF-16 替换文本必须短于占位符");
                }
                byte[] encoded = replacement.getBytes(StandardCharsets.UTF_16LE);
                putU16(manifest, position, replacement.length());
                Arrays.fill(manifest, valueStart, valueEnd + 2, (byte) 0);
                System.arraycopy(encoded, 0, manifest, valueStart, encoded.length);
            }
        }
        if (packageReplacements != 1 || labelReplacements != 1) {
            throw new IllegalArgumentException(
                    "Template placeholders must occur exactly once / 模板占位符必须且只能各出现一次");
        }
        return manifest;
    }

    private static Length readUtf8Length(byte[] data, int offset, int limit) {
        if (offset < 0 || offset >= limit) {
            throw new IllegalArgumentException("Invalid StringPool length / StringPool 长度无效");
        }
        int first = data[offset] & 0xff;
        if ((first & 0x80) == 0) {
            return new Length(first, 1);
        }
        if (offset + 1 >= limit) {
            throw new IllegalArgumentException("Invalid StringPool length / StringPool 长度无效");
        }
        return new Length(((first & 0x7f) << 8) | (data[offset + 1] & 0xff), 2);
    }

    private static Length readUtf16Length(byte[] data, int offset, int limit) {
        if (offset < 0 || offset + 2 > limit) {
            throw new IllegalArgumentException("Invalid StringPool length / StringPool 长度无效");
        }
        int first = u16(data, offset);
        if ((first & 0x8000) == 0) {
            return new Length(first, 2);
        }
        if (offset + 4 > limit) {
            throw new IllegalArgumentException("Invalid StringPool length / StringPool 长度无效");
        }
        return new Length(((first & 0x7fff) << 16) | u16(data, offset + 2), 4);
    }

    private static int u16(byte[] data, int offset) {
        check(data, offset, 2);
        return (data[offset] & 0xff) | ((data[offset + 1] & 0xff) << 8);
    }

    private static void putU16(byte[] data, int offset, int value) {
        check(data, offset, 2);
        data[offset] = (byte) (value & 0xff);
        data[offset + 1] = (byte) ((value >> 8) & 0xff);
    }

    private static int s32(byte[] data, int offset) {
        check(data, offset, 4);
        return (data[offset] & 0xff) | ((data[offset + 1] & 0xff) << 8)
                | ((data[offset + 2] & 0xff) << 16) | ((data[offset + 3] & 0xff) << 24);
    }

    private static void check(byte[] data, int offset, int count) {
        if (offset < 0 || offset + count < offset || offset + count > data.length) {
            throw new IllegalArgumentException("Truncated binary manifest / 二进制清单被截断");
        }
    }

    private static final class Length {
        final int value;
        final int byteCount;

        Length(int value, int byteCount) {
            this.value = value;
            this.byteCount = byteCount;
        }
    }
}
