'use strict';

const UBUNTU_PROBE_COMMANDS = Object.freeze({
  osRelease: 'cat /etc/os-release',
  kernel: 'uname -sr',
  disk: 'df -Pk /',
  memory: 'free -b',
});

const WINDOWS_PROBE_COMMANDS = Object.freeze({
  os: 'powershell.exe -NoLogo -NoProfile -NonInteractive -Command "Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber,LastBootUpTime | ConvertTo-Json -Compress"',
  disk: 'powershell.exe -NoLogo -NoProfile -NonInteractive -Command "Get-CimInstance Win32_LogicalDisk -Filter \'DriveType=3\' | Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress"',
  memory: 'powershell.exe -NoLogo -NoProfile -NonInteractive -Command "Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory | ConvertTo-Json -Compress"',
});

const PROBE_COMMANDS = Object.freeze({ ubuntu: UBUNTU_PROBE_COMMANDS, windows: WINDOWS_PROBE_COMMANDS });

function parseOsRelease(text) {
  if (typeof text !== 'string') throw new TypeError('os-release output must be a string');
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2];
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\([\\"$`])/g, '$1');
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1).replace(/''/g, "'");
    values[match[1]] = value;
  }
  return values;
}

function parseKernel(text) {
  if (typeof text !== 'string') throw new TypeError('kernel output must be a string');
  const parts = text.trim().split(/\s+/);
  if (parts.length < 2 || parts[0] !== 'Linux') throw new Error('invalid Linux kernel probe');
  return { name: parts[0], release: parts[1] };
}

function parseDisk(text) {
  if (typeof text !== 'string') throw new TypeError('disk output must be a string');
  const line = text.split(/\r?\n/).map((item) => item.trim()).find((item) => item && !/^Filesystem\s/.test(item));
  const match = line && /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/.exec(line);
  if (!match) throw new Error('invalid df probe');
  return { filesystem: match[1], sizeBytes: Number(match[2]) * 1024, usedBytes: Number(match[3]) * 1024, availableBytes: Number(match[4]) * 1024, usedPercent: Number(match[5]), mountpoint: match[6] };
}

function parseMemory(text) {
  if (typeof text !== 'string') throw new TypeError('memory output must be a string');
  const line = text.split(/\r?\n/).find((item) => /^Mem:\s/.test(item.trim()));
  const match = line && /^Mem:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/.exec(line.trim());
  if (!match) throw new Error('invalid free probe');
  return { totalBytes: Number(match[1]), usedBytes: Number(match[2]), freeBytes: Number(match[3]), sharedBytes: Number(match[4]), cacheBytes: Number(match[5]), availableBytes: Number(match[6]) };
}

function parseWindowsJson(text) {
  if (typeof text !== 'string') throw new TypeError('Windows probe output must be a string');
  const trimmed = text.trim();
  if (!trimmed) throw new Error('empty Windows probe');
  try { return JSON.parse(trimmed); } catch { throw new Error('invalid Windows probe JSON'); }
}

function parseWindowsOs(text) {
  const value = parseWindowsJson(text);
  const os = Array.isArray(value) ? value[0] : value;
  if (!os || typeof os !== 'object' || typeof os.Caption !== 'string' || typeof os.Version !== 'string') throw new Error('invalid Windows OS probe');
  return { caption: os.Caption, version: os.Version, buildNumber: os.BuildNumber === undefined ? null : String(os.BuildNumber), lastBootUpTime: os.LastBootUpTime || null };
}

function parseWindowsDisks(text) {
  const value = parseWindowsJson(text);
  const disks = Array.isArray(value) ? value : [value];
  return disks.map((disk) => {
    if (!disk || typeof disk.DeviceID !== 'string' || !Number.isFinite(Number(disk.Size)) || !Number.isFinite(Number(disk.FreeSpace))) throw new Error('invalid Windows disk probe');
    return { deviceId: disk.DeviceID, sizeBytes: Number(disk.Size), freeBytes: Number(disk.FreeSpace) };
  });
}

function parseWindowsMemory(text) {
  const value = parseWindowsJson(text);
  const memory = Array.isArray(value) ? value[0] : value;
  if (!memory || !Number.isFinite(Number(memory.TotalVisibleMemorySize)) || !Number.isFinite(Number(memory.FreePhysicalMemory))) throw new Error('invalid Windows memory probe');
  return { totalBytes: Number(memory.TotalVisibleMemorySize) * 1024, freeBytes: Number(memory.FreePhysicalMemory) * 1024 };
}

function parseProbe(platform, name, output) {
  if (platform === 'ubuntu' && name === 'osRelease') return parseOsRelease(output);
  if (platform === 'ubuntu' && name === 'kernel') return parseKernel(output);
  if (platform === 'ubuntu' && name === 'disk') return parseDisk(output);
  if (platform === 'ubuntu' && name === 'memory') return parseMemory(output);
  if (platform === 'windows' && name === 'os') return parseWindowsOs(output);
  if (platform === 'windows' && name === 'disk') return parseWindowsDisks(output);
  if (platform === 'windows' && name === 'memory') return parseWindowsMemory(output);
  throw new RangeError(`unknown probe: ${platform}/${name}`);
}

module.exports = {
  PROBE_COMMANDS,
  UBUNTU_PROBE_COMMANDS,
  WINDOWS_PROBE_COMMANDS,
  parseDisk,
  parseKernel,
  parseMemory,
  parseOsRelease,
  parseProbe,
  parseWindowsDisks,
  parseWindowsJson,
  parseWindowsMemory,
  parseWindowsOs,
};
