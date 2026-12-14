// Ported from CrossPlatformAppConverter (https://github.com/lcz-ok/CrossPlatformAppConverter),
// created by Liu Chenzhi. Adapted for PolyForge Studio with bounds checks and Node buffers.
// Read-only static inspection: format detection, entropy, string classification, and real
// metadata parsing for PE (pe.js), DEX (dex.js), .NET (dotnet.js), and ZIP/APK containers (zip.js).

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { UserError, languageForFile } from './util.js';
import { detectMagic, looksTextual } from './magic.js';
import { analyzePeBuffer } from './pe.js';
import { dexToJavaFiles, parseDex } from './dex.js';
import { dotnetToCSharpFiles, parseDotNet } from './dotnet.js';
import { extractZipEntry, readZipEntries } from './zip.js';

export const MAX_BINARY_BYTES = 256 * 1024 * 1024;
const ENTROPY_SAMPLE_BYTES = 262_144;
const STRING_SAMPLE_BYTES = 8 * 1024 * 1024;
const MIN_STRING_LENGTH = 4;
const MAX_STRINGS = 6000;
const MAX_CATEGORY_SAMPLES = 24;
const MAX_LISTED = 200;
const MAX_NAMESPACES = 12;
const MAX_DEX_FILES = 32;
const MAX_TEXT_RESOURCES = 200;
const MAX_TEXT_RESOURCE_BYTES = 512 * 1024;
const MAX_PREVIEW_FILES = 120;
const MAX_PREVIEW_FILE_LENGTH = 20_000;
const MAX_PREVIEW_BYTES = 1_500_000;
const CATEGORIES = ['url', 'reg', 'path', 'error', 'api', 'other'];

export function shannonEntropy(data) {
  const count = Math.min(data.length, ENTROPY_SAMPLE_BYTES);
  if (!count) return 0;
  const histogram = new Uint32Array(256);
  for (let index = 0; index < count; index += 1) histogram[data[index]] += 1;
  let entropy = 0;
  for (const frequency of histogram) {
    if (!frequency) continue;
    const probability = frequency / count;
    entropy -= probability * Math.log2(probability);
  }
  return Number(entropy.toFixed(3));
}

export function extractStrings(data) {
  const out = [];
  let ascii = '';
  let wide = '';
  let pending = -1;
  const commitAscii = () => {
    if (ascii.length >= MIN_STRING_LENGTH) out.push(ascii);
    ascii = '';
  };
  const commitWide = () => {
    if (wide.length >= MIN_STRING_LENGTH) out.push(wide);
    wide = '';
  };
  for (let index = 0; index < data.length && out.length < MAX_STRINGS; index += 1) {
    const byte = data[index];
    if (byte >= 0x20 && byte <= 0x7e) ascii += String.fromCharCode(byte);
    else commitAscii();
    // UTF-16LE text alternates a printable byte with a zero byte, so pairs are read on a fixed grid.
    if (pending < 0) {
      pending = byte;
    } else {
      if (byte === 0 && pending >= 0x20 && pending <= 0x7e) wide += String.fromCharCode(pending);
      else commitWide();
      pending = -1;
    }
  }
  commitAscii();
  commitWide();
  return out;
}

export function categorizeString(value) {
  if (/^https?:\/\//i.test(value) || /^[\w-]+(\.[\w-]+)+\.(com|io|net|org|cn|app|dev)(\/|$)/i.test(value)) return 'url';
  if (/^HKEY_|SOFTWARE\\|SYSTEM\\CurrentControlSet/i.test(value)) return 'reg';
  if (/^[A-Za-z]:[\\/]|^\/(usr|etc|opt|home|system|data|vendor|proc)\//.test(value)
      || /\.(dll|exe|so|dylib|json|xml|png|jar|dex|config|db)$/i.test(value)) return 'path';
  if (/(error|fail|invalid|denied|unable|missing|not found|错误|失败|无效|无法)/i.test(value)) return 'error';
  if (/^[A-Z][A-Za-z0-9_]{2,}(W|A)?$/.test(value) || /(Create|Open|Read|Write|Load|Get|Set|Draw|Query|Connect|Reg)[A-Z]\w+/.test(value)) return 'api';
  return 'other';
}

function classifyStrings(data) {
  const strings = extractStrings(data);
  const counts = Object.fromEntries(CATEGORIES.map((category) => [category, 0]));
  const categories = Object.fromEntries(CATEGORIES.filter((category) => category !== 'other').map((category) => [category, []]));
  for (const value of strings) {
    const category = categorizeString(value);
    counts[category] += 1;
    const samples = categories[category];
    if (samples && samples.length < MAX_CATEGORY_SAMPLES && !samples.includes(value)) samples.push(value);
  }
  return { total: strings.length, counts, categories, capped: strings.length >= MAX_STRINGS };
}

function topNamespaces(names) {
  const counts = new Map();
  for (const name of names) {
    const separator = name.lastIndexOf('.');
    const namespace = separator > 0 ? name.slice(0, separator) : '(default)';
    counts.set(namespace, (counts.get(namespace) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_NAMESPACES)
    .map(([name, count]) => ({ name, count }));
}

async function inspect(buffer, name) {
  const format = detectMagic(buffer);
  const result = {
    format,
    pe: null,
    peError: null,
    zip: null,
    dexClasses: null,
    dexCounts: null,
    dexFailures: 0,
    dotnetClasses: null,
    textResources: [],
  };
  if (format?.fmt === 'PE') {
    try {
      result.pe = await analyzePeBuffer(buffer, name);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      result.peError = error.code;
    }
    const managed = parseDotNet(buffer);
    if (managed) result.dotnetClasses = managed.classes;
  } else if (format?.fmt === 'DEX') {
    const dex = parseDex(buffer);
    if (dex) {
      result.dexClasses = dex.classes;
      result.dexCounts = dex.counts;
    }
  } else if (format?.fmt === 'ZIP') {
    let entries = null;
    try {
      entries = readZipEntries(buffer);
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      result.zip = { isApk: false, total: 0, listed: [], error: error.code };
    }
    if (entries) {
      const isApk = entries.some((entry) => /^classes\d*\.dex$/i.test(entry.path) || entry.path === 'AndroidManifest.xml');
      result.zip = {
        isApk,
        total: entries.length,
        listed: entries.slice(0, MAX_LISTED).map((entry) => ({
          path: entry.path,
          size: entry.uncompressedSize,
          compressedSize: entry.compressedSize,
        })),
        error: null,
      };
      if (!isApk) return result;
      const merged = [];
      for (const entry of entries.filter((item) => /^classes\d*\.dex$/i.test(item.path)).slice(0, MAX_DEX_FILES)) {
        try {
          const dex = parseDex(extractZipEntry(buffer, entry));
          if (!dex) continue;
          for (const item of dex.classes) merged.push(item);
          result.dexCounts = result.dexCounts || dex.counts;
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
          result.dexFailures += 1;
        }
      }
      if (merged.length) result.dexClasses = merged;
      for (const entry of entries) {
        if (result.textResources.length >= MAX_TEXT_RESOURCES) break;
        if (!/^(res|assets)\//.test(entry.path) || !entry.uncompressedSize || entry.uncompressedSize > MAX_TEXT_RESOURCE_BYTES) continue;
        try {
          const data = extractZipEntry(buffer, entry);
          if (!looksTextual(data)) continue;
          const text = data.toString('utf8');
          if (text.includes('\0')) continue;
          result.textResources.push({ path: `resources/${entry.path}`, code: text, lang: languageForFile(entry.path) || 'text' });
        } catch (error) {
          if (!(error instanceof UserError)) throw error;
        }
      }
    }
  }
  return result;
}

function recoveredFiles(inspected) {
  let files = [];
  let truncated = false;
  if (inspected.dexClasses) {
    const generated = dexToJavaFiles(inspected.dexClasses);
    files = files.concat(generated.files);
    truncated = truncated || generated.truncated;
  }
  if (inspected.dotnetClasses) {
    const generated = dotnetToCSharpFiles(inspected.dotnetClasses);
    files = files.concat(generated.files);
    truncated = truncated || generated.truncated;
  }
  return { files: files.concat(inspected.textResources), truncated };
}

function previewFiles(files) {
  const preview = [];
  let bytes = 0;
  for (const file of files) {
    if (preview.length >= MAX_PREVIEW_FILES || bytes >= MAX_PREVIEW_BYTES) break;
    const code = file.code.length > MAX_PREVIEW_FILE_LENGTH ? `${file.code.slice(0, MAX_PREVIEW_FILE_LENGTH)}\n…` : file.code;
    preview.push({ path: file.path, lang: file.lang, code });
    bytes += code.length;
  }
  return preview;
}

async function readBinary(filePath) {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new UserError('BINARY_NOT_FILE', 'Choose a regular file.');
  if (stat.size === 0) throw new UserError('BINARY_EMPTY', 'This file is empty.');
  if (stat.size > MAX_BINARY_BYTES) {
    throw new UserError('BINARY_TOO_LARGE', `Binary analysis is limited to ${MAX_BINARY_BYTES / 1024 / 1024} MiB.`);
  }
  return fs.readFile(filePath);
}

export async function analyzeBinaryFile(filePath) {
  const buffer = await readBinary(filePath);
  const name = filePath.split(/[\\/]/).pop();
  const inspected = await inspect(buffer, name);
  const recovered = recoveredFiles(inspected);
  const strings = classifyStrings(buffer.subarray(0, Math.min(buffer.length, STRING_SAMPLE_BYTES)));
  return {
    file: {
      name,
      path: filePath,
      size: buffer.length,
      md5: crypto.createHash('md5').update(buffer).digest('hex'),
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    },
    format: inspected.format,
    entropy: shannonEntropy(buffer),
    strings,
    pe: inspected.pe,
    peError: inspected.peError,
    zip: inspected.zip,
    dex: inspected.dexClasses ? {
      classCount: inspected.dexClasses.length,
      counts: inspected.dexCounts,
      failures: inspected.dexFailures,
      namespaces: topNamespaces(inspected.dexClasses.map((item) => item.name)),
      classes: inspected.dexClasses.slice(0, MAX_LISTED).map((item) => ({
        name: item.name,
        super: item.super,
        source: item.source,
        fields: item.fields.length,
        methods: item.methods.length,
      })),
    } : null,
    dotnet: inspected.dotnetClasses ? {
      typeCount: inspected.dotnetClasses.length,
      namespaces: topNamespaces(inspected.dotnetClasses.map((item) => item.full)),
      types: inspected.dotnetClasses.slice(0, MAX_LISTED).map((item) => ({
        name: item.full,
        extends: item.extends,
        fields: item.fields.length,
        methods: item.methods.length,
      })),
    } : null,
    recovered: { total: recovered.files.length, truncated: recovered.truncated, preview: previewFiles(recovered.files) },
    limits: { maxBytes: MAX_BINARY_BYTES, listed: MAX_LISTED, previewFiles: MAX_PREVIEW_FILES },
  };
}

/** Regenerates every source stub for a binary so the caller can write them as a project. */
export async function recoverSourceFiles(filePath) {
  const buffer = await readBinary(filePath);
  const inspected = await inspect(buffer, filePath.split(/[\\/]/).pop());
  const recovered = recoveredFiles(inspected);
  return { name: filePath.split(/[\\/]/).pop().replace(/\.[^.]+$/, ''), files: recovered.files, truncated: recovered.truncated };
}
