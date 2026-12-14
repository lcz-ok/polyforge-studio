import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const html = await fs.readFile(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
const app = await fs.readFile(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
const translationSource = await fs.readFile(new URL('../src/renderer/i18n.js', import.meta.url), 'utf8');

test('every renderer element reference exists in the document', () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const references = [...app.matchAll(/\$\('([^']+)'\)/g)].map((match) => match[1]);
  const missing = [...new Set(references.filter((id) => !ids.has(id)))];
  assert.deepEqual(missing, []);
});

test('Chinese and English translations expose exactly the same keys', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(translationSource, sandbox);
  const zh = Object.keys(sandbox.window.POLYFORGE_I18N.zh).sort();
  const en = Object.keys(sandbox.window.POLYFORGE_I18N.en).sort();
  assert.deepEqual(zh, en);
});

test('renderer content security policy forbids remote scripts and connections', () => {
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:/);
});

