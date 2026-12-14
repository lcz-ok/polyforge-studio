import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runProcess } from './process.js';
import { UserError } from './util.js';

const ALIAS = 'polyforge-local-release';
const pending = new Map();

function locations(directory) {
  return {
    keystorePath: path.join(directory, 'android-release.p12'),
    metadataPath: path.join(directory, 'android-release.json'),
  };
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function context(options = {}) {
  if (options.directory) {
    return { directory: options.directory, secureStorage: options.secureStorage || null };
  }
  const { app, safeStorage } = await import('electron');
  return {
    directory: path.join(app.getPath('userData'), 'signing'),
    secureStorage: options.secureStorage || safeStorage,
  };
}

function savePassword(password, secureStorage) {
  if (secureStorage?.isEncryptionAvailable()) {
    return {
      protection: 'system',
      password: secureStorage.encryptString(password).toString('base64'),
    };
  }
  return { protection: 'user-file', password: Buffer.from(password, 'utf8').toString('base64') };
}

function loadPassword(metadata, secureStorage) {
  const encrypted = Buffer.from(metadata.password, 'base64');
  if (metadata.protection === 'system') {
    if (!secureStorage?.isEncryptionAvailable()) {
      throw new UserError('SIGNING_STORAGE', 'The system secure storage used for Android signing is unavailable. Unlock the system keychain and try again.');
    }
    return secureStorage.decryptString(encrypted);
  }
  return encrypted.toString('utf8');
}

async function readIdentity(directory, secureStorage) {
  const { keystorePath, metadataPath } = locations(directory);
  const [hasKeystore, hasMetadata] = await Promise.all([exists(keystorePath), exists(metadataPath)]);
  if (!hasKeystore && !hasMetadata) return null;
  if (!hasKeystore || !hasMetadata) {
    throw new UserError('SIGNING_IDENTITY', 'The local Android signing identity is incomplete. Restore both signing files from backup before building again.');
  }
  let metadata;
  try {
    metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
  } catch {
    throw new UserError('SIGNING_IDENTITY', 'The local Android signing metadata cannot be read. Restore the signing files from backup.');
  }
  return {
    keystorePath,
    password: loadPassword(metadata, secureStorage),
    alias: metadata.alias,
    protection: metadata.protection,
    createdAt: metadata.createdAt,
  };
}

async function createIdentity(directory, secureStorage) {
  const { keystorePath, metadataPath } = locations(directory);
  const password = crypto.randomBytes(36).toString('base64url');
  const temporary = `${keystorePath}.${crypto.randomUUID()}.tmp`;
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') await fs.chmod(directory, 0o700);
  try {
    await runProcess('keytool', [
      '-genkeypair', '-noprompt', '-storetype', 'PKCS12',
      '-keystore', temporary,
      '-storepass:env', 'POLYFORGE_STORE_PASSWORD',
      '-keypass:env', 'POLYFORGE_KEY_PASSWORD',
      '-alias', ALIAS, '-keyalg', 'RSA', '-keysize', '3072',
      '-validity', '10950', '-dname', 'CN=PolyForge Local Release',
    ], {
      env: { POLYFORGE_STORE_PASSWORD: password, POLYFORGE_KEY_PASSWORD: password },
      timeout: 60_000,
    });
    if (process.platform !== 'win32') await fs.chmod(temporary, 0o600);
    await fs.rename(temporary, keystorePath);
    const metadata = {
      version: 1,
      alias: ALIAS,
      createdAt: new Date().toISOString(),
      ...savePassword(password, secureStorage),
    };
    await fs.writeFile(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
    if (process.platform !== 'win32') await fs.chmod(metadataPath, 0o600);
    return { keystorePath, password, alias: ALIAS, protection: metadata.protection, createdAt: metadata.createdAt };
  } catch (error) {
    await fs.rm(temporary, { force: true });
    if (error instanceof UserError) throw error;
    throw new UserError('SIGNING_CREATE', `Could not create the local Android signing identity: ${error.message}`);
  }
}

async function resolveIdentity(options) {
  const { directory, secureStorage } = await context(options);
  const current = await readIdentity(directory, secureStorage);
  if (current) return current;
  return createIdentity(directory, secureStorage);
}

export async function ensureAndroidSigningIdentity(options = {}) {
  const { directory, secureStorage } = await context(options);
  const previous = pending.get(directory);
  if (previous) return previous;
  const operation = resolveIdentity({ directory, secureStorage }).finally(() => pending.delete(directory));
  pending.set(directory, operation);
  return operation;
}

export async function getAndroidSigningStatus(options = {}) {
  const { directory } = await context(options);
  const { keystorePath, metadataPath } = locations(directory);
  const [hasKeystore, hasMetadata] = await Promise.all([exists(keystorePath), exists(metadataPath)]);
  if (!hasKeystore && !hasMetadata) return { ready: false, automatic: true };
  if (!hasKeystore || !hasMetadata) return { ready: false, automatic: false, error: 'incomplete' };
  try {
    const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
    return { ready: true, automatic: true, protection: metadata.protection, createdAt: metadata.createdAt };
  } catch {
    return { ready: false, automatic: false, error: 'invalid' };
  }
}
