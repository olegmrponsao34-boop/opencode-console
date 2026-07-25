'use strict';

const assert = require('node:assert/strict');

const baseURL = process.env.SMOKE_URL || 'http://127.0.0.1:8082';
const pin = process.env.SMOKE_PIN;
if (!pin) throw new Error('SMOKE_PIN is required');

async function request(path, options = {}) {
  const response = await fetch(`${baseURL}${path}`, { redirect: 'manual', ...options });
  const text = await response.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { response, body, cookie: response.headers.get('set-cookie')?.split(';')[0] || '' };
}

(async () => {
  const unauthenticated = await request('/api/info');
  assert.equal(unauthenticated.response.status, 401, 'private API must reject anonymous users');

  const crossSite = await request('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://attacker.example', 'Sec-Fetch-Site': 'cross-site' },
    body: JSON.stringify({ pin }),
  });
  assert.equal(crossSite.response.status, 403, 'cross-site login must be rejected');

  const wrongType = await request('/api/login', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: pin });
  assert.equal(wrongType.response.status, 415, 'non-JSON login must be rejected');

  const login = await request('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.equal(login.response.status, 200, 'valid PIN must authenticate');
  assert.match(login.cookie, /^oc_session=/);

  const auth = await request('/api/auth', { headers: { Cookie: login.cookie } });
  assert.equal(auth.body.auth, true);
  assert.ok(auth.body.csrfToken);

  const missingCsrf = await request('/api/sessions', { method: 'POST', headers: { Cookie: login.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'smoke' }) });
  assert.equal(missingCsrf.response.status, 403, 'mutation without CSRF must fail');

  const injection = await request('/api/sessions', { method: 'POST', headers: { Cookie: login.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.body.csrfToken }, body: JSON.stringify({ name: '../;rm' }) });
  assert.equal(injection.response.status, 400, 'shell-like session name must fail');

  const terminal = await request('/terminal/', { headers: { Cookie: login.cookie } });
  assert.equal(terminal.response.status, 200, 'authenticated terminal HTML must load');
  assert.match(String(terminal.response.headers.get('content-type')), /text\/html/);

  const logout = await request('/api/logout', { method: 'POST', headers: { Cookie: login.cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': auth.body.csrfToken }, body: '{}' });
  assert.equal(logout.response.status, 200);

  const revoked = await request('/api/info', { headers: { Cookie: login.cookie } });
  assert.equal(revoked.response.status, 401, 'logout must revoke the session');

  console.log('HTTP smoke passed: anonymous, attacker, authenticated user, terminal, logout');
})().catch((error) => { console.error(error); process.exit(1); });
