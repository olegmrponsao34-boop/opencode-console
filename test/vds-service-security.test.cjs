const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const {
  fingerprint,
  isPrivateAddress,
  parseLinux,
  parseWindows,
} = require('../lib/vds-service.cjs');

test('private IPv4 detection covers loopback, link-local, RFC1918, and reserved ranges', () => {
  const privateAddresses = [
    '0.0.0.0',
    '0.255.255.255',
    '10.0.0.0',
    '10.255.255.255',
    '127.0.0.1',
    '127.255.255.255',
    '169.254.0.1',
    '169.254.255.255',
    '172.16.0.0',
    '172.31.255.255',
    '192.168.0.0',
    '192.168.255.255',
    '224.0.0.1',
    '255.255.255.255',
  ];
  const publicAddresses = ['1.1.1.1', '8.8.8.8', '9.255.255.255', '11.0.0.0', '172.15.255.255', '172.32.0.0', '192.167.255.255', '192.169.0.0', '223.255.255.255'];

  for (const address of privateAddresses) assert.equal(isPrivateAddress(address), true, address);
  for (const address of publicAddresses) assert.equal(isPrivateAddress(address), false, address);
});

test('private IPv6 detection covers unspecified, loopback, link-local, and unique-local ranges', () => {
  for (const address of ['::', '::1', 'fe80::1', 'fe9f::1', 'feaf::1', 'febf::1', 'fc00::1', 'fdff::1']) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ['2001:4860:4860::8888', '2606:4700:4700::1111', 'fec0::1']) {
    assert.equal(isPrivateAddress(address), false, address);
  }
});

test('SSH host key fingerprint matches OpenSSH SHA256 formatting', () => {
  const publicKeyBytes = Buffer.from('deterministic SSH host key fixture');
  const publicKey = publicKeyBytes.toString('base64');
  const expected = `SHA256:${crypto.createHash('sha256').update(publicKeyBytes).digest('base64').replace(/=+$/, '')}`;

  assert.equal(fingerprint(publicKey), expected);
  assert.equal(fingerprint(publicKey.replace(/=+$/, '')), expected);
});

test('SSH host key fingerprint rejects empty and malformed base64', () => {
  for (const key of ['', 'not base64', 'AAAA!', 'Zm9']) {
    assert.throws(
      () => fingerprint(key),
      (error) => error.code === 'invalid_host_key' && error.status === 502,
      key,
    );
  }
});

test('service Linux parser extracts bounded inventory and computes percentages', () => {
  const b64 = (value) => Buffer.from(value).toString('base64');
  const output = [
    'login banner before the marker',
    'OCVDS1',
    'platform=ubuntu',
    `hostname_b64=${b64('vds-01')}`,
    `os_b64=${b64('ubuntu')}`,
    `version_b64=${b64('24.04')}`,
    `kernel_b64=${b64('6.8.0-31-generic')}`,
    'uptime=3600',
    'cores=4',
    'load=0.75',
    'mem_total=1000',
    'mem_used=333',
    'disk_total=2000',
    'disk_used=500',
    'disk_pct=25',
  ].join('\n');

  assert.deepEqual(parseLinux(output), {
    platform: 'ubuntu',
    hostname: 'vds-01',
    osName: 'ubuntu',
    osVersion: '24.04',
    kernel: '6.8.0-31-generic',
    uptimeSeconds: 3600,
    cpu: { logical: 4, load1: 0.75 },
    memory: { totalBytes: 1000, usedBytes: 333, percent: 33.3 },
    disk: { mount: '/', totalBytes: 2000, usedBytes: 500, percent: 25 },
  });
});

test('service Linux parser rejects missing markers and invalid numeric metrics', () => {
  assert.throws(() => parseLinux('platform=ubuntu'), (error) => error.code === 'probe_invalid_output' && error.status === 422);
  assert.throws(
    () => parseLinux('OCVDS1\nmem_total=-1\nmem_used=0\ndisk_total=0\ndisk_used=0\nuptime=0\ncores=1\nload=0\ndisk_pct=0'),
    (error) => error.code === 'probe_invalid_output' && /mem_total/.test(error.message),
  );
});

test('service Windows parser validates server type and numeric metrics', () => {
  const value = {
    schema: 1,
    platform: 'windows',
    productType: 3,
    hostname: 'WIN-VDS',
    osName: 'Windows Server 2022',
    osVersion: '10.0.20348',
    uptimeSeconds: 7200,
    cpuLogical: 8,
    memoryTotalBytes: 1000,
    memoryUsedBytes: 251,
    diskTotalBytes: 4000,
    diskUsedBytes: 1000,
  };

  assert.deepEqual(parseWindows(`banner\r\nOCVDS1:${JSON.stringify(value)}\r\n`), {
    platform: 'windows',
    hostname: 'WIN-VDS',
    osName: 'Windows Server 2022',
    osVersion: '10.0.20348',
    kernel: null,
    uptimeSeconds: 7200,
    cpu: { logical: 8, load1: null },
    memory: { totalBytes: 1000, usedBytes: 251, percent: 25.1 },
    disk: { mount: 'system', totalBytes: 4000, usedBytes: 1000, percent: 25 },
  });

  assert.throws(
    () => parseWindows(`OCVDS1:${JSON.stringify({ ...value, productType: 1 })}`),
    (error) => error.code === 'platform_mismatch' && error.status === 422,
  );
  assert.throws(
    () => parseWindows(`OCVDS1:${JSON.stringify({ ...value, memoryUsedBytes: -1 })}`),
    (error) => error.code === 'probe_invalid_output' && error.status === 422,
  );
  assert.throws(() => parseWindows('OCVDS1:{broken'), /invalid JSON/);
});
