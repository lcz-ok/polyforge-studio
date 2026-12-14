import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { UserError } from './util.js';

// Read-only static analysis of Windows PE (Portable Executable) images.
// Nothing is executed, modified, unpacked, or uploaded.

export const MAX_PE_BYTES = 512 * 1024 * 1024;
const CHUNK_SIZE = 1024 * 1024;
const MAX_SECTIONS = 4096;
const MAX_IMPORT_DLLS = 512;
const MAX_FUNCTIONS_PER_DLL = 16384;
const MAX_IMPORT_NAMES_PER_DLL = 40;
const MAX_EXPORT_NAMES = 200;
const MAX_EXPORT_SCAN = 65536;
const MAX_DEBUG_ENTRIES = 64;
const MAX_CERTIFICATES = 8;
const MAX_CERTIFICATE_BLOB = 1024 * 1024;
const MAX_STRINGS = 150;
const MAX_STRING_SET = 50000;
const MAX_STRING_LENGTH = 4096;
const MIN_STRING_LENGTH = 6;

const MACHINES = {
  0x014c: 'x86 (i386)',
  0x0166: 'MIPS R4000',
  0x01a2: 'Hitachi SH3',
  0x01c0: 'ARM',
  0x01c2: 'ARM Thumb',
  0x01c4: 'ARM Thumb-2',
  0x01f0: 'PowerPC',
  0x0200: 'IA-64',
  0x5032: 'RISC-V 32',
  0x5064: 'RISC-V 64',
  0x6232: 'LoongArch32',
  0x6264: 'LoongArch64',
  0x8664: 'x64 (AMD64)',
  0xaa64: 'ARM64',
};
const SUBSYSTEMS = {
  0: 'Unknown',
  1: 'Native',
  2: 'Windows GUI',
  3: 'Windows console',
  5: 'OS/2 console',
  7: 'POSIX console',
  8: 'Native Windows',
  9: 'Windows CE GUI',
  10: 'EFI application',
  11: 'EFI boot service driver',
  12: 'EFI runtime driver',
  13: 'EFI ROM',
  14: 'Xbox',
  16: 'Windows boot application',
};
const COFF_CHARACTERISTICS = [
  [0x0001, 'RELOCS_STRIPPED'],
  [0x0002, 'EXECUTABLE_IMAGE'],
  [0x0004, 'LINE_NUMS_STRIPPED'],
  [0x0008, 'LOCAL_SYMS_STRIPPED'],
  [0x0010, 'AGGRESSIVE_WS_TRIM'],
  [0x0020, 'LARGE_ADDRESS_AWARE'],
  [0x0080, 'BYTES_REVERSED_LO'],
  [0x0100, '32BIT_MACHINE'],
  [0x0200, 'DEBUG_STRIPPED'],
  [0x0400, 'REMOVABLE_RUN_FROM_SWAP'],
  [0x0800, 'NET_RUN_FROM_SWAP'],
  [0x1000, 'SYSTEM'],
  [0x2000, 'DLL'],
  [0x4000, 'UP_SYSTEM_ONLY'],
  [0x8000, 'BYTES_REVERSED_HI'],
];
const DLL_CHARACTERISTICS = [
  [0x0020, 'HIGH_ENTROPY_VA'],
  [0x0040, 'DYNAMIC_BASE (ASLR)'],
  [0x0080, 'FORCE_INTEGRITY'],
  [0x0100, 'NX_COMPAT (DEP)'],
  [0x0200, 'NO_ISOLATION'],
  [0x0400, 'NO_SEH'],
  [0x0800, 'NO_BIND'],
  [0x1000, 'APPCONTAINER'],
  [0x2000, 'WDM_DRIVER'],
  [0x4000, 'GUARD_CF'],
  [0x8000, 'TERMINAL_SERVER_AWARE'],
];
const SECTION_CHARACTERISTICS = [
  [0x00000020, 'CNT_CODE'],
  [0x00000040, 'CNT_INITIALIZED_DATA'],
  [0x00000080, 'CNT_UNINITIALIZED_DATA'],
  [0x00000200, 'LNK_INFO'],
  [0x00000800, 'LNK_REMOVE'],
  [0x00001000, 'LNK_COMDAT'],
  [0x00004000, 'NO_DEFER_SPEC_EXC'],
  [0x00008000, 'GPREL'],
  [0x01000000, 'LNK_NRELOC_OVFL'],
  [0x02000000, 'MEM_DISCARDABLE'],
  [0x04000000, 'MEM_NOT_CACHED'],
  [0x08000000, 'MEM_NOT_PAGED'],
  [0x10000000, 'MEM_SHARED'],
  [0x20000000, 'MEM_EXECUTE'],
  [0x40000000, 'MEM_READ'],
  [0x80000000, 'MEM_WRITE'],
];
const DATA_DIRECTORIES = [
  'Export', 'Import', 'Resource', 'Exception', 'Security', 'Relocation', 'Debug',
  'Architecture', 'GlobalPtr', 'TLS', 'LoadConfig', 'BoundImport', 'IAT',
  'DelayImport', 'CLR Runtime', 'Reserved',
];
const DEBUG_TYPES = {
  0: 'UNKNOWN', 1: 'COFF', 2: 'CODEVIEW', 3: 'FPO', 4: 'MISC', 5: 'EXCEPTION',
  6: 'FIXUP', 7: 'OMAP_TO_SRC', 8: 'OMAP_FROM_SRC', 9: 'BORLAND', 10: 'RESERVED10',
  11: 'CLSID', 12: 'VC_FEATURE', 13: 'POGO', 14: 'ILTCG', 16: 'REPRO',
  20: 'EX_DLLCHARACTERISTICS',
};
const PACKER_SECTIONS = new Set([
  'UPX0', 'UPX1', 'UPX2', '.UPX0', '.UPX1', '.aspack', '.adata', '.themida', '.vmp0', '.vmp1',
  '.vmp2', '.petite', '.nsp0', '.nsp1', '.enigma1', '.enigma2', 'MPRESS1', 'MPRESS2',
  '.Upack', '.perplex', '.boom', '.yP', 'BitArts', '!EPack', '.gentee', '.mackt', '.svkp',
  '.taz', '.winlice', '.pklstb', '.ccg', 'PELock', '.RLPack', '.spack', '.neolit', '.ndata',
]);
const SECURITY_REVISIONS = { 0x0100: 'WIN_CERT_REVISION_1_0', 0x0200: 'WIN_CERT_REVISION_2_0' };
const SECURITY_TYPES = {
  1: 'WIN_CERT_TYPE_X509',
  2: 'WIN_CERT_TYPE_PKCS_SIGNED_DATA',
  3: 'WIN_CERT_TYPE_RESERVED_1',
  4: 'WIN_CERT_TYPE_TS_STACK_SIGNED',
};

function decodeFlags(value, table) {
  return table.filter(([bit]) => (value & bit) !== 0).map(([, name]) => name);
}

function hex(value, width = 8) {
  return `0x${(value >>> 0).toString(16).padStart(width, '0')}`;
}

function hex64(value) {
  return `0x${value.toString(16).padStart(16, '0')}`;
}

function printable(text) {
  return text.replace(/[^\x20-\x7e\t]/g, '?');
}

function bufferSource(buffer) {
  return {
    size: buffer.length,
    async read(offset, length) {
      if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0
          || offset + length > buffer.length) {
        throw new UserError('PE_TRUNCATED', 'The file ends before the PE structure that was expected there.');
      }
      return buffer.subarray(offset, offset + length);
    },
  };
}

async function fileSource(handle, size) {
  return {
    size,
    async read(offset, length) {
      if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0
          || offset + length > size) {
        throw new UserError('PE_TRUNCATED', 'The file ends before the PE structure that was expected there.');
      }
      const buffer = Buffer.allocUnsafe(length);
      let filled = 0;
      while (filled < length) {
        const { bytesRead } = await handle.read(buffer, filled, length - filled, offset + filled);
        if (bytesRead === 0) throw new UserError('PE_TRUNCATED', 'The file ended unexpectedly while it was being read.');
        filled += bytesRead;
      }
      return buffer;
    },
  };
}

async function hashFile(filePath) {
  const md5 = crypto.createHash('md5');
  const sha256 = crypto.createHash('sha256');
  const stream = (await fs.open(filePath, 'r')).createReadStream({ highWaterMark: CHUNK_SIZE });
  for await (const chunk of stream) {
    md5.update(chunk);
    sha256.update(chunk);
  }
  return { md5: md5.digest('hex'), sha256: sha256.digest('hex') };
}

async function hashBuffer(buffer) {
  return {
    md5: crypto.createHash('md5').update(buffer).digest('hex'),
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

class StringScanner {
  constructor() {
    this.ascii = '';
    this.wide = '';
    this.pending = -1;
    this.total = 0;
    this.urls = 0;
    this.seen = new Set();
    this.sample = [];
  }

  commit(value) {
    this.total += 1;
    if (/^https?:\/\//i.test(value)) this.urls += 1;
    if (this.seen.size < MAX_STRING_SET) this.seen.add(value);
    if (this.sample.length < MAX_STRINGS && !this.sample.includes(value)) this.sample.push(value);
  }

  commitAscii() {
    if (this.ascii.length >= MIN_STRING_LENGTH) this.commit(this.ascii);
    this.ascii = '';
  }

  commitWide() {
    if (this.wide.length >= MIN_STRING_LENGTH) this.commit(this.wide);
    this.wide = '';
  }

  feed(chunk) {
    for (let index = 0; index < chunk.length; index += 1) {
      const byte = chunk[index];
      if (byte >= 0x20 && byte <= 0x7e) {
        this.ascii += String.fromCharCode(byte);
        if (this.ascii.length >= MAX_STRING_LENGTH) this.commitAscii();
      } else {
        this.commitAscii();
      }
      if (this.pending >= 0) {
        if (byte === 0 && this.pending >= 0x20 && this.pending <= 0x7e) {
          this.wide += String.fromCharCode(this.pending);
          if (this.wide.length >= MAX_STRING_LENGTH) this.commitWide();
        } else {
          this.commitWide();
        }
        this.pending = -1;
      } else {
        this.pending = byte;
      }
    }
  }

  finish() {
    this.commitAscii();
    this.commitWide();
    this.pending = -1;
  }
}

async function scanStrings(source) {
  const scanner = new StringScanner();
  for (let offset = 0; offset < source.size; offset += CHUNK_SIZE) {
    scanner.feed(await source.read(offset, Math.min(CHUNK_SIZE, source.size - offset)));
  }
  scanner.finish();
  return {
    total: scanner.total,
    distinct: scanner.seen.size,
    distinctCapped: scanner.seen.size >= MAX_STRING_SET,
    urls: scanner.urls,
    sample: scanner.sample,
  };
}

async function entropyOf(source, offset, length) {
  if (length <= 0) return null;
  const histogram = new Uint32Array(256);
  let counted = 0;
  for (let position = offset; position < offset + length; position += CHUNK_SIZE) {
    const chunk = await source.read(position, Math.min(CHUNK_SIZE, offset + length - position));
    for (let index = 0; index < chunk.length; index += 1) histogram[chunk[index]] += 1;
    counted += chunk.length;
  }
  if (!counted) return null;
  let entropy = 0;
  for (const count of histogram) {
    if (!count) continue;
    const probability = count / counted;
    entropy -= probability * Math.log2(probability);
  }
  return Number(entropy.toFixed(3));
}

function rvaToOffset(rva, sections, sizeOfHeaders, size) {
  if (rva < sizeOfHeaders) return rva < size ? rva : null;
  for (const section of sections) {
    const span = Math.max(section.virtualSize, section.rawSize);
    if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
      const offset = section.rawOffset + (rva - section.virtualAddress);
      return offset >= 0 && offset < size ? offset : null;
    }
  }
  return null;
}

async function readCString(source, offset, limit = 512) {
  if (offset === null || offset < 0 || offset >= source.size) return '';
  const length = Math.min(limit, source.size - offset);
  const data = await source.read(offset, length);
  const end = data.indexOf(0);
  return printable((end === -1 ? data : data.subarray(0, end)).toString('utf8'));
}

async function parseImports(source, directory, sections, sizeOfHeaders, is64) {
  const result = { dlls: [], functionCount: 0, truncated: false, error: null };
  if (!directory || !directory.rva || !directory.size) return result;
  const tableOffset = rvaToOffset(directory.rva, sections, sizeOfHeaders, source.size);
  if (tableOffset === null) {
    result.error = 'The import directory points outside the mapped sections.';
    return result;
  }
  const pointerSize = is64 ? 8 : 4;
  const ordinalFlag = is64 ? 0x8000000000000000n : 0x80000000n;
  for (let index = 0; index < MAX_IMPORT_DLLS; index += 1) {
    if (tableOffset + index * 20 + 20 > source.size) {
      result.error = 'The import descriptor table is truncated.';
      break;
    }
    const descriptor = await source.read(tableOffset + index * 20, 20);
    const originalFirstThunk = descriptor.readUInt32LE(0);
    const nameRva = descriptor.readUInt32LE(12);
    const firstThunk = descriptor.readUInt32LE(16);
    if (!originalFirstThunk && !nameRva && !firstThunk) break;
    const dll = { name: await readCString(source, rvaToOffset(nameRva, sections, sizeOfHeaders, source.size)), functions: [], ordinalCount: 0, total: 0 };
    const thunkRva = originalFirstThunk || firstThunk;
    const thunkOffset = rvaToOffset(thunkRva, sections, sizeOfHeaders, source.size);
    if (thunkOffset === null) {
      result.error = 'An import thunk array points outside the mapped sections.';
      result.dlls.push(dll);
      continue;
    }
    let position = thunkOffset;
    while (dll.total < MAX_FUNCTIONS_PER_DLL) {
      if (position + pointerSize > source.size) {
        result.error = 'An import thunk array is truncated.';
        break;
      }
      const block = await source.read(position, Math.min(4096, source.size - position));
      let finished = false;
      for (let cursor = 0; cursor + pointerSize <= block.length; cursor += pointerSize) {
        const value = is64 ? block.readBigUInt64LE(cursor) : BigInt(block.readUInt32LE(cursor));
        if (value === 0n) {
          finished = true;
          break;
        }
        dll.total += 1;
        result.functionCount += 1;
        if (dll.functions.length >= MAX_IMPORT_NAMES_PER_DLL) continue;
        if ((value & ordinalFlag) !== 0n) {
          dll.ordinalCount += 1;
          dll.functions.push(`#${Number(value & 0xffffn)}`);
        } else {
          const nameOffset = rvaToOffset(Number(value & 0x7fffffffn), sections, sizeOfHeaders, source.size);
          const name = nameOffset === null ? '' : await readCString(source, nameOffset + 2);
          dll.functions.push(name || '(unresolved)');
        }
      }
      if (finished) break;
      position += block.length - (block.length % pointerSize);
    }
    if (dll.total >= MAX_FUNCTIONS_PER_DLL) result.truncated = true;
    result.dlls.push(dll);
  }
  if (result.dlls.length >= MAX_IMPORT_DLLS) result.truncated = true;
  return result;
}

async function parseExports(source, directory, sections, sizeOfHeaders) {
  const result = {
    present: false, dllName: '', ordinalBase: 0, functionCount: 0, nameCount: 0,
    names: [], forwarders: [], forwarderCount: 0, truncated: false, error: null,
  };
  if (!directory || !directory.rva || !directory.size) return result;
  const offset = rvaToOffset(directory.rva, sections, sizeOfHeaders, source.size);
  if (offset === null || offset + 40 > source.size) {
    result.error = 'The export directory points outside the mapped sections.';
    return result;
  }
  const table = await source.read(offset, 40);
  result.present = true;
  result.dllName = await readCString(source, rvaToOffset(table.readUInt32LE(12), sections, sizeOfHeaders, source.size));
  result.ordinalBase = table.readUInt32LE(16);
  result.functionCount = table.readUInt32LE(20);
  result.nameCount = table.readUInt32LE(24);
  const functionsRva = table.readUInt32LE(28);
  const namesRva = table.readUInt32LE(32);
  const ordinalsRva = table.readUInt32LE(36);
  const namesOffset = rvaToOffset(namesRva, sections, sizeOfHeaders, source.size);
  const ordinalsOffset = rvaToOffset(ordinalsRva, sections, sizeOfHeaders, source.size);
  const listed = Math.min(result.nameCount, MAX_EXPORT_NAMES);
  if (listed > 0 && namesOffset !== null && ordinalsOffset !== null
      && namesOffset + listed * 4 <= source.size && ordinalsOffset + listed * 2 <= source.size) {
    const nameRvas = await source.read(namesOffset, listed * 4);
    const ordinals = await source.read(ordinalsOffset, listed * 2);
    for (let index = 0; index < listed; index += 1) {
      const name = await readCString(source, rvaToOffset(nameRvas.readUInt32LE(index * 4), sections, sizeOfHeaders, source.size));
      result.names.push({ name: name || '(unresolved)', ordinal: result.ordinalBase + ordinals.readUInt16LE(index * 2) });
    }
  }
  if (result.nameCount > MAX_EXPORT_NAMES) result.truncated = true;
  const functionsOffset = rvaToOffset(functionsRva, sections, sizeOfHeaders, source.size);
  const scanned = Math.min(result.functionCount, MAX_EXPORT_SCAN);
  if (functionsOffset !== null && scanned > 0 && functionsOffset + scanned * 4 <= source.size) {
    const functions = await source.read(functionsOffset, scanned * 4);
    for (let index = 0; index < scanned; index += 1) {
      const rva = functions.readUInt32LE(index * 4);
      if (rva >= directory.rva && rva < directory.rva + directory.size) {
        result.forwarderCount += 1;
        if (result.forwarders.length < 20) {
          result.forwarders.push(await readCString(source, rvaToOffset(rva, sections, sizeOfHeaders, source.size)));
        }
      }
    }
  }
  return result;
}

function formatGuid(data, offset) {
  const part = (start, length) => data.subarray(offset + start, offset + start + length).toString('hex');
  const first = data.readUInt32LE(offset).toString(16).padStart(8, '0');
  const second = data.readUInt16LE(offset + 4).toString(16).padStart(4, '0');
  const third = data.readUInt16LE(offset + 6).toString(16).padStart(4, '0');
  return `${first}-${second}-${third}-${part(8, 2)}-${part(10, 6)}`.toUpperCase();
}

async function parseDebug(source, directory, sections, sizeOfHeaders) {
  const result = { entries: [], pdbPath: '', pdbGuid: '', pdbAge: null, error: null };
  if (!directory || !directory.rva || !directory.size) return result;
  const offset = rvaToOffset(directory.rva, sections, sizeOfHeaders, source.size);
  if (offset === null) {
    result.error = 'The debug directory points outside the mapped sections.';
    return result;
  }
  const count = Math.min(Math.floor(directory.size / 28), MAX_DEBUG_ENTRIES);
  for (let index = 0; index < count; index += 1) {
    if (offset + index * 28 + 28 > source.size) {
      result.error = 'The debug directory is truncated.';
      break;
    }
    const entry = await source.read(offset + index * 28, 28);
    const type = entry.readUInt32LE(12);
    const sizeOfData = entry.readUInt32LE(16);
    const pointer = entry.readUInt32LE(24);
    const item = { type, typeName: DEBUG_TYPES[type] || `TYPE_${type}`, size: sizeOfData, rawOffset: pointer };
    if (type === 2 && pointer && sizeOfData >= 24 && pointer + sizeOfData <= source.size && !result.pdbPath) {
      const data = await source.read(pointer, Math.min(sizeOfData, 1024));
      const signature = data.readUInt32LE(0);
      if (signature === 0x53445352) {
        result.pdbGuid = formatGuid(data, 4);
        result.pdbAge = data.readUInt32LE(20);
        result.pdbPath = await readCString(source, pointer + 24, 1024);
      } else if (signature === 0x3031424e) {
        result.pdbAge = data.readUInt32LE(12);
        result.pdbPath = await readCString(source, pointer + 16, 1024);
      }
    }
    result.entries.push(item);
  }
  return result;
}

function extractCertificates(blob) {
  const certificates = [];
  let index = 0;
  const limit = Math.min(blob.length, 1024 * 1024);
  while (index + 4 <= limit && certificates.length < MAX_CERTIFICATES) {
    if (blob[index] !== 0x30 || blob[index + 1] !== 0x82) {
      index += 1;
      continue;
    }
    const length = (blob[index + 2] << 8) | blob[index + 3];
    const total = 4 + length;
    if (total <= 4 || index + total > blob.length) {
      index += 1;
      continue;
    }
    try {
      const certificate = new crypto.X509Certificate(blob.subarray(index, index + total));
      certificates.push({
        subject: printable(certificate.subject.replace(/\n/g, ', ')),
        issuer: printable(certificate.issuer.replace(/\n/g, ', ')),
        validFrom: certificate.validFrom,
        validTo: certificate.validTo,
        sha256: certificate.fingerprint256,
      });
      index += total;
    } catch {
      index += 1;
    }
  }
  return certificates;
}

async function parseSecurity(source, directory) {
  const result = { present: false, size: 0, revision: '', type: '', certificates: [], note: '' };
  if (!directory || !directory.rva || !directory.size) return result;
  const offset = directory.rva;
  if (offset + 8 > source.size) {
    result.note = 'The security directory points outside the file.';
    return result;
  }
  const header = await source.read(offset, 8);
  const length = header.readUInt32LE(0);
  const revision = header.readUInt16LE(4);
  const type = header.readUInt16LE(6);
  result.present = true;
  result.size = directory.size;
  result.revision = SECURITY_REVISIONS[revision] || hex(revision, 4);
  result.type = SECURITY_TYPES[type] || `TYPE_${type}`;
  let available = Math.min(length > 8 ? length - 8 : 0, source.size - offset - 8);
  if (available > MAX_CERTIFICATE_BLOB) {
    available = MAX_CERTIFICATE_BLOB;
    result.note = 'Only the first 1 MiB of the signature blob was scanned.';
  }
  if (available > 0) {
    result.certificates = extractCertificates(await source.read(offset + 8, available));
  }
  return result;
}

function buildIndicators(report) {
  const indicators = [];
  const { coff, optional, sections, imports, exports, security, debug } = report;
  for (const section of sections) {
    if (PACKER_SECTIONS.has(section.name)) {
      indicators.push({ level: 'warn', key: 'indicator.packerSection', detail: section.name });
    }
    if (section.entropy !== null && section.entropy >= 7.2 && section.rawSize >= 4096) {
      indicators.push({ level: 'warn', key: 'indicator.highEntropy', detail: `${section.name} · ${section.entropy}` });
    }
    if (section.rawSize === 0 && section.virtualSize > 0) {
      indicators.push({ level: 'info', key: 'indicator.noRawData', detail: section.name });
    }
  }
  const codeSections = sections.filter((section) => (section.characteristics & 0x20000000) !== 0);
  const entryInside = codeSections.some((section) => {
    const span = Math.max(section.virtualSize, section.rawSize);
    return optional.entryPointRva >= section.virtualAddress && optional.entryPointRva < section.virtualAddress + span;
  });
  if (optional.entryPointRva && codeSections.length && !entryInside) {
    indicators.push({ level: 'warn', key: 'indicator.entryOutsideCode', detail: hex(optional.entryPointRva) });
  }
  if (imports.dlls.length === 0 && codeSections.length) {
    indicators.push({ level: 'warn', key: 'indicator.noImports', detail: '' });
  }
  if ((optional.dllCharacteristics & 0x0040) === 0) indicators.push({ level: 'warn', key: 'indicator.noAslr', detail: '' });
  if ((optional.dllCharacteristics & 0x0100) === 0) indicators.push({ level: 'warn', key: 'indicator.noDep', detail: '' });
  if ((optional.dllCharacteristics & 0x4000) === 0) indicators.push({ level: 'info', key: 'indicator.noCfg', detail: '' });
  if (coff.timeDateStamp === 0) indicators.push({ level: 'info', key: 'indicator.noTimestamp', detail: '' });
  if (security.present) indicators.push({ level: 'info', key: 'indicator.signed', detail: '' });
  if (optional.directories.some((directory) => directory.name === 'CLR Runtime' && directory.rva)) {
    indicators.push({ level: 'info', key: 'indicator.managed', detail: '' });
  }
  if (debug.pdbPath) indicators.push({ level: 'info', key: 'indicator.pdb', detail: debug.pdbPath });
  if (exports.present && (coff.characteristics & 0x2000) !== 0 && exports.functionCount > 0) {
    indicators.push({ level: 'info', key: 'indicator.exports', detail: String(exports.functionCount) });
  }
  return indicators;
}

export async function analyzePe(source, meta = {}) {
  const size = source.size;
  const name = meta.name || 'unknown';
  if (size < 64) throw new UserError('PE_NOT_PE', 'This file is too small to be a Windows PE image.');
  const dos = await source.read(0, 64);
  if (dos.readUInt16LE(0) !== 0x5a4d) {
    throw new UserError('PE_NOT_PE', 'This file does not start with the MZ signature of a DOS or Windows executable.');
  }
  const lfanew = dos.readUInt32LE(0x3c);
  if (lfanew < 0x40 || lfanew + 24 > size) {
    throw new UserError('PE_INVALID', 'The PE header offset points outside the file.');
  }
  const coffHeader = await source.read(lfanew, 24);
  if (coffHeader.readUInt32LE(0) !== 0x00004550) {
    throw new UserError('PE_INVALID', 'The PE signature is missing. This may be a DOS executable, a self-extracting archive, or another container.');
  }
  const coff = {
    machine: coffHeader.readUInt16LE(4),
    machineName: MACHINES[coffHeader.readUInt16LE(4)] || `Unknown (${hex(coffHeader.readUInt16LE(4), 4)})`,
    sectionCount: coffHeader.readUInt16LE(6),
    timeDateStamp: coffHeader.readUInt32LE(8),
    timeDateStampIso: new Date(coffHeader.readUInt32LE(8) * 1000).toISOString(),
    pointerToSymbolTable: coffHeader.readUInt32LE(12),
    symbolCount: coffHeader.readUInt32LE(16),
    optionalHeaderSize: coffHeader.readUInt16LE(20),
    characteristics: coffHeader.readUInt16LE(22),
    characteristicFlags: [],
  };
  if (coff.sectionCount > MAX_SECTIONS) throw new UserError('PE_INVALID', 'The section count is not plausible for a PE image.');
  if (lfanew + 24 + coff.optionalHeaderSize > size || coff.optionalHeaderSize < 24) {
    throw new UserError('PE_TRUNCATED', 'The optional header is truncated.');
  }
  coff.characteristicFlags = decodeFlags(coff.characteristics, COFF_CHARACTERISTICS);
  const raw = await source.read(lfanew + 24, coff.optionalHeaderSize);
  const magic = raw.readUInt16LE(0);
  const is64 = magic === 0x20b;
  if (!is64 && magic !== 0x10b) {
    throw new UserError('PE_UNSUPPORTED', `Unsupported optional header magic ${hex(magic, 4)}.`);
  }
  const directoryStart = is64 ? 112 : 96;
  const directoryCount = Math.max(0, Math.min(
    raw.readUInt32LE(is64 ? 108 : 92),
    Math.floor((coff.optionalHeaderSize - directoryStart) / 8),
    DATA_DIRECTORIES.length,
  ));
  const optional = {
    format: is64 ? 'PE32+' : 'PE32',
    magic,
    linkerVersion: `${raw.readUInt8(2)}.${raw.readUInt8(3)}`,
    entryPointRva: raw.readUInt32LE(16),
    imageBase: is64 ? hex64(raw.readBigUInt64LE(24)) : hex(raw.readUInt32LE(28)),
    sectionAlignment: raw.readUInt32LE(32),
    fileAlignment: raw.readUInt32LE(36),
    operatingSystemVersion: `${raw.readUInt16LE(40)}.${raw.readUInt16LE(42)}`,
    imageVersion: `${raw.readUInt16LE(44)}.${raw.readUInt16LE(46)}`,
    subsystemVersion: `${raw.readUInt16LE(48)}.${raw.readUInt16LE(50)}`,
    sizeOfImage: raw.readUInt32LE(56),
    sizeOfHeaders: raw.readUInt32LE(60),
    checksum: raw.readUInt32LE(64),
    subsystem: raw.readUInt16LE(68),
    subsystemName: SUBSYSTEMS[raw.readUInt16LE(68)] || `Unknown (${raw.readUInt16LE(68)})`,
    dllCharacteristics: raw.readUInt16LE(70),
    dllCharacteristicFlags: decodeFlags(raw.readUInt16LE(70), DLL_CHARACTERISTICS),
    directoryCount,
    directories: [],
  };
  for (let index = 0; index < directoryCount; index += 1) {
    optional.directories.push({
      name: DATA_DIRECTORIES[index],
      rva: raw.readUInt32LE(directoryStart + index * 8),
      size: raw.readUInt32LE(directoryStart + index * 8 + 4),
    });
  }
  const directory = (index) => optional.directories[index] || null;

  const tableOffset = lfanew + 24 + coff.optionalHeaderSize;
  if (tableOffset + coff.sectionCount * 40 > size) {
    throw new UserError('PE_TRUNCATED', 'The section table is truncated.');
  }
  const table = await source.read(tableOffset, coff.sectionCount * 40);
  const sections = [];
  for (let index = 0; index < coff.sectionCount; index += 1) {
    const entry = table.subarray(index * 40, index * 40 + 40);
    const nameEnd = entry.indexOf(0);
    const section = {
      name: printable(entry.subarray(0, nameEnd === -1 ? 8 : nameEnd).toString('latin1')),
      virtualSize: entry.readUInt32LE(8),
      virtualAddress: entry.readUInt32LE(12),
      rawSize: entry.readUInt32LE(16),
      rawOffset: entry.readUInt32LE(20),
      characteristics: entry.readUInt32LE(36),
      characteristicFlags: [],
      entropy: null,
    };
    section.characteristicFlags = decodeFlags(section.characteristics, SECTION_CHARACTERISTICS);
    const available = Math.max(0, Math.min(section.rawSize, size - section.rawOffset));
    section.entropy = await entropyOf(source, section.rawOffset, available);
    sections.push(section);
  }

  const imports = await parseImports(source, directory(1), sections, optional.sizeOfHeaders, is64);
  const exports = await parseExports(source, directory(0), sections, optional.sizeOfHeaders);
  const debug = await parseDebug(source, directory(6), sections, optional.sizeOfHeaders);
  const security = await parseSecurity(source, directory(4));
  const strings = await scanStrings(source);

  const report = {
    file: { name, size, md5: meta.md5 || null, sha256: meta.sha256 || null },
    dos: { signature: 'MZ', peHeaderOffset: lfanew },
    coff,
    optional,
    sections,
    imports,
    exports,
    debug,
    security,
    strings,
    indicators: [],
    limits: {
      maxBytes: MAX_PE_BYTES,
      importNamesPerDll: MAX_IMPORT_NAMES_PER_DLL,
      exportNames: MAX_EXPORT_NAMES,
      strings: MAX_STRINGS,
    },
  };
  report.indicators = buildIndicators(report);
  return report;
}

export async function analyzePeBuffer(buffer, name = 'buffer') {
  const hashes = await hashBuffer(buffer);
  return analyzePe(bufferSource(buffer), { name, md5: hashes.md5, sha256: hashes.sha256 });
}

export async function analyzePeFile(filePath) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new UserError('PE_NOT_PE', 'Choose a regular file.');
  if (stat.size > MAX_PE_BYTES) {
    throw new UserError('PE_TOO_LARGE', `PE analysis is limited to ${Math.round(MAX_PE_BYTES / 1024 / 1024)} MiB.`);
  }
  const handle = await fs.open(filePath, 'r');
  try {
    const hashes = await hashFile(filePath);
    return await analyzePe(await fileSource(handle, stat.size), {
      name: filePath.split(/[\\/]/).pop(),
      md5: hashes.md5,
      sha256: hashes.sha256,
    });
  } finally {
    await handle.close();
  }
}
