import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  androidAppId,
  appSlug,
  assertInside,
  languageForFile,
  normalizeProjectPath,
  sanitizeLog,
  suggestEntry,
  targetSupport,
  validateRepositoryName,
} from '../src/main/util.js';

test('language detection and startup suggestions prefer conventional entries', () => {
  assert.equal(languageForFile('main.py'), 'python');
  assert.equal(languageForFile('program.c'), 'c');
  assert.equal(languageForFile('main.CPP'), 'cpp');
  assert.equal(languageForFile('index.html'), 'web');
  assert.equal(languageForFile('main.go'), 'go');
  assert.equal(languageForFile('src/main.rs'), 'rust');
  assert.equal(languageForFile('Program.cs'), 'csharp');
  assert.equal(languageForFile('Script.java'), 'java');
  assert.equal(suggestEntry(['src/app.py', 'main.py', 'README.txt'], 'python'), 'main.py');
  assert.equal(suggestEntry(['other.rs', 'src/main.rs'], 'rust'), 'src/main.rs');
  assert.equal(suggestEntry(['Other.cs', 'Program.cs'], 'csharp'), 'Program.cs');
  assert.equal(suggestEntry(['page.htm', 'index.html'], 'web'), 'index.html');
});

test('project entry paths cannot escape the source root', () => {
  const root = path.resolve('/tmp/polyforge-project');
  assert.equal(assertInside(root, 'src/main.py'), path.join(root, 'src/main.py'));
  assert.throws(() => assertInside(root, '../secret.py'), /inside the imported project/);
  assert.throws(() => assertInside(root, ''), /startup file/);
});

test('application identifiers are valid and deterministic', () => {
  assert.equal(appSlug('  你好 My App!  '), 'my-app');
  assert.equal(appSlug('你好'), 'my-app');
  assert.equal(androidAppId('My Cool App'), 'app.polyforge.mycoolapp');
  assert.match(androidAppId('123 App'), /^app\.polyforge\.[a-z]/);
});

test('support matrix rejects impossible conversions honestly', () => {
  assert.deepEqual(targetSupport('web', 'apk', 'linux'), { ok: true });
  assert.equal(targetSupport('python', 'apk', 'linux').code, 'APK_WEB_ONLY');
  assert.equal(targetSupport('cpp', 'exe', 'linux').code, 'EXE_WINDOWS_ONLY');
  assert.deepEqual(targetSupport('cpp', 'exe', 'win32'), { ok: true });
  assert.deepEqual(targetSupport('go', 'exe', 'win32'), { ok: true });
  assert.deepEqual(targetSupport('rust', 'exe', 'win32'), { ok: true });
  assert.deepEqual(targetSupport('csharp', 'exe', 'win32'), { ok: true });
  assert.equal(targetSupport('go', 'apk', 'win32').code, 'APK_WEB_ONLY');
});

test('logs redact GitHub credentials and basic-auth URLs', () => {
  const fakeToken = 'github_pat_FAKE_FAKE_FAKE';
  assert.equal(sanitizeLog(`token=${fakeToken}`), 'token=[REDACTED_TOKEN]');
  assert.equal(sanitizeLog('https://user:secret@example.com/repo.git'), 'https://[REDACTED]@example.com/repo.git');
});

test('project path normalization blocks traversal and platform-specific absolute paths', () => {
  assert.equal(normalizeProjectPath('src\\main.go'), 'src/main.go');
  assert.throws(() => normalizeProjectPath('../secret'), (error) => error.code === 'INVALID_PATH');
  assert.throws(() => normalizeProjectPath('..\\secret'), (error) => error.code === 'INVALID_PATH');
  assert.throws(() => normalizeProjectPath('/etc/passwd'), (error) => error.code === 'INVALID_PATH');
  assert.throws(() => normalizeProjectPath('C:/Windows/system.ini'), (error) => error.code === 'INVALID_PATH');
});

test('logs redact AI API keys as well as GitHub credentials', () => {
  assert.equal(sanitizeLog('Authorization: Bearer sk-FAKEFAKEFAKE'), 'Authorization: Bearer [REDACTED_API_KEY]');
  assert.equal(sanitizeLog('key=sk-FAKEFAKEFAKE'), 'key=[REDACTED_API_KEY]');
});

test('repository names are constrained before reaching GitHub CLI', () => {
  assert.equal(validateRepositoryName('my_repo-1.2'), 'my_repo-1.2');
  assert.throws(() => validateRepositoryName('--upload-pack=bad'), /valid GitHub repository/);
  assert.throws(() => validateRepositoryName('owner/repo'), /valid GitHub repository/);
});
