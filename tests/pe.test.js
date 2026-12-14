import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzePeBuffer, analyzePeFile } from '../src/main/pe.js';

// Self-signed test certificate (CN=PolyForge Test Signer), DER encoded.
const CERTIFICATE = Buffer.from(
  'MIIBxTCCAWygAwIBAgIUSJCDjkk/56kH4kEMruO6hC1KGq0wCgYIKoZIzj0EAwIwOjEeMBwGA1UEAwwVUG9seUZvcmdlIFRlc3QgU2lnbmVyMRgwFgYDVQQKDA9Qb2x5Rm9yZ2UgVGVzdHMwHhcNMjYxMjEzMTUwODE3WhcNMzYxMjEwMTUwODE3WjA6MR4wHAYDVQQDDBVQb2x5Rm9yZ2UgVGVzdCBTaWduZXIxGDAWBgNVBAoMD1BvbHlGb3JnZSBUZXN0czBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABLlfOMq2AVpdc0dTO13ToiwKV/UpKoav7YoWRbSDPtHuBAO4OWjQNjjbTQM1APQnUbbdw7ahbGfe/qiOymnsecSjUDBOMB0GA1UdDgQWBBTR2yK+abfIAlMkCY1J9WXlW5yJszAfBgNVHSMEGDAWgBTR2yK+abfIAlMkCY1J9WXlW5yJszAMBgNVHRMBAf8EAjAAMAoGCCqGSM49BAMCA0cAMEQCIFVm6mm8iBsT+9B1wvqiJY33BtX++TydX4rJCcg8Js+7AiAGS2TlxwsPphol+AkQJ6d9ciyP/kOjGXrOcwXNTFbCLQ==',
  'base64',
);
const GUID = Buffer.from('33221100554477668899aabbccddeeff', 'hex');

function cString(value) {
  return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])]);
}

function buildPe(options = {}) {
  const is64 = !options.pe32;
  const optionalSize = is64 ? 240 : 224;
  const headers = Buffer.alloc(0x400);
  headers.write('MZ', 0, 'latin1');
  headers.writeUInt32LE(0x80, 0x3c);
  headers.write('PE\0\0', 0x80, 'latin1');
  headers.writeUInt16LE(options.machine ?? 0x8664, 0x84);
  headers.writeUInt16LE(2 + (options.extraSections?.length || 0), 0x86);
  headers.writeUInt32LE(options.timestamp ?? 0x60000000, 0x88);
  headers.writeUInt16LE(optionalSize, 0x94);
  headers.writeUInt16LE(options.characteristics ?? 0x0022, 0x96);

  const optional = 0x98;
  headers.writeUInt16LE(is64 ? 0x20b : 0x10b, optional);
  headers.writeUInt8(14, optional + 2);
  headers.writeUInt32LE(options.entryPoint ?? 0x1000, optional + 16);
  if (is64) headers.writeBigUInt64LE(0x140000000n, optional + 24);
  else headers.writeUInt32LE(0x400000, optional + 28);
  headers.writeUInt32LE(0x1000, optional + 32);
  headers.writeUInt32LE(0x200, optional + 36);
  headers.writeUInt16LE(6, optional + 40);
  headers.writeUInt16LE(6, optional + 48);
  headers.writeUInt32LE(0x4000, optional + 56);
  headers.writeUInt32LE(0x400, optional + 60);
  headers.writeUInt32LE(0x1234, optional + 64);
  headers.writeUInt16LE(3, optional + 68);
  headers.writeUInt16LE(options.dllCharacteristics ?? 0x8160, optional + 70);
  headers.writeUInt32LE(16, optional + (is64 ? 108 : 92));
  const directories = optional + (is64 ? 112 : 96);
  const setDirectory = (index, rva, size) => {
    headers.writeUInt32LE(rva, directories + index * 8);
    headers.writeUInt32LE(size, directories + index * 8 + 4);
  };
  if (options.withExports !== false) setDirectory(0, 0x2000, 0x100);
  if (options.withImports !== false) setDirectory(1, 0x2100, 0x100);
  if (options.withDebug !== false) setDirectory(6, 0x2200, 28);

  const table = optional + optionalSize;
  const writeSection = (index, name, virtualSize, virtualAddress, rawSize, rawOffset, flags) => {
    const entry = table + index * 40;
    headers.write(name, entry, 'latin1');
    headers.writeUInt32LE(virtualSize, entry + 8);
    headers.writeUInt32LE(virtualAddress, entry + 12);
    headers.writeUInt32LE(rawSize, entry + 16);
    headers.writeUInt32LE(rawOffset, entry + 20);
    headers.writeUInt32LE(flags, entry + 36);
  };
  writeSection(0, '.text', 0x200, 0x1000, 0x200, 0x400, 0x60000020);
  writeSection(1, '.rdata', 0x400, 0x2000, 0x400, 0x600, 0x40000040);
  (options.extraSections || []).forEach((section, index) => {
    writeSection(2 + index, section.name, section.data.length, section.virtualAddress, section.data.length, section.rawOffset, section.flags);
  });

  const text = Buffer.alloc(0x200, 0x90);
  text.write('Hello from .text', 0x10, 'latin1');
  text.write('https://example.com/update', 0x40, 'latin1');

  const rdata = Buffer.alloc(0x400);
  rdata.writeUInt32LE(0x2040, 0x0c);
  rdata.writeUInt32LE(1, 0x10);
  rdata.writeUInt32LE(2, 0x14);
  rdata.writeUInt32LE(2, 0x18);
  rdata.writeUInt32LE(0x2060, 0x1c);
  rdata.writeUInt32LE(0x2070, 0x20);
  rdata.writeUInt32LE(0x2080, 0x24);
  cString('demo.dll').copy(rdata, 0x40);
  rdata.writeUInt32LE(0x1000, 0x60);
  rdata.writeUInt32LE(0x2088, 0x64);
  rdata.writeUInt32LE(0x2098, 0x70);
  rdata.writeUInt32LE(0x20a0, 0x74);
  rdata.writeUInt16LE(0, 0x80);
  rdata.writeUInt16LE(1, 0x82);
  cString('OTHER.Function').copy(rdata, 0x88);
  cString('Alpha').copy(rdata, 0x98);
  cString('Beta').copy(rdata, 0xa0);

  rdata.writeUInt32LE(0x2140, 0x100);
  rdata.writeUInt32LE(0x2180, 0x10c);
  rdata.writeUInt32LE(0x21a0, 0x110);
  const writeThunk = (offset, value) => {
    if (is64) rdata.writeBigUInt64LE(value, offset);
    else rdata.writeUInt32LE(Number(value), offset);
  };
  const pointerSize = is64 ? 8 : 4;
  writeThunk(0x140, 0x21c0n);
  writeThunk(0x140 + pointerSize, 0x21d0n);
  writeThunk(0x140 + pointerSize * 2, is64 ? 0x8000000000000001n : 0x80000001n);
  cString('KERNEL32.dll').copy(rdata, 0x180);
  cString('CreateFileW').copy(rdata, 0x1c2);
  cString('MessageBoxW').copy(rdata, 0x1d2);

  const pdb = 'C:\\build\\demo.pdb';
  const codeView = Buffer.concat([Buffer.from('RSDS', 'latin1'), GUID, Buffer.from([7, 0, 0, 0]), cString(pdb)]);
  rdata.writeUInt32LE(options.timestamp ?? 0x60000000, 0x204);
  rdata.writeUInt32LE(2, 0x20c);
  rdata.writeUInt32LE(codeView.length, 0x210);
  rdata.writeUInt32LE(0x2240, 0x214);
  rdata.writeUInt32LE(0x840, 0x218);
  codeView.copy(rdata, 0x240);
  Buffer.from('WideString\0', 'utf16le').copy(rdata, 0x300);

  const parts = [headers, text, rdata, ...(options.extraSections || []).map((section) => section.data)];
  const image = Buffer.concat(parts);
  if (options.withSecurity === false) return image;
  const certificate = Buffer.alloc(8);
  certificate.writeUInt32LE(8 + CERTIFICATE.length, 0);
  certificate.writeUInt16LE(0x0200, 4);
  certificate.writeUInt16LE(2, 6);
  const security = Buffer.concat([certificate, CERTIFICATE]);
  const result = Buffer.concat([image, security]);
  result.writeUInt32LE(image.length, directories + 4 * 8);
  result.writeUInt32LE(security.length, directories + 4 * 8 + 4);
  return result;
}

test('a PE32+ image is parsed into headers, sections, imports, exports, debug, signature, and strings', async () => {
  const image = buildPe();
  const report = await analyzePeBuffer(image, 'demo.exe');
  assert.equal(report.file.name, 'demo.exe');
  assert.equal(report.file.size, image.length);
  assert.match(report.file.md5, /^[0-9a-f]{32}$/);
  assert.match(report.file.sha256, /^[0-9a-f]{64}$/);
  assert.equal(report.optional.format, 'PE32+');
  assert.equal(report.coff.machineName, 'x64 (AMD64)');
  assert.equal(report.coff.sectionCount, 2);
  assert.equal(report.coff.timeDateStampIso, '2021-01-14T08:25:36.000Z');
  assert.deepEqual(report.coff.characteristicFlags, ['EXECUTABLE_IMAGE', 'LARGE_ADDRESS_AWARE']);
  assert.equal(report.optional.entryPointRva, 0x1000);
  assert.equal(report.optional.imageBase, '0x0000000140000000');
  assert.equal(report.optional.subsystemName, 'Windows console');
  assert.deepEqual(report.optional.dllCharacteristicFlags, ['HIGH_ENTROPY_VA', 'DYNAMIC_BASE (ASLR)', 'NX_COMPAT (DEP)', 'TERMINAL_SERVER_AWARE']);
  assert.equal(report.optional.directories.length, 16);
  assert.equal(report.optional.directories[0].name, 'Export');

  assert.deepEqual(report.sections.map((section) => section.name), ['.text', '.rdata']);
  assert.equal(report.sections[0].virtualAddress, 0x1000);
  assert.equal(report.sections[0].rawOffset, 0x400);
  assert.ok(report.sections[0].entropy < 1);
  assert.ok(report.sections[1].entropy > 0 && report.sections[1].entropy < 8);
  assert.ok(report.sections[0].characteristicFlags.includes('MEM_EXECUTE'));

  assert.equal(report.imports.dlls.length, 1);
  assert.equal(report.imports.dlls[0].name, 'KERNEL32.dll');
  assert.equal(report.imports.dlls[0].total, 3);
  assert.equal(report.imports.dlls[0].ordinalCount, 1);
  assert.deepEqual(report.imports.dlls[0].functions, ['CreateFileW', 'MessageBoxW', '#1']);
  assert.equal(report.imports.functionCount, 3);
  assert.equal(report.imports.error, null);

  assert.equal(report.exports.present, true);
  assert.equal(report.exports.dllName, 'demo.dll');
  assert.equal(report.exports.ordinalBase, 1);
  assert.equal(report.exports.functionCount, 2);
  assert.deepEqual(report.exports.names, [{ name: 'Alpha', ordinal: 1 }, { name: 'Beta', ordinal: 2 }]);
  assert.equal(report.exports.forwarderCount, 1);
  assert.deepEqual(report.exports.forwarders, ['OTHER.Function']);

  assert.equal(report.debug.entries.length, 1);
  assert.equal(report.debug.entries[0].typeName, 'CODEVIEW');
  assert.equal(report.debug.pdbPath, 'C:\\build\\demo.pdb');
  assert.equal(report.debug.pdbGuid, '00112233-4455-6677-8899-AABBCCDDEEFF');
  assert.equal(report.debug.pdbAge, 7);

  assert.equal(report.security.present, true);
  assert.equal(report.security.revision, 'WIN_CERT_REVISION_2_0');
  assert.equal(report.security.type, 'WIN_CERT_TYPE_PKCS_SIGNED_DATA');
  assert.equal(report.security.certificates.length, 1);
  assert.match(report.security.certificates[0].subject, /PolyForge Test Signer/);

  assert.ok(report.strings.total > 5);
  assert.ok(report.strings.urls >= 1);
  assert.ok(report.strings.sample.includes('Hello from .text'));
  assert.ok(report.strings.sample.includes('KERNEL32.dll'));
  assert.ok(report.strings.sample.includes('WideString'));

  const keys = report.indicators.map((indicator) => indicator.key);
  assert.ok(keys.includes('indicator.signed'));
  assert.ok(keys.includes('indicator.pdb'));
  assert.ok(keys.includes('indicator.noCfg'));
  assert.ok(!keys.includes('indicator.noAslr'));
  assert.ok(!keys.includes('indicator.noImports'));
});

test('a 32-bit image uses 32-bit thunks and ordinal flags', async () => {
  const report = await analyzePeBuffer(buildPe({ pe32: true, machine: 0x014c }), 'legacy.exe');
  assert.equal(report.optional.format, 'PE32');
  assert.equal(report.coff.machineName, 'x86 (i386)');
  assert.equal(report.optional.imageBase, '0x00400000');
  assert.deepEqual(report.imports.dlls[0].functions, ['CreateFileW', 'MessageBoxW', '#1']);
});

test('packed and unprotected images raise heuristic indicators without failing', async () => {
  const every = Buffer.from(Array.from({ length: 8192 }, (_, index) => index % 256));
  const report = await analyzePeBuffer(buildPe({
    dllCharacteristics: 0,
    withImports: false,
    withExports: false,
    withDebug: false,
    withSecurity: false,
    timestamp: 0,
    entryPoint: 0x9000,
    extraSections: [{ name: 'UPX0', virtualAddress: 0x3000, rawOffset: 0xa00, flags: 0xe0000080, data: every }],
  }), 'packed.exe');
  assert.equal(report.sections[2].name, 'UPX0');
  assert.equal(report.sections[2].entropy, 8);
  const keys = report.indicators.map((indicator) => indicator.key);
  for (const key of ['indicator.packerSection', 'indicator.highEntropy', 'indicator.noImports', 'indicator.noAslr', 'indicator.noDep', 'indicator.noTimestamp', 'indicator.entryOutsideCode']) {
    assert.ok(keys.includes(key), `missing ${key}`);
  }
  assert.equal(report.security.present, false);
  assert.equal(report.exports.present, false);
  assert.equal(report.debug.entries.length, 0);
});

test('files that are not PE images are rejected with specific codes', async () => {
  await assert.rejects(analyzePeBuffer(Buffer.alloc(10)), (error) => error.code === 'PE_NOT_PE');
  await assert.rejects(analyzePeBuffer(Buffer.from('PK\x03\x04 not a pe file at all, just text padding '.repeat(4))), (error) => error.code === 'PE_NOT_PE');
  const badOffset = buildPe();
  badOffset.writeUInt32LE(0x7fffffff, 0x3c);
  await assert.rejects(analyzePeBuffer(badOffset), (error) => error.code === 'PE_INVALID');
  const noSignature = buildPe();
  noSignature.write('XX\0\0', 0x80, 'latin1');
  await assert.rejects(analyzePeBuffer(noSignature), (error) => error.code === 'PE_INVALID');
  await assert.rejects(analyzePeBuffer(buildPe().subarray(0, 0x100)), (error) => error.code === 'PE_TRUNCATED');
  const rom = buildPe();
  rom.writeUInt16LE(0x107, 0x98);
  await assert.rejects(analyzePeBuffer(rom), (error) => error.code === 'PE_UNSUPPORTED');
  const tooManySections = buildPe();
  tooManySections.writeUInt16LE(5000, 0x86);
  await assert.rejects(analyzePeBuffer(tooManySections), (error) => error.code === 'PE_INVALID');
});

test('a truncated image degrades gracefully instead of throwing', async () => {
  const report = await analyzePeBuffer(buildPe({ withSecurity: false }).subarray(0, 0x300), 'cut.exe');
  assert.equal(report.sections.length, 2);
  assert.equal(report.sections[0].entropy, null);
  assert.ok(report.imports.error);
  assert.equal(report.imports.dlls.length, 0);
});

test('file analysis reports the real name and digests', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-pe-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'sample.dll');
  const image = buildPe({ characteristics: 0x2022 });
  await fs.writeFile(file, image);
  const report = await analyzePeFile(file);
  assert.equal(report.file.name, 'sample.dll');
  assert.equal(report.file.md5, crypto.createHash('md5').update(image).digest('hex'));
  assert.equal(report.file.sha256, crypto.createHash('sha256').update(image).digest('hex'));
  assert.ok(report.coff.characteristicFlags.includes('DLL'));
  assert.ok(report.indicators.some((indicator) => indicator.key === 'indicator.exports'));
});
