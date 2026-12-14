import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  MANIFEST_NAME,
  extractPackage,
  extractZipEntry,
  parsePackageManifest,
  readPackageManifest,
  readZipEntries,
} from '../src/main/package.js';
import { clearProject, makeProject } from '../src/main/project.js';
import { buildZip } from './fixtures.js';

function manifest(overrides = {}) {
  return Buffer.from(JSON.stringify({
    format: 'polyforge-package',
    version: 1,
    name: 'Demo App',
    language: 'python',
    entry: 'main.py',
    files: ['main.py', 'src/helper.py'],
    ...overrides,
  }));
}

function demoZip(overrides = {}) {
  return buildZip([
    { name: MANIFEST_NAME, data: manifest(overrides.manifest) },
    { name: 'main.py', data: Buffer.from('print("hello")\n') },
    { name: 'src/', data: Buffer.alloc(0), method: 0 },
    { name: 'src/helper.py', data: Buffer.from('VALUE = 42\n'.repeat(200)) },
    { name: 'README-POLYFORGE.md', data: Buffer.from('# Demo\n'), method: 0 },
  ]);
}

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-package-'));
  t.after(async () => {
    clearProject();
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

test('ZIP entries round-trip with stored and deflated data', () => {
  const archive = demoZip();
  const entries = readZipEntries(archive);
  assert.deepEqual(entries.map((entry) => entry.path), [MANIFEST_NAME, 'main.py', 'src/helper.py', 'README-POLYFORGE.md']);
  assert.equal(extractZipEntry(archive, entries[1]).toString('utf8'), 'print("hello")\n');
  assert.equal(extractZipEntry(archive, entries[2]).toString('utf8'), 'VALUE = 42\n'.repeat(200));
  assert.equal(extractZipEntry(archive, entries[3]).toString('utf8'), '# Demo\n');
});

test('a package is extracted with its manifest and opens as a buildable project', async (t) => {
  const root = await temporary(t);
  const result = await extractPackage(demoZip(), root);
  const destination = result.root;
  assert.equal(destination, path.join(root, 'demo-app'));
  assert.equal(result.entry, 'main.py');
  assert.equal(result.name, 'Demo App');
  assert.equal(await fs.readFile(path.join(destination, 'main.py'), 'utf8'), 'print("hello")\n');
  assert.equal(await fs.readFile(path.join(destination, 'src', 'helper.py'), 'utf8'), 'VALUE = 42\n'.repeat(200));
  assert.equal(JSON.parse(await fs.readFile(path.join(destination, MANIFEST_NAME), 'utf8')).entry, 'main.py');

  const project = await makeProject(destination, 'folder', path.join(destination, result.entry));
  assert.equal(project.language, 'python');
  assert.equal(project.entry, 'main.py');
  assert.ok(project.files.includes('src/helper.py'));
  assert.deepEqual(await readPackageManifest(destination), { name: 'Demo App', entry: 'main.py', language: 'python' });
  await assert.rejects(extractPackage(demoZip(), root), (error) => error.code === 'PROJECT_EXISTS');
});

test('unsafe archive paths are rejected before anything is written', () => {
  const cases = [
    { name: '../evil.txt', code: 'PACKAGE_UNSAFE' },
    { name: '/etc/passwd', code: 'PACKAGE_UNSAFE' },
    { name: 'nested/../../evil.txt', code: 'PACKAGE_UNSAFE' },
    { name: 'windows\\evil.txt', code: 'PACKAGE_UNSAFE' },
    { name: '.forge/work/secret.txt', code: 'PACKAGE_UNSAFE' },
    { name: 'C:/Windows/system.ini', code: 'PACKAGE_UNSAFE' },
  ];
  for (const item of cases) {
    const archive = buildZip([{ name: item.name, data: Buffer.from('x') }]);
    assert.throws(() => readZipEntries(archive), (error) => error.code === item.code, item.name);
  }
});

test('archives with duplicate, encrypted, linked, or unsupported entries are rejected', () => {
  const duplicate = buildZip([{ name: 'main.py', data: Buffer.from('a') }, { name: 'main.py', data: Buffer.from('b') }]);
  assert.throws(() => readZipEntries(duplicate), (error) => error.code === 'PACKAGE_UNSAFE');
  const encrypted = buildZip([{ name: 'main.py', data: Buffer.from('a'), flags: 1 }]);
  assert.throws(() => readZipEntries(encrypted), (error) => error.code === 'PACKAGE_UNSAFE');
  const symbolic = buildZip([{ name: 'link', data: Buffer.from('a'), externalAttributes: 0o120000 * 0x10000 }]);
  assert.throws(() => readZipEntries(symbolic), (error) => error.code === 'PACKAGE_UNSAFE');
  const bzip = buildZip([{ name: 'main.py', data: Buffer.from('a'), method: 12 }]);
  assert.throws(() => readZipEntries(bzip), (error) => error.code === 'PACKAGE_UNSUPPORTED');
  const zip64 = demoZip();
  zip64.writeUInt16LE(0xffff, zip64.length - 12);
  assert.throws(() => readZipEntries(zip64), (error) => error.code === 'PACKAGE_INVALID');
});

test('damaged archives and corrupted entry data are rejected', () => {
  assert.throws(() => readZipEntries(Buffer.from('not a zip archive at all')), (error) => error.code === 'PACKAGE_INVALID');
  assert.throws(() => readZipEntries(Buffer.alloc(0)), (error) => error.code === 'PACKAGE_INVALID');
  const truncated = demoZip().subarray(0, 200);
  assert.throws(() => readZipEntries(truncated), (error) => error.code === 'PACKAGE_INVALID');
  const wrongCrc = buildZip([{ name: 'main.py', data: Buffer.from('hello'), crc: 1 }]);
  const [entry] = readZipEntries(wrongCrc);
  assert.throws(() => extractZipEntry(wrongCrc, entry), (error) => error.code === 'PACKAGE_INVALID');
  const wrongSize = buildZip([{ name: 'main.py', data: Buffer.from('hello'), uncompressedSize: 99 }]);
  assert.throws(() => extractZipEntry(wrongSize, readZipEntries(wrongSize)[0]), (error) => error.code === 'PACKAGE_INVALID');
  const lyingBomb = buildZip([{ name: 'main.py', data: Buffer.from('hello'), compressedData: zlib.deflateRawSync(Buffer.alloc(1024, 65)) }]);
  assert.throws(() => extractZipEntry(lyingBomb, readZipEntries(lyingBomb)[0]), (error) => error.code === 'PACKAGE_INVALID');
});

test('manifest validation requires a buildable startup file', () => {
  assert.deepEqual(parsePackageManifest(manifest().toString('utf8')), { name: 'Demo App', entry: 'main.py', language: 'python' });
  assert.throws(() => parsePackageManifest('{not json'), (error) => error.code === 'PACKAGE_INVALID');
  assert.throws(() => parsePackageManifest(JSON.stringify({ format: 'something-else', version: 1 })), (error) => error.code === 'PACKAGE_INVALID');
  assert.throws(() => parsePackageManifest(manifest({ version: 2 }).toString('utf8')), (error) => error.code === 'PACKAGE_INVALID');
  assert.throws(() => parsePackageManifest(manifest({ entry: 'notes.txt' }).toString('utf8')), (error) => error.code === 'PACKAGE_ENTRY');
  assert.throws(() => parsePackageManifest(manifest({ entry: '../escape.py' }).toString('utf8')), (error) => error.code === 'PACKAGE_ENTRY');
  assert.throws(() => parsePackageManifest(manifest({ entry: '' }).toString('utf8')), (error) => error.code === 'PACKAGE_ENTRY');
});

test('packages without a usable manifest or startup file are refused and leave no folder behind', async (t) => {
  const root = await temporary(t);
  const destination = path.join(root, 'demo-app');
  const withoutManifest = buildZip([{ name: 'main.py', data: Buffer.from('print(1)') }]);
  await assert.rejects(extractPackage(withoutManifest, root), (error) => error.code === 'PACKAGE_INVALID');
  await assert.rejects(fs.stat(destination), (error) => error.code === 'ENOENT');

  const missingEntry = buildZip([{ name: MANIFEST_NAME, data: manifest() }, { name: 'other.py', data: Buffer.from('print(1)') }]);
  await assert.rejects(extractPackage(missingEntry, root), (error) => error.code === 'PACKAGE_ENTRY');
  await assert.rejects(fs.stat(destination), (error) => error.code === 'ENOENT');

  const corrupted = buildZip([
    { name: MANIFEST_NAME, data: manifest() },
    { name: 'main.py', data: Buffer.from('print(1)'), crc: 7 },
  ]);
  await assert.rejects(extractPackage(corrupted, root), (error) => error.code === 'PACKAGE_INVALID');
  await assert.rejects(fs.stat(destination), (error) => error.code === 'ENOENT');
  assert.deepEqual(await fs.readdir(root), []);
});

test('folder manifests are optional and never break a normal folder import', async (t) => {
  const root = await temporary(t);
  assert.equal(await readPackageManifest(root), null);
  await fs.writeFile(path.join(root, MANIFEST_NAME), '{not json');
  assert.equal(await readPackageManifest(root), null);
  await fs.writeFile(path.join(root, MANIFEST_NAME), manifest({ entry: 'index.html' }).toString('utf8'));
  await fs.writeFile(path.join(root, 'index.html'), '<h1>Hello</h1>');
  await fs.writeFile(path.join(root, 'main.py'), 'print("python")');
  assert.deepEqual(await readPackageManifest(root), { name: 'Demo App', entry: 'index.html', language: 'web' });
  const project = await makeProject(root, 'folder', path.join(root, 'index.html'));
  assert.equal(project.language, 'web');
  assert.equal(project.entry, 'index.html');
});
