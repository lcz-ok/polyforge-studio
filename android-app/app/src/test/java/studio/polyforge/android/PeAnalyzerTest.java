package studio.polyforge.android;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;

public class PeAnalyzerTest {
    // Self-signed test certificate (CN=PolyForge Test Signer), DER encoded.
    private static final byte[] CERTIFICATE = Base64.getDecoder().decode(
            "MIIBxTCCAWygAwIBAgIUSJCDjkk/56kH4kEMruO6hC1KGq0wCgYIKoZIzj0EAwIwOjEeMBwGA1UEAwwVUG9seUZvcmdlIFRlc3QgU2lnbmVyMRgwFgYDVQQKDA9Qb2x5Rm9yZ2UgVGVzdHMwHhcNMjYxMjEzMTUwODE3WhcNMzYxMjEwMTUwODE3WjA6MR4wHAYDVQQDDBVQb2x5Rm9yZ2UgVGVzdCBTaWduZXIxGDAWBgNVBAoMD1BvbHlGb3JnZSBUZXN0czBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABLlfOMq2AVpdc0dTO13ToiwKV/UpKoav7YoWRbSDPtHuBAO4OWjQNjjbTQM1APQnUbbdw7ahbGfe/qiOymnsecSjUDBOMB0GA1UdDgQWBBTR2yK+abfIAlMkCY1J9WXlW5yJszAfBgNVHSMEGDAWgBTR2yK+abfIAlMkCY1J9WXlW5yJszAMBgNVHRMBAf8EAjAAMAoGCCqGSM49BAMCA0cAMEQCIFVm6mm8iBsT+9B1wvqiJY33BtX++TydX4rJCcg8Js+7AiAGS2TlxwsPphol+AkQJ6d9ciyP/kOjGXrOcwXNTFbCLQ==");
    private static final byte[] GUID = {
            0x33, 0x22, 0x11, 0x00, 0x55, 0x44, 0x77, 0x66,
            (byte) 0x88, (byte) 0x99, (byte) 0xaa, (byte) 0xbb, (byte) 0xcc, (byte) 0xdd, (byte) 0xee, (byte) 0xff,
    };

    private static final class Options {
        boolean pe32;
        int machine = 0x8664;
        int characteristics = 0x0022;
        int dllCharacteristics = 0x8160;
        long timestamp = 0x60000000L;
        long entryPoint = 0x1000;
        boolean withImports = true;
        boolean withExports = true;
        boolean withDebug = true;
        boolean withSecurity = true;
        String extraName;
        byte[] extraData;
        long extraVirtualAddress;
        long extraRawOffset;
        long extraFlags;
    }

    private static void u16(byte[] data, int offset, int value) {
        data[offset] = (byte) value;
        data[offset + 1] = (byte) (value >> 8);
    }

    private static void u32(byte[] data, int offset, long value) {
        data[offset] = (byte) value;
        data[offset + 1] = (byte) (value >> 8);
        data[offset + 2] = (byte) (value >> 16);
        data[offset + 3] = (byte) (value >> 24);
    }

    private static void u64(byte[] data, int offset, long value) {
        u32(data, offset, value & 0xffffffffL);
        u32(data, offset + 4, (value >>> 32) & 0xffffffffL);
    }

    private static byte[] cString(String value) {
        byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
        return Arrays.copyOf(bytes, bytes.length + 1);
    }

    private static void put(byte[] target, int offset, byte[] value) {
        System.arraycopy(value, 0, target, offset, value.length);
    }

    private static void putAscii(byte[] target, int offset, String value) {
        put(target, offset, value.getBytes(StandardCharsets.ISO_8859_1));
    }

    private static byte[] concat(byte[]... parts) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            if (part != null) out.write(part, 0, part.length);
        }
        return out.toByteArray();
    }

    private static void writeSection(byte[] headers, int entry, String name, long virtualSize,
                                     long virtualAddress, long rawSize, long rawOffset, long flags) {
        putAscii(headers, entry, name);
        u32(headers, entry + 8, virtualSize);
        u32(headers, entry + 12, virtualAddress);
        u32(headers, entry + 16, rawSize);
        u32(headers, entry + 20, rawOffset);
        u32(headers, entry + 36, flags);
    }

    private static byte[] buildPe(Options options) {
        boolean is64 = !options.pe32;
        int optionalSize = is64 ? 240 : 224;
        byte[] headers = new byte[0x400];
        headers[0] = 'M';
        headers[1] = 'Z';
        u32(headers, 0x3c, 0x80);
        headers[0x80] = 'P';
        headers[0x81] = 'E';
        u16(headers, 0x84, options.machine);
        u16(headers, 0x86, options.extraData == null ? 2 : 3);
        u32(headers, 0x88, options.timestamp);
        u16(headers, 0x94, optionalSize);
        u16(headers, 0x96, options.characteristics);

        int optional = 0x98;
        u16(headers, optional, is64 ? 0x20b : 0x10b);
        headers[optional + 2] = 14;
        u32(headers, optional + 16, options.entryPoint);
        if (is64) u64(headers, optional + 24, 0x140000000L);
        else u32(headers, optional + 28, 0x400000L);
        u32(headers, optional + 32, 0x1000);
        u32(headers, optional + 36, 0x200);
        u16(headers, optional + 40, 6);
        u16(headers, optional + 48, 6);
        u32(headers, optional + 56, 0x4000);
        u32(headers, optional + 60, 0x400);
        u32(headers, optional + 64, 0x1234);
        u16(headers, optional + 68, 3);
        u16(headers, optional + 70, options.dllCharacteristics);
        u32(headers, optional + (is64 ? 108 : 92), 16);
        int directories = optional + (is64 ? 112 : 96);
        if (options.withExports) {
            u32(headers, directories, 0x2000);
            u32(headers, directories + 4, 0x100);
        }
        if (options.withImports) {
            u32(headers, directories + 8, 0x2100);
            u32(headers, directories + 12, 0x100);
        }
        if (options.withDebug) {
            u32(headers, directories + 48, 0x2200);
            u32(headers, directories + 52, 28);
        }

        int table = optional + optionalSize;
        writeSection(headers, table, ".text", 0x200, 0x1000, 0x200, 0x400, 0x60000020L);
        writeSection(headers, table + 40, ".rdata", 0x400, 0x2000, 0x400, 0x600, 0x40000040L);
        if (options.extraData != null) {
            writeSection(headers, table + 80, options.extraName, options.extraData.length,
                    options.extraVirtualAddress, options.extraData.length, options.extraRawOffset, options.extraFlags);
        }

        byte[] text = new byte[0x200];
        Arrays.fill(text, (byte) 0x90);
        putAscii(text, 0x10, "Hello from .text");
        putAscii(text, 0x40, "https://example.com/update");

        byte[] rdata = new byte[0x400];
        u32(rdata, 0x0c, 0x2040);
        u32(rdata, 0x10, 1);
        u32(rdata, 0x14, 2);
        u32(rdata, 0x18, 2);
        u32(rdata, 0x1c, 0x2060);
        u32(rdata, 0x20, 0x2070);
        u32(rdata, 0x24, 0x2080);
        put(rdata, 0x40, cString("demo.dll"));
        u32(rdata, 0x60, 0x1000);
        u32(rdata, 0x64, 0x2088);
        u32(rdata, 0x70, 0x2098);
        u32(rdata, 0x74, 0x20a0);
        u16(rdata, 0x80, 0);
        u16(rdata, 0x82, 1);
        put(rdata, 0x88, cString("OTHER.Function"));
        put(rdata, 0x98, cString("Alpha"));
        put(rdata, 0xa0, cString("Beta"));

        u32(rdata, 0x100, 0x2140);
        u32(rdata, 0x10c, 0x2180);
        u32(rdata, 0x110, 0x21a0);
        int pointerSize = is64 ? 8 : 4;
        if (is64) {
            u64(rdata, 0x140, 0x21c0L);
            u64(rdata, 0x140 + pointerSize, 0x21d0L);
            u64(rdata, 0x140 + pointerSize * 2, 0x8000000000000001L);
        } else {
            u32(rdata, 0x140, 0x21c0L);
            u32(rdata, 0x140 + pointerSize, 0x21d0L);
            u32(rdata, 0x140 + pointerSize * 2, 0x80000001L);
        }
        put(rdata, 0x180, cString("KERNEL32.dll"));
        put(rdata, 0x1c2, cString("CreateFileW"));
        put(rdata, 0x1d2, cString("MessageBoxW"));

        byte[] codeView = concat("RSDS".getBytes(StandardCharsets.ISO_8859_1), GUID,
                new byte[]{7, 0, 0, 0}, cString("C:\\build\\demo.pdb"));
        u32(rdata, 0x204, options.timestamp);
        u32(rdata, 0x20c, 2);
        u32(rdata, 0x210, codeView.length);
        u32(rdata, 0x214, 0x2240);
        u32(rdata, 0x218, 0x840);
        put(rdata, 0x240, codeView);
        put(rdata, 0x300, "WideString\0".getBytes(StandardCharsets.UTF_16LE));

        byte[] image = concat(headers, text, rdata, options.extraData);
        if (!options.withSecurity) return image;
        byte[] certificate = new byte[8];
        u32(certificate, 0, 8 + CERTIFICATE.length);
        u16(certificate, 4, 0x0200);
        u16(certificate, 6, 2);
        byte[] result = concat(image, certificate, CERTIFICATE);
        u32(result, directories + 32, image.length);
        u32(result, directories + 36, 8 + CERTIFICATE.length);
        return result;
    }

    private static boolean hasIndicator(PeAnalyzer.Report report, String key) {
        for (PeAnalyzer.Indicator indicator : report.indicators) {
            if (indicator.key.equals(key)) return true;
        }
        return false;
    }

    private static String expectCode(byte[] image, String code) {
        try {
            PeAnalyzer.analyzeBytes(image, "bad.exe");
            fail("expected " + code);
            return "";
        } catch (IOException error) {
            assertTrue(error instanceof PeAnalyzer.PeException);
            assertEquals(code, ((PeAnalyzer.PeException) error).code);
            return error.getMessage();
        }
    }

    @Test
    public void parsesHeadersSectionsImportsExportsDebugSignatureAndStrings() throws Exception {
        byte[] image = buildPe(new Options());
        PeAnalyzer.Report report = PeAnalyzer.analyzeBytes(image, "demo.exe");
        assertEquals("demo.exe", report.fileName);
        assertEquals(image.length, report.fileSize);
        assertEquals(32, report.md5.length());
        assertEquals(64, report.sha256.length());
        assertEquals("PE32+", report.format);
        assertEquals("x64 (AMD64)", report.machineName);
        assertEquals(2, report.sectionCount);
        assertEquals("2021-01-14T08:25:36.000Z", report.timeDateStampIso);
        assertEquals(Arrays.asList("EXECUTABLE_IMAGE", "LARGE_ADDRESS_AWARE"), report.characteristicFlags);
        assertEquals(0x1000L, report.entryPointRva);
        assertEquals("0x0000000140000000", report.imageBase);
        assertEquals("Windows console", report.subsystemName);
        assertEquals(Arrays.asList("HIGH_ENTROPY_VA", "DYNAMIC_BASE (ASLR)", "NX_COMPAT (DEP)", "TERMINAL_SERVER_AWARE"),
                report.dllCharacteristicFlags);
        assertEquals(16, report.directories.size());
        assertEquals("Export", report.directories.get(0).name);

        assertEquals(Arrays.asList(".text", ".rdata"), Arrays.asList(
                report.sections.get(0).name, report.sections.get(1).name));
        assertEquals(0x1000L, report.sections.get(0).virtualAddress);
        assertEquals(0x400L, report.sections.get(0).rawOffset);
        assertTrue(report.sections.get(0).entropy < 1);
        assertTrue(report.sections.get(1).entropy > 0 && report.sections.get(1).entropy < 8);
        assertTrue(report.sections.get(0).flags.contains("MEM_EXECUTE"));

        assertEquals(1, report.imports.size());
        PeAnalyzer.ImportDll dll = report.imports.get(0);
        assertEquals("KERNEL32.dll", dll.name);
        assertEquals(3, dll.total);
        assertEquals(1, dll.ordinalCount);
        assertEquals(Arrays.asList("CreateFileW", "MessageBoxW", "#1"), dll.functions);
        assertEquals(3, report.importFunctionCount);
        assertNull(report.importsError);

        assertTrue(report.exportsPresent);
        assertEquals("demo.dll", report.exportDllName);
        assertEquals(1, report.exportOrdinalBase);
        assertEquals(2, report.exportFunctionCount);
        assertEquals(2, report.exportNames.size());
        assertEquals("Alpha", report.exportNames.get(0).name);
        assertEquals(1, report.exportNames.get(0).ordinal);
        assertEquals("Beta", report.exportNames.get(1).name);
        assertEquals(2, report.exportNames.get(1).ordinal);
        assertEquals(1, report.forwarderCount);
        assertEquals(Arrays.asList("OTHER.Function"), report.forwarders);

        assertEquals(1, report.debugEntries.size());
        assertEquals("CODEVIEW", report.debugEntries.get(0).typeName);
        assertEquals("C:\\build\\demo.pdb", report.pdbPath);
        assertEquals("00112233-4455-6677-8899-AABBCCDDEEFF", report.pdbGuid);
        assertEquals(7, report.pdbAge);

        assertTrue(report.securityPresent);
        assertEquals("WIN_CERT_REVISION_2_0", report.securityRevision);
        assertEquals("WIN_CERT_TYPE_PKCS_SIGNED_DATA", report.securityType);
        assertEquals(1, report.certificates.size());
        assertTrue(report.certificates.get(0).subject.contains("PolyForge Test Signer"));

        assertTrue(report.stringTotal > 5);
        assertTrue(report.stringUrls >= 1);
        assertTrue(report.strings.contains("Hello from .text"));
        assertTrue(report.strings.contains("KERNEL32.dll"));
        assertTrue(report.strings.contains("WideString"));

        assertTrue(hasIndicator(report, "indicator.signed"));
        assertTrue(hasIndicator(report, "indicator.pdb"));
        assertTrue(hasIndicator(report, "indicator.noCfg"));
        assertFalse(hasIndicator(report, "indicator.noAslr"));
        assertFalse(hasIndicator(report, "indicator.noImports"));

        String chinese = PeReportText.format(report, true);
        assertTrue(chinese.contains("【文件】"));
        assertTrue(chinese.contains("demo.exe"));
        assertTrue(chinese.contains("KERNEL32.dll"));
        String english = PeReportText.format(report, false);
        assertTrue(english.contains("[File]"));
        assertTrue(english.contains("Read-only static analysis"));
    }

    @Test
    public void parsesThirtyTwoBitThunksAndOrdinals() throws Exception {
        Options options = new Options();
        options.pe32 = true;
        options.machine = 0x014c;
        PeAnalyzer.Report report = PeAnalyzer.analyzeBytes(buildPe(options), "legacy.exe");
        assertEquals("PE32", report.format);
        assertEquals("x86 (i386)", report.machineName);
        assertEquals("0x00400000", report.imageBase);
        assertEquals(Arrays.asList("CreateFileW", "MessageBoxW", "#1"), report.imports.get(0).functions);
    }

    @Test
    public void raisesHeuristicIndicatorsForPackedImages() throws Exception {
        byte[] every = new byte[8192];
        for (int index = 0; index < every.length; index++) every[index] = (byte) (index % 256);
        Options options = new Options();
        options.dllCharacteristics = 0;
        options.withImports = false;
        options.withExports = false;
        options.withDebug = false;
        options.withSecurity = false;
        options.timestamp = 0;
        options.entryPoint = 0x9000;
        options.extraName = "UPX0";
        options.extraData = every;
        options.extraVirtualAddress = 0x3000;
        options.extraRawOffset = 0xa00;
        options.extraFlags = 0xe0000080L;
        PeAnalyzer.Report report = PeAnalyzer.analyzeBytes(buildPe(options), "packed.exe");
        assertEquals("UPX0", report.sections.get(2).name);
        assertEquals(Double.valueOf(8.0), report.sections.get(2).entropy);
        for (String key : new String[]{"indicator.packerSection", "indicator.highEntropy", "indicator.noImports",
                "indicator.noAslr", "indicator.noDep", "indicator.noTimestamp", "indicator.entryOutsideCode"}) {
            assertTrue("missing " + key, hasIndicator(report, key));
        }
        assertFalse(report.securityPresent);
        assertFalse(report.exportsPresent);
        assertTrue(report.debugEntries.isEmpty());
    }

    @Test
    public void rejectsFilesThatAreNotPortableExecutables() {
        expectCode(new byte[10], "PE_NOT_PE");
        byte[] text = new byte[184];
        putAscii(text, 0, "PK not a pe file at all, just text padding ");
        expectCode(text, "PE_NOT_PE");

        byte[] badOffset = buildPe(new Options());
        u32(badOffset, 0x3c, 0x7fffffffL);
        expectCode(badOffset, "PE_INVALID");

        byte[] noSignature = buildPe(new Options());
        noSignature[0x80] = 'X';
        noSignature[0x81] = 'X';
        expectCode(noSignature, "PE_INVALID");

        expectCode(Arrays.copyOf(buildPe(new Options()), 0x100), "PE_TRUNCATED");

        byte[] rom = buildPe(new Options());
        u16(rom, 0x98, 0x107);
        expectCode(rom, "PE_UNSUPPORTED");

        byte[] tooManySections = buildPe(new Options());
        u16(tooManySections, 0x86, 5000);
        expectCode(tooManySections, "PE_INVALID");
    }

    @Test
    public void degradesGracefullyOnTruncatedImages() throws Exception {
        Options options = new Options();
        options.withSecurity = false;
        byte[] image = Arrays.copyOf(buildPe(options), 0x300);
        PeAnalyzer.Report report = PeAnalyzer.analyzeBytes(image, "cut.exe");
        assertEquals(2, report.sections.size());
        assertNull(report.sections.get(0).entropy);
        assertNotNull(report.importsError);
        assertTrue(report.imports.isEmpty());
    }

    @Test
    public void analyzesFilesWithRealNamesAndDigests() throws Exception {
        File directory = Files.createTempDirectory("polyforge-pe-").toFile();
        File file = new File(directory, "sample.dll");
        try {
            Options options = new Options();
            options.characteristics = 0x2022;
            byte[] image = buildPe(options);
            try (FileOutputStream output = new FileOutputStream(file)) {
                output.write(image);
            }
            PeAnalyzer.Report report = PeAnalyzer.analyzeFile(file, file.getName());
            assertEquals("sample.dll", report.fileName);
            assertEquals(toHex(MessageDigest.getInstance("MD5").digest(image)), report.md5);
            assertEquals(toHex(MessageDigest.getInstance("SHA-256").digest(image)), report.sha256);
            assertTrue(report.characteristicFlags.contains("DLL"));
            assertTrue(hasIndicator(report, "indicator.exports"));
        } finally {
            file.delete();
            directory.delete();
        }
    }

    private static String toHex(byte[] hash) {
        StringBuilder value = new StringBuilder();
        for (byte item : hash) value.append(String.format("%02x", item & 0xff));
        return value.toString();
    }
}
