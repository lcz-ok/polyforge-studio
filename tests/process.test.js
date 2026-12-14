import test from 'node:test';
import assert from 'node:assert/strict';
import { capture, runProcess, ProcessError } from '../src/main/process.js';

test('process execution captures output without invoking a shell', async () => {
  const literal = 'hello; printf INJECTED';
  const output = await capture(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', literal]);
  assert.equal(output, literal);
});

test('nonzero process exits include diagnostics', async () => {
  await assert.rejects(
    runProcess(process.execPath, ['-e', 'console.error("expected failure"); process.exit(7)']),
    (error) => error instanceof ProcessError && error.exitCode === 7 && error.output.includes('expected failure'),
  );
});

test('missing commands report a useful error', async () => {
  await assert.rejects(runProcess('polyforge-command-that-does-not-exist'), /Command not found/);
});

test('aborting a process stops the build operation', async () => {
  const controller = new AbortController();
  const operation = runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { signal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(operation, (error) => error.name === 'AbortError');
});
