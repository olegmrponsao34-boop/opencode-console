'use strict';

const net = require('node:net');

const MAX_HOST_LENGTH = 253;
const MAX_USERNAME_LENGTH = 32;
const MIN_PORT = 1;
const MAX_PORT = 65535;
const SHA256_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}=?$/;
const MD5_FINGERPRINT = /^(?:MD5:)?(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/i;

function result(valid, value, errors = []) {
  return valid ? { valid: true, value } : { valid: false, errors };
}

function validateHost(host) {
  if (typeof host !== 'string' || host.length === 0 || host.length > MAX_HOST_LENGTH || host !== host.trim() || /[\u0000-\u0020\u007f/\\]/.test(host)) {
    return result(false, undefined, ['host must be a non-empty hostname or IP address']);
  }
  if (net.isIP(host)) return result(true, host);
  if (host.endsWith('.') || host.includes('..')) return result(false, undefined, ['host has invalid DNS labels']);
  const labels = host.split('.');
  if (labels.some((label) => label.length === 0 || label.length > 63 || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label))) {
    return result(false, undefined, ['host has invalid DNS labels']);
  }
  return result(true, host.toLowerCase());
}

function validatePort(port) {
  const numeric = typeof port === 'number' ? port : (typeof port === 'string' && /^[0-9]+$/.test(port) ? Number(port) : NaN);
  return Number.isInteger(numeric) && numeric >= MIN_PORT && numeric <= MAX_PORT
    ? result(true, numeric)
    : result(false, undefined, ['port must be an integer from 1 to 65535']);
}

function validateUsername(username) {
  return typeof username === 'string' && username.length > 0 && username.length <= MAX_USERNAME_LENGTH && /^[A-Za-z_][A-Za-z0-9._-]*$/.test(username)
    ? result(true, username)
    : result(false, undefined, ['username contains invalid characters']);
}

function validateSecret(value, field, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength && !/[\u0000]/.test(value)
    ? null
    : `${field} must be a non-empty string without NUL bytes`;
}

function validateCredentials(credentials) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) return result(false, undefined, ['credentials must be an object']);
  const allowed = new Set(['password', 'privateKey', 'passphrase']);
  const errors = Object.keys(credentials).filter((key) => !allowed.has(key)).map((key) => `unknown credential field: ${key}`);
  const hasPassword = Object.prototype.hasOwnProperty.call(credentials, 'password');
  const hasPrivateKey = Object.prototype.hasOwnProperty.call(credentials, 'privateKey');
  if (hasPassword === hasPrivateKey) errors.push('provide exactly one of password or privateKey');
  if (hasPassword) {
    const error = validateSecret(credentials.password, 'password', 4096);
    if (error) errors.push(error);
  }
  if (hasPrivateKey) {
    const error = validateSecret(credentials.privateKey, 'privateKey', 1024 * 1024);
    if (error) errors.push(error);
    else if (!/-----BEGIN ([A-Z0-9][A-Z0-9 ]*PRIVATE KEY)-----\r?\n[\s\S]+?\r?\n-----END \1-----/.test(credentials.privateKey)) errors.push('privateKey must be PEM encoded');
    if (Object.prototype.hasOwnProperty.call(credentials, 'passphrase')) {
      const passphraseError = validateSecret(credentials.passphrase, 'passphrase', 4096);
      if (passphraseError) errors.push(passphraseError);
    }
  } else if (Object.prototype.hasOwnProperty.call(credentials, 'passphrase')) {
    errors.push('passphrase requires privateKey');
  }
  return errors.length ? result(false, undefined, errors) : result(true, credentials);
}

function validateFingerprint(fingerprint) {
  if (typeof fingerprint !== 'string' || fingerprint.length > 128 || fingerprint !== fingerprint.trim()) return result(false, undefined, ['fingerprint must be a trimmed string']);
  if (SHA256_FINGERPRINT.test(fingerprint) || MD5_FINGERPRINT.test(fingerprint)) return result(true, fingerprint);
  return result(false, undefined, ['fingerprint must be SHA256:base64 or MD5 hex format']);
}

function isValidHost(value) { return validateHost(value).valid; }
function isValidPort(value) { return validatePort(value).valid; }
function isValidUsername(value) { return validateUsername(value).valid; }
function isValidCredentials(value) { return validateCredentials(value).valid; }
function isValidFingerprint(value) { return validateFingerprint(value).valid; }

function assertValid(name, validation) {
  if (!validation.valid) {
    const error = new TypeError(`${name} is invalid: ${validation.errors.join('; ')}`);
    error.validation = validation;
    throw error;
  }
  return validation.value;
}

function validateServer(server) {
  if (!server || typeof server !== 'object' || Array.isArray(server)) return result(false, undefined, ['server must be an object']);
  const errors = [];
  const host = validateHost(server.host); if (!host.valid) errors.push(...host.errors);
  const port = validatePort(server.port === undefined ? 22 : server.port); if (!port.valid) errors.push(...port.errors);
  const username = validateUsername(server.username); if (!username.valid) errors.push(...username.errors);
  const credentials = validateCredentials(server.credentials); if (!credentials.valid) errors.push(...credentials.errors);
  if (server.fingerprint !== undefined) { const fingerprint = validateFingerprint(server.fingerprint); if (!fingerprint.valid) errors.push(...fingerprint.errors); }
  return errors.length ? result(false, undefined, errors) : result(true, { ...server, host: host.value, port: port.value, username: username.value });
}

module.exports = {
  MAX_HOST_LENGTH,
  MAX_PORT,
  MAX_USERNAME_LENGTH,
  MIN_PORT,
  assertValid,
  assertValidCredentials: (value) => assertValid('credentials', validateCredentials(value)),
  assertValidFingerprint: (value) => assertValid('fingerprint', validateFingerprint(value)),
  assertValidHost: (value) => assertValid('host', validateHost(value)),
  assertValidPort: (value) => assertValid('port', validatePort(value)),
  assertValidUsername: (value) => assertValid('username', validateUsername(value)),
  isValidCredentials,
  isValidFingerprint,
  isValidHost,
  isValidPort,
  isValidUsername,
  validateCredentials,
  validateFingerprint,
  validateHost,
  validatePort,
  validateServer,
  validateUsername,
};
