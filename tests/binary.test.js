import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeBinaryFile, categorizeString, extractStrings, recoverSourceFiles, shannonEntropy } from '../src/main/binary.js';
import { detectMagic } from '../src/main/magic.js';
import { buildDex, buildZip } from './fixtures.js';

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-binary-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

async function write(root, name, data) {
  const target = path.join(root, name);
  await fs.writeFile(target, data);
  return target;
}

test('file headers are recognized without guessing from extensions', () => {
  const formats = {
    PE: Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
    ELF: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0]),
    APPIMAGE: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0x41, 0x49, 0x02, 0]),
    DEX: Buffer.from('dex\n035\0', 'latin1'),
    CLASS: Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 0x34]),
    WASM: Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]),
    ZIP: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0]),
  };
  for (const [fmt, head] of Object.entries(formats)) assert.equal(detectMagic(head)?.fmt, fmt);
  assert.equal(detectMagic(Buffer.from('plain text file')), null);
  assert.equal(detectMagic(Buffer.from([0x50, 0x4b])), null);
});

test('strings are extracted as ASCII and UTF-16LE and sorted into categories', () => {
  const data = Buffer.concat([
    Buffer.from('https://api.example.com/v1\0'),
    Buffer.from('C:\\Windows\\System32\\kernel32.dll\0'),
    Buffer.from([0x00, 0x00]),
    Buffer.from('CreateFileW\0'),
    Buffer.from('failed to open the device\0'),
    Buffer.from('HKEY_LOCAL_MACHINE\\Software\0'),
  ]);
  const strings = extractStrings(data);
  assert.ok(strings.includes('https://api.example.com/v1'));
  assert.ok(strings.includes('CreateFileW'));
  assert.ok(!strings.includes('abc'));
  assert.deepEqual(extractStrings(Buffer.from('WideString', 'utf16le')), ['WideString']);
  assert.equal(categorizeString('https://api.example.com/v1'), 'url');
  assert.equal(categorizeString('C:\\Windows\\System32\\kernel32.dll'), 'path');
  assert.equal(categorizeString('HKEY_LOCAL_MACHINE\\Software'), 'reg');
  assert.equal(categorizeString('failed to open the device'), 'error');
  assert.equal(categorizeString('CreateFileW'), 'api');
  assert.equal(categorizeString('  '), 'other');
  assert.equal(shannonEntropy(Buffer.alloc(4096)), 0);
  assert.ok(shannonEntropy(Buffer.from(Array.from({ length: 4096 }, (_, index) => index % 256))) > 7.9);
});

test('a DEX file reports real classes and recovers Java stubs', async (t) => {
  const root = await temporary(t);
  const file = await write(root, 'classes.dex', buildDex());
  const report = await analyzeBinaryFile(file);
  assert.equal(report.format.fmt, 'DEX');
  assert.equal(report.file.size, (await fs.stat(file)).size);
  assert.match(report.file.sha256, /^[0-9a-f]{64}$/);
  assert.equal(report.dex.classCount, 1);
  assert.deepEqual(report.dex.namespaces, [{ name: 'com.example', count: 1 }]);
  assert.deepEqual(report.dex.classes, [{
    name: 'com.example.Demo', super: 'java.lang.Object', source: 'Demo.java', fields: 2, methods: 4,
  }]);
  assert.equal(report.pe, null);
  assert.equal(report.recovered.total, 1);
  assert.equal(report.recovered.preview[0].path, 'sources/java/com/example/Demo.java');
  assert.ok(report.recovered.preview[0].code.includes('public class Demo implements java.lang.Runnable {'));
  const recovered = await recoverSourceFiles(file);
  assert.equal(recovered.name, 'classes');
  assert.deepEqual(recovered.files.map((item) => item.path), ['sources/java/com/example/Demo.java']);
});

test('an APK is opened as a ZIP container with DEX metadata and text resources', async (t) => {
  const root = await temporary(t);
  const apk = buildZip([
    { name: 'AndroidManifest.xml', data: Buffer.from([0x03, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]) },
    { name: 'classes.dex', data: buildDex() },
    { name: 'res/values/strings.xml', data: Buffer.from('<resources><string name="app">Demo</string></resources>') },
    { name: 'lib/arm64-v8a/libdemo.so', data: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]) },
  ]);
  const file = await write(root, 'demo.apk', apk);
  const report = await analyzeBinaryFile(file);
  assert.equal(report.format.fmt, 'ZIP');
  assert.equal(report.zip.isApk, true);
  assert.equal(report.zip.total, 4);
  assert.equal(report.dex.classCount, 1);
  assert.deepEqual(report.recovered.preview.map((item) => item.path).sort(), [
    'resources/res/values/strings.xml', 'sources/java/com/example/Demo.java',
  ]);
  const resource = report.recovered.preview.find((item) => item.path.startsWith('resources/'));
  assert.equal(resource.lang, 'xml');
  assert.ok(resource.code.includes('<string name="app">Demo</string>'));
});

test('unknown files, empty files, and folders are handled honestly', async (t) => {
  const root = await temporary(t);
  const text = await write(root, 'notes.txt', 'hello\nhttps://polyforge.example\n');
  const report = await analyzeBinaryFile(text);
  assert.equal(report.format, null);
  assert.equal(report.pe, null);
  assert.equal(report.dex, null);
  assert.equal(report.recovered.total, 0);
  assert.deepEqual(report.strings.categories.url, ['https://polyforge.example']);
  const empty = await write(root, 'empty.bin', Buffer.alloc(0));
  await assert.rejects(analyzeBinaryFile(empty), (error) => error.code === 'BINARY_EMPTY');
  await assert.rejects(analyzeBinaryFile(root), (error) => error.code === 'BINARY_NOT_FILE');
});
