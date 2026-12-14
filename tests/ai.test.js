import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAiChanges, validateAiEndpoint } from '../src/main/ai.js';

test('AI responses accept JSON and fenced JSON without applying anything', () => {
  const expected = { summary: 'Update greeting', files: [{ path: 'index.html', content: '<h1>Hello</h1>' }] };
  assert.deepEqual(parseAiChanges(JSON.stringify(expected)), expected);
  assert.deepEqual(parseAiChanges(`\`\`\`json\n${JSON.stringify(expected)}\n\`\`\``), expected);
});

test('AI responses reject traversal, duplicate paths, and malformed change sets', () => {
  assert.throws(() => parseAiChanges('{"files":[{"path":"../secret","content":"bad"}]}'), (error) => error.code === 'INVALID_PATH');
  assert.throws(() => parseAiChanges('{"files":[{"path":"a.js","content":"a"},{"path":"a.js","content":"b"}]}'), (error) => error.code === 'AI_RESPONSE');
  assert.throws(() => parseAiChanges('not json'), (error) => error.code === 'AI_RESPONSE');
  assert.throws(() => parseAiChanges('{"files":[]}'), (error) => error.code === 'AI_RESPONSE');
});

test('AI endpoints require HTTPS except for explicitly local model servers', () => {
  assert.equal(validateAiEndpoint('https://api.openai.com/v1/'), 'https://api.openai.com/v1');
  assert.equal(validateAiEndpoint('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  assert.throws(() => validateAiEndpoint('http://example.com/v1'), (error) => error.code === 'AI_ENDPOINT');
  assert.throws(() => validateAiEndpoint('https://key@example.com/v1'), (error) => error.code === 'AI_ENDPOINT');
});
