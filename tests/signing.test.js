import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ensureAndroidSigningIdentity, getAndroidSigningStatus } from '../src/main/signing.js';
import { findApkSigner } from '../src/main/tools.js';

const testStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value) => Buffer.from(value, 'utf8').reverse(),
  decryptString: (value) => Buffer.from(value).reverse().toString('utf8'),
};

test('Android signing identity is generated once and securely reused', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-signing-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const [first, concurrent] = await Promise.all([
    ensureAndroidSigningIdentity({ directory, secureStorage: testStorage }),
    ensureAndroidSigningIdentity({ directory, secureStorage: testStorage }),
  ]);
  assert.equal(first.keystorePath, concurrent.keystorePath);
  assert.equal(first.password, concurrent.password);
  assert.equal(first.alias, 'polyforge-local-release');
  assert.equal(first.protection, 'system');
  const second = await ensureAndroidSigningIdentity({ directory, secureStorage: testStorage });
  assert.equal(second.password, first.password);
  const metadataText = await fs.readFile(path.join(directory, 'android-release.json'), 'utf8');
  assert.equal(metadataText.includes(first.password), false);
  const status = await getAndroidSigningStatus({ directory });
  assert.equal(status.ready, true);
  assert.equal(status.protection, 'system');
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(first.keystorePath)).mode & 0o077, 0);
    assert.equal((await fs.stat(path.join(directory, 'android-release.json'))).mode & 0o077, 0);
  }
});

test('incomplete signing identities are reported instead of replaced', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-signing-incomplete-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(path.join(directory, 'android-release.p12'), 'not-a-keystore');
  const status = await getAndroidSigningStatus({ directory });
  assert.deepEqual(status, { ready: false, automatic: false, error: 'incomplete' });
  await assert.rejects(
    ensureAndroidSigningIdentity({ directory, secureStorage: testStorage }),
    (error) => error.code === 'SIGNING_IDENTITY',
  );
});

test('newest available apksigner is selected from SDK build-tools', async (t) => {
  const sdk = await fs.mkdtemp(path.join(os.tmpdir(), 'polyforge-sdk-'));
  t.after(() => fs.rm(sdk, { recursive: true, force: true }));
  const executable = process.platform === 'win32' ? 'apksigner.bat' : 'apksigner';
  for (const version of ['34.0.0', '35.0.0']) {
    const directory = path.join(sdk, 'build-tools', version);
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, executable), '');
  }
  assert.equal(await findApkSigner(sdk), path.join(sdk, 'build-tools', '35.0.0', executable));
});
