const test = require('node:test');
const assert = require('node:assert/strict');

const probes = require('../lib/vds-probes.cjs');

test('Ubuntu probe command definitions are fixed read-only inventory commands', () => {
  assert.deepEqual(Object.keys(probes.UBUNTU_PROBE_COMMANDS).sort(), ['disk', 'kernel', 'memory', 'osRelease']);
  assert.equal(Object.isFrozen(probes.UBUNTU_PROBE_COMMANDS), true);
  assert.equal(Object.isFrozen(probes.WINDOWS_PROBE_COMMANDS), true);
  assert.equal(probes.PROBE_COMMANDS.ubuntu, probes.UBUNTU_PROBE_COMMANDS);
  assert.equal(probes.PROBE_COMMANDS.windows, probes.WINDOWS_PROBE_COMMANDS);
});

test('parseOsRelease handles comments, unquoted values, and quoted escapes', () => {
  const parsed = probes.parseOsRelease([
    'NAME="Ubuntu"',
    'VERSION_ID="24.04"',
    'ID=ubuntu',
    'PRETTY_NAME="Ubuntu \\"Noble\\""',
    "SINGLE='it''s linux'",
    '# ignored',
    'lowercase=ignored',
    'BROKEN',
  ].join('\n'));

  assert.deepEqual(parsed, {
    NAME: 'Ubuntu',
    VERSION_ID: '24.04',
    ID: 'ubuntu',
    PRETTY_NAME: 'Ubuntu "Noble"',
    SINGLE: "it's linux",
  });
  assert.throws(() => probes.parseOsRelease(null), /must be a string/);
});

test('parseKernel extracts Linux name and release and rejects other output', () => {
  assert.deepEqual(probes.parseKernel('Linux 6.8.0-31-generic x86_64\n'), { name: 'Linux', release: '6.8.0-31-generic' });
  assert.throws(() => probes.parseKernel('Windows NT'), /invalid Linux kernel probe/);
  assert.throws(() => probes.parseKernel('Linux'), /invalid Linux kernel probe/);
});

test('parseDisk converts POSIX df 1K blocks to bytes', () => {
  const parsed = probes.parseDisk([
    'Filesystem 1024-blocks Used Available Capacity Mounted on',
    '/dev/vda1 1000 250 750 25% /',
  ].join('\n'));
  assert.deepEqual(parsed, {
    filesystem: '/dev/vda1',
    sizeBytes: 1024000,
    usedBytes: 256000,
    availableBytes: 768000,
    usedPercent: 25,
    mountpoint: '/',
  });
  assert.throws(() => probes.parseDisk('Filesystem bad output'), /invalid df probe/);
});

test('parseMemory reads byte values from free output', () => {
  const parsed = probes.parseMemory([
    '              total        used        free      shared  buff/cache   available',
    'Mem:     8589934592  2147483648  1073741824  1048576  5368709120  5905580032',
    'Swap:             0           0           0',
  ].join('\n'));
  assert.deepEqual(parsed, {
    totalBytes: 8589934592,
    usedBytes: 2147483648,
    freeBytes: 1073741824,
    sharedBytes: 1048576,
    cacheBytes: 5368709120,
    availableBytes: 5905580032,
  });
  assert.throws(() => probes.parseMemory('Mem: missing fields'), /invalid free probe/);
});

test('Windows JSON parser rejects empty and malformed output', () => {
  assert.deepEqual(probes.parseWindowsJson(' {"ok":true}\r\n'), { ok: true });
  assert.throws(() => probes.parseWindowsJson(''), /empty Windows probe/);
  assert.throws(() => probes.parseWindowsJson('{broken'), /invalid Windows probe JSON/);
  assert.throws(() => probes.parseWindowsJson(Buffer.from('{}')), /must be a string/);
});

test('Windows OS, disk, and memory parsers normalize PowerShell JSON shapes', () => {
  assert.deepEqual(
    probes.parseWindowsOs(JSON.stringify({ Caption: 'Windows Server 2022', Version: '10.0', BuildNumber: 20348 })),
    { caption: 'Windows Server 2022', version: '10.0', buildNumber: '20348', lastBootUpTime: null },
  );
  assert.deepEqual(
    probes.parseWindowsDisks(JSON.stringify([
      { DeviceID: 'C:', Size: '1000', FreeSpace: '250' },
      { DeviceID: 'D:', Size: 2000, FreeSpace: 1500 },
    ])),
    [
      { deviceId: 'C:', sizeBytes: 1000, freeBytes: 250 },
      { deviceId: 'D:', sizeBytes: 2000, freeBytes: 1500 },
    ],
  );
  assert.deepEqual(
    probes.parseWindowsMemory(JSON.stringify({ TotalVisibleMemorySize: '8192', FreePhysicalMemory: 2048 })),
    { totalBytes: 8388608, freeBytes: 2097152 },
  );

  assert.throws(() => probes.parseWindowsOs('{}'), /invalid Windows OS probe/);
  assert.throws(() => probes.parseWindowsDisks('[{"DeviceID":"C:","Size":"bad","FreeSpace":1}]'), /invalid Windows disk probe/);
  assert.throws(() => probes.parseWindowsMemory('{}'), /invalid Windows memory probe/);
});

test('parseProbe dispatches supported probes and rejects unknown combinations', () => {
  assert.deepEqual(probes.parseProbe('ubuntu', 'kernel', 'Linux 6.8.0'), { name: 'Linux', release: '6.8.0' });
  assert.deepEqual(
    probes.parseProbe('windows', 'memory', '{"TotalVisibleMemorySize":1024,"FreePhysicalMemory":512}'),
    { totalBytes: 1048576, freeBytes: 524288 },
  );
  assert.throws(() => probes.parseProbe('ubuntu', 'registry', ''), /unknown probe: ubuntu\/registry/);
  assert.throws(() => probes.parseProbe('other', 'kernel', ''), /unknown probe: other\/kernel/);
});
