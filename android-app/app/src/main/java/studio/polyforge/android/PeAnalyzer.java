package studio.polyforge.android;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Read-only static analysis of Windows PE (Portable Executable) images.
 * Nothing is executed, modified, unpacked, or uploaded. Free of Android APIs so it can be unit tested.
 */
final class PeAnalyzer {
    static final long MAX_BYTES = 512L * 1024L * 1024L;
    private static final int CHUNK = 1024 * 1024;
    private static final int MAX_SECTIONS = 4096;
    private static final int MAX_IMPORT_DLLS = 512;
    private static final int MAX_FUNCTIONS_PER_DLL = 16384;
    private static final int MAX_IMPORT_NAMES_PER_DLL = 40;
    private static final int MAX_EXPORT_NAMES = 200;
    private static final int MAX_EXPORT_SCAN = 65536;
    private static final int MAX_DEBUG_ENTRIES = 64;
    private static final int MAX_CERTIFICATES = 8;
    private static final int MAX_CERTIFICATE_BLOB = 1024 * 1024;
    private static final int MAX_STRINGS = 150;
    private static final int MAX_STRING_SET = 50000;
    private static final int MAX_STRING_LENGTH = 4096;
    private static final int MIN_STRING_LENGTH = 6;

    private static final DateTimeFormatter ISO = DateTimeFormatter
            .ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC);

    private static final long[] MACHINE_VALUES = {
            0x014c, 0x0166, 0x01a2, 0x01c0, 0x01c2, 0x01c4, 0x01f0, 0x0200, 0x5032, 0x5064, 0x6232, 0x6264, 0x8664, 0xaa64,
    };
    private static final String[] MACHINE_NAMES = {
            "x86 (i386)", "MIPS R4000", "Hitachi SH3", "ARM", "ARM Thumb", "ARM Thumb-2", "PowerPC", "IA-64",
            "RISC-V 32", "RISC-V 64", "LoongArch32", "LoongArch64", "x64 (AMD64)", "ARM64",
    };
    private static final String[] SUBSYSTEM_NAMES = {
            "Unknown", "Native", "Windows GUI", "Windows console", null, "OS/2 console", null, "POSIX console",
            "Native Windows", "Windows CE GUI", "EFI application", "EFI boot service driver", "EFI runtime driver",
            "EFI ROM", "Xbox", null, "Windows boot application",
    };
    private static final int[] COFF_BITS = {
            0x0001, 0x0002, 0x0004, 0x0008, 0x0010, 0x0020, 0x0080, 0x0100, 0x0200, 0x0400, 0x0800, 0x1000, 0x2000, 0x4000, 0x8000,
    };
    private static final String[] COFF_NAMES = {
            "RELOCS_STRIPPED", "EXECUTABLE_IMAGE", "LINE_NUMS_STRIPPED", "LOCAL_SYMS_STRIPPED", "AGGRESSIVE_WS_TRIM",
            "LARGE_ADDRESS_AWARE", "BYTES_REVERSED_LO", "32BIT_MACHINE", "DEBUG_STRIPPED", "REMOVABLE_RUN_FROM_SWAP",
            "NET_RUN_FROM_SWAP", "SYSTEM", "DLL", "UP_SYSTEM_ONLY", "BYTES_REVERSED_HI",
    };
    private static final int[] DLL_BITS = {
            0x0020, 0x0040, 0x0080, 0x0100, 0x0200, 0x0400, 0x0800, 0x1000, 0x2000, 0x4000, 0x8000,
    };
    private static final String[] DLL_NAMES = {
            "HIGH_ENTROPY_VA", "DYNAMIC_BASE (ASLR)", "FORCE_INTEGRITY", "NX_COMPAT (DEP)", "NO_ISOLATION",
            "NO_SEH", "NO_BIND", "APPCONTAINER", "WDM_DRIVER", "GUARD_CF", "TERMINAL_SERVER_AWARE",
    };
    private static final long[] SECTION_BITS = {
            0x00000020L, 0x00000040L, 0x00000080L, 0x00000200L, 0x00000800L, 0x00001000L, 0x00004000L, 0x00008000L,
            0x01000000L, 0x02000000L, 0x04000000L, 0x08000000L, 0x10000000L, 0x20000000L, 0x40000000L, 0x80000000L,
    };
    private static final String[] SECTION_NAMES = {
            "CNT_CODE", "CNT_INITIALIZED_DATA", "CNT_UNINITIALIZED_DATA", "LNK_INFO", "LNK_REMOVE", "LNK_COMDAT",
            "NO_DEFER_SPEC_EXC", "GPREL", "LNK_NRELOC_OVFL", "MEM_DISCARDABLE", "MEM_NOT_CACHED", "MEM_NOT_PAGED",
            "MEM_SHARED", "MEM_EXECUTE", "MEM_READ", "MEM_WRITE",
    };
    private static final String[] DATA_DIRECTORIES = {
            "Export", "Import", "Resource", "Exception", "Security", "Relocation", "Debug", "Architecture",
            "GlobalPtr", "TLS", "LoadConfig", "BoundImport", "IAT", "DelayImport", "CLR Runtime", "Reserved",
    };
    private static final String[] PACKER_SECTIONS = {
            "UPX0", "UPX1", "UPX2", ".UPX0", ".UPX1", ".aspack", ".adata", ".themida", ".vmp0", ".vmp1",
            ".vmp2", ".petite", ".nsp0", ".nsp1", ".enigma1", ".enigma2", "MPRESS1", "MPRESS2",
            ".Upack", ".perplex", ".boom", ".yP", "BitArts", "!EPack", ".gentee", ".mackt", ".svkp",
            ".taz", ".winlice", ".pklstb", ".ccg", "PELock", ".RLPack", ".spack", ".neolit", ".ndata",
    };

    private PeAnalyzer() {
    }

    static final class PeException extends IOException {
        private static final long serialVersionUID = 1L;
        final String code;

        PeException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    interface Source {
        long size();

        byte[] read(long offset, int length) throws IOException;
    }

    static final class ByteSource implements Source {
        private final byte[] data;

        ByteSource(byte[] data) {
            this.data = data;
        }

        @Override
        public long size() {
            return data.length;
        }

        @Override
        public byte[] read(long offset, int length) throws IOException {
            if (offset < 0 || length < 0 || offset + length > data.length) {
                throw new PeException("PE_TRUNCATED", "The file ends before the PE structure that was expected there.");
            }
            byte[] slice = new byte[length];
            System.arraycopy(data, (int) offset, slice, 0, length);
            return slice;
        }
    }

    static final class FileSource implements Source {
        private final RandomAccessFile file;
        private final long size;

        FileSource(File file) throws IOException {
            this.file = new RandomAccessFile(file, "r");
            this.size = this.file.length();
        }

        @Override
        public long size() {
            return size;
        }

        @Override
        public byte[] read(long offset, int length) throws IOException {
            if (offset < 0 || length < 0 || offset + length > size) {
                throw new PeException("PE_TRUNCATED", "The file ends before the PE structure that was expected there.");
            }
            byte[] buffer = new byte[length];
            if (length == 0) return buffer;
            file.seek(offset);
            file.readFully(buffer);
            return buffer;
        }

        void close() throws IOException {
            file.close();
        }
    }

    static final class Directory {
        String name;
        long rva;
        long size;
    }

    static final class Section {
        String name;
        long virtualSize;
        long virtualAddress;
        long rawSize;
        long rawOffset;
        long characteristics;
        List<String> flags = new ArrayList<>();
        Double entropy;
    }

    static final class ImportDll {
        String name = "";
        List<String> functions = new ArrayList<>();
        int ordinalCount;
        int total;
    }

    static final class ExportName {
        String name;
        int ordinal;
    }

    static final class DebugEntry {
        long type;
        String typeName;
        long size;
    }

    static final class Certificate {
        String subject;
        String issuer;
        String validFrom;
        String validTo;
        String sha256;
    }

    static final class Indicator {
        final String level;
        final String key;
        final String detail;

        Indicator(String level, String key, String detail) {
            this.level = level;
            this.key = key;
            this.detail = detail;
        }
    }

    static final class Report {
        String fileName;
        long fileSize;
        String md5;
        String sha256;
        long peHeaderOffset;
        int machine;
        String machineName;
        int sectionCount;
        long timeDateStamp;
        String timeDateStampIso;
        int characteristics;
        List<String> characteristicFlags = new ArrayList<>();
        String format;
        String linkerVersion;
        long entryPointRva;
        String imageBase;
        long sectionAlignment;
        long fileAlignment;
        long sizeOfImage;
        long sizeOfHeaders;
        long checksum;
        int subsystem;
        String subsystemName;
        int dllCharacteristics;
        List<String> dllCharacteristicFlags = new ArrayList<>();
        List<Directory> directories = new ArrayList<>();
        List<Section> sections = new ArrayList<>();
        List<ImportDll> imports = new ArrayList<>();
        long importFunctionCount;
        boolean importsTruncated;
        String importsError;
        boolean exportsPresent;
        String exportDllName = "";
        long exportOrdinalBase;
        long exportFunctionCount;
        long exportNameCount;
        List<ExportName> exportNames = new ArrayList<>();
        List<String> forwarders = new ArrayList<>();
        long forwarderCount;
        boolean exportsTruncated;
        String exportsError;
        List<DebugEntry> debugEntries = new ArrayList<>();
        String pdbPath = "";
        String pdbGuid = "";
        long pdbAge = -1;
        String debugError;
        boolean securityPresent;
        long securitySize;
        String securityRevision = "";
        String securityType = "";
        List<Certificate> certificates = new ArrayList<>();
        String securityNote = "";
        long stringTotal;
        long stringDistinct;
        int stringUrls;
        List<String> strings = new ArrayList<>();
        List<Indicator> indicators = new ArrayList<>();
    }

    private static final class StringScanner {
        private final StringBuilder ascii = new StringBuilder();
        private final StringBuilder wide = new StringBuilder();
        private int pending = -1;
        long total;
        int urls;
        final Set<String> seen = new LinkedHashSet<>();
        final List<String> sample = new ArrayList<>();

        private void commit(String value) {
            total++;
            String lower = value.toLowerCase(Locale.ROOT);
            if (lower.startsWith("http://") || lower.startsWith("https://")) urls++;
            if (seen.size() < MAX_STRING_SET) seen.add(value);
            if (sample.size() < MAX_STRINGS && !sample.contains(value)) sample.add(value);
        }

        private void commitAscii() {
            if (ascii.length() >= MIN_STRING_LENGTH) commit(ascii.toString());
            ascii.setLength(0);
        }

        private void commitWide() {
            if (wide.length() >= MIN_STRING_LENGTH) commit(wide.toString());
            wide.setLength(0);
        }

        void feed(byte[] chunk) {
            for (byte item : chunk) {
                int value = item & 0xff;
                if (value >= 0x20 && value <= 0x7e) {
                    ascii.append((char) value);
                    if (ascii.length() >= MAX_STRING_LENGTH) commitAscii();
                } else {
                    commitAscii();
                }
                if (pending >= 0) {
                    if (value == 0 && pending >= 0x20 && pending <= 0x7e) {
                        wide.append((char) pending);
                        if (wide.length() >= MAX_STRING_LENGTH) commitWide();
                    } else {
                        commitWide();
                    }
                    pending = -1;
                } else {
                    pending = value;
                }
            }
        }

        void finish() {
            commitAscii();
            commitWide();
            pending = -1;
        }
    }

    private static int u16(byte[] data, int offset) {
        return (data[offset] & 0xff) | ((data[offset + 1] & 0xff) << 8);
    }

    private static long u32(byte[] data, int offset) {
        return (data[offset] & 0xffL) | ((data[offset + 1] & 0xffL) << 8)
                | ((data[offset + 2] & 0xffL) << 16) | ((data[offset + 3] & 0xffL) << 24);
    }

    private static long le64(byte[] data, int offset) {
        return (data[offset] & 0xffL) | ((data[offset + 1] & 0xffL) << 8) | ((data[offset + 2] & 0xffL) << 16)
                | ((data[offset + 3] & 0xffL) << 24) | ((data[offset + 4] & 0xffL) << 32)
                | ((data[offset + 5] & 0xffL) << 40) | ((data[offset + 6] & 0xffL) << 48)
                | ((data[offset + 7] & 0xffL) << 56);
    }

    private static String hex(long value, int width) {
        return String.format(Locale.ROOT, "0x%0" + width + "x", value);
    }

    private static String hex64(long value) {
        return String.format(Locale.ROOT, "0x%016x", value);
    }

    private static String printable(String text) {
        return text.replaceAll("[^\\x20-\\x7e\\t]", "?");
    }

    private static List<String> decodeFlags(int value, int[] bits, String[] names) {
        List<String> flags = new ArrayList<>();
        for (int index = 0; index < bits.length; index++) {
            if ((value & bits[index]) != 0) flags.add(names[index]);
        }
        return flags;
    }

    private static List<String> decodeFlags(long value, long[] bits, String[] names) {
        List<String> flags = new ArrayList<>();
        for (int index = 0; index < bits.length; index++) {
            if ((value & bits[index]) != 0L) flags.add(names[index]);
        }
        return flags;
    }

    private static boolean contains(String[] values, String value) {
        for (String item : values) {
            if (item.equals(value)) return true;
        }
        return false;
    }

    private static String digest(byte[] data, String algorithm) {
        try {
            MessageDigest digest = MessageDigest.getInstance(algorithm);
            byte[] hash = digest.digest(data);
            StringBuilder value = new StringBuilder(hash.length * 2);
            for (byte item : hash) value.append(String.format(Locale.ROOT, "%02x", item & 0xff));
            return value.toString();
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String[] hashFile(File file) throws IOException {
        try {
            MessageDigest md5 = MessageDigest.getInstance("MD5");
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[CHUNK];
            try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
                int read;
                while ((read = input.read(buffer)) != -1) {
                    md5.update(buffer, 0, read);
                    sha256.update(buffer, 0, read);
                }
            }
            return new String[]{toHex(md5.digest()), toHex(sha256.digest())};
        } catch (GeneralSecurityException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String toHex(byte[] hash) {
        StringBuilder value = new StringBuilder(hash.length * 2);
        for (byte item : hash) value.append(String.format(Locale.ROOT, "%02x", item & 0xff));
        return value.toString();
    }

    private static void scanStrings(Source source, Report report) throws IOException {
        StringScanner scanner = new StringScanner();
        for (long offset = 0; offset < source.size(); offset += CHUNK) {
            scanner.feed(source.read(offset, (int) Math.min(CHUNK, source.size() - offset)));
        }
        scanner.finish();
        report.stringTotal = scanner.total;
        report.stringDistinct = scanner.seen.size();
        report.stringUrls = scanner.urls;
        report.strings.addAll(scanner.sample);
    }

    private static Double entropyOf(Source source, long offset, long length) throws IOException {
        if (length <= 0) return null;
        long[] histogram = new long[256];
        long counted = 0;
        for (long position = offset; position < offset + length; position += CHUNK) {
            byte[] chunk = source.read(position, (int) Math.min(CHUNK, offset + length - position));
            for (byte item : chunk) histogram[item & 0xff]++;
            counted += chunk.length;
        }
        if (counted == 0) return null;
        double entropy = 0;
        for (long count : histogram) {
            if (count == 0) continue;
            double probability = (double) count / counted;
            entropy -= probability * (Math.log(probability) / Math.log(2));
        }
        return Math.round(entropy * 1000.0) / 1000.0;
    }

    private static Long rvaToOffset(long rva, List<Section> sections, long sizeOfHeaders, long size) {
        if (rva < sizeOfHeaders) return rva < size ? rva : null;
        for (Section section : sections) {
            long span = Math.max(section.virtualSize, section.rawSize);
            if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
                long offset = section.rawOffset + (rva - section.virtualAddress);
                return offset >= 0 && offset < size ? offset : null;
            }
        }
        return null;
    }

    private static String readCString(Source source, long offset, int limit) throws IOException {
        if (offset < 0 || offset >= source.size()) return "";
        int length = (int) Math.min(limit, source.size() - offset);
        byte[] data = source.read(offset, length);
        int end = 0;
        while (end < data.length && data[end] != 0) end++;
        return printable(new String(data, 0, end, StandardCharsets.UTF_8));
    }

    private static void parseImports(Source source, Directory directory, List<Section> sections,
                                     long sizeOfHeaders, boolean is64, Report report) throws IOException {
        if (directory == null || directory.rva == 0 || directory.size == 0) return;
        Long tableOffset = rvaToOffset(directory.rva, sections, sizeOfHeaders, source.size());
        if (tableOffset == null) {
            report.importsError = "The import directory points outside the mapped sections.";
            return;
        }
        int pointerSize = is64 ? 8 : 4;
        long ordinalFlag = is64 ? (1L << 63) : (1L << 31);
        for (int index = 0; index < MAX_IMPORT_DLLS; index++) {
            long offset = tableOffset + (long) index * 20;
            if (offset + 20 > source.size()) {
                report.importsError = "The import descriptor table is truncated.";
                break;
            }
            byte[] descriptor = source.read(offset, 20);
            long originalFirstThunk = u32(descriptor, 0);
            long nameRva = u32(descriptor, 12);
            long firstThunk = u32(descriptor, 16);
            if (originalFirstThunk == 0 && nameRva == 0 && firstThunk == 0) break;
            ImportDll dll = new ImportDll();
            Long dllNameOffset = rvaToOffset(nameRva, sections, sizeOfHeaders, source.size());
            dll.name = dllNameOffset == null ? "" : readCString(source, dllNameOffset, 512);
            Long thunkOffset = rvaToOffset(originalFirstThunk != 0 ? originalFirstThunk : firstThunk,
                    sections, sizeOfHeaders, source.size());
            if (thunkOffset == null) {
                report.importsError = "An import thunk array points outside the mapped sections.";
                report.imports.add(dll);
                continue;
            }
            long position = thunkOffset;
            while (dll.total < MAX_FUNCTIONS_PER_DLL) {
                if (position + pointerSize > source.size()) {
                    report.importsError = "An import thunk array is truncated.";
                    break;
                }
                byte[] block = source.read(position, (int) Math.min(4096, source.size() - position));
                boolean finished = false;
                for (int cursor = 0; cursor + pointerSize <= block.length; cursor += pointerSize) {
                    long value = is64 ? le64(block, cursor) : u32(block, cursor);
                    if (value == 0) {
                        finished = true;
                        break;
                    }
                    dll.total++;
                    report.importFunctionCount++;
                    if (dll.functions.size() >= MAX_IMPORT_NAMES_PER_DLL) continue;
                    if ((value & ordinalFlag) != 0) {
                        dll.ordinalCount++;
                        dll.functions.add("#" + (value & 0xffff));
                    } else {
                        Long nameOffset = rvaToOffset(value & 0x7fffffffL, sections, sizeOfHeaders, source.size());
                        String function = nameOffset == null ? "" : readCString(source, nameOffset + 2, 512);
                        dll.functions.add(function.isEmpty() ? "(unresolved)" : function);
                    }
                }
                if (finished) break;
                position += block.length - (block.length % pointerSize);
            }
            if (dll.total >= MAX_FUNCTIONS_PER_DLL) report.importsTruncated = true;
            report.imports.add(dll);
        }
        if (report.imports.size() >= MAX_IMPORT_DLLS) report.importsTruncated = true;
    }

    private static void parseExports(Source source, Directory directory, List<Section> sections,
                                     long sizeOfHeaders, Report report) throws IOException {
        if (directory == null || directory.rva == 0 || directory.size == 0) return;
        Long offset = rvaToOffset(directory.rva, sections, sizeOfHeaders, source.size());
        if (offset == null || offset + 40 > source.size()) {
            report.exportsError = "The export directory points outside the mapped sections.";
            return;
        }
        byte[] table = source.read(offset, 40);
        report.exportsPresent = true;
        Long dllNameOffset = rvaToOffset(u32(table, 12), sections, sizeOfHeaders, source.size());
        report.exportDllName = dllNameOffset == null ? "" : readCString(source, dllNameOffset, 512);
        report.exportOrdinalBase = u32(table, 16);
        report.exportFunctionCount = u32(table, 20);
        report.exportNameCount = u32(table, 24);
        long functionsRva = u32(table, 28);
        long namesRva = u32(table, 32);
        long ordinalsRva = u32(table, 36);
        Long namesOffset = rvaToOffset(namesRva, sections, sizeOfHeaders, source.size());
        Long ordinalsOffset = rvaToOffset(ordinalsRva, sections, sizeOfHeaders, source.size());
        int listed = (int) Math.min(report.exportNameCount, MAX_EXPORT_NAMES);
        if (listed > 0 && namesOffset != null && ordinalsOffset != null
                && namesOffset + (long) listed * 4 <= source.size()
                && ordinalsOffset + (long) listed * 2 <= source.size()) {
            byte[] nameRvas = source.read(namesOffset, listed * 4);
            byte[] ordinals = source.read(ordinalsOffset, listed * 2);
            for (int index = 0; index < listed; index++) {
                Long nameOffset = rvaToOffset(u32(nameRvas, index * 4), sections, sizeOfHeaders, source.size());
                String name = nameOffset == null ? "" : readCString(source, nameOffset, 512);
                ExportName item = new ExportName();
                item.name = name.isEmpty() ? "(unresolved)" : name;
                item.ordinal = (int) (report.exportOrdinalBase + u16(ordinals, index * 2));
                report.exportNames.add(item);
            }
        }
        if (report.exportNameCount > MAX_EXPORT_NAMES) report.exportsTruncated = true;
        Long functionsOffset = rvaToOffset(functionsRva, sections, sizeOfHeaders, source.size());
        int scanned = (int) Math.min(report.exportFunctionCount, MAX_EXPORT_SCAN);
        if (functionsOffset != null && scanned > 0 && functionsOffset + (long) scanned * 4 <= source.size()) {
            byte[] functions = source.read(functionsOffset, scanned * 4);
            for (int index = 0; index < scanned; index++) {
                long rva = u32(functions, index * 4);
                if (rva >= directory.rva && rva < directory.rva + directory.size) {
                    report.forwarderCount++;
                    if (report.forwarders.size() < 20) {
                        Long forwarderOffset = rvaToOffset(rva, sections, sizeOfHeaders, source.size());
                        report.forwarders.add(forwarderOffset == null ? "" : readCString(source, forwarderOffset, 512));
                    }
                }
            }
        }
    }

    private static String formatGuid(byte[] data, int offset) {
        StringBuilder value = new StringBuilder();
        value.append(String.format(Locale.ROOT, "%08x", u32(data, offset)));
        value.append('-').append(String.format(Locale.ROOT, "%04x", u16(data, offset + 4)));
        value.append('-').append(String.format(Locale.ROOT, "%04x", u16(data, offset + 6)));
        value.append('-');
        for (int index = 8; index < 10; index++) value.append(String.format(Locale.ROOT, "%02x", data[offset + index] & 0xff));
        value.append('-');
        for (int index = 10; index < 16; index++) value.append(String.format(Locale.ROOT, "%02x", data[offset + index] & 0xff));
        return value.toString().toUpperCase(Locale.ROOT);
    }

    private static String debugTypeName(long type) {
        switch ((int) type) {
            case 0: return "UNKNOWN";
            case 1: return "COFF";
            case 2: return "CODEVIEW";
            case 3: return "FPO";
            case 4: return "MISC";
            case 5: return "EXCEPTION";
            case 6: return "FIXUP";
            case 7: return "OMAP_TO_SRC";
            case 8: return "OMAP_FROM_SRC";
            case 9: return "BORLAND";
            case 10: return "RESERVED10";
            case 11: return "CLSID";
            case 12: return "VC_FEATURE";
            case 13: return "POGO";
            case 14: return "ILTCG";
            case 16: return "REPRO";
            case 20: return "EX_DLLCHARACTERISTICS";
            default: return "TYPE_" + type;
        }
    }

    private static void parseDebug(Source source, Directory directory, List<Section> sections,
                                   long sizeOfHeaders, Report report) throws IOException {
        if (directory == null || directory.rva == 0 || directory.size == 0) return;
        Long offset = rvaToOffset(directory.rva, sections, sizeOfHeaders, source.size());
        if (offset == null) {
            report.debugError = "The debug directory points outside the mapped sections.";
            return;
        }
        int count = (int) Math.min(directory.size / 28, MAX_DEBUG_ENTRIES);
        for (int index = 0; index < count; index++) {
            long entryOffset = offset + (long) index * 28;
            if (entryOffset + 28 > source.size()) {
                report.debugError = "The debug directory is truncated.";
                break;
            }
            byte[] entry = source.read(entryOffset, 28);
            long type = u32(entry, 12);
            long sizeOfData = u32(entry, 16);
            long pointer = u32(entry, 24);
            DebugEntry item = new DebugEntry();
            item.type = type;
            item.typeName = debugTypeName(type);
            item.size = sizeOfData;
            report.debugEntries.add(item);
            if (type == 2 && pointer != 0 && sizeOfData >= 24 && pointer + sizeOfData <= source.size()
                    && report.pdbPath.isEmpty()) {
                byte[] data = source.read(pointer, (int) Math.min(sizeOfData, 1024));
                long signature = u32(data, 0);
                if (signature == 0x53445352L) {
                    report.pdbGuid = formatGuid(data, 4);
                    report.pdbAge = u32(data, 20);
                    report.pdbPath = readCString(source, pointer + 24, 1024);
                } else if (signature == 0x3031424eL) {
                    report.pdbAge = u32(data, 12);
                    report.pdbPath = readCString(source, pointer + 16, 1024);
                }
            }
        }
    }

    private static List<Certificate> extractCertificates(byte[] blob) {
        List<Certificate> certificates = new ArrayList<>();
        int limit = Math.min(blob.length, 1024 * 1024);
        int index = 0;
        CertificateFactory factory = null;
        while (index + 4 <= limit && certificates.size() < MAX_CERTIFICATES) {
            if (blob[index] != 0x30 || blob[index + 1] != (byte) 0x82) {
                index++;
                continue;
            }
            int length = ((blob[index + 2] & 0xff) << 8) | (blob[index + 3] & 0xff);
            int total = 4 + length;
            if (total <= 4 || index + total > blob.length) {
                index++;
                continue;
            }
            try {
                if (factory == null) factory = CertificateFactory.getInstance("X.509");
                X509Certificate certificate = (X509Certificate) factory.generateCertificate(
                        new ByteArrayInputStream(blob, index, total));
                Certificate item = new Certificate();
                item.subject = printable(certificate.getSubjectX500Principal().getName());
                item.issuer = printable(certificate.getIssuerX500Principal().getName());
                item.validFrom = certificate.getNotBefore().toString();
                item.validTo = certificate.getNotAfter().toString();
                item.sha256 = digest(certificate.getEncoded(), "SHA-256");
                certificates.add(item);
                index += total;
            } catch (GeneralSecurityException error) {
                index++;
            }
        }
        return certificates;
    }

    private static void parseSecurity(Source source, Directory directory, Report report) throws IOException {
        if (directory == null || directory.rva == 0 || directory.size == 0) return;
        long offset = directory.rva;
        if (offset + 8 > source.size()) {
            report.securityNote = "The security directory points outside the file.";
            return;
        }
        byte[] header = source.read(offset, 8);
        long length = u32(header, 0);
        int revision = u16(header, 4);
        int type = u16(header, 6);
        report.securityPresent = true;
        report.securitySize = directory.size;
        report.securityRevision = revision == 0x0100 ? "WIN_CERT_REVISION_1_0"
                : revision == 0x0200 ? "WIN_CERT_REVISION_2_0" : hex(revision, 4);
        report.securityType = type == 1 ? "WIN_CERT_TYPE_X509"
                : type == 2 ? "WIN_CERT_TYPE_PKCS_SIGNED_DATA"
                : type == 3 ? "WIN_CERT_TYPE_RESERVED_1"
                : type == 4 ? "WIN_CERT_TYPE_TS_STACK_SIGNED" : "TYPE_" + type;
        long available = Math.min(length > 8 ? length - 8 : 0, source.size() - offset - 8);
        if (available > MAX_CERTIFICATE_BLOB) {
            available = MAX_CERTIFICATE_BLOB;
            report.securityNote = "Only the first 1 MiB of the signature blob was scanned.";
        }
        if (available > 0) {
            report.certificates.addAll(extractCertificates(source.read(offset + 8, (int) available)));
        }
    }

    private static void buildIndicators(Report report) {
        List<Indicator> indicators = report.indicators;
        for (Section section : report.sections) {
            if (contains(PACKER_SECTIONS, section.name)) {
                indicators.add(new Indicator("warn", "indicator.packerSection", section.name));
            }
            if (section.entropy != null && section.entropy >= 7.2 && section.rawSize >= 4096) {
                indicators.add(new Indicator("warn", "indicator.highEntropy", section.name + " · " + section.entropy));
            }
            if (section.rawSize == 0 && section.virtualSize > 0) {
                indicators.add(new Indicator("info", "indicator.noRawData", section.name));
            }
        }
        boolean entryInside = false;
        boolean hasCode = false;
        for (Section section : report.sections) {
            if ((section.characteristics & 0x20000000L) == 0) continue;
            hasCode = true;
            long span = Math.max(section.virtualSize, section.rawSize);
            if (report.entryPointRva >= section.virtualAddress
                    && report.entryPointRva < section.virtualAddress + span) {
                entryInside = true;
            }
        }
        if (report.entryPointRva != 0 && hasCode && !entryInside) {
            indicators.add(new Indicator("warn", "indicator.entryOutsideCode", hex(report.entryPointRva, 8)));
        }
        if (report.imports.isEmpty() && hasCode) {
            indicators.add(new Indicator("warn", "indicator.noImports", ""));
        }
        if ((report.dllCharacteristics & 0x0040) == 0) indicators.add(new Indicator("warn", "indicator.noAslr", ""));
        if ((report.dllCharacteristics & 0x0100) == 0) indicators.add(new Indicator("warn", "indicator.noDep", ""));
        if ((report.dllCharacteristics & 0x4000) == 0) indicators.add(new Indicator("info", "indicator.noCfg", ""));
        if (report.timeDateStamp == 0) indicators.add(new Indicator("info", "indicator.noTimestamp", ""));
        if (report.securityPresent) indicators.add(new Indicator("info", "indicator.signed", ""));
        for (Directory directory : report.directories) {
            if (directory.name.equals("CLR Runtime") && directory.rva != 0) {
                indicators.add(new Indicator("info", "indicator.managed", ""));
            }
        }
        if (!report.pdbPath.isEmpty()) indicators.add(new Indicator("info", "indicator.pdb", report.pdbPath));
        if (report.exportsPresent && (report.characteristics & 0x2000) != 0 && report.exportFunctionCount > 0) {
            indicators.add(new Indicator("info", "indicator.exports", String.valueOf(report.exportFunctionCount)));
        }
    }

    static Report analyze(Source source, String fileName, String md5, String sha256) throws IOException {
        long size = source.size();
        Report report = new Report();
        report.fileName = fileName == null ? "unknown" : fileName;
        report.fileSize = size;
        report.md5 = md5;
        report.sha256 = sha256;
        if (size < 64) throw new PeException("PE_NOT_PE", "This file is too small to be a Windows PE image.");
        byte[] dos = source.read(0, 64);
        if (u16(dos, 0) != 0x5a4d) {
            throw new PeException("PE_NOT_PE", "This file does not start with the MZ signature of a DOS or Windows executable.");
        }
        long lfanew = u32(dos, 0x3c);
        if (lfanew < 0x40 || lfanew + 24 > size) {
            throw new PeException("PE_INVALID", "The PE header offset points outside the file.");
        }
        byte[] coffHeader = source.read(lfanew, 24);
        if (u32(coffHeader, 0) != 0x00004550L) {
            throw new PeException("PE_INVALID", "The PE signature is missing. This may be a DOS executable, a self-extracting archive, or another container.");
        }
        report.peHeaderOffset = lfanew;
        report.machine = u16(coffHeader, 4);
        report.machineName = "Unknown (" + hex(report.machine, 4) + ")";
        for (int index = 0; index < MACHINE_VALUES.length; index++) {
            if (MACHINE_VALUES[index] == report.machine) report.machineName = MACHINE_NAMES[index];
        }
        report.sectionCount = u16(coffHeader, 6);
        report.timeDateStamp = u32(coffHeader, 8);
        report.timeDateStampIso = ISO.format(Instant.ofEpochSecond(report.timeDateStamp));
        report.characteristics = u16(coffHeader, 22);
        report.characteristicFlags = decodeFlags(report.characteristics, COFF_BITS, COFF_NAMES);
        int optionalHeaderSize = u16(coffHeader, 20);
        if (report.sectionCount > MAX_SECTIONS) {
            throw new PeException("PE_INVALID", "The section count is not plausible for a PE image.");
        }
        if (optionalHeaderSize < 24 || lfanew + 24 + optionalHeaderSize > size) {
            throw new PeException("PE_TRUNCATED", "The optional header is truncated.");
        }
        byte[] raw = source.read(lfanew + 24, optionalHeaderSize);
        int magic = u16(raw, 0);
        boolean is64 = magic == 0x20b;
        if (!is64 && magic != 0x10b) {
            throw new PeException("PE_UNSUPPORTED", "Unsupported optional header magic " + hex(magic, 4) + ".");
        }
        int directoryStart = is64 ? 112 : 96;
        int directoryCount = (int) Math.max(0L, Math.min(
                u32(raw, is64 ? 108 : 92),
                Math.min((optionalHeaderSize - directoryStart) / 8L, (long) DATA_DIRECTORIES.length)));
        report.format = is64 ? "PE32+" : "PE32";
        report.linkerVersion = (raw[2] & 0xff) + "." + (raw[3] & 0xff);
        report.entryPointRva = u32(raw, 16);
        report.imageBase = is64 ? hex64(le64(raw, 24)) : hex(u32(raw, 28), 8);
        report.sectionAlignment = u32(raw, 32);
        report.fileAlignment = u32(raw, 36);
        report.sizeOfImage = u32(raw, 56);
        report.sizeOfHeaders = u32(raw, 60);
        report.checksum = u32(raw, 64);
        report.subsystem = u16(raw, 68);
        report.subsystemName = report.subsystem >= 0 && report.subsystem < SUBSYSTEM_NAMES.length
                && SUBSYSTEM_NAMES[report.subsystem] != null
                ? SUBSYSTEM_NAMES[report.subsystem] : "Unknown (" + report.subsystem + ")";
        report.dllCharacteristics = u16(raw, 70);
        report.dllCharacteristicFlags = decodeFlags(report.dllCharacteristics, DLL_BITS, DLL_NAMES);
        for (int index = 0; index < directoryCount; index++) {
            Directory directory = new Directory();
            directory.name = DATA_DIRECTORIES[index];
            directory.rva = u32(raw, directoryStart + index * 8);
            directory.size = u32(raw, directoryStart + index * 8 + 4);
            report.directories.add(directory);
        }
        Directory directoryAt = directoryAt(report, 1);

        long tableOffset = lfanew + 24 + optionalHeaderSize;
        if (tableOffset + (long) report.sectionCount * 40 > size) {
            throw new PeException("PE_TRUNCATED", "The section table is truncated.");
        }
        byte[] table = source.read(tableOffset, report.sectionCount * 40);
        for (int index = 0; index < report.sectionCount; index++) {
            int start = index * 40;
            int nameEnd = 0;
            while (nameEnd < 8 && table[start + nameEnd] != 0) nameEnd++;
            Section section = new Section();
            section.name = printable(new String(table, start, nameEnd, StandardCharsets.ISO_8859_1));
            section.virtualSize = u32(table, start + 8);
            section.virtualAddress = u32(table, start + 12);
            section.rawSize = u32(table, start + 16);
            section.rawOffset = u32(table, start + 20);
            section.characteristics = u32(table, start + 36);
            section.flags = decodeFlags(section.characteristics, SECTION_BITS, SECTION_NAMES);
            long available = Math.max(0, Math.min(section.rawSize, size - section.rawOffset));
            section.entropy = entropyOf(source, section.rawOffset, available);
            report.sections.add(section);
        }

        parseImports(source, directoryAt(report, 1), report.sections, report.sizeOfHeaders, is64, report);
        parseExports(source, directoryAt(report, 0), report.sections, report.sizeOfHeaders, report);
        parseDebug(source, directoryAt(report, 6), report.sections, report.sizeOfHeaders, report);
        parseSecurity(source, directoryAt(report, 4), report);
        scanStrings(source, report);
        buildIndicators(report);
        return report;
    }

    private static Directory directoryAt(Report report, int index) {
        return report.directories.size() > index ? report.directories.get(index) : null;
    }

    static Report analyzeBytes(byte[] data, String fileName) throws IOException {
        return analyze(new ByteSource(data), fileName, digest(data, "MD5"), digest(data, "SHA-256"));
    }

    static Report analyzeFile(File file, String fileName) throws IOException {
        if (!file.isFile()) throw new PeException("PE_NOT_PE", "Choose a regular file.");
        if (file.length() > MAX_BYTES) {
            throw new PeException("PE_TOO_LARGE", "PE analysis is limited to 512 MiB.");
        }
        String[] hashes = hashFile(file);
        FileSource source = new FileSource(file);
        try {
            return analyze(source, fileName, hashes[0], hashes[1]);
        } finally {
            source.close();
        }
    }
}
