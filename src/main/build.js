import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { runProcess } from './process.js';
import { detectToolchain, findCompiler, findApkSigner, pythonCommand, androidSdkPath } from './tools.js';
import { ensureAndroidSigningIdentity } from './signing.js';
import { getProject } from './project.js';
import {
  UserError,
  androidAppId,
  appSlug,
  assertInside,
  sanitizeLog,
  targetSupport,
  toPosix,
} from './util.js';

export const buildEvents = new EventEmitter();
const jobs = new Map();
const controllers = new Map();
const BUILD_IGNORED = new Set(['.git', '.forge', 'node_modules', '.gradle', '.idea', 'target', 'bin', 'obj']);

function updateJob(job, patch) {
  Object.assign(job, patch);
  buildEvents.emit('update', publicJob(job));
}

function publicJob(job) {
  return {
    id: job.id,
    status: job.status,
    target: job.target,
    language: job.language,
    logs: job.logs,
    artifact: job.artifact || null,
    error: job.error || null,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || null,
  };
}

function logger(job) {
  return (text, type = 'info') => {
    for (const line of sanitizeLog(String(text)).split(/\r?\n/)) {
      if (!line) continue;
      job.logs.push({ text: line.slice(0, 4000), type, at: Date.now() });
    }
    job.logs = job.logs.slice(-1500);
    buildEvents.emit('log', { id: job.id, logs: job.logs });
  };
}

async function execute(job, command, args, options = {}) {
  const log = logger(job);
  log(`$ ${[command, ...args].join(' ')}`, 'command');
  try {
    return await runProcess(command, args, {
      ...options,
      signal: controllers.get(job.id)?.signal,
      onOutput: (text) => log(text, 'output'),
      env: {
        ...options.env,
        CI: '1',
        NPM_CONFIG_AUDIT: 'false',
        NPM_CONFIG_FUND: 'false',
        GIT_TERMINAL_PROMPT: '0',
      },
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    log(error.message, 'error');
    throw error;
  }
}

async function ensureEmpty(directory) {
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
}

async function copyProjectSources(project, destination) {
  await fs.mkdir(destination, { recursive: true });
  if (project.sourceKind === 'folder') {
    async function copyDirectory(source, output) {
      const entries = await fs.readdir(source, { withFileTypes: true });
      for (const entry of entries) {
        if (BUILD_IGNORED.has(entry.name)) continue;
        const sourcePath = path.join(source, entry.name);
        const outputPath = path.join(output, entry.name);
        if (entry.isDirectory()) {
          await fs.mkdir(outputPath, { recursive: true });
          await copyDirectory(sourcePath, outputPath);
        } else if (entry.isFile()) {
          await fs.copyFile(sourcePath, outputPath);
        }
      }
    }
    await copyDirectory(project.root, destination);
  } else {
    const source = assertInside(project.root, project.entry);
    await fs.copyFile(source, path.join(destination, path.basename(source)));
  }
}

async function buildPython(job, project, directories) {
  const log = logger(job);
  const name = appSlug(job.appName);
  const entry = assertInside(project.root, project.entry);
  log('Packaging with PyInstaller. Project imports and native dependencies are resolved by the local Python environment.');
  await execute(job, pythonCommand(), [
    '-m', 'PyInstaller', '--noconfirm', '--clean', '--onefile',
    '--name', name,
    '--distpath', directories.artifacts,
    '--workpath', path.join(directories.work, 'pyinstaller'),
    '--specpath', path.join(directories.work, 'spec'),
    entry,
  ], { cwd: project.root });
  const executable = path.join(directories.artifacts, `${name}.exe`);
  await fs.access(executable);
  return executable;
}

async function buildCpp(job, project, directories) {
  const log = logger(job);
  const name = appSlug(job.appName);
  if (project.hasCMake && project.sourceKind === 'folder') {
    const buildDirectory = path.join(directories.work, 'cmake');
    log('CMake project detected. The selected startup file identifies the source language; CMake target selection remains in CMakeLists.txt.');
    await execute(job, 'cmake', ['-S', project.root, '-B', buildDirectory, '-DCMAKE_BUILD_TYPE=Release']);
    await execute(job, 'cmake', ['--build', buildDirectory, '--config', 'Release']);
    const executable = await findFile(buildDirectory, (file) => file.toLowerCase().endsWith('.exe'));
    if (!executable) throw new UserError('NO_ARTIFACT', 'CMake finished but no .exe artifact was found. Define an executable target in CMakeLists.txt.');
    const destination = path.join(directories.artifacts, `${name}.exe`);
    await fs.copyFile(executable, destination);
    return destination;
  }
  const compiler = await findCompiler(project.language);
  if (!compiler.ok) throw new UserError('NO_COMPILER', 'Install a supported C/C++ compiler and make it available on PATH.');
  const output = path.join(directories.artifacts, `${name}.exe`);
  await execute(job, compiler.command, [
    assertInside(project.root, project.entry), project.language === 'c' ? '-std=c11' : '-std=c++17', '-O2', '-o', output,
  ], { cwd: project.root });
  await fs.access(output);
  return output;
}

async function buildGo(job, project, directories) {
  const log = logger(job);
  const name = appSlug(job.appName);
  const output = path.join(directories.artifacts, `${name}.exe`);
  const entry = assertInside(project.root, project.entry);
  if (project.sourceKind === 'folder' && project.files.includes('go.mod')) {
    const entryDirectory = toPosix(path.dirname(project.entry));
    const packagePath = entryDirectory === '.' ? '.' : `./${entryDirectory}`;
    log(`Building the Go main package containing ${project.entry}.`);
    await execute(job, 'go', ['build', '-trimpath', '-o', output, packagePath], { cwd: project.root });
  } else {
    log('Building a standalone Go source file with the local Go compiler.');
    await execute(job, 'go', ['build', '-trimpath', '-o', output, entry], { cwd: project.root });
  }
  await fs.access(output);
  return output;
}

async function buildRust(job, project, directories) {
  const log = logger(job);
  const name = appSlug(job.appName);
  const output = path.join(directories.artifacts, `${name}.exe`);
  const entry = assertInside(project.root, project.entry);
  if (project.sourceKind === 'folder' && project.files.includes('Cargo.toml')) {
    const targetDirectory = path.join(directories.work, 'cargo-target');
    log('Building the Cargo release target. Binary selection comes from Cargo.toml.');
    await execute(job, 'cargo', ['build', '--release', '--manifest-path', path.join(project.root, 'Cargo.toml'), '--target-dir', targetDirectory], { cwd: project.root });
    const releaseDirectory = path.join(targetDirectory, 'release');
    const manifest = await fs.readFile(path.join(project.root, 'Cargo.toml'), 'utf8');
    const packageName = manifest.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    const candidates = (await fs.readdir(releaseDirectory, { withFileTypes: true }))
      .filter((item) => item.isFile() && item.name.toLowerCase().endsWith('.exe'))
      .map((item) => path.join(releaseDirectory, item.name));
    const executable = candidates.find((file) => file === path.join(releaseDirectory, `${packageName}.exe`)) || candidates[0];
    if (!executable) throw new UserError('NO_ARTIFACT', 'Cargo finished but no Windows executable was found. Ensure the startup file belongs to a binary target.');
    await fs.copyFile(executable, output);
  } else {
    log('Building a standalone Rust source file with rustc. Cargo dependencies require a Cargo.toml project.');
    await execute(job, 'rustc', [entry, '-O', '-o', output], { cwd: project.root });
  }
  await fs.access(output);
  return output;
}

async function buildCsharp(job, project, directories) {
  const log = logger(job);
  const name = appSlug(job.appName);
  let buildRoot = project.root;
  let projectFile = project.files
    .filter((file) => file.toLowerCase().endsWith('.csproj'))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))[0];
  if (project.sourceKind !== 'folder' || !projectFile) {
    buildRoot = path.join(directories.work, 'dotnet');
    await ensureEmpty(buildRoot);
    await copyProjectSources(project, buildRoot);
    projectFile = 'PolyForge.Generated.csproj';
    await fs.writeFile(path.join(buildRoot, projectFile), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n');
  }
  log('Publishing a self-contained, single-file Windows x64 .NET application.');
  await execute(job, 'dotnet', [
    'publish', assertInside(buildRoot, projectFile), '-c', 'Release', '-r', 'win-x64',
    '--self-contained', 'true', '-p:PublishSingleFile=true', `-p:AssemblyName=${name}`,
    '--output', directories.artifacts,
  ], { cwd: buildRoot });
  const output = path.join(directories.artifacts, `${name}.exe`);
  await fs.access(output);
  return output;
}

async function findFile(directory, predicate) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = await findFile(absolute, predicate);
      if (found) return found;
    } else if (entry.isFile() && predicate(absolute)) {
      return absolute;
    }
  }
  return null;
}

function electronMain(entry) {
  return `const { app, BrowserWindow } = require('electron');\nconst path = require('node:path');\napp.whenReady().then(() => {\n  const win = new BrowserWindow({ width: 1200, height: 800, autoHideMenuBar: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } });\n  win.loadFile(path.join(__dirname, ${JSON.stringify(entry)}));\n});\napp.on('window-all-closed', () => app.quit());\n`;
}

async function buildWebExe(job, project, directories) {
  const log = logger(job);
  const wrapper = path.join(directories.work, 'electron');
  await ensureEmpty(wrapper);
  const site = path.join(wrapper, 'site');
  await copyProjectSources(project, site);
  const entry = project.sourceKind === 'folder' ? project.entry : path.basename(project.entry);
  await fs.access(assertInside(site, entry));
  const name = appSlug(job.appName);
  await fs.writeFile(path.join(wrapper, 'main.cjs'), electronMain(toPosix(path.join('site', entry))));
  await fs.writeFile(path.join(wrapper, 'package.json'), JSON.stringify({
    name,
    productName: job.appName,
    version: '1.0.0',
    private: true,
    main: 'main.cjs',
    devDependencies: { electron: '^45.7.0', 'electron-builder': '^26.18.0' },
    build: {
      appId: `studio.polyforge.${name.replace(/-/g, '')}`,
      productName: job.appName,
      files: ['main.cjs', 'site/**/*'],
      win: { target: ['nsis'] },
      nsis: { oneClick: false, allowToChangeInstallationDirectory: true },
    },
  }, null, 2));
  log('Creating an isolated Electron wrapper; your project files are copied without modification.');
  await execute(job, 'npm', ['install', '--no-audit', '--no-fund'], { cwd: wrapper });
  await execute(job, 'npm', ['exec', '--', 'electron-builder', '--win', 'nsis', '--x64'], { cwd: wrapper });
  const executable = await findFile(path.join(wrapper, 'dist'), (file) => file.toLowerCase().endsWith('.exe'));
  if (!executable) throw new UserError('NO_ARTIFACT', 'Electron Builder finished but no Windows installer was found.');
  const destination = path.join(directories.artifacts, path.basename(executable));
  await fs.copyFile(executable, destination);
  return destination;
}

async function buildWebApk(job, project, directories) {
  const log = logger(job);
  const wrapper = path.join(directories.work, 'android');
  await ensureEmpty(wrapper);
  const webDirectory = path.join(wrapper, 'www');
  await copyProjectSources(project, webDirectory);
  const entry = project.sourceKind === 'folder' ? project.entry : path.basename(project.entry);
  if (toPosix(entry) !== 'index.html') {
    await fs.access(assertInside(webDirectory, entry));
    const relativeEntry = toPosix(entry).split('/').map(encodeURIComponent).join('/');
    const redirect = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${relativeEntry}"><title>${job.appName.replace(/[<>&"]/g, '')}</title></head><body><a href="${relativeEntry}">Open application</a></body></html>`;
    await fs.writeFile(path.join(webDirectory, 'index.html'), redirect);
  }
  const name = appSlug(job.appName);
  await fs.writeFile(path.join(wrapper, 'package.json'), JSON.stringify({
    name,
    version: '1.0.0',
    private: true,
    dependencies: { '@capacitor/core': '^9.2.0', '@capacitor/android': '^9.2.0' },
    devDependencies: { '@capacitor/cli': '^9.2.0' },
  }, null, 2));
  await fs.writeFile(path.join(wrapper, 'capacitor.config.json'), JSON.stringify({
    appId: androidAppId(job.appName),
    appName: job.appName,
    webDir: 'www',
    android: { allowMixedContent: false },
  }, null, 2));
  log('Creating a native Android WebView shell with Capacitor.');
  await execute(job, 'npm', ['install', '--no-audit', '--no-fund'], { cwd: wrapper });
  await execute(job, 'npm', ['exec', '--', 'cap', 'add', 'android'], { cwd: wrapper });
  await execute(job, 'npm', ['exec', '--', 'cap', 'sync', 'android'], { cwd: wrapper });
  const gradlew = path.join(wrapper, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  if (process.platform !== 'win32') await fs.chmod(gradlew, 0o755);
  const sdk = androidSdkPath();
  await fs.writeFile(path.join(wrapper, 'android', 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);
  const signing = await ensureAndroidSigningIdentity();
  log(`Using this installation's private RSA-3072 Release signing identity (${signing.protection === 'system' ? 'system secure storage' : 'private user files'}). Reuse this identity for future application updates.`);
  const buildGradle = path.join(wrapper, 'android', 'app', 'build.gradle');
  await fs.appendFile(buildGradle, `\nandroid {\n  signingConfigs {\n    polyforgeRelease {\n      storeFile file(System.getenv('POLYFORGE_KEYSTORE'))\n      storePassword System.getenv('POLYFORGE_STORE_PASSWORD')\n      keyAlias System.getenv('POLYFORGE_KEY_ALIAS')\n      keyPassword System.getenv('POLYFORGE_KEY_PASSWORD')\n    }\n  }\n  buildTypes {\n    release { signingConfig signingConfigs.polyforgeRelease }\n  }\n}\n`);
  await execute(job, gradlew, ['assembleRelease', '--no-daemon'], {
    cwd: path.join(wrapper, 'android'),
    env: {
      ANDROID_HOME: sdk,
      ANDROID_SDK_ROOT: sdk,
      POLYFORGE_KEYSTORE: signing.keystorePath,
      POLYFORGE_STORE_PASSWORD: signing.password,
      POLYFORGE_KEY_ALIAS: signing.alias,
      POLYFORGE_KEY_PASSWORD: signing.password,
    },
  });
  const apk = path.join(wrapper, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  await fs.access(apk);
  const signer = await findApkSigner(sdk);
  if (!signer) throw new UserError('NO_APKSIGNER', 'Android SDK build-tools with apksigner are required to verify the Release APK.');
  await execute(job, signer, ['verify', '--verbose', '--print-certs', apk]);
  const destination = path.join(directories.artifacts, `${name}-release.apk`);
  await fs.copyFile(apk, destination);
  log('Signed Release APK created and verified with apksigner (v1/v2/v3 schemes as supported).', 'success');
  return destination;
}

async function preflight(project, target) {
  const support = targetSupport(project.language, target);
  if (!support.ok) {
    const messages = {
      APK_WEB_ONLY: 'Android APK packaging currently supports static Web projects only.',
      EXE_WINDOWS_ONLY: 'Windows EXE files must be built on Windows. Run PolyForge on Windows with this project.',
      UNSUPPORTED_LANGUAGE: 'This source language is not supported.',
      UNSUPPORTED_TARGET: 'Choose Windows EXE or Android APK.',
    };
    throw new UserError(support.code, messages[support.code] || 'This build target is unavailable.');
  }
  const toolchain = await detectToolchain(project, target);
  if (!toolchain.ready) {
    const missing = toolchain.items.filter((item) => !item.ok).map((item) => item.id).join(', ');
    throw new UserError('MISSING_TOOLS', `Missing required build tools: ${missing}. Review the toolchain panel.`);
  }
}

export async function startBuild(payload) {
  const project = getProject();
  if (!project) throw new UserError('NO_PROJECT', 'Import a project first.');
  const target = payload?.target;
  const appName = String(payload?.appName || project.name).trim().slice(0, 80);
  if (!appName) throw new UserError('INVALID_APP_NAME', 'Application name cannot be empty.');
  await preflight(project, target);

  const id = crypto.randomUUID();
  const job = {
    id,
    status: 'running',
    target,
    language: project.language,
    appName,
    logs: [],
    startedAt: Date.now(),
  };
  jobs.set(id, job);
  controllers.set(id, new AbortController());
  const snapshot = { ...project };
  const root = path.join(project.root, '.forge');
  const directories = {
    work: path.join(root, 'work', id),
    artifacts: path.join(root, 'artifacts', id),
  };
  await fs.mkdir(directories.work, { recursive: true });
  await fs.mkdir(directories.artifacts, { recursive: true });
  updateJob(job, {});
  logger(job)(`Build ${id} started for ${snapshot.entry} → ${target.toUpperCase()}.`);

  void (async () => {
    try {
      let artifact;
      if (snapshot.language === 'python') artifact = await buildPython(job, snapshot, directories);
      else if (snapshot.language === 'c' || snapshot.language === 'cpp') artifact = await buildCpp(job, snapshot, directories);
      else if (snapshot.language === 'go') artifact = await buildGo(job, snapshot, directories);
      else if (snapshot.language === 'rust') artifact = await buildRust(job, snapshot, directories);
      else if (snapshot.language === 'csharp') artifact = await buildCsharp(job, snapshot, directories);
      else if (target === 'exe') artifact = await buildWebExe(job, snapshot, directories);
      else artifact = await buildWebApk(job, snapshot, directories);
      const stat = await fs.stat(artifact);
      updateJob(job, {
        status: 'success',
        artifact: { path: artifact, name: path.basename(artifact), size: stat.size },
        finishedAt: Date.now(),
      });
      logger(job)(`Build completed: ${artifact}`, 'success');
    } catch (error) {
      const cancelled = error.name === 'AbortError';
      updateJob(job, {
        status: cancelled ? 'cancelled' : 'error',
        error: cancelled ? 'Build cancelled.' : sanitizeLog(error.message),
        finishedAt: Date.now(),
      });
      logger(job)(cancelled ? 'Build cancelled.' : error.message, cancelled ? 'info' : 'error');
    } finally {
      controllers.delete(id);
      buildEvents.emit('update', publicJob(job));
    }
  })();

  return publicJob(job);
}

export function cancelBuild(id) {
  const controller = controllers.get(id);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function getBuild(id) {
  const job = jobs.get(id);
  if (!job) return null;
  return publicJob(job);
}

export function latestSuccessfulBuild() {
  return [...jobs.values()].reverse().find((job) => job.status === 'success' && job.artifact) || null;
}
