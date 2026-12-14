package studio.polyforge.android;

import java.util.List;
import java.util.Locale;

/** Renders a {@link PeAnalyzer.Report} as plain bilingual text for the on-device PE lab. */
final class PeReportText {
    private PeReportText() {
    }

    private static String t(boolean zh, String chinese, String english) {
        return zh ? chinese : english;
    }

    private static String hex(long value, int width) {
        return String.format(Locale.ROOT, "0x%0" + width + "x", value);
    }

    private static String join(List<String> values) {
        return values.isEmpty() ? "—" : String.join(", ", values);
    }

    private static String indicatorText(boolean zh, String key, String detail) {
        String text;
        if (key.equals("indicator.packerSection")) text = t(zh, "节名 {detail} 常见于加壳或压缩器。", "The section name {detail} is common in packers and compressors.");
        else if (key.equals("indicator.highEntropy")) text = t(zh, "节 {detail} 的熵很高，可能已压缩或加密。", "Section {detail} has very high entropy and may be compressed or encrypted.");
        else if (key.equals("indicator.noRawData")) text = t(zh, "节 {detail} 在文件中没有原始数据。", "Section {detail} has no raw data in the file.");
        else if (key.equals("indicator.entryOutsideCode")) text = t(zh, "入口点 {detail} 不在任何可执行节内。", "The entry point {detail} is not inside any executable section.");
        else if (key.equals("indicator.noImports")) text = t(zh, "没有导入表，常见于加壳、静态链接或特殊加载器。", "There is no import table, which is common for packed, statically linked, or custom-loaded images.");
        else if (key.equals("indicator.noAslr")) text = t(zh, "未启用 ASLR（DYNAMIC_BASE）。", "ASLR is not enabled (DYNAMIC_BASE).");
        else if (key.equals("indicator.noDep")) text = t(zh, "未启用 DEP（NX_COMPAT）。", "DEP is not enabled (NX_COMPAT).");
        else if (key.equals("indicator.noCfg")) text = t(zh, "未启用控制流保护（GUARD_CF）。", "Control Flow Guard is not enabled (GUARD_CF).");
        else if (key.equals("indicator.noTimestamp")) text = t(zh, "时间戳为 0，可能被抹除或来自可复现构建。", "The timestamp is zero; it may have been stripped or come from a reproducible build.");
        else if (key.equals("indicator.signed")) text = t(zh, "包含 Authenticode 签名数据（未验证信任链）。", "Authenticode signature data is present (the trust chain is not verified).");
        else if (key.equals("indicator.managed")) text = t(zh, "包含 .NET CLR 头，是托管程序集。", "A .NET CLR header is present; this is a managed assembly.");
        else if (key.equals("indicator.pdb")) text = t(zh, "调试信息指向 {detail}。", "Debug information points to {detail}.");
        else if (key.equals("indicator.exports")) text = t(zh, "该 DLL 导出 {detail} 个函数。", "This DLL exports {detail} functions.");
        else text = key;
        return text.replace("{detail}", detail == null ? "" : detail);
    }

    static String format(PeAnalyzer.Report report, boolean zh) {
        StringBuilder out = new StringBuilder();

        out.append(t(zh, "【文件】", "[File]")).append('\n');
        out.append(t(zh, "名称: ", "Name: ")).append(report.fileName).append('\n');
        out.append(t(zh, "大小: ", "Size: ")).append(report.fileSize).append(" B\n");
        out.append("MD5: ").append(report.md5 == null ? "—" : report.md5).append('\n');
        out.append("SHA-256: ").append(report.sha256 == null ? "—" : report.sha256).append("\n\n");

        out.append(t(zh, "【头部】", "[Headers]")).append('\n');
        out.append(t(zh, "格式: ", "Format: ")).append(report.format).append(" · ").append(report.machineName).append('\n');
        out.append(t(zh, "链接器版本: ", "Linker: ")).append(report.linkerVersion).append('\n');
        out.append(t(zh, "编译时间戳: ", "Timestamp: ")).append(report.timeDateStampIso)
                .append(" (").append(report.timeDateStamp).append(")\n");
        out.append(t(zh, "COFF 特征: ", "COFF flags: ")).append(hex(report.characteristics, 4))
                .append(" · ").append(join(report.characteristicFlags)).append('\n');
        out.append(t(zh, "入口点 RVA: ", "Entry point RVA: ")).append(hex(report.entryPointRva, 8)).append('\n');
        out.append(t(zh, "映像基址: ", "Image base: ")).append(report.imageBase).append('\n');
        out.append(t(zh, "映像大小: ", "Image size: ")).append(hex(report.sizeOfImage, 8)).append('\n');
        out.append(t(zh, "子系统: ", "Subsystem: ")).append(report.subsystemName)
                .append(" (").append(report.subsystem).append(")\n");
        out.append(t(zh, "DLL 特征: ", "DLL flags: ")).append(hex(report.dllCharacteristics, 4))
                .append(" · ").append(join(report.dllCharacteristicFlags)).append('\n');
        out.append(t(zh, "校验和: ", "Checksum: ")).append(hex(report.checksum, 8)).append("\n\n");

        out.append(t(zh, "【节表】", "[Sections]")).append('\n');
        if (report.sections.isEmpty()) {
            out.append(t(zh, "没有节。", "No sections.")).append('\n');
        }
        for (PeAnalyzer.Section section : report.sections) {
            out.append(section.name.isEmpty() ? "(unnamed)" : section.name)
                    .append("  RVA ").append(hex(section.virtualAddress, 8))
                    .append("  ").append(t(zh, "虚拟 ", "virtual ")).append(section.virtualSize)
                    .append("  ").append(t(zh, "文件 ", "file ")).append(hex(section.rawOffset, 8))
                    .append(" + ").append(section.rawSize)
                    .append("  ").append(t(zh, "熵 ", "entropy "))
                    .append(section.entropy == null ? "—" : String.format(Locale.ROOT, "%.3f", section.entropy))
                    .append('\n');
            out.append("  ").append(join(section.flags)).append('\n');
        }
        out.append('\n');

        out.append(t(zh, "【导入表】", "[Imports]")).append('\n');
        if (report.importsError != null) out.append(report.importsError).append('\n');
        if (report.imports.isEmpty()) {
            out.append(t(zh, "没有导入表。", "No import table.")).append('\n');
        } else {
            out.append(report.imports.size()).append(t(zh, " 个 DLL，共 ", " DLLs, "))
                    .append(report.importFunctionCount).append(t(zh, " 个函数。", " functions.")).append('\n');
            for (PeAnalyzer.ImportDll dll : report.imports) {
                out.append(dll.name.isEmpty() ? "(unnamed)" : dll.name).append(" · ").append(dll.total).append('\n');
                for (String function : dll.functions) out.append("  ").append(function).append('\n');
                if (dll.total > dll.functions.size()) {
                    out.append("  … ").append(dll.total - dll.functions.size())
                            .append(t(zh, " 个函数未列出", " more functions not listed")).append('\n');
                }
            }
        }
        out.append('\n');

        out.append(t(zh, "【导出表】", "[Exports]")).append('\n');
        if (!report.exportsPresent) {
            out.append(t(zh, "没有导出表。", "No export table.")).append('\n');
        } else {
            if (report.exportsError != null) out.append(report.exportsError).append('\n');
            out.append(t(zh, "DLL 名称: ", "DLL name: ")).append(report.exportDllName.isEmpty() ? "—" : report.exportDllName).append('\n');
            out.append(t(zh, "序号基址: ", "Ordinal base: ")).append(report.exportOrdinalBase)
                    .append(" · ").append(t(zh, "函数 ", "functions ")).append(report.exportFunctionCount)
                    .append(" · ").append(t(zh, "名称 ", "names ")).append(report.exportNameCount)
                    .append(" · ").append(t(zh, "转发 ", "forwarders ")).append(report.forwarderCount).append('\n');
            for (PeAnalyzer.ExportName name : report.exportNames) {
                out.append("  ").append(name.ordinal).append("  ").append(name.name).append('\n');
            }
            if (!report.forwarders.isEmpty()) {
                out.append(t(zh, "转发示例:", "Forwarder examples:")).append('\n');
                for (String forwarder : report.forwarders) out.append("  ").append(forwarder).append('\n');
            }
        }
        out.append('\n');

        out.append(t(zh, "【调试目录】", "[Debug directory]")).append('\n');
        if (report.debugError != null) out.append(report.debugError).append('\n');
        if (report.debugEntries.isEmpty()) {
            out.append(t(zh, "没有调试目录。", "No debug directory.")).append('\n');
        } else {
            for (PeAnalyzer.DebugEntry entry : report.debugEntries) {
                out.append(entry.typeName).append(" (").append(entry.type).append(") · ")
                        .append(entry.size).append(" B\n");
            }
            if (!report.pdbPath.isEmpty()) {
                out.append(t(zh, "PDB 路径: ", "PDB path: ")).append(report.pdbPath).append('\n');
                out.append(t(zh, "PDB GUID: ", "PDB GUID: ")).append(report.pdbGuid.isEmpty() ? "—" : report.pdbGuid).append('\n');
                if (report.pdbAge >= 0) out.append(t(zh, "PDB 年龄: ", "PDB age: ")).append(report.pdbAge).append('\n');
            }
        }
        out.append('\n');

        out.append(t(zh, "【数字签名】", "[Digital signature]")).append('\n');
        if (!report.securityPresent) {
            out.append(t(zh, "没有 Authenticode 签名数据。", "No Authenticode signature data.")).append('\n');
        } else {
            out.append(report.securitySize).append(" B · ").append(report.securityRevision)
                    .append(" · ").append(report.securityType).append('\n');
            if (!report.securityNote.isEmpty()) out.append(report.securityNote).append('\n');
            if (!report.certificates.isEmpty()) {
                out.append(t(zh, "嵌入证书（启发式提取，未验证信任链）:", "Embedded certificates (extracted heuristically; the trust chain is not verified):")).append('\n');
                for (PeAnalyzer.Certificate certificate : report.certificates) {
                    out.append("  ").append(t(zh, "主题: ", "Subject: ")).append(certificate.subject).append('\n');
                    out.append("  ").append(t(zh, "签发者: ", "Issuer: ")).append(certificate.issuer).append('\n');
                    out.append("  ").append(t(zh, "有效期: ", "Validity: ")).append(certificate.validFrom)
                            .append(" → ").append(certificate.validTo).append('\n');
                    out.append("  SHA-256: ").append(certificate.sha256).append('\n');
                }
            }
        }
        out.append('\n');

        out.append(t(zh, "【字符串】", "[Strings]")).append('\n');
        out.append(t(zh, "共 ", "")).append(report.stringTotal)
                .append(t(zh, " 段可打印字符串（至少 6 个字符），其中 ", " printable strings of at least 6 characters, "))
                .append(report.stringUrls).append(t(zh, " 段以 http(s) 开头；以下为前 ", " of them starting with http(s). The first "))
                .append(report.strings.size()).append(t(zh, " 段。", " are listed.")).append('\n');
        for (String value : report.strings) out.append("  ").append(value).append('\n');
        out.append('\n');

        out.append(t(zh, "【启发式提示】", "[Heuristic indicators]")).append('\n');
        if (report.indicators.isEmpty()) {
            out.append(t(zh, "没有触发启发式提示。", "No heuristic indicator was triggered.")).append('\n');
        }
        for (PeAnalyzer.Indicator indicator : report.indicators) {
            out.append(indicator.level.equals("warn") ? "! " : "· ")
                    .append(indicatorText(zh, indicator.key, indicator.detail)).append('\n');
        }
        out.append('\n');

        out.append(t(zh, "【边界说明】", "[Boundaries]")).append('\n');
        out.append("· ").append(t(zh, "只读静态分析：文件不会被执行、修改或上传。", "Read-only static analysis: the file is never executed, modified, or uploaded.")).append('\n');
        out.append("· ").append(t(zh, "不包含反汇编、反编译或调试执行。", "No disassembly, decompilation, or debugging.")).append('\n');
        out.append("· ").append(t(zh, "不进行脱壳，也不绕过任何保护。", "No unpacking and no bypass of any protection.")).append('\n');
        out.append("· ").append(t(zh, "启发式提示仅供参考，不构成结论。", "Heuristic indicators are hints, not conclusions.")).append('\n');
        return out.toString();
    }
}
