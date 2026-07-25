const test = require('node:test');
const assert = require('node:assert/strict');

const validation = require('../lib/vds-validation.cjs');

test('host validation accepts IP addresses and normalizes DNS names', () => {
  assert.deepEqual(validation.validateHost('Example.COM'), { valid: true, value: 'example.com' });
  assert.deepEqual(validation.validateHost('sub-domain.example'), { valid: true, value: 'sub-domain.example' });
  assert.deepEqual(validation.validateHost('192.0.2.10'), { valid: true, value: '192.0.2.10' });
  assert.deepEqual(validation.validateHost('2001:db8::10'), { valid: true, value: '2001:db8::10' });
});

test('host validation rejects whitespace, path syntax, and malformed DNS labels', () => {
  const invalidHosts = [
    '',
    ' example.com',
    'example.com ',
    'example.com/path',
    'example.com\\path',
    'example.com.',
    'example..com',
    '-example.com',
    'example-.com',
    `${'a'.repeat(64)}.example`,
    'a'.repeat(254),
    'host\nname',
    null,
  ];

  for (const host of invalidHosts) assert.equal(validation.validateHost(host).valid, false, String(host));
});

test('port validation accepts canonical numeric values only', () => {
  for (const [input, expected] of [[1, 1], [22, 22], [65535, 65535], ['443', 443], ['00022', 22]]) {
    assert.deepEqual(validation.validatePort(input), { valid: true, value: expected });
  }
  for (const port of [0, 65536, -1, 22.5, '22x', ' 22', '', null, undefined]) {
    assert.equal(validation.validatePort(port).valid, false, String(port));
  }
});

test('username validation limits length and shell-sensitive characters', () => {
  for (const username of ['root', '_service', 'user.name-1']) assert.equal(validation.validateUsername(username).valid, true, username);
  for (const username of ['', '-root', 'user@host', 'user name', 'user;id', 'a'.repeat(33), null]) {
    assert.equal(validation.validateUsername(username).valid, false, String(username));
  }
});

test('credential validation requires exactly one supported authentication method', () => {
  const privateKey = '-----BEGIN OPENSSH PRIVATE KEY-----\nZmFrZS1rZXk=\n-----END OPENSSH PRIVATE KEY-----';
  assert.equal(validation.validateCredentials({ password: 'secret' }).valid, true);
  assert.equal(validation.validateCredentials({ privateKey }).valid, true);
  assert.equal(validation.validateCredentials({ privateKey, passphrase: 'secret' }).valid, true);

  const invalid = [
    null,
    [],
    {},
    { password: '', privateKey },
    { password: 'secret', passphrase: 'orphan' },
    { privateKey: 'not PEM' },
    { privateKey, passphrase: '' },
    { password: 'nul\0byte' },
    { password: 'secret', token: 'unknown' },
  ];
  for (const credentials of invalid) assert.equal(validation.validateCredentials(credentials).valid, false, JSON.stringify(credentials));
});

test('fingerprint validation accepts OpenSSH SHA256 and MD5 forms', () => {
  const sha256 = `SHA256:${'A'.repeat(43)}`;
  const md5 = Array.from({ length: 16 }, (_, index) => index.toString(16).padStart(2, '0')).join(':');

  assert.deepEqual(validation.validateFingerprint(sha256), { valid: true, value: sha256 });
  assert.deepEqual(validation.validateFingerprint(md5), { valid: true, value: md5 });
  assert.deepEqual(validation.validateFingerprint(`MD5:${md5}`), { valid: true, value: `MD5:${md5}` });

  for (const value of ['SHA256:short', `${sha256} `, md5.replace(':', ''), '', null]) {
    assert.equal(validation.validateFingerprint(value).valid, false, String(value));
  }
});

test('server validation applies defaults and returns all field failures', () => {
  const valid = validation.validateServer({
    host: 'VDS.Example',
    username: 'operator',
    credentials: { password: 'secret' },
    note: 'preserved',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.value, {
    host: 'vds.example',
    port: 22,
    username: 'operator',
    credentials: { password: 'secret' },
    note: 'preserved',
  });

  const invalid = validation.validateServer({ host: '../host', port: 0, username: 'bad user', credentials: {} });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.length >= 4, true);
  assert.match(invalid.errors.join('\n'), /host/);
  assert.match(invalid.errors.join('\n'), /port/);
  assert.match(invalid.errors.join('\n'), /username/);
  assert.match(invalid.errors.join('\n'), /exactly one/);
});

test('assertion helpers return normalized values and attach validation details', () => {
  assert.equal(validation.assertValidHost('Example.COM'), 'example.com');
  assert.equal(validation.assertValidPort('2222'), 2222);
  assert.throws(
    () => validation.assertValidUsername('bad user'),
    (error) => error instanceof TypeError && error.validation.valid === false && /username is invalid/.test(error.message),
  );
});
