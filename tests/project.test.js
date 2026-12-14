import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyProjectChanges, clearProject, deleteProjectFile, getPublicProject, makeProject, readProjectFile, saveProjectFile, setEntry } from '../src/main/project.js';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-project-'));
  t.after(async () => {
    clearProject();
    await fs.rm(root, { recursive: true, force: true });
  });
  return root;
}

test('folder import ignores generated directories and recommends an entry', async (t) => {
  const root = await fixture(t);
  await fs.mkdir(path.join(root, 'src'));
  await fs.mkdir(path.join(root, 'node_modules', 'package'), { recursive: true });
  await fs.writeFile(path.join(root, 'src', 'app.py'), 'print("app")');
  await fs.writeFile(path.join(root, 'main.py'), 'print("main")');
  await fs.writeFile(path.join(root, 'node_modules', 'package', 'ignored.py'), 'pass');
  const project = await makeProject(root, 'folder');
  assert.equal(project.language, 'python');
  assert.equal(project.entry, 'main.py');
  assert.deepEqual(project.files.sort(), ['main.py', 'src/app.py']);
});

test('a C CMake project is not misidentified as C++', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'CMakeLists.txt'), 'project(demo C)\nadd_executable(demo main.c)');
  await fs.writeFile(path.join(root, 'main.c'), 'int main(void) { return 0; }');
  const project = await makeProject(root, 'folder');
  assert.equal(project.language, 'c');
  assert.equal(project.entry, 'main.c');
  assert.equal(project.hasCMake, true);
});

test('changing the startup file also changes a mixed project language', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'main.py'), 'print("hello")');
  await fs.writeFile(path.join(root, 'index.html'), '<h1>Hello</h1>');
  await makeProject(root, 'folder');
  const project = await setEntry('index.html');
  assert.equal(project.language, 'web');
  assert.equal(project.entry, 'index.html');
  assert.equal(getPublicProject().language, 'web');
});

test('single-file imports do not expose sibling files', async (t) => {
  const root = await fixture(t);
  const selected = path.join(root, 'hello.cpp');
  await fs.writeFile(selected, 'int main() { return 0; }');
  await fs.writeFile(path.join(root, 'private.py'), 'pass');
  const project = await makeProject(root, 'file', selected, [path.basename(selected)]);
  assert.equal(project.name, 'hello');
  assert.equal(project.language, 'cpp');
  assert.deepEqual(project.files, ['hello.cpp']);
  await assert.rejects(setEntry('private.py'), /Choose a supported/);
});

test('startup selection rejects traversal and unsupported files', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'main.py'), 'pass');
  await fs.writeFile(path.join(root, 'notes.txt'), 'not code');
  await makeProject(root, 'folder');
  await assert.rejects(setEntry('../outside.py'), /Choose a supported/);
  await assert.rejects(setEntry('notes.txt'), /Choose a supported/);
});

test('Go, Rust, and C# projects receive real startup entries', async (t) => {
  const cases = [
    { file: 'main.go', content: 'package main\nfunc main() {}', language: 'go' },
    { file: 'src/main.rs', content: 'fn main() {}', language: 'rust', extra: ['Cargo.toml', '[package]\nname="demo"\nversion="0.1.0"'] },
    { file: 'Program.cs', content: 'Console.WriteLine("Hello");', language: 'csharp' },
  ];
  for (const item of cases) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-language-'));
    const absolute = path.join(root, item.file);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, item.content);
    if (item.extra) await fs.writeFile(path.join(root, item.extra[0]), item.extra[1]);
    const project = await makeProject(root, 'folder');
    assert.equal(project.language, item.language);
    assert.equal(project.entry, item.file);
    clearProject();
    await fs.rm(root, { recursive: true, force: true });
  }
  clearProject();
});

test('multi-file editor saves, reads, creates, and deletes only safe project paths', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'main.py'), 'print("old")');
  await makeProject(root, 'folder');
  let project = await saveProjectFile({ path: 'main.py', content: 'print("new")' });
  assert.equal(project.files.length, 1);
  assert.deepEqual(await readProjectFile('main.py'), { path: 'main.py', content: 'print("new")', language: 'python' });
  project = await saveProjectFile({ path: 'src/helper.py', content: 'VALUE = 42' });
  assert.ok(project.files.includes('src/helper.py'));
  assert.equal((await readProjectFile('src/helper.py')).content, 'VALUE = 42');
  await assert.rejects(saveProjectFile({ path: '../escape.py', content: 'bad' }), (error) => error.code === 'INVALID_PATH');
  await assert.rejects(readProjectFile('missing.py'), (error) => error.code === 'FILE_NOT_LISTED');
  project = await deleteProjectFile('src/helper.py');
  assert.ok(!project.files.includes('src/helper.py'));
  await assert.rejects(deleteProjectFile('main.py'), (error) => error.code === 'ENTRY_DELETE');
});

test('reviewed AI changes can update multiple files but cannot escape the project', async (t) => {
  const root = await fixture(t);
  await fs.writeFile(path.join(root, 'main.py'), 'print("old")');
  await makeProject(root, 'folder');
  const project = await applyProjectChanges([
    { path: 'main.py', content: 'from helper import VALUE\nprint(VALUE)' },
    { path: 'helper.py', content: 'VALUE = 42' },
  ]);
  assert.deepEqual(project.files.sort(), ['helper.py', 'main.py']);
  assert.equal((await readProjectFile('helper.py')).content, 'VALUE = 42');
  await assert.rejects(applyProjectChanges([{ path: '/tmp/escape', content: 'bad' }]), (error) => error.code === 'INVALID_PATH');
});

test('single-file projects allow editing but not sibling file creation', async (t) => {
  const root = await fixture(t);
  const selected = path.join(root, 'main.go');
  await fs.writeFile(selected, 'package main\nfunc main() {}');
  await makeProject(root, 'file', selected, ['main.go']);
  await saveProjectFile({ path: 'main.go', content: 'package main\nfunc main() { println("ok") }' });
  await assert.rejects(saveProjectFile({ path: 'other.go', content: 'package main' }), (error) => error.code === 'FILE_NOT_LISTED');
});
