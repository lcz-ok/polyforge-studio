import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { analyzeProjectSources } from '../src/main/detect.js';

async function project(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-detect-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(root, ...name.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return { root, files: Object.keys(files) };
}

test('an Android project is classified by manifests, imports, and native libraries', async (t) => {
  const { root, files } = await project(t, {
    'app/build.gradle': 'plugins { id("com.android.application") }\nandroid { namespace = "com.example" }\n',
    'app/src/main/AndroidManifest.xml': '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application /></manifest>\n',
    'app/src/main/java/com/example/MainActivity.kt': 'import androidx.compose.runtime.Composable\n\nclass MainActivity {\n  fun onCreate() {}\n}\n',
    'app/src/main/res/values/strings.xml': '<resources><string name="app">Demo</string></resources>\n',
    'gradlew': '#!/bin/sh\nexec gradle "$@"\n',
    'README.md': '# Demo\n',
    'app/src/main/cpp/libdemo.so': Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  });
  const result = await analyzeProjectSources(root, files);
  const languages = Object.fromEntries(result.languages.map((item) => [item.key, item.percent]));
  assert.ok(languages.kotlin > 0);
  assert.ok(languages.xml > 0);
  assert.ok(languages.gradle > 0);
  assert.ok(result.frameworks.includes('Android'));
  assert.ok(result.frameworks.includes('Android Gradle'));
  assert.equal(result.verdict.key, 'android');
  assert.equal(result.totals.files, 7);
  assert.equal(result.totals.binary, 1);
  assert.equal(result.truncated, false);
});

test('a WPF project is classified as Windows from project files and XAML', async (t) => {
  const { root, files } = await project(t, {
    'App.csproj': '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>WinExe</OutputType></PropertyGroup></Project>\n',
    'Program.cs': 'using System;\n\nnamespace Demo { public static class Program { public static void Main() {} } }\n',
    'MainWindow.xaml': '<Window x:Class="Demo.MainWindow" xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"></Window>\n',
    'MainWindow.xaml.cs': 'namespace Demo { public partial class MainWindow { } }\n',
  });
  const result = await analyzeProjectSources(root, files);
  const keys = result.languages.map((item) => item.key);
  assert.ok(keys.includes('csharp'));
  assert.ok(keys.includes('xaml'));
  assert.ok(result.frameworks.includes('.NET'));
  assert.ok(result.frameworks.includes('WPF'));
  assert.equal(result.verdict.key, 'windows');
});

test('missing files and empty projects do not break detection', async (t) => {
  const { root } = await project(t, { 'main.py': 'print("hi")\n' });
  const missing = await analyzeProjectSources(root, ['main.py', 'deleted.py']);
  assert.equal(missing.totals.files, 2);
  assert.equal(missing.languages[0].key, 'python');
  const empty = await analyzeProjectSources(root, []);
  assert.deepEqual(empty.languages, []);
  assert.equal(empty.verdict.key, 'unknown');
  assert.equal(empty.totals.files, 0);
});
