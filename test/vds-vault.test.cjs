const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  decryptCredentials,
  encryptCredentials,
  normalizeKey,
  readJsonStore,
  readJsonStoreSync,
  writeJsonStore,
  writeJsonStoreSync,
} = require('../lib/vds-vault.cjs');

const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-vault-test-'));
test.after(() => fs.rmSync(temporaryRoot, { recursive: true, force: true }));

function tamperBase64(value, offset = 0) {
  const decoded = Buffer.from(value, 'base64');
  decoded[offset] ^= 0x01;
  return decoded.toString('base64');
}

test('AES-GCM vault round-trips credentials without exposing plaintext', () => {
  const key = crypto.randomBytes(32);
  const credentials = { password: 'fixture-password', metadata: { method: 'password' } };
  const record = encryptCredentials(credentials, 'server-01', key);

  assert.equal(record.version, 1);
  assert.equal(record.algorithm, 'aes-256-gcm');
  assert.equal(Buffer.from(record.iv, 'base64').length, 12);
  assert.equal(Buffer.from(record.authTag, 'base64').length, 16);
  assert.equal(JSON.stringify(record).includes(credentials.password), false);
  assert.deepEqual(decryptCredentials(record, 'server-01', key), credentials);
});

test('AES-GCM uses a fresh IV for every encryption', () => {
  const key = Buffer.alloc(32, 0x2a);
  const first = encryptCredentials({ password: 'same-value' }, 'same-server', key);
  const second = encryptCredentials({ password: 'same-value' }, 'same-server', key);

  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);
});

test('vault rejects ciphertext, authentication tag, and IV tampering', () => {
  const key = crypto.randomBytes(32);
  const record = encryptCredentials({ privateKey: 'key-material' }, 'server-tamper', key);

  for (const field of ['ciphertext', 'authTag', 'iv']) {
    const modified = { ...record, [field]: tamperBase64(record[field]) };
    assert.throws(
      () => decryptCredentials(modified, 'server-tamper', key),
      /credential authentication failed/,
      field,
    );
  }
});

test('serverId is authenticated as AES-GCM additional data', () => {
  const key = crypto.randomBytes(32);
  const record = encryptCredentials({ password: 'bound-secret' }, 'server-a', key);

  assert.throws(() => decryptCredentials(record, 'server-b', key), /vault serverId mismatch/);

  const legacyShapeWithoutVisibleId = { ...record };
  delete legacyShapeWithoutVisibleId.serverId;
  assert.throws(
    () => decryptCredentials(legacyShapeWithoutVisibleId, 'server-b', key),
    /credential authentication failed/,
  );
});

test('vault rejects the wrong key and malformed records', () => {
  const record = encryptCredentials({ password: 'bound-secret' }, 'server-key', crypto.randomBytes(32));

  assert.throws(() => decryptCredentials(record, 'server-key', crypto.randomBytes(32)), /credential authentication failed/);
  assert.throws(() => decryptCredentials({ ...record, version: 2 }, 'server-key', crypto.randomBytes(32)), /unsupported vault record/);
  assert.throws(() => decryptCredentials({ ...record, iv: 'AAAA' }, 'server-key', crypto.randomBytes(32)), /iv has an invalid length/);
  assert.throws(() => decryptCredentials(null, 'server-key', crypto.randomBytes(32)), /invalid vault record/);
});

test('vault key normalization accepts exact binary, hex, and base64 forms only', () => {
  const key = crypto.randomBytes(32);
  assert.deepEqual(normalizeKey(key), key);
  assert.deepEqual(normalizeKey(new Uint8Array(key)), key);
  assert.deepEqual(normalizeKey(key.toString('hex')), key);
  assert.deepEqual(normalizeKey(key.toString('base64')), key);

  for (const invalid of [Buffer.alloc(31), Buffer.alloc(33), 'not-base64!', {}, null]) {
    assert.throws(() => normalizeKey(invalid), /vault key/);
  }
});

test('JSON store helpers atomically write private files inside a temporary directory', async () => {
  const asyncFile = path.join(temporaryRoot, 'async', 'store.json');
  const syncFile = path.join(temporaryRoot, 'sync', 'store.json');
  const value = { version: 1, servers: [{ id: 'server-1' }] };

  await writeJsonStore(asyncFile, value);
  writeJsonStoreSync(syncFile, value);

  assert.deepEqual(await readJsonStore(asyncFile), value);
  assert.deepEqual(readJsonStoreSync(syncFile), value);
  assert.equal(fs.statSync(asyncFile).mode & 0o777, 0o600);
  assert.equal(fs.statSync(syncFile).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(asyncFile)), ['store.json']);
  assert.deepEqual(fs.readdirSync(path.dirname(syncFile)), ['store.json']);
});

test('JSON store readers distinguish fallback, invalid JSON, and non-files', async () => {
  const missing = path.join(temporaryRoot, 'missing.json');
  const invalid = path.join(temporaryRoot, 'invalid.json');
  const directory = path.join(temporaryRoot, 'directory-store');
  fs.writeFileSync(invalid, '{broken', { mode: 0o600 });
  fs.mkdirSync(directory);

  assert.deepEqual(await readJsonStore(missing, { fallback: [] }), []);
  assert.deepEqual(readJsonStoreSync(missing, { fallback: {} }), {});
  await assert.rejects(readJsonStore(invalid), /invalid JSON store/);
  assert.throws(() => readJsonStoreSync(invalid), /invalid JSON store/);
  await assert.rejects(readJsonStore(directory), /not a regular file/);
  assert.throws(() => readJsonStoreSync(directory), /not a regular file/);
});
