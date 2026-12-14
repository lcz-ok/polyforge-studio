import zlib from 'node:zlib';
import { UserError, normalizeProjectPath } from './util.js';

// Minimal, defensive ZIP reader (stored and deflated entries) shared by the package
// importer and the binary lab. ZIP64, encryption, and multi-disk archives are refused.

export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_ENTRIES = 20000;
const MAX_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_PATH_DEPTH = 32;
const PROTECTED_SEGMENTS = new Set(['.forge', '.git']);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let value = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    value = CRC_TABLE[(value ^ buffer[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function findEndOfCentralDirectory(buffer) {
  const minimum = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= minimum; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== 0x06054b50) continue;
    if (buffer.readUInt16LE(offset + 20) === buffer.length - offset - 22) return offset;
  }
  throw new UserError('ZIP_INVALID', 'This file is not a ZIP archive that PolyForge can read.');
}

function safeEntryPath(name) {
  if (name.includes('\\')) throw new UserError('ZIP_UNSAFE', `The archive contains an unsafe path: ${name}`);
  let normalized;
  try {
    normalized = normalizeProjectPath(name);
  } catch {
    throw new UserError('ZIP_UNSAFE', `The archive contains an unsafe path: ${name}`);
  }
  const segments = normalized.split('/');
  if (segments.length > MAX_PATH_DEPTH || segments.some((segment) => PROTECTED_SEGMENTS.has(segment))) {
    throw new UserError('ZIP_UNSAFE', `The archive contains an unsafe path: ${name}`);
  }
  return normalized;
}

export function readZipEntries(buffer) {
  if (buffer.length < 22 || buffer.length > MAX_ARCHIVE_BYTES) {
    throw new UserError('ZIP_INVALID', 'This archive is empty or larger than the 256 MiB import limit.');
  }
  const end = findEndOfCentralDirectory(buffer);
  if (buffer.readUInt16LE(end + 4) !== 0 || buffer.readUInt16LE(end + 6) !== 0) {
    throw new UserError('ZIP_INVALID', 'Multi-disk ZIP archives are not supported.');
  }
  const totalEntries = buffer.readUInt16LE(end + 10);
  const directorySize = buffer.readUInt32LE(end + 12);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (totalEntries === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new UserError('ZIP_INVALID', 'ZIP64 archives are not supported.');
  }
  if (totalEntries > MAX_ENTRIES) {
    throw new UserError('ZIP_INVALID', `The archive contains more than ${MAX_ENTRIES} entries.`);
  }
  if (directoryOffset + directorySize > buffer.length) {
    throw new UserError('ZIP_INVALID', 'The ZIP central directory is truncated.');
  }
  const entries = [];
  const names = new Set();
  let offset = directoryOffset;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > directoryOffset + directorySize || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new UserError('ZIP_INVALID', 'The ZIP central directory is damaged.');
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const expectedCrc = buffer.readUInt32LE(offset + 16);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const externalAttributes = buffer.readUInt32LE(offset + 38);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd + extraLength + commentLength > directoryOffset + directorySize) {
      throw new UserError('ZIP_INVALID', 'The ZIP central directory is damaged.');
    }
    const name = buffer.subarray(offset + 46, nameEnd).toString('utf8');
    offset = nameEnd + extraLength + commentLength;
    if (!name || name.endsWith('/')) continue;
    const relativePath = safeEntryPath(name);
    if (names.has(relativePath)) throw new UserError('ZIP_UNSAFE', `The archive contains a duplicate path: ${relativePath}`);
    names.add(relativePath);
    if ((flags & 0x0001) !== 0) throw new UserError('ZIP_UNSAFE', 'Encrypted ZIP archives are not supported.');
    if (method !== 0 && method !== 8) {
      throw new UserError('ZIP_UNSUPPORTED', `Unsupported ZIP compression method ${method}.`);
    }
    if (((externalAttributes >>> 16) & 0o170000) === 0o120000) {
      throw new UserError('ZIP_UNSAFE', `The archive contains a symbolic link: ${relativePath}`);
    }
    if (uncompressedSize > MAX_ENTRY_BYTES) {
      throw new UserError('ZIP_UNSAFE', `A file in the archive exceeds the ${MAX_ENTRY_BYTES / 1024 / 1024} MiB limit.`);
    }
    entries.push({ path: relativePath, method, expectedCrc, compressedSize, uncompressedSize, localHeaderOffset });
  }
  return entries;
}

export function extractZipEntry(buffer, entry) {
  const header = entry.localHeaderOffset;
  if (header + 30 > buffer.length || buffer.readUInt32LE(header) !== 0x04034b50) {
    throw new UserError('ZIP_INVALID', `The local header for ${entry.path} is damaged.`);
  }
  const dataOffset = header + 30 + buffer.readUInt16LE(header + 26) + buffer.readUInt16LE(header + 28);
  if (dataOffset + entry.compressedSize > buffer.length) {
    throw new UserError('ZIP_INVALID', `The data for ${entry.path} is truncated.`);
  }
  const compressed = buffer.subarray(dataOffset, dataOffset + entry.compressedSize);
  let data;
  try {
    data = entry.method === 0
      ? Buffer.from(compressed)
      : zlib.inflateRawSync(compressed, { maxOutputLength: entry.uncompressedSize });
  } catch {
    throw new UserError('ZIP_INVALID', `The data for ${entry.path} could not be decompressed.`);
  }
  if (data.length !== entry.uncompressedSize || crc32(data) !== entry.expectedCrc) {
    throw new UserError('ZIP_INVALID', `The data for ${entry.path} failed its integrity check.`);
  }
  return data;
}
