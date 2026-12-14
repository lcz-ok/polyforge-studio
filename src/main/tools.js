import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capture } from './process.js';
import { targetSupport } from './util.js';
import { getAndroidSigningStatus } from './signing.js';

export function pythonCommand(platform = process.platform) {
  return platform === 'win32' ? 'python' : 'python3';
}

async function versionOf(command, args = ['--version']) {
  try {
    const output = await capture(command, args);
    return { ok: true, version: output.split(/\r?\n/)[0].slice(0, 180) };
  } catch (error) {
    return { ok: false, version: '', error: error.message };
  }
}

async function directoryExists(directory) {
  if (!directory) return false;
  try {
    return fs.statSync(directory).isDirectory();
  } catch {
    return false;
  }
}

export function androidSdkPath(env = process.env, home = os.homedir()) {
  const candidates = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    process.platform === 'win32' ? path.join(env.LOCALAPPDATA || '', 'Android', 'Sdk') : '',
    process.platform === 'darwin' ? path.join(home, 'Library', 'Android', 'sdk') : '',
    process.platform === 'linux' ? path.join(home, 'Android', 'Sdk') : '',
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0] || '';
}

export async function findApkSigner(sdk = androidSdkPath()) {
  if (!sdk) return null;
  const buildTools = path.join(sdk, 'build-tools');
  try {
    const versions = (await fs.promises.readdir(buildTools, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      const command = path.join(buildTools, version, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
      if (fs.existsSync(command)) return command;
    }
  } catch { /* The SDK check reports the missing build-tools. */ }
  return null;
}

export async function findCompiler(language = 'cpp') {
  const commands = language === 'c' ? ['gcc', 'clang'] : ['g++', 'clang++'];
  for (const command of commands) {
    const result = await versionOf(command);
    if (result.ok) return { command, ...result };
  }
  return { command: commands[0], ok: false, version: '' };
}

export async function detectToolchain(project, target) {
  if (!project) return { ready: false, items: [] };
  const items = [];
  const support = targetSupport(project.language, target);
  items.push({
    id: 'target',
    ok: support.ok,
    version: support.ok ? 'Supported' : support.code,
    required: true,
  });
  if (!support.ok && ['APK_WEB_ONLY', 'UNSUPPORTED_LANGUAGE', 'UNSUPPORTED_TARGET'].includes(support.code)) {
    return { ready: false, items };
  }

  if (project.language === 'python') {
    const python = pythonCommand();
    const runtime = await versionOf(python);
    items.push({ id: 'python', ok: runtime.ok, version: runtime.version, required: true });
    const installer = runtime.ok ? await versionOf(python, ['-m', 'PyInstaller', '--version']) : { ok: false, version: '' };
    items.push({ id: 'pyinstaller', ok: installer.ok, version: installer.version, required: true });
  }

  if (project.language === 'c' || project.language === 'cpp') {
    if (project.hasCMake && project.sourceKind === 'folder') {
      const cmake = await versionOf('cmake');
      items.push({ id: 'cmake', ok: cmake.ok, version: cmake.version, required: true });
    } else {
      const compiler = await findCompiler(project.language);
      items.push({ id: 'compiler', ok: compiler.ok, version: compiler.version, required: true });
    }
  }

  if (project.language === 'go') {
    const go = await versionOf('go');
    items.push({ id: 'go', ok: go.ok, version: go.version, required: true });
  }

  if (project.language === 'rust') {
    const command = project.sourceKind === 'folder' && project.files.includes('Cargo.toml') ? 'cargo' : 'rustc';
    const rust = await versionOf(command);
    items.push({ id: command, ok: rust.ok, version: rust.version, required: true });
  }

  if (project.language === 'csharp') {
    const dotnet = await versionOf('dotnet');
    items.push({ id: 'dotnet', ok: dotnet.ok, version: dotnet.version, required: true });
  }

  if (project.language === 'web') {
    const [node, npm] = await Promise.all([versionOf('node'), versionOf('npm')]);
    items.push({ id: 'node', ok: node.ok, version: node.version, required: true });
    items.push({ id: 'npm', ok: npm.ok, version: npm.version, required: true });
  }

  if (target === 'apk') {
    const [java, keytool, sdk, signer, signing] = await Promise.all([
      versionOf('java', ['-version']),
      versionOf('keytool', ['-help']),
      androidSdkPath(),
      findApkSigner(),
      getAndroidSigningStatus(),
    ]);
    items.push({ id: 'java', ok: java.ok, version: java.version, required: true });
    items.push({ id: 'keytool', ok: keytool.ok, version: keytool.ok ? 'RSA key generation' : '', required: true });
    items.push({ id: 'androidSdk', ok: await directoryExists(sdk), version: sdk, required: true });
    items.push({ id: 'apksigner', ok: Boolean(signer), version: signer || '', required: true });
    items.push({
      id: 'androidSigning',
      ok: signing.automatic,
      version: signing.ready ? 'ready' : signing.automatic ? 'automatic' : 'incomplete',
      required: true,
    });
  }

  return { ready: items.every((item) => item.ok), items };
}
