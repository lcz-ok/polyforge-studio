import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collectArchiveSources, parseSourceBundle } from '../src/main/sources.js';
import { clearProject, makeProject } from '../src/main/project.js';
import { buildZip } from './fixtures.js';

test('decompiler JSON exports are accepted in both code and content shapes', () => {
  const bundle = parseSourceBundle(JSON.stringify({
    generatedBy: 'pf-decompile',
    files: [
      { path: 'src/Main.java', code: 'class Main {}', lang: 'java' },
      { path: 'src/Util.cs', content: 'class Util {}', lang: 'csharp' },
    ],
  }));
  assert.deepEqual(bundle.files, [
    { path: 'src/Main.java', code: 'class Main {}' },
    { path: 'src/Util.cs', code: 'class Util {}' },
  ]);
  assert.deepEqual(parseSourceBundle(JSON.stringify([{ path: 'a.txt', code: 'a' }])).files, [{ path: 'a.txt', code: 'a' }]);
});

test('malformed, unsafe, and oversized exports are rejected', () => {
  const invalid = (error) => error.code === 'SOURCES_INVALID';
  assert.throws(() => parseSourceBundle('not json'), invalid);
  assert.throws(() => parseSourceBundle('{"files":[]}'), invalid);
  assert.throws(() => parseSourceBundle('{"files":[{"path":"a.java"}]}'), invalid);
  assert.throws(() => parseSourceBundle('{"files":[{"path":"../escape.java","code":"x"}]}'), invalid);
  assert.throws(() => parseSourceBundle('{"files":[{"path":"/abs.java","code":"x"}]}'), invalid);
  assert.throws(() => parseSourceBundle('{"files":[{"path":"a.java","code":"x"},{"path":"a.java","code":"y"}]}'), invalid);
  assert.throws(
    () => parseSourceBundle(JSON.stringify({ files: [{ path: 'big.java', code: 'x'.repeat(2_000_001) }] })),
    (error) => error.code === 'SOURCES_TOO_LARGE',
  );
});

test('source archives keep text entries and skip binaries', () => {
  const archive = buildZip([
    { name: 'src/Main.java', data: Buffer.from('class Main {}') },
    { name: 'assets/logo.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0]) },
    { name: 'docs/readme.md', data: Buffer.from('# Demo\n') },
  ]);
  assert.deepEqual(collectArchiveSources(archive), [
    { path: 'src/Main.java', code: 'class Main {}' },
    { path: 'docs/readme.md', code: '# Demo\n' },
  ]);
  const binaryOnly = buildZip([{ name: 'lib.so', data: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0]) }]);
  assert.throws(() => collectArchiveSources(binaryOnly), (error) => error.code === 'SOURCES_NO_TEXT');
});

test('folders without a buildable entry open as edit-only projects', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-sources-'));
  t.after(async () => {
    clearProject();
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.mkdir(path.join(root, 'com', 'example'), { recursive: true });
  await fs.writeFile(path.join(root, 'com', 'example', 'Main.java'), 'package com.example;\nclass Main {}\n');
  await assert.rejects(makeProject(root, 'folder'), (error) => error.code === 'UNSUPPORTED_LANGUAGE');

  const project = await makeProject(root, 'folder', null, null, { allowEditOnly: true });
  assert.equal(project.entry, '');
  assert.equal(project.language, 'text');
  assert.equal(project.name, path.basename(root));
  assert.deepEqual(project.files, ['com/example/Main.java']);

  await fs.writeFile(path.join(root, 'main.py'), 'print("hi")\n');
  const withEntry = await makeProject(root, 'folder', null, null, { allowEditOnly: true });
  assert.equal(withEntry.entry, 'main.py');
  assert.equal(withEntry.language, 'python');
});
