import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startBuild } from '../src/main/build.js';
import { clearProject, makeProject } from '../src/main/project.js';
import { androidSdkPath, pythonCommand } from '../src/main/tools.js';

test('unsupported targets fail before creating a fake build job', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-build-'));
  t.after(async () => {
    clearProject();
    await fs.rm(root, { recursive: true, force: true });
  });
  await fs.writeFile(path.join(root, 'main.py'), 'print("hello")');
  await makeProject(root, 'folder');
  await assert.rejects(startBuild({ target: 'apk', appName: 'Test' }), (error) => error.code === 'APK_WEB_ONLY');
  if (process.platform !== 'win32') {
    await assert.rejects(startBuild({ target: 'exe', appName: 'Test' }), (error) => error.code === 'EXE_WINDOWS_ONLY');
  }
});

test('toolchain checks handle an empty workspace', async () => {
  const { detectToolchain } = await import('../src/main/tools.js');
  assert.deepEqual(await detectToolchain(null, 'exe'), { ready: false, items: [] });
});

test('platform commands and SDK paths are resolved from configuration', () => {
  assert.equal(pythonCommand('win32'), 'python');
  assert.equal(pythonCommand('linux'), 'python3');
  const custom = path.join(os.tmpdir(), 'custom-android-sdk');
  assert.equal(androidSdkPath({ ANDROID_HOME: custom }), custom);
});
