const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { execFileSync, spawn } = require('node:child_process');
const { VdsService } = require('../lib/vds-service.cjs');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); });
  });
}

function waitForPort(port) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 5000;
    const connect = () => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); resolve(); });
      socket.once('error', () => { socket.destroy(); if (Date.now() > deadline) reject(new Error('temporary sshd did not start')); else setTimeout(connect, 50); });
    };
    connect();
  });
}

test('real OpenSSH key flow pins fingerprint, probes Linux, and stores encrypted credentials', { timeout: 30000 }, async (t) => {
  if (process.platform !== 'linux' || process.getuid?.() !== 0 || !fs.existsSync('/usr/sbin/sshd')) return t.skip('requires root and OpenSSH server');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-vds-sshd-'));
  const hostKey = path.join(directory, 'host_key');
  const clientKey = path.join(directory, 'client_key');
  const authorizedKeys = path.join(directory, 'authorized_keys');
  const config = path.join(directory, 'sshd_config');
  const port = await freePort();
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', hostKey]);
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', clientKey]);
  fs.copyFileSync(`${clientKey}.pub`, authorizedKeys);
  fs.writeFileSync(config, [
    `Port ${port}`,
    'ListenAddress 127.0.0.1',
    `HostKey ${hostKey}`,
    `PidFile ${path.join(directory, 'sshd.pid')}`,
    `AuthorizedKeysFile ${authorizedKeys}`,
    'PasswordAuthentication no',
    'KbdInteractiveAuthentication no',
    'UsePAM no',
    'PermitRootLogin prohibit-password',
    'StrictModes no',
    'LogLevel ERROR',
  ].join('\n'));
  const sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', config], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => { sshd.kill('SIGTERM'); fs.rmSync(directory, { recursive: true, force: true }); });
  await waitForPort(port);

  const service = new VdsService({
    storeFile: path.join(directory, 'store.json'),
    keyFile: path.join(directory, 'vault.key'),
    runtimeDir: path.join(directory, 'runtime'),
    allowPrivate: true,
  });
  const scan = await service.scan({ host: '127.0.0.1', port }, 'test-session');
  assert.ok(scan.candidates.length > 0);
  const candidate = scan.candidates.find((item) => item.algorithm === 'ssh-ed25519') || scan.candidates[0];
  const server = await service.create({
    name: 'Disposable Ubuntu',
    environment: 'development',
    note: 'integration test',
    connection: { platform: 'auto', username: 'root' },
    hostKeyConfirmation: { scanId: scan.scanId, candidateId: candidate.candidateId, confirmedFingerprint: candidate.fingerprint },
    credential: { privateKey: fs.readFileSync(clientKey, 'utf8') },
  }, 'test-session');
  assert.equal(server.connection.platform, 'ubuntu');
  assert.equal(server.health.status, 'online');
  const stored = JSON.parse(fs.readFileSync(path.join(directory, 'store.json'), 'utf8'));
  assert.equal(stored.servers.length, 1);
  assert.doesNotMatch(JSON.stringify(stored), /BEGIN OPENSSH PRIVATE KEY/);
  assert.ok(stored.servers[0].credential.ciphertext);
});
