'use strict';

const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { encryptCredentials, decryptCredentials, readJsonStoreSync, writeJsonStoreSync } = require('./vds-vault.cjs');
const { validateCredentials, validateFingerprint, validateHost, validatePort } = require('./vds-validation.cjs');

const LINUX_PROBE = String.raw`set -eu
export LC_ALL=C
b64() { printf '%s' "$1" | base64 | tr -d '\n'; }
os_id=$(awk -F= '$1=="ID" {gsub(/^"|"$/, "", $2); print $2; exit}' /etc/os-release 2>/dev/null || true)
[ "$os_id" = ubuntu ] || [ "$os_id" = debian ]
mem_total=$(awk '$1=="MemTotal:" {print $2*1024; exit}' /proc/meminfo)
mem_available=$(awk '$1=="MemAvailable:" {print $2*1024; exit}' /proc/meminfo)
set -- $(df -B1 -P / | awk 'NR==2 {gsub(/%/, "", $5); print $2, $3, $5}')
printf 'OCVDS1\nplatform=ubuntu\nhostname_b64=%s\nos_b64=%s\nversion_b64=%s\nkernel_b64=%s\nuptime=%s\ncores=%s\nload=%s\nmem_total=%s\nmem_used=%s\ndisk_total=%s\ndisk_used=%s\ndisk_pct=%s\n' \
  "$(b64 "$(hostname)")" "$(b64 "$os_id")" "$(b64 "$(awk -F= '$1=="VERSION_ID" {gsub(/^"|"$/, "", $2); print $2; exit}' /etc/os-release)")" \
  "$(b64 "$(uname -r)")" "$(cut -d. -f1 /proc/uptime)" "$(getconf _NPROCESSORS_ONLN)" "$(cut -d' ' -f1 /proc/loadavg)" \
  "$mem_total" "$((mem_total-mem_available))" "$1" "$2" "$3"`;

const WINDOWS_PROBE = String.raw`$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false);$os=Get-CimInstance Win32_OperatingSystem;$cs=Get-CimInstance Win32_ComputerSystem;$disk=Get-CimInstance Win32_LogicalDisk|Where-Object{$_.DeviceID -eq $env:SystemDrive}|Select-Object -First 1;if($os.ProductType -eq 1){throw 'Windows desktop is unsupported'};$r=[ordered]@{schema=1;platform='windows';productType=[int]$os.ProductType;hostname=[string]$env:COMPUTERNAME;osName=[string]$os.Caption;osVersion=[string]$os.Version;uptimeSeconds=[int64]([DateTime]::UtcNow-$os.LastBootUpTime.ToUniversalTime()).TotalSeconds;cpuLogical=[int]$cs.NumberOfLogicalProcessors;memoryTotalBytes=[int64]$os.TotalVisibleMemorySize*1024;memoryUsedBytes=([int64]$os.TotalVisibleMemorySize-[int64]$os.FreePhysicalMemory)*1024;diskTotalBytes=[int64]$disk.Size;diskUsedBytes=[int64]$disk.Size-[int64]$disk.FreeSpace};[Console]::Out.WriteLine('OCVDS1:'+($r|ConvertTo-Json -Compress))`;

function fail(code, message, status = 400) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function safeText(value, name, max = 80, optional = false) {
  if (optional && (value === undefined || value === null || value === '')) return '';
  if (typeof value !== 'string') throw fail(`invalid_${name}`, `${name} must be a string`);
  const text = value.trim();
  if (!text || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) throw fail(`invalid_${name}`, `${name} is invalid`);
  return text;
}

function safeUsername(value) {
  const username = safeText(value, 'username', 128);
  if (!/^[A-Za-z0-9_][A-Za-z0-9._@\\-]{0,127}$/.test(username)) throw fail('invalid_username', 'username is invalid');
  return username;
}

function isPrivateAddress(address) {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (address.includes(':')) {
    const value = address.toLowerCase();
    return value === '::1' || value === '::' || value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb') || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('ff');
  }
  const parts = address.split('.').map(Number);
  return parts[0] === 10 || parts[0] === 127 || parts[0] === 0 || (parts[0] === 169 && parts[1] === 254) || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168) || parts[0] >= 224;
}

function fingerprint(publicKey) {
  const decoded = Buffer.from(publicKey, 'base64');
  if (!decoded.length || decoded.toString('base64').replace(/=+$/, '') !== publicKey.replace(/=+$/, '')) throw fail('invalid_host_key', 'invalid SSH host key', 502);
  return `SHA256:${crypto.createHash('sha256').update(decoded).digest('base64').replace(/=+$/, '')}`;
}

function run(file, args, options = {}) {
  const { input, secret, timeoutMs = 15000, maxBytes = 65536, stdioSecret = false } = options;
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(file, args, {
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
      env: { PATH: process.env.PATH || '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
      stdio: stdioSecret ? ['pipe', 'pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
    });
    let stdout = Buffer.alloc(0); let stderr = Buffer.alloc(0); let exceeded = false; let timedOut = false;
    const append = (current, chunk) => {
      if (current.length + chunk.length > maxBytes) { exceeded = true; return current; }
      return Buffer.concat([current, chunk]);
    };
    child.stdout.on('data', (chunk) => { stdout = append(stdout, chunk); if (exceeded) child.kill('SIGKILL'); });
    child.stderr.on('data', (chunk) => { stderr = append(stderr, chunk); if (exceeded) child.kill('SIGKILL'); });
    child.stdin.on('error', () => {});
    if (stdioSecret) child.stdio[3].on('error', () => {});
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }, timeoutMs);
    timer.unref?.();
    child.once('error', (error) => { if (!settled) { settled = true; clearTimeout(timer); reject(error); } });
    child.once('close', (code, signal) => { if (settled) return; settled = true; clearTimeout(timer); resolve({ code, signal, stdout: stdout.toString('utf8'), stderr: stderr.toString('utf8'), exceeded, timedOut }); });
    if (stdioSecret) child.stdio[3].end(`${secret}\n`);
    child.stdin.end(input || '');
  });
}

function parseLinux(output) {
  const marker = output.indexOf('OCVDS1\n');
  if (marker < 0) throw fail('probe_invalid_output', 'Linux probe returned invalid output', 422);
  const values = {};
  for (const line of output.slice(marker + 7).trim().split(/\r?\n/)) {
    const index = line.indexOf('=');
    if (index > 0) values[line.slice(0, index)] = line.slice(index + 1);
  }
  const decode = (key) => Buffer.from(values[key] || '', 'base64').toString('utf8').slice(0, 512);
  const number = (key) => { const value = Number(values[key]); if (!Number.isFinite(value) || value < 0) throw fail('probe_invalid_output', `invalid ${key}`, 422); return value; };
  const totalMemory = number('mem_total'); const usedMemory = number('mem_used'); const totalDisk = number('disk_total'); const usedDisk = number('disk_used');
  return { platform: 'ubuntu', hostname: decode('hostname_b64'), osName: decode('os_b64'), osVersion: decode('version_b64'), kernel: decode('kernel_b64'), uptimeSeconds: number('uptime'), cpu: { logical: number('cores'), load1: number('load') }, memory: { totalBytes: totalMemory, usedBytes: usedMemory, percent: totalMemory ? Math.round(usedMemory / totalMemory * 1000) / 10 : 0 }, disk: { mount: '/', totalBytes: totalDisk, usedBytes: usedDisk, percent: number('disk_pct') } };
}

function parseWindows(output) {
  const line = output.split(/\r?\n/).find((item) => item.startsWith('OCVDS1:'));
  if (!line || line.length > 32768) throw fail('probe_invalid_output', 'Windows probe returned invalid output', 422);
  let value; try { value = JSON.parse(line.slice(7)); } catch { throw fail('probe_invalid_output', 'Windows probe returned invalid JSON', 422); }
  if (value.schema !== 1 || value.platform !== 'windows' || ![2, 3].includes(value.productType)) throw fail('platform_mismatch', 'Windows Server was not detected', 422);
  const numeric = ['uptimeSeconds', 'cpuLogical', 'memoryTotalBytes', 'memoryUsedBytes', 'diskTotalBytes', 'diskUsedBytes'];
  if (numeric.some((key) => !Number.isFinite(value[key]) || value[key] < 0)) throw fail('probe_invalid_output', 'Windows metrics are invalid', 422);
  return { platform: 'windows', hostname: String(value.hostname || '').slice(0, 512), osName: String(value.osName || 'Windows Server').slice(0, 512), osVersion: String(value.osVersion || '').slice(0, 128), kernel: null, uptimeSeconds: value.uptimeSeconds, cpu: { logical: value.cpuLogical, load1: null }, memory: { totalBytes: value.memoryTotalBytes, usedBytes: value.memoryUsedBytes, percent: value.memoryTotalBytes ? Math.round(value.memoryUsedBytes / value.memoryTotalBytes * 1000) / 10 : 0 }, disk: { mount: 'system', totalBytes: value.diskTotalBytes, usedBytes: value.diskUsedBytes, percent: value.diskTotalBytes ? Math.round(value.diskUsedBytes / value.diskTotalBytes * 1000) / 10 : 0 } };
}

class VdsService {
  constructor(options = {}) {
    this.storeFile = options.storeFile || process.env.VDS_STORE_FILE || path.join(process.env.OPENCODE_STATE_DIR || '/var/lib/opencode-console', 'vds-store.json');
    this.keyFile = options.keyFile || process.env.OPENCODE_VAULT_KEY_FILE || path.join(process.env.OPENCODE_VAULT_DIR || path.join(process.env.OPENCODE_STATE_DIR || '/var/lib/opencode-console', 'vault'), 'vault.key');
    this.runtimeDir = options.runtimeDir || process.env.VDS_RUNTIME_DIR || path.join(os.tmpdir(), 'opencode-vds');
    this.allowPrivate = options.allowPrivate ?? process.env.VDS_ALLOW_PRIVATE === '1';
    this.scans = new Map(); this.health = new Map();
    this.store = readJsonStoreSync(this.storeFile, { fallback: { version: 1, servers: [] } });
    if (this.store.version !== 1 || !Array.isArray(this.store.servers)) throw fail('vault_unavailable', 'VDS store is invalid', 503);
    this.key = this.loadKey();
  }

  loadKey() {
    if (fs.existsSync(this.keyFile)) {
      const key = Buffer.from(fs.readFileSync(this.keyFile, 'utf8').trim(), 'base64');
      if (key.length !== 32) throw fail('vault_unavailable', 'VDS vault key is invalid', 503);
      return key;
    }
    if (this.store.servers.length) throw fail('vault_unavailable', 'VDS vault key is missing', 503);
    const key = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(this.keyFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(this.keyFile, `${key.toString('base64')}\n`, { mode: 0o600, flag: 'wx' });
    return key;
  }

  publicServer(server) {
    return { id: server.id, name: server.name, environment: server.environment, note: server.note, connection: { platform: server.connection.platform, host: server.connection.host, address: server.connection.address, port: server.connection.port, username: server.connection.username, authType: server.authType, fingerprint: server.hostKey.fingerprint, algorithm: server.hostKey.algorithm }, health: this.health.get(server.id) || { status: 'unknown', checkedAt: null }, createdAt: server.createdAt, updatedAt: server.updatedAt };
  }

  list() { return this.store.servers.map((server) => this.publicServer(server)); }

  async scan(input, owner) {
    const now = Date.now();
    for (const [id, value] of this.scans) if (value.expiresAt < now) this.scans.delete(id);
    if ([...this.scans.values()].filter((value) => value.owner === owner).length >= 5) throw fail('rate_limited', 'Too many active SSH scans', 429);
    const hostResult = validateHost(input?.host); const portResult = validatePort(input?.port ?? 22);
    if (!hostResult.valid) throw fail('invalid_host', hostResult.errors.join('; '));
    if (!portResult.valid) throw fail('invalid_port', portResult.errors.join('; '));
    let addresses; try { addresses = await dns.lookup(hostResult.value, { all: true, verbatim: true }); } catch { throw fail('dns_failed', 'Host could not be resolved', 422); }
    const allowed = [...new Map(addresses.map((entry) => [entry.address, entry])).values()].slice(0, 4).filter((entry) => this.allowPrivate || !isPrivateAddress(entry.address));
    if (!allowed.length) throw fail('target_not_allowed', 'Target address is private or reserved', 403);
    const candidates = [];
    for (const entry of allowed) {
      const result = await run('/usr/bin/ssh-keyscan', ['-T', '5', '-p', String(portResult.value), '-t', 'ed25519,ecdsa,rsa', entry.address], { timeoutMs: 7000, maxBytes: 32768 });
      if (result.timedOut) continue;
      for (const line of result.stdout.split(/\r?\n/)) {
        if (!line || line.startsWith('#')) continue;
        const parts = line.trim().split(/\s+/);
        if (parts.length < 3 || !['ssh-ed25519', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521', 'ssh-rsa'].includes(parts[1])) continue;
        const item = { candidateId: crypto.randomUUID(), address: entry.address, family: entry.family, algorithm: parts[1], publicKey: parts[2], fingerprint: fingerprint(parts[2]) };
        if (!candidates.some((candidate) => candidate.address === item.address && candidate.fingerprint === item.fingerprint)) candidates.push(item);
      }
    }
    if (!candidates.length) throw fail('ssh_unreachable', 'No SSH host key was received', 502);
    const scanId = crypto.randomUUID(); const expiresAt = Date.now() + 5 * 60 * 1000;
    this.scans.set(scanId, { owner, host: hostResult.value, port: portResult.value, candidates, expiresAt });
    return { scanId, host: hostResult.value, port: portResult.value, expiresAt, candidates: candidates.map(({ candidateId, address, family, algorithm, fingerprint: keyFingerprint }) => ({ candidateId, address, family, algorithm, fingerprint: keyFingerprint })) };
  }

  async connect(serverId, connection, hostKey, credentials) {
    fs.mkdirSync(this.runtimeDir, { recursive: true, mode: 0o700 });
    const temp = fs.mkdtempSync(path.join(this.runtimeDir, 'ssh-'));
    fs.chmodSync(temp, 0o700);
    const alias = `oc-vds-${serverId}`; const knownHosts = path.join(temp, 'known_hosts');
    fs.writeFileSync(knownHosts, `${alias} ${hostKey.algorithm} ${hostKey.publicKey}\n`, { mode: 0o600 });
    let identityFile; let executable = '/usr/bin/ssh'; let secret; let stdioSecret = false;
    const args = ['-F', '/dev/null', '-T', '-p', String(connection.port), '-l', connection.username, '-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${knownHosts}`, '-o', 'GlobalKnownHostsFile=/dev/null', '-o', `HostKeyAlias=${alias}`, '-o', 'CheckHostIP=no', '-o', 'UpdateHostKeys=no', '-o', 'CanonicalizeHostname=no', '-o', 'ProxyCommand=none', '-o', 'ProxyJump=none', '-o', 'IdentityAgent=none', '-o', 'ForwardAgent=no', '-o', 'ClearAllForwardings=yes', '-o', 'PermitLocalCommand=no', '-o', 'ConnectTimeout=8', '-o', 'ConnectionAttempts=1'];
    if (credentials.password) {
      if (!fs.existsSync('/usr/bin/sshpass')) throw fail('ssh_dependency_missing', 'sshpass is required for password authentication', 503);
      executable = '/usr/bin/sshpass'; secret = credentials.password; stdioSecret = true;
      args.unshift('-d', '3', '-P', 'assword:', '/usr/bin/ssh');
      args.push('-o', 'BatchMode=no', '-o', 'PreferredAuthentications=password', '-o', 'PubkeyAuthentication=no', '-o', 'KbdInteractiveAuthentication=no', '-o', 'NumberOfPasswordPrompts=1');
    } else {
      identityFile = path.join(temp, 'identity'); fs.writeFileSync(identityFile, credentials.privateKey, { mode: 0o600 });
      args.push('-i', identityFile, '-o', 'IdentitiesOnly=yes', '-o', 'PreferredAuthentications=publickey', '-o', 'PasswordAuthentication=no', '-o', 'KbdInteractiveAuthentication=no');
      if (credentials.passphrase) { if (!fs.existsSync('/usr/bin/sshpass')) throw fail('ssh_dependency_missing', 'sshpass is required for encrypted private keys', 503); executable = '/usr/bin/sshpass'; secret = credentials.passphrase; stdioSecret = true; args.unshift('-d', '3', '-P', 'Enter passphrase for key', '/usr/bin/ssh'); args.push('-o', 'BatchMode=no'); }
      else args.push('-o', 'BatchMode=yes');
    }
    args.push(connection.address);
    try {
      let result = await run(executable, [...args, 'sh', '-s'], { input: LINUX_PROBE, secret, stdioSecret, timeoutMs: 20000, maxBytes: 65536 });
      if (result.code === 0) return parseLinux(result.stdout);
      result = await run(executable, [...args, 'powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { input: WINDOWS_PROBE, secret, stdioSecret, timeoutMs: 25000, maxBytes: 65536 });
      if (result.code === 0) return parseWindows(result.stdout);
      if (result.timedOut) throw fail('ssh_timeout', 'SSH connection timed out', 504);
      if (/permission denied/i.test(result.stderr)) throw fail('ssh_auth_failed', 'SSH authentication failed', 422);
      throw fail('ssh_protocol_error', 'SSH probe failed', 502);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  }

  async create(input, owner) {
    const scan = this.scans.get(input?.hostKeyConfirmation?.scanId);
    if (!scan || scan.owner !== owner || scan.expiresAt < Date.now()) throw fail('host_key_scan_expired', 'SSH host key scan expired', 409);
    const candidate = scan.candidates.find((item) => item.candidateId === input.hostKeyConfirmation.candidateId);
    const fingerprintResult = validateFingerprint(input.hostKeyConfirmation.confirmedFingerprint);
    if (!candidate || !fingerprintResult.valid || candidate.fingerprint !== fingerprintResult.value) throw fail('host_key_confirmation_failed', 'SSH fingerprint confirmation failed', 409);
    const credentialResult = validateCredentials(input.credential);
    if (!credentialResult.valid) throw fail('invalid_credential', credentialResult.errors.join('; '));
    const serverId = crypto.randomUUID(); const platform = ['auto', 'ubuntu', 'windows'].includes(input.connection?.platform) ? input.connection.platform : 'auto';
    const connection = { platform, host: scan.host, address: candidate.address, port: scan.port, username: safeUsername(input.connection?.username) };
    const metrics = await this.connect(serverId, connection, candidate, credentialResult.value);
    if (platform !== 'auto' && metrics.platform !== platform) throw fail('platform_mismatch', `Expected ${platform}, detected ${metrics.platform}`, 422);
    connection.platform = metrics.platform;
    const now = new Date().toISOString();
    const server = { id: serverId, name: safeText(input.name, 'name'), environment: ['production', 'staging', 'development'].includes(input.environment) ? input.environment : 'production', note: safeText(input.note, 'note', 500, true), connection, hostKey: { algorithm: candidate.algorithm, publicKey: candidate.publicKey, fingerprint: candidate.fingerprint, verifiedAt: now }, authType: credentialResult.value.password ? 'password' : 'privateKey', credential: encryptCredentials(credentialResult.value, serverId, this.key), createdAt: now, updatedAt: now };
    const nextStore = { ...this.store, servers: [...this.store.servers, server] }; writeJsonStoreSync(this.storeFile, nextStore); this.store = nextStore; this.scans.delete(input.hostKeyConfirmation.scanId);
    this.health.set(serverId, { status: 'online', checkedAt: now, latencyMs: null, metrics, errorCode: null });
    return this.publicServer(server);
  }

  async probe(id) {
    const server = this.store.servers.find((item) => item.id === id); if (!server) throw fail('vds_not_found', 'VDS not found', 404);
    const started = Date.now();
    try {
      const metrics = await this.connect(server.id, server.connection, server.hostKey, decryptCredentials(server.credential, server.id, this.key));
      const health = { status: 'online', checkedAt: new Date().toISOString(), latencyMs: Date.now() - started, metrics, errorCode: null }; this.health.set(id, health); return health;
    } catch (error) {
      const health = { status: 'offline', checkedAt: new Date().toISOString(), latencyMs: Date.now() - started, metrics: null, errorCode: error.code || 'ssh_error' }; this.health.set(id, health); throw error;
    }
  }

  delete(id) {
    const index = this.store.servers.findIndex((item) => item.id === id); if (index < 0) throw fail('vds_not_found', 'VDS not found', 404);
    const nextStore = { ...this.store, servers: this.store.servers.filter((item) => item.id !== id) }; writeJsonStoreSync(this.storeFile, nextStore); this.store = nextStore; this.health.delete(id);
  }
}

module.exports = { LINUX_PROBE, WINDOWS_PROBE, VdsService, fail, fingerprint, isPrivateAddress, parseLinux, parseWindows, run };
