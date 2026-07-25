'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');

const DEFAULT_CONNECT_TIMEOUT = 10;
const SAFE_ENV_KEYS = Object.freeze(['HOME', 'LANG', 'LC_ALL', 'PATH', 'SSH_AUTH_SOCK', 'TERM', 'USER', 'LOGNAME']);

function assertString(value, name) {
  if (typeof value !== 'string' || value.length === 0 || value.includes('\0')) throw new TypeError(`${name} must be a non-empty string`);
  return value;
}

function assertAbsolutePath(value, name) {
  assertString(value, name);
  if (/[\u0001-\u001f\u007f]/.test(value)) throw new TypeError(`${name} contains control characters`);
  if (!path.isAbsolute(value)) throw new TypeError(`${name} must be an absolute path`);
  return value;
}

function buildSshArgs(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('SSH options must be an object');
  if (options.password !== undefined || options.privateKey !== undefined || options.passphrase !== undefined || options.credentials !== undefined) {
    throw new TypeError('credentials must not be passed to the SSH argument builder');
  }
  const host = assertString(options.host, 'host');
  const username = assertString(options.username, 'username');
  if (host.startsWith('-') || !/^[^\s\x00-\x1f\x7f@]+$/.test(host)) throw new TypeError('host contains invalid SSH characters');
  if (!/^[A-Za-z_][A-Za-z0-9._-]*$/.test(username)) throw new TypeError('username contains invalid SSH characters');
  const knownHostsPath = assertAbsolutePath(options.knownHostsPath, 'knownHostsPath');
  const port = options.port === undefined ? 22 : options.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RangeError('port must be an integer from 1 to 65535');
  const timeout = options.connectTimeout === undefined ? DEFAULT_CONNECT_TIMEOUT : options.connectTimeout;
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300) throw new RangeError('connectTimeout must be from 1 to 300 seconds');

  const args = [
    '-o', 'BatchMode=yes',
    '-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=yes',
    '-o', `UserKnownHostsFile=${knownHostsPath}`,
    '-o', 'GlobalKnownHostsFile=none',
    '-o', 'UpdateHostkeys=no',
    '-o', `ConnectTimeout=${timeout}`,
    '-p', String(port),
  ];
  if (options.identityFile !== undefined) args.push('-i', assertAbsolutePath(options.identityFile, 'identityFile'));
  args.push('--', `${username}@${host}`);
  if (options.command !== undefined) {
    if (Array.isArray(options.command)) {
      if (!options.command.length || options.command.some((part) => typeof part !== 'string' || part.includes('\0'))) throw new TypeError('command arguments must be non-empty strings without NUL bytes');
      args.push(...options.command);
    } else args.push(assertString(options.command, 'command'));
  }
  return args;
}

function sanitizedEnvironment() {
  const env = {};
  for (const key of SAFE_ENV_KEYS) {
    if (typeof process.env[key] === 'string' && !/[\u0000\r\n]/.test(process.env[key])) env[key] = process.env[key];
  }
  return env;
}

function runSsh(options = {}) {
  const { input, timeoutMs = 30000, maxOutputBytes = 4 * 1024 * 1024, ...sshOptions } = options;
  const args = buildSshArgs(sshOptions);
  if (input !== undefined && typeof input !== 'string' && !Buffer.isBuffer(input)) throw new TypeError('input must be a string or Buffer');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10 * 60 * 1000) throw new RangeError('timeoutMs is out of range');
  if (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1) throw new RangeError('maxOutputBytes is out of range');

  return new Promise((resolve, reject) => {
    const child = spawn('ssh', args, { env: sanitizedEnvironment(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    let outputBytes = 0;
    let timedOut = false;
    let settled = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); }, timeoutMs);
    timer.unref?.();
    const append = (target, chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        child.kill('SIGTERM');
        return target;
      }
      return target + chunk.toString('utf8');
    };
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); });
    child.stdin.once('error', () => {});
    child.once('error', (error) => { clearTimeout(timer); if (!settled) { settled = true; reject(error); } });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({ args, code, signal, stdout, stderr, timedOut, outputLimitExceeded: outputBytes > maxOutputBytes });
    });
    if (input === undefined) child.stdin.end();
    else child.stdin.end(input);
  });
}

module.exports = {
  DEFAULT_CONNECT_TIMEOUT,
  SAFE_ENV_KEYS,
  buildSshArgs,
  runSsh,
  sanitizedEnvironment,
};
