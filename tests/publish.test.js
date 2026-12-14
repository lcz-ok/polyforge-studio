import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeProject, clearProject } from '../src/main/project.js';
import { publishToGitHub } from '../src/main/publish.js';
import { capture } from '../src/main/process.js';

test('single-file publishing stages only the selected source', { skip: process.platform === 'win32' }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-publish-'));
  const bin = path.join(root, 'bin');
  await fs.mkdir(bin);
  const fakeGh = path.join(bin, 'gh');
  await fs.writeFile(fakeGh, `#!/bin/sh
case "$1 $2" in
  "--version ") echo "gh version 2.0.0" ;;
  "auth status") echo "Logged in" ;;
  "api user") echo "test-user" ;;
  "repo create") echo "https://github.com/test-user/isolated.git" ;;
  "repo view") echo "https://github.com/test-user/isolated" ;;
  *) exit 1 ;;
esac
`);
  await fs.chmod(fakeGh, 0o755);
  const originalPath = process.env.PATH;
  process.env.PATH = `${bin}:${originalPath}`;
  t.after(async () => {
    process.env.PATH = originalPath;
    clearProject();
    await fs.rm(root, { recursive: true, force: true });
  });

  const source = path.join(root, 'hello.py');
  await fs.writeFile(source, 'print("only this file")\n');
  await fs.writeFile(path.join(root, 'do-not-publish.txt'), 'private sibling');
  await makeProject(root, 'file', source, ['hello.py']);
  const result = await publishToGitHub({ repositoryName: 'isolated', visibility: 'private' });
  assert.equal(result.repositoryUrl, 'https://github.com/test-user/isolated');

  const publishRoot = path.join(root, '.forge', 'publish');
  const committed = await capture('git', ['ls-tree', '--name-only', 'HEAD'], { cwd: publishRoot });
  assert.deepEqual(committed.split(/\r?\n/).sort(), ['.gitignore', 'hello.py']);
  const content = await fs.readFile(path.join(publishRoot, 'hello.py'), 'utf8');
  assert.match(content, /only this file/);
  await assert.rejects(fs.access(path.join(root, '.git')));
});
