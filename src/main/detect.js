// Ported from CrossPlatformAppConverter (https://github.com/lcz-ok/CrossPlatformAppConverter),
// created by Liu Chenzhi. Adapted for PolyForge Studio to read from disk with Node.
// Informational only: it never changes which languages PolyForge can build.

import fs from 'node:fs/promises';
import path from 'node:path';
import { detectMagic, looksTextual } from './magic.js';

const MAX_ANALYZED_FILES = 4000;
const HEAD_BYTES = 4096;
const TEXT_SAMPLE_BYTES = 24_000;
const MAX_TEXT_FILE_BYTES = 400_000;
const CONCURRENCY = 8;
const MAX_LANGUAGES = 8;
const MAX_FRAMEWORKS = 8;

const EXT_MAP = {
  cs: 'csharp', xaml: 'xaml', vb: 'vb', fs: 'csharp',
  cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', h: 'cpp', inl: 'cpp',
  c: 'c', m: 'objc', mm: 'objc',
  rs: 'rust', go: 'go',
  py: 'python', pyw: 'python', pyc: 'python',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala', groovy: 'gradle', gradle: 'gradle',
  dart: 'dart', swift: 'swift',
  html: 'html', htm: 'html', vue: 'html', svelte: 'html',
  css: 'css', scss: 'css', sass: 'css', less: 'css',
  json: 'json', jsonc: 'json', xml: 'xml', xsd: 'xml', csproj: 'xml', vbproj: 'xml',
  sln: 'csharp', props: 'xml', targets: 'xml', plist: 'xml', manifest: 'xml',
  yml: 'json', yaml: 'json', toml: 'json', ini: 'json', cfg: 'json', conf: 'json',
  sh: 'shell', bash: 'shell', zsh: 'shell', ps1: 'powershell', bat: 'powershell', cmd: 'powershell',
  sql: 'sql', asm: 'asm', s: 'asm', lua: 'lua', php: 'php', rb: 'ruby', pl: 'perl', pm: 'perl',
  jar: 'java', class: 'java', dex: 'kotlin',
  exe: 'csharp', dll: 'csharp',
  msi: 'msi', msix: 'msi', appx: 'msi', msp: 'msi',
  deb: 'linux', rpm: 'linux', appimage: 'linux', elf: 'linux', out: 'linux', run: 'linux',
};

const NAME_RULES = [
  { re: /^pubspec\.ya?ml$/i, lang: 'dart', fw: 'Flutter', w: 12 },
  { re: /^androidmanifest\.xml$/i, lang: 'xml', fw: 'Android', w: 12 },
  { re: /^build\.gradle(\.kts)?$/i, lang: 'gradle', fw: 'Android Gradle', w: 10 },
  { re: /^settings\.gradle(\.kts)?$/i, lang: 'gradle', fw: 'Android Gradle', w: 8 },
  { re: /\.csproj$/i, lang: 'csharp', fw: '.NET', w: 12 },
  { re: /\.vbproj$/i, lang: 'vb', fw: '.NET / VB', w: 12 },
  { re: /\.sln$/i, lang: 'csharp', fw: '.NET', w: 10 },
  { re: /^app\.xaml$/i, lang: 'xaml', fw: 'WPF', w: 8 },
  { re: /^package\.json$/i, lang: 'json', fw: 'Node / Electron', w: 9 },
  { re: /^cargo\.toml$/i, lang: 'rust', fw: 'Rust / Tauri', w: 11 },
  { re: /^go\.mod$/i, lang: 'go', fw: 'Go Module', w: 11 },
  { re: /^requirements\.txt$/i, lang: 'python', fw: 'Python', w: 8 },
  { re: /^info\.plist$/i, lang: 'xml', fw: 'iOS / macOS', w: 11 },
  { re: /^tauri\.conf\.json$/i, lang: 'json', fw: 'Tauri', w: 12 },
  { re: /^assembly-csharp\.dll$/i, lang: 'csharp', fw: 'Unity', w: 12 },
  { re: /\.designer\.cs$/i, lang: 'csharp', fw: 'WinForms', w: 10 },
  { re: /^mainwindow\.xaml$/i, lang: 'xaml', fw: 'WPF', w: 8 },
  { re: /^mainactivity\.(kt|java)$/i, lang: 'kotlin', fw: 'Android', w: 8 },
  { re: /^app\.dart$/i, lang: 'dart', fw: 'Flutter', w: 10 },
];

const SIGNATURES = [
  { re: /\busing System(\.|\s*;)/, lang: 'csharp', w: 6 },
  { re: /<Window[\s>]|<UserControl[\s>]|<Page[\s>]/, lang: 'xaml', w: 8, fw: 'WPF / WinUI' },
  { re: /<Project Sdk="Microsoft\.NET/i, lang: 'xml', w: 8, fw: '.NET SDK' },
  { re: /xmlns:android="http:\/\/schemas\.android\.com/i, lang: 'xml', w: 8, fw: 'Android' },
  { re: /^import androidx\./m, lang: 'kotlin', w: 7, fw: 'AndroidX' },
  { re: /^import android\./m, lang: 'java', w: 6, fw: 'Android' },
  { re: /from ['"]react['"]|require\(['"]react['"]\)/, lang: 'javascript', w: 7, fw: 'React' },
  { re: /from PyQt5|from PySide|import tkinter/, lang: 'python', w: 7, fw: 'Python Desktop' },
  { re: /^#include\s*[<"]/m, lang: 'cpp', w: 5 },
  { re: /^use\s+(std|serde|tauri)::/m, lang: 'rust', w: 6, fw: 'Rust' },
  { re: /^package main$/m, lang: 'go', w: 6, fw: 'Go' },
  { re: /^import (SwiftUI|UIKit)/m, lang: 'swift', w: 8, fw: 'SwiftUI / UIKit' },
  { re: /^import ['"]package:flutter\//m, lang: 'dart', w: 9, fw: 'Flutter' },
  { re: /"main"\s*:\s*"[^"]*electron|require\(['"]electron['"]\)/, lang: 'javascript', w: 8, fw: 'Electron' },
  { re: /^\s*procedure\s+TForm|object\s+\w+\s*:\s*TForm/mi, lang: 'vb', w: 6, fw: 'Delphi / VB' },
  { re: /fun\s+\w+\s*\(|@Composable/, lang: 'kotlin', w: 5, fw: 'Jetpack Compose' },
  { re: /public\s+class\s+\w+\s+extends\s+(Activity|AppCompatActivity)/, lang: 'java', w: 7, fw: 'Android' },
  { re: /namespace\s+[A-Z]\w+(\.\w+)*\s*\{/, lang: 'csharp', w: 4 },
  { re: /\[HttpGet\]|\[ApiController\]|using Microsoft\.AspNetCore/, lang: 'csharp', w: 5, fw: 'ASP.NET Core' },
];

const BINARY_EXTENSIONS = new Set([
  'exe', 'dll', 'sys', 'apk', 'ipa', 'aab', 'xapk', 'so', 'dylib', 'class', 'dex', 'jar', 'pyc', 'wasm',
  'o', 'a', 'lib', 'appx', 'msix', 'bin', 'dat', 'db', 'pak', 'msi', 'msp', 'deb', 'rpm', 'appimage',
  'snap', 'run', 'elf', 'out', 'dmg', 'pkg', 'flatpak',
]);
const TEXT_EXTENSIONS = new Set([
  'cs', 'xaml', 'vb', 'cpp', 'cc', 'cxx', 'hpp', 'h', 'c', 'm', 'mm', 'rs', 'go', 'py', 'pyw', 'js', 'mjs',
  'cjs', 'jsx', 'ts', 'tsx', 'java', 'kt', 'kts', 'scala', 'groovy', 'gradle', 'dart', 'swift', 'html', 'htm',
  'vue', 'svelte', 'css', 'scss', 'sass', 'less', 'json', 'jsonc', 'xml', 'xsd', 'csproj', 'vbproj', 'sln',
  'props', 'targets', 'plist', 'manifest', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'sh', 'bash', 'zsh',
  'ps1', 'bat', 'cmd', 'sql', 'asm', 's', 'lua', 'php', 'rb', 'pl', 'pm', 'md', 'txt', 'gitignore',
  'editorconfig',
]);

const PLATFORM_OF = {
  csharp: 'windows', xaml: 'windows', vb: 'windows', msi: 'windows', powershell: 'windows', cpp: 'windows',
  c: 'other', rust: 'cross', go: 'other', python: 'windows', javascript: 'cross', typescript: 'cross',
  java: 'android', kotlin: 'android', gradle: 'android', scala: 'android', dart: 'cross', swift: 'ios',
  objc: 'ios', html: 'web', css: 'web', json: 'other', xml: 'other', shell: 'other', sql: 'other',
  asm: 'other', lua: 'other', php: 'web', ruby: 'web', perl: 'other', linux: 'linux', unknown: 'other',
};
const PLATFORM_KEYS = ['windows', 'android', 'linux', 'cross', 'ios', 'web', 'other'];

function addVote(result, lang, weight, framework) {
  if (!lang) return;
  result.votes[lang] = (result.votes[lang] || 0) + weight;
  if (framework && !result.frameworks.includes(framework)) result.frameworks.push(framework);
}

async function readHead(handle, size, length) {
  const buffer = Buffer.alloc(Math.min(size, length));
  if (!buffer.length) return buffer;
  await handle.read(buffer, 0, buffer.length, 0);
  return buffer;
}

async function analyzeFile(root, relativePath) {
  const name = relativePath.split('/').pop();
  const extension = (name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  const result = {
    path: relativePath, size: 0, lang: 'unknown', frameworks: [], binary: false, magic: null,
    votes: {}, lines: 0, weight: 0.5,
  };
  let head = Buffer.alloc(0);
  let deep = Buffer.alloc(0);
  let text = '';
  try {
    const handle = await fs.open(path.join(root, ...relativePath.split('/')), 'r');
    try {
      result.size = (await handle.stat()).size;
      head = await readHead(handle, result.size, HEAD_BYTES);
      const magic = detectMagic(head);
      if (magic) {
        result.magic = magic.fmt;
        result.binary = true;
      }
      if (BINARY_EXTENSIONS.has(extension)) result.binary = true;
      if (magic && ['PE', 'ZIP', 'MSI'].includes(magic.fmt) && !TEXT_EXTENSIONS.has(extension)) {
        deep = await readHead(handle, result.size, magic.fmt === 'PE' ? 1024 * 1024 : 512 * 1024);
      }
      const textual = !result.binary
        && (TEXT_EXTENSIONS.has(extension) || (result.size > 0 && result.size < MAX_TEXT_FILE_BYTES && looksTextual(head)));
      if (textual && result.size > 0) {
        text = (await readHead(handle, result.size, TEXT_SAMPLE_BYTES)).toString('utf8');
      }
    } finally {
      await handle.close();
    }
  } catch { /* Unreadable files stay unknown. */ }

  for (const rule of NAME_RULES) {
    if (rule.re.test(name)) addVote(result, rule.lang, rule.w, rule.fw);
  }
  if (EXT_MAP[extension]) addVote(result, EXT_MAP[extension], 4, null);

  if (result.magic && !TEXT_EXTENSIONS.has(extension)) {
    const latin = deep.toString('latin1');
    if (result.magic === 'PE') {
      if (latin.includes('BSJB') || latin.includes('mscoree.dll') || latin.includes('_CorExeMain')) {
        addVote(result, 'csharp', 14, '.NET');
      } else {
        addVote(result, 'cpp', 10, 'Native PE');
      }
    } else if (result.magic === 'ZIP') {
      if (latin.includes('classes.dex') || /\.apk$/i.test(name)) addVote(result, 'kotlin', 14, 'Android APK');
      else if (latin.includes('META-INF/MANIFEST.MF')) addVote(result, 'java', 12, 'Java JAR');
      else addVote(result, 'json', 5, 'ZIP');
    } else if (result.magic === 'DEX') addVote(result, 'kotlin', 13, 'Dalvik');
    else if (result.magic === 'CLASS') addVote(result, 'java', 13, 'JVM Bytecode');
    else if (result.magic === 'WASM') addVote(result, 'rust', 10, 'WebAssembly');
    else if (result.magic === 'ELF') {
      if (/\.so$/i.test(name) || name.toLowerCase().includes('android')) addVote(result, 'cpp', 12, 'Android NDK');
      else addVote(result, 'linux', 13, 'Linux ELF');
    } else if (result.magic === 'APPIMAGE') addVote(result, 'linux', 15, 'AppImage');
    else if (result.magic === 'MSI') addVote(result, 'msi', 15, 'Windows Installer');
    else if (result.magic === 'DEB') addVote(result, 'linux', 14, 'Debian');
    else if (result.magic === 'RPM') addVote(result, 'linux', 14, 'RPM');
    else if (result.magic === 'SQUASHFS') addVote(result, 'linux', 13, 'Snap / SquashFS');
    else addVote(result, 'unknown', 6, null);
  }

  if (text) {
    for (const signature of SIGNATURES) {
      if (signature.re.test(text)) addVote(result, signature.lang, signature.w, signature.fw || null);
    }
    result.lines = text.split('\n').length;
  }

  let best = 'unknown';
  let bestWeight = 0;
  for (const [lang, weight] of Object.entries(result.votes)) {
    if (weight > bestWeight) {
      best = lang;
      bestWeight = weight;
    }
  }
  result.lang = best;
  const density = 1 + Math.min(1.6, Math.log10(result.size + 10) / 4);
  const dataDiscount = best === 'json' || best === 'xml' || best === 'unknown' ? 0.35 : 1;
  result.weight = Math.max(0.5, bestWeight * density * dataDiscount);
  return result;
}

function round(value) {
  return Math.round(value * 10) / 10;
}

function aggregate(results) {
  const totals = new Map();
  const frameworks = new Map();
  let bytes = 0;
  let binary = 0;
  let lines = 0;
  for (const result of results) {
    bytes += result.size;
    if (result.binary) binary += 1;
    lines += result.lines;
    totals.set(result.lang, (totals.get(result.lang) || 0) + result.weight);
    for (const framework of result.frameworks) frameworks.set(framework, (frameworks.get(framework) || 0) + result.weight);
  }
  const sum = [...totals.values()].reduce((total, value) => total + value, 0) || 1;
  const languages = [...totals.entries()]
    .map(([key, weight]) => ({ key, percent: (weight / sum) * 100 }))
    .sort((a, b) => b.percent - a.percent);

  const platformWeights = Object.fromEntries(PLATFORM_KEYS.map((key) => [key, 0]));
  for (const language of languages) platformWeights[PLATFORM_OF[language.key] || 'other'] += language.percent;
  for (const [framework, weight] of frameworks) {
    const share = (weight / sum) * 100 * 0.7;
    if (/Android|Gradle|AndroidX/.test(framework)) platformWeights.android += share;
    if (/WPF|WinForms|WinUI|\.NET|Unity/.test(framework)) platformWeights.windows += share;
    if (/Flutter|Electron|Tauri|React Native/.test(framework)) platformWeights.cross += share;
    if (/iOS|macOS|Xcode|SwiftUI/.test(framework)) platformWeights.ios += share;
  }
  const platformTotal = Object.values(platformWeights).reduce((total, value) => total + value, 0) || 1;
  const platforms = PLATFORM_KEYS
    .map((key) => ({ key, percent: (platformWeights[key] / platformTotal) * 100 }))
    .sort((a, b) => b.percent - a.percent);

  const top = platforms[0];
  const second = platforms[1];
  let verdict = { key: 'unknown', percent: 0 };
  if (top && top.percent > 0.5) {
    if (second && second.percent > 0 && top.percent / second.percent < 1.18 && top.percent < 70) {
      verdict = { key: 'mixed', percent: round(top.percent) };
    } else {
      verdict = { key: top.key, percent: round(top.percent) };
    }
  }
  return {
    languages: languages.filter((language) => language.percent >= 1).slice(0, MAX_LANGUAGES)
      .map((language) => ({ key: language.key, percent: round(language.percent) })),
    frameworks: [...frameworks.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_FRAMEWORKS).map(([name]) => name),
    platforms: platforms.filter((platform) => platform.percent >= 1).map((platform) => ({ key: platform.key, percent: round(platform.percent) })),
    verdict,
    totals: { files: results.length, bytes, binary, text: results.length - binary, lines },
    truncated: results.length > MAX_ANALYZED_FILES,
  };
}

/** Classifies the files of a project by name, extension, magic bytes, and content signatures. */
export async function analyzeProjectSources(root, files) {
  const selected = files.slice(0, MAX_ANALYZED_FILES);
  const results = new Array(selected.length);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= selected.length) return;
      results[index] = await analyzeFile(root, selected[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, selected.length) }, worker));
  return aggregate(results);
}
