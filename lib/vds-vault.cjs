'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const VAULT_VERSION = 1;
const VAULT_ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const KEY_BYTES = 32;

function invalid(message) {
  return new TypeError(message);
}

function requireServerId(serverId) {
  if (typeof serverId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(serverId)) {
    throw invalid('serverId must be a non-empty, safe identifier');
  }
  return serverId;
}

function normalizeKey(key) {
  let result = key;
  if (typeof key === 'string') {
    if (/^[0-9a-f]{64}$/i.test(key)) result = Buffer.from(key, 'hex');
    else {
      try {
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(key) || key.length % 4 !== 0) throw new Error('invalid base64');
        result = Buffer.from(key, 'base64');
      } catch { result = null; }
    }
  }
  if (!Buffer.isBuffer(result) && !(result instanceof Uint8Array)) {
    throw invalid('vault key must be a 32-byte Buffer or encoded key');
  }
  result = Buffer.from(result);
  if (result.length !== KEY_BYTES) throw invalid('vault key must be exactly 32 bytes');
  return result;
}

function encode(value) {
  return Buffer.from(value).toString('base64');
}

function decode(value, name, expectedLength) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw invalid(`${name} must be base64`);
  }
  const result = Buffer.from(value, 'base64');
  if (expectedLength !== undefined && result.length !== expectedLength) {
    throw invalid(`${name} has an invalid length`);
  }
  return result;
}

function encryptCredentials(credentials, serverId, key) {
  requireServerId(serverId);
  const encryptionKey = normalizeKey(key);
  if (credentials === undefined || credentials === null) throw invalid('credentials are required');

  let plaintext;
  try { plaintext = Buffer.from(JSON.stringify(credentials)); } catch { throw invalid('credentials must be JSON-serializable'); }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(VAULT_ALGORITHM, encryptionKey, iv);
  cipher.setAAD(Buffer.from(serverId, 'utf8'), { plaintextLength: plaintext.length });
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    version: VAULT_VERSION,
    algorithm: VAULT_ALGORITHM,
    serverId,
    iv: encode(iv),
    ciphertext: encode(ciphertext),
    authTag: encode(cipher.getAuthTag()),
  };
}

function decryptCredentials(record, serverId, key) {
  requireServerId(serverId);
  const decryptionKey = normalizeKey(key);
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw invalid('invalid vault record');
  if (record.version !== VAULT_VERSION || record.algorithm !== VAULT_ALGORITHM) throw invalid('unsupported vault record');
  if (record.serverId !== undefined && record.serverId !== serverId) throw new Error('vault serverId mismatch');

  const iv = decode(record.iv, 'iv', IV_BYTES);
  const ciphertext = decode(record.ciphertext, 'ciphertext');
  const authTag = decode(record.authTag, 'authTag', AUTH_TAG_BYTES);
  const decipher = crypto.createDecipheriv(VAULT_ALGORITHM, decryptionKey, iv);
  decipher.setAAD(Buffer.from(serverId, 'utf8'), { plaintextLength: ciphertext.length });
  decipher.setAuthTag(authTag);
  let plaintext;
  try { plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]); }
  catch { throw new Error('credential authentication failed'); }
  try { return JSON.parse(plaintext.toString('utf8')); }
  catch { throw new Error('decrypted credentials are not valid JSON'); }
}

function serializeJson(value) {
  let serialized;
  try { serialized = JSON.stringify(value, null, 2); } catch { throw invalid('value must be JSON-serializable'); }
  if (serialized === undefined) throw invalid('value must be JSON-serializable');
  return `${serialized}\n`;
}

function validateStorePath(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0')) throw invalid('filePath must be a valid path');
  return path.resolve(filePath);
}

async function writeJsonStore(filePath, value) {
  const target = validateStorePath(filePath);
  const directory = path.dirname(target);
  const data = serializeJson(value);
  await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  let handle;
  try {
    handle = await fsp.open(temporary, 'wx', 0o600);
    await handle.writeFile(data, { encoding: 'utf8' });
    await handle.sync();
    await handle.chmod(0o600);
    await handle.close();
    handle = undefined;
    await fsp.rename(temporary, target);
    await fsp.chmod(target, 0o600);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await fsp.unlink(temporary).catch(() => {});
    throw error;
  }
}

function writeJsonStoreSync(filePath, value) {
  const target = validateStorePath(filePath);
  const directory = path.dirname(target);
  const data = serializeJson(value);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  let fd;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, data, { encoding: 'utf8' });
    fs.fsyncSync(fd);
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, target);
    fs.chmodSync(target, 0o600);
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
}

async function readJsonStore(filePath, options = {}) {
  const target = validateStorePath(filePath);
  try {
    const stat = await fsp.stat(target);
    if (!stat.isFile()) throw new Error('JSON store is not a regular file');
    return JSON.parse(await fsp.readFile(target, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && Object.prototype.hasOwnProperty.call(options, 'fallback')) return options.fallback;
    if (error instanceof SyntaxError) throw new Error(`invalid JSON store: ${target}`);
    throw error;
  }
}

function readJsonStoreSync(filePath, options = {}) {
  const target = validateStorePath(filePath);
  try {
    const stat = fs.statSync(target);
    if (!stat.isFile()) throw new Error('JSON store is not a regular file');
    return JSON.parse(fs.readFileSync(target, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && Object.prototype.hasOwnProperty.call(options, 'fallback')) return options.fallback;
    if (error instanceof SyntaxError) throw new Error(`invalid JSON store: ${target}`);
    throw error;
  }
}

module.exports = {
  AUTH_TAG_BYTES,
  IV_BYTES,
  KEY_BYTES,
  VAULT_ALGORITHM,
  VAULT_VERSION,
  decryptCredentials,
  encryptCredentials,
  normalizeKey,
  readJsonStore,
  readJsonStoreSync,
  writeJsonStore,
  writeJsonStoreSync,
};
