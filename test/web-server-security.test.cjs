const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');

const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-web-server-test-'));
process.env.OPENCODE_AUTH_FILE = path.join(temporaryRoot, 'auth', 'state.json');
process.env.OPENCODE_STATE_DIR = path.join(temporaryRoot, 'state');

const {
  createSession,
  deriveSecret,
  initPin,
  matchesSecret,
  pinIsValid,
  readBody,
  secretRecord,
  serve,
} = require('../web-server.cjs');

test.after(() => fs.rmSync(temporaryRoot, { recursive: true, force: true }));

function bodyRequest(headers = {}) {
  const request = new PassThrough();
  request.headers = headers;
  return request;
}

async function dispatch({ url, method = 'GET', headers = {} }) {
  const request = {
    url,
    method,
    headers: { host: 'console.test', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
  };
  const response = {
    statusCode: null,
    headers: null,
    body: '',
    writeHead(statusCode, responseHeaders) {
      this.statusCode = statusCode;
      this.headers = responseHeaders;
    },
    end(value = '') {
      this.body += value;
    },
  };
  await serve(request, response);
  return response;
}

test('scrypt derivation is deterministic and sensitive to value and salt', () => {
  const params = { N: 1024, r: 8, p: 1, keylen: 32 };
  const salt = Buffer.alloc(16, 0x41);
  const first = deriveSecret('correct horse battery staple', salt, params);
  const second = deriveSecret('correct horse battery staple', salt, params);
  const changedValue = deriveSecret('correct horse battery stapler', salt, params);
  const changedSalt = deriveSecret('correct horse battery staple', Buffer.alloc(16, 0x42), params);

  assert.equal(first.length, 32);
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, changedValue);
  assert.notDeepEqual(first, changedSalt);
});

test('secret records use production scrypt parameters and verify without storing plaintext', () => {
  const secret = '73194620';
  const record = secretRecord(secret);

  assert.deepEqual(
    { N: record.N, r: record.r, p: record.p, keylen: record.keylen },
    { N: 32768, r: 8, p: 1, keylen: 32 },
  );
  assert.equal(Buffer.from(record.salt, 'base64').length, 16);
  assert.equal(Buffer.from(record.hash, 'base64').length, 32);
  assert.equal(JSON.stringify(record).includes(secret), false);
  assert.equal(matchesSecret(secret, record), true);
  assert.equal(matchesSecret('73194621', record), false);
  assert.equal(matchesSecret(null, record), false);
  assert.equal(matchesSecret(secret, { ...record, hash: 'not-base64' }), false);
  assert.equal(matchesSecret(secret, { ...record, N: Number.MAX_SAFE_INTEGER }), false);
});

test('PIN validation enforces a digit-only length boundary', () => {
  for (const value of ['0000', '12345678901234567890123456789012']) assert.equal(pinIsValid(value), true, value);
  for (const value of ['123', '123456789012345678901234567890123', '12 34', 'abcd', 1234, null]) assert.equal(pinIsValid(value), false, String(value));
});

test('initPin writes only a scrypt record to a private temporary auth file', () => {
  const authFile = process.env.OPENCODE_AUTH_FILE;
  assert.equal(initPin('482915'), true);
  assert.equal(initPin('482915'), false);

  const state = JSON.parse(fs.readFileSync(authFile, 'utf8'));
  assert.equal(state.algorithm, 'scrypt');
  assert.equal(state.pin.hash.length > 0, true);
  assert.equal(JSON.stringify(state).includes('482915'), false);
  assert.equal(fs.statSync(authFile).mode & 0o777, 0o600);
});

test('readBody accepts chunked JSON up to the exact byte limit', async () => {
  const encoded = Buffer.from(JSON.stringify({ name: 'alpha', enabled: true }));
  const request = bodyRequest({ 'content-type': 'Application/JSON; Charset=UTF-8' });
  const result = readBody(request, encoded.length);

  request.write(encoded.subarray(0, 5));
  request.write(encoded.subarray(5));
  request.end();

  assert.deepEqual(await result, { name: 'alpha', enabled: true });
});

test('readBody returns an empty object for an empty JSON request', async () => {
  const request = bodyRequest({ 'content-type': 'application/json', 'content-length': '0' });
  const result = readBody(request, 16);
  request.end();
  assert.deepEqual(await result, {});
});

test('readBody rejects a declared body larger than the limit before reading', async () => {
  const request = bodyRequest({ 'content-type': 'application/json', 'content-length': '17' });
  await assert.rejects(readBody(request, 16), (error) => error.message === 'body_too_large' && error.status === 413);
});

test('readBody enforces the streamed byte limit even when content-length lies', async () => {
  const request = bodyRequest({ 'content-type': 'application/json', 'content-length': '1' });
  const result = readBody(request, 8);
  request.write(Buffer.from('{"value":'));
  request.end(Buffer.from('123}'));
  await assert.rejects(result, (error) => error.message === 'body_too_large' && error.status === 413);
});

test('readBody rejects non-JSON media types and malformed JSON', async () => {
  const wrongType = bodyRequest({ 'content-type': 'text/plain' });
  await assert.rejects(readBody(wrongType), (error) => error.message === 'json_required' && error.status === 415);

  const malformed = bodyRequest({ 'content-type': 'application/json' });
  const result = readBody(malformed);
  malformed.end('{"unterminated":');
  await assert.rejects(result, (error) => error.message === 'invalid_json' && error.status === 400);
});

test('public auth response carries browser security and no-cache headers', async () => {
  const response = await dispatch({
    url: '/api/auth',
    headers: { 'x-forwarded-proto': 'https' },
  });

  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { auth: false, csrfToken: null });
  assert.equal(response.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(response.headers['X-Frame-Options'], 'DENY');
  assert.equal(response.headers['Referrer-Policy'], 'no-referrer');
  assert.match(response.headers['Permissions-Policy'], /camera=\(\)/);
  assert.equal(response.headers['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.match(response.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.match(response.headers['Strict-Transport-Security'], /max-age=31536000/);
  assert.equal(response.headers['Cache-Control'], 'no-store');
});

test('authenticated mutation rejects missing and cross-site CSRF, then accepts the session token', async () => {
  const created = createSession({ headers: {} });
  const sessionCookie = created.header.split(';', 1)[0];

  const missing = await dispatch({
    url: '/api/logout',
    method: 'POST',
    headers: { cookie: sessionCookie },
  });
  assert.equal(missing.statusCode, 403);
  assert.deepEqual(JSON.parse(missing.body), { error: 'csrf_failed' });

  const crossSite = await dispatch({
    url: '/api/logout',
    method: 'POST',
    headers: {
      cookie: sessionCookie,
      origin: 'https://attacker.test',
      'sec-fetch-site': 'cross-site',
      'x-csrf-token': created.value.csrf,
      'x-forwarded-proto': 'https',
    },
  });
  assert.equal(crossSite.statusCode, 403);

  const accepted = await dispatch({
    url: '/api/logout',
    method: 'POST',
    headers: { cookie: sessionCookie, 'x-csrf-token': created.value.csrf },
  });
  assert.equal(accepted.statusCode, 200);
  assert.deepEqual(JSON.parse(accepted.body), { ok: true });
  assert.match(accepted.headers['Set-Cookie'], /HttpOnly; SameSite=Strict; Max-Age=0; Path=\//);
});

test('HTTPS sessions receive a Secure, HttpOnly, strict same-site cookie', () => {
  const created = createSession({ headers: { 'x-forwarded-proto': 'https' } });
  assert.match(created.header, /^oc_session=[A-Za-z0-9_-]+;/);
  assert.match(created.header, /HttpOnly/);
  assert.match(created.header, /SameSite=Strict/);
  assert.match(created.header, /Secure/);
});
