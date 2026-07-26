const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { VdsService } = require('./lib/vds-service.cjs');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 8082);
const LISTEN_HOST = process.env.LISTEN_HOST || '0.0.0.0';
const LEGACY_PIN = String(process.env.OPENCODE_PIN || '');
const AUTH_FILE = process.env.OPENCODE_AUTH_FILE || '/etc/opencode-console-auth.json';
const SESSION_MS = Number(process.env.SESSION_MS || 3600000);
const TERMINAL_URL = process.env.TERMINAL_URL || '/terminal/';
const MOBILE_URL = process.env.MOBILE_URL || '/mobile/';
const TERMINAL_PROXY_PORT = Number(process.env.TERMINAL_PORT || 8081);
const MOBILE_PROXY_PORT = Number(process.env.MOBILE_PORT || 8083);
const RELEASE_ARCHIVE = path.join(ROOT, 'releases', 'opencode-console-v3.zip');
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 32 };
const sessions = new Map();
const attempts = new Map();
const terminalSockets = new Map();
let authState;
let vdsService;
let previousCpu = null;

function securityHeaders(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  };
  if (req.headers['x-forwarded-proto'] === 'https') headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  return headers;
}

function json(req, res, status, data, headers = {}) { res.writeHead(status, { ...securityHeaders(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(data)); }
function text(req, res, status, data, headers = {}) { res.writeHead(status, { ...securityHeaders(req), 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(data); }
function redirect(req, res, location, headers = {}) { res.writeHead(302, { ...securityHeaders(req), Location: location, 'Cache-Control': 'no-store', ...headers }); res.end(); }
function command(file, args = [], fallback = '') { try { return execFileSync(file, args, { timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || fallback; } catch { return fallback; } }
function pinIsValid(pin) { return typeof pin === 'string' && /^[0-9]{4,32}$/.test(pin); }
function deriveSecret(value, salt, params = SCRYPT) { return crypto.scryptSync(value, salt, params.keylen, { N: params.N, r: params.r, p: params.p, maxmem: 96 * 1024 * 1024 }); }
function secretRecord(value) { const salt = crypto.randomBytes(16); return { salt: salt.toString('base64'), hash: deriveSecret(value, salt).toString('base64'), ...SCRYPT }; }
function matchesSecret(value, record) { try { if (typeof value !== 'string' || !record?.salt || !record?.hash) return false; const actual = deriveSecret(value, Buffer.from(record.salt, 'base64'), record); const expected = Buffer.from(record.hash, 'base64'); return actual.length === expected.length && crypto.timingSafeEqual(actual, expected); } catch { return false; } }
function writeAuthState(state) { fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true, mode: 0o700 }); const temp = `${AUTH_FILE}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`; fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 }); fs.renameSync(temp, AUTH_FILE); fs.chmodSync(AUTH_FILE, 0o600); }
function readAuthState() {
  try {
    const state = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf8'));
    if (state?.version === 1 && (state.pin?.hash || state.setup?.hash)) return state;
    throw new Error(`Invalid auth state: ${AUTH_FILE}`);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (pinIsValid(LEGACY_PIN) || /^[0-9]{4,5}$/.test(LEGACY_PIN)) { const state = { version: 1, algorithm: 'scrypt', pin: secretRecord(LEGACY_PIN), createdAt: new Date().toISOString(), migratedFromEnv: true }; writeAuthState(state); return state; }
  throw new Error(`Auth state is not initialized: ${AUTH_FILE}. Run install-vds.sh or initialize setup explicitly.`);
}
function auth() { if (!authState) authState = readAuthState(); return authState; }
function getCookie(req, name) { return (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || null; }
function closeTerminalSockets(token) { const sockets = terminalSockets.get(token); if (!sockets) return; for (const socket of sockets) socket.destroy(); terminalSockets.delete(token); }
function session(req) { const token = getCookie(req, 'oc_session'); const value = token && sessions.get(token); if (!value) return null; if (Date.now() - value.createdAt > SESSION_MS) { sessions.delete(token); closeTerminalSockets(token); return null; } return value; }
function cookie(req, token, maxAge) { const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''; return `oc_session=${token}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}; Path=/${secure}`; }
function createSession(req) { const token = crypto.randomBytes(32).toString('base64url'); const value = { id: crypto.randomUUID(), csrf: crypto.randomBytes(32).toString('base64url'), createdAt: Date.now() }; sessions.set(token, value); return { token, value, header: cookie(req, token, Math.floor(SESSION_MS / 1000)) }; }
function sameOrigin(req) { const origin = req.headers.origin; if (!origin) return true; const proto = req.headers['x-forwarded-proto'] || 'http'; return origin === `${proto}://${req.headers.host}`; }
function mutationAllowed(req, currentSession, setup = false) { if (!sameOrigin(req) || req.headers['sec-fetch-site'] === 'cross-site') return false; if (setup) return true; const provided = req.headers['x-csrf-token']; return typeof provided === 'string' && currentSession && provided.length === currentSession.csrf.length && crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(currentSession.csrf)); }

function readBody(req, maxBytes = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > maxBytes) return reject(Object.assign(new Error('body_too_large'), { status: 413 }));
    if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return reject(Object.assign(new Error('json_required'), { status: 415 }));
    let chunks = []; let size = 0; let done = false;
    const fail = (error) => { if (done) return; done = true; chunks = []; reject(error); };
    req.on('data', (chunk) => { if (done) return; size += chunk.length; if (size > maxBytes) { fail(Object.assign(new Error('body_too_large'), { status: 413 })); req.resume(); return; } chunks.push(chunk); });
    req.on('end', () => { if (done) return; done = true; try { resolve(size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(Object.assign(new Error('invalid_json'), { status: 400 })); } });
    req.on('error', fail);
  });
}

function rateAllowed(key, limit = 8, windowMs = 10 * 60 * 1000) { const now = Date.now(); const recent = (attempts.get(key) || []).filter((time) => now - time < windowMs); attempts.set(key, recent); return recent.length < limit; }
function recordFailure(key) { attempts.set(key, [...(attempts.get(key) || []), Date.now()]); }
function validName(name) { return typeof name === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(name); }
function cpuPercent() {
  const current = os.cpus().reduce((summary, cpu) => {
    const total = Object.values(cpu.times).reduce((sum, value) => sum + value, 0);
    summary.idle += cpu.times.idle; summary.total += total; return summary;
  }, { idle: 0, total: 0 });
  if (!previousCpu) { previousCpu = current; return 0; }
  const totalDelta = current.total - previousCpu.total; const idleDelta = current.idle - previousCpu.idle; previousCpu = current;
  return totalDelta > 0 ? Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 100))) : 0;
}
function getInfo() {
  const total = os.totalmem(); const used = total - os.freemem(); const disk = command('df', ['-h', '/']).split('\n')[1] || ''; const parts = disk.trim().split(/\s+/); const tmuxSessions = command('tmux', ['list-sessions', '-F', '#{session_name}'], '').split('\n').filter(Boolean);
  return { hostname: os.hostname(), uptime: `${Math.floor(os.uptime() / 86400)}d ${Math.floor(os.uptime() / 3600) % 24}h`, kernel: os.release(), cpu: os.cpus()[0]?.model || 'unknown', cpu_pct: cpuPercent(), cores: os.cpus().length, load: os.loadavg().map((value) => value.toFixed(2)).join(' '), mem_total: `${Math.round(total / 1073741824)}G`, mem_used: `${Math.round(used / 107374182.4) / 10}G`, mem_pct: total ? Math.round(used / total * 100) : 0, disk: parts.length >= 5 ? `${parts[2]} / ${parts[1]} (${parts[4]})` : 'unknown', disk_pct: Number.parseInt(parts[4], 10) || 0, sessions: tmuxSessions, docker: command('docker', ['ps', '--format', '{{.Names}}'], '').split('\n').filter(Boolean).slice(0, 3), fail2ban: command('fail2ban-client', ['status', 'sshd'], '').match(/Total banned:\s+(\d+)/)?.[1] || '0', ufw: command('ufw', ['status'], '').split('\n').filter((line) => /ALLOW/.test(line)).length, lynis: '?' };
}
function sessionAction(action, name) { const args = action === 'create' ? ['new-session', '-d', '-s', name, '-n', 'main', 'bash'] : ['kill-session', '-t', name]; try { execFileSync('tmux', args, { timeout: 5000, stdio: 'ignore' }); return true; } catch { return false; } }
function staticFile(req, res, pathname) { const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''); const file = path.resolve(DIST, requested); if ((!file.startsWith(`${DIST}${path.sep}`) && file !== path.join(DIST, 'index.html')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false; const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' }; res.writeHead(200, { ...securityHeaders(req), 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': pathname === '/' ? 'no-cache' : 'public, max-age=31536000, immutable' }); fs.createReadStream(file).pipe(res); return true; }
function getVds() { if (!vdsService) vdsService = new VdsService(); return vdsService; }

function terminalTarget(pathname) {
  if (pathname === '/terminal' || pathname.startsWith('/terminal/')) return { port: TERMINAL_PROXY_PORT, base: '/terminal' };
  if (pathname === '/mobile' || pathname.startsWith('/mobile/')) return { port: MOBILE_PROXY_PORT, base: '/mobile' };
  return null;
}

function proxyTerminal(req, res, target) {
  const headers = { ...req.headers, 'x-opencode-auth': 'authenticated' };
  delete headers.cookie;
  const upstream = http.request({ host: '127.0.0.1', port: target.port, method: req.method, path: req.url, headers }, (upstreamResponse) => {
    const responseHeaders = {
      ...upstreamResponse.headers,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    };
    delete responseHeaders['set-cookie'];
    res.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
    upstreamResponse.pipe(res);
  });
  upstream.on('error', () => { if (!res.headersSent) json(req, res, 502, { error: 'terminal_unavailable' }); else res.destroy(); });
  req.pipe(upstream);
}

function proxyTerminalUpgrade(req, socket, head) {
  let target;
  try { target = terminalTarget(new URL(req.url, 'http://localhost').pathname); }
  catch { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return; }
  const token = getCookie(req, 'oc_session');
  if (!target || !sameOrigin(req) || req.headers['sec-fetch-site'] === 'cross-site' || !session(req)) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
  const headers = { ...req.headers, 'x-opencode-auth': 'authenticated' };
  delete headers.cookie;
  const upstream = http.request({ host: '127.0.0.1', port: target.port, method: req.method, path: req.url, headers });
  upstream.on('upgrade', (upstreamResponse, upstreamSocket, upstreamHead) => {
    const lines = [`HTTP/${upstreamResponse.httpVersion} ${upstreamResponse.statusCode} ${upstreamResponse.statusMessage}`];
    for (const [name, value] of Object.entries(upstreamResponse.headers)) {
      if (Array.isArray(value)) value.forEach((item) => lines.push(`${name}: ${item}`));
      else if (value !== undefined) lines.push(`${name}: ${value}`);
    }
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head.length) upstreamSocket.write(head);
    if (upstreamHead.length) socket.write(upstreamHead);
    const sockets = terminalSockets.get(token) || new Set(); sockets.add(socket); terminalSockets.set(token, sockets);
    socket.once('close', () => { sockets.delete(socket); if (!sockets.size) terminalSockets.delete(token); });
    upstreamSocket.pipe(socket).pipe(upstreamSocket);
  });
  upstream.on('response', (upstreamResponse) => { socket.end(`HTTP/1.1 ${upstreamResponse.statusCode || 502} Bad Gateway\r\nConnection: close\r\n\r\n`); });
  upstream.on('error', () => socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'));
  upstream.end();
}

async function serve(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); const pathname = url.pathname; const currentSession = session(req);
  if (pathname === '/api/auth' && req.method === 'GET') return json(req, res, 200, { auth: Boolean(currentSession), csrfToken: currentSession?.csrf || null });
  if (pathname === '/api/setup/status' && req.method === 'GET') { const state = auth(); return json(req, res, 200, { setupRequired: Boolean(state.setup), expired: Boolean(state.setup && state.setup.expiresAt < Date.now()), expiresAt: state.setup?.expiresAt || null, local: { hostname: os.hostname(), platform: process.platform, architecture: process.arch } }); }
  if (pathname === '/api/setup' && req.method === 'POST') {
    if (!mutationAllowed(req, null, true)) return json(req, res, 403, { error: 'origin_rejected' });
    const ip = req.socket.remoteAddress || 'unknown'; const rateKey = `setup:${ip}`; if (!rateAllowed(rateKey)) return json(req, res, 429, { error: 'rate_limited' }, { 'Retry-After': '600' });
    try { const body = await readBody(req); const state = auth(); if (!state.setup) return json(req, res, 409, { error: 'setup_complete' }); if (!pinIsValid(body.pin) || body.pin !== body.confirmPin) return json(req, res, 400, { error: 'invalid_pin' }); if (state.setup.expiresAt < Date.now() || !matchesSecret(body.code, state.setup)) { recordFailure(rateKey); return json(req, res, 401, { error: 'invalid_setup_code' }); } attempts.delete(rateKey); const next = { version: 1, algorithm: 'scrypt', pin: secretRecord(body.pin), createdAt: state.createdAt, configuredAt: new Date().toISOString() }; writeAuthState(next); authState = next; const created = createSession(req); return json(req, res, 200, { ok: true, csrfToken: created.value.csrf }, { 'Set-Cookie': created.header }); } catch (error) { return json(req, res, error.status || 400, { error: error.message || 'invalid_request' }); }
  }
  if (pathname === '/api/login' && req.method === 'POST') {
    if (!mutationAllowed(req, null, true)) return json(req, res, 403, { error: 'origin_rejected' });
    const ip = req.socket.remoteAddress || 'unknown'; const rateKey = `login:${ip}`; if (!rateAllowed(rateKey)) return json(req, res, 429, { error: 'rate_limited' }, { 'Retry-After': '600' });
    try { const body = await readBody(req); if (!matchesSecret(body.pin, auth().pin)) { recordFailure(rateKey); return json(req, res, 401, { error: 'invalid_pin' }); } attempts.delete(rateKey); const created = createSession(req); return json(req, res, 200, { ok: true, csrfToken: created.value.csrf }, { 'Set-Cookie': created.header }); } catch (error) { return json(req, res, error.status || 400, { error: error.message || 'invalid_request' }); }
  }
  if (pathname === '/download/opencode-console-v3.zip' && req.method === 'GET') { if (!fs.existsSync(RELEASE_ARCHIVE)) return text(req, res, 404, 'Release archive not found'); res.writeHead(200, { ...securityHeaders(req), 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="opencode-console-v3.zip"', 'Content-Length': fs.statSync(RELEASE_ARCHIVE).size, 'Cache-Control': 'no-cache' }); return fs.createReadStream(RELEASE_ARCHIVE).pipe(res); }
  if (!currentSession) return pathname.startsWith('/api/') ? json(req, res, 401, { error: 'unauthorized' }) : staticFile(req, res, pathname) ? undefined : text(req, res, 404, 'Not found');
  if (pathname === '/api/logout' && req.method === 'POST') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); const token = getCookie(req, 'oc_session'); if (token) { sessions.delete(token); closeTerminalSockets(token); } return json(req, res, 200, { ok: true }, { 'Set-Cookie': cookie(req, '', 0) }); }
  if (pathname === '/api/info' && req.method === 'GET') return json(req, res, 200, getInfo());
  const terminalProxy = terminalTarget(pathname);
  if (terminalProxy && pathname !== '/terminal') return proxyTerminal(req, res, terminalProxy);
  if (pathname === '/api/sessions' && req.method === 'POST') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); try { const body = await readBody(req); if (!validName(body.name)) return json(req, res, 400, { error: 'invalid_session_name' }); if (getInfo().sessions.includes(body.name)) return json(req, res, 200, { ok: true, name: body.name, exists: true }); if (!sessionAction('create', body.name)) return json(req, res, 500, { error: 'session_create_failed' }); return json(req, res, 201, { ok: true, name: body.name }); } catch (error) { return json(req, res, error.status || 400, { error: error.message || 'invalid_request' }); } }
  const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)$/); if (sessionMatch && req.method === 'DELETE') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); const name = decodeURIComponent(sessionMatch[1]); if (!validName(name)) return json(req, res, 400, { error: 'invalid_session_name' }); if (!sessionAction('delete', name)) return json(req, res, 404, { error: 'session_not_found' }); return json(req, res, 200, { ok: true }); }
  if (pathname === '/api/vds' && req.method === 'GET') return json(req, res, 200, { servers: getVds().list() });
  if (pathname === '/api/vds/host-key-scans' && req.method === 'POST') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); try { return json(req, res, 200, await getVds().scan(await readBody(req), currentSession.id)); } catch (error) { return json(req, res, error.status || 500, { error: error.code || 'server_error' }); } }
  if (pathname === '/api/vds' && req.method === 'POST') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); try { return json(req, res, 201, await getVds().create(await readBody(req, 128 * 1024), currentSession.id)); } catch (error) { return json(req, res, error.status || 500, { error: error.code || 'server_error' }); } }
  const vdsMatch = pathname.match(/^\/api\/vds\/([0-9a-f-]+)(?:\/(probe))?$/i); if (vdsMatch && vdsMatch[2] === 'probe' && req.method === 'POST') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); try { return json(req, res, 200, await getVds().probe(vdsMatch[1])); } catch (error) { return json(req, res, error.status || 500, { error: error.code || 'server_error' }); } } if (vdsMatch && !vdsMatch[2] && req.method === 'DELETE') { if (!mutationAllowed(req, currentSession)) return json(req, res, 403, { error: 'csrf_failed' }); try { getVds().delete(vdsMatch[1]); return json(req, res, 200, { ok: true }); } catch (error) { return json(req, res, error.status || 500, { error: error.code || 'server_error' }); } }
  if (pathname === '/terminal') { const target = url.searchParams.get('mobile') === '1' ? MOBILE_URL : TERMINAL_URL; const separator = target.includes('?') ? '&' : '?'; return redirect(req, res, `${target}${separator}arg=${encodeURIComponent(url.searchParams.get('arg') || '')}`); }
  if (staticFile(req, res, pathname)) return;
  return text(req, res, 404, 'Not found');
}

function initSetup(code) { if (typeof code !== 'string' || code.length < 8) throw new Error('setup code must contain at least 8 characters'); if (fs.existsSync(AUTH_FILE)) throw new Error(`auth state already exists: ${AUTH_FILE}`); writeAuthState({ version: 1, algorithm: 'scrypt', setup: { ...secretRecord(code), expiresAt: Date.now() + 24 * 60 * 60 * 1000 }, createdAt: new Date().toISOString() }); }
function initPin(pin) { if (!pinIsValid(pin)) throw new Error('PIN must contain 4-32 digits'); if (fs.existsSync(AUTH_FILE)) return false; writeAuthState({ version: 1, algorithm: 'scrypt', pin: secretRecord(pin), createdAt: new Date().toISOString(), configuredAt: new Date().toISOString() }); return true; }

if (require.main === module) {
  if (process.argv[2] === '--init-setup') { let value = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (chunk) => { value += chunk; }); process.stdin.on('end', () => { try { initSetup(value.trim() || process.argv[3]); process.exit(0); } catch (error) { console.error(error.message); process.exit(1); } }); return; }
  if (process.argv[2] === '--init-pin') { try { initPin(process.argv[3]); process.exit(0); } catch (error) { console.error(error.message); process.exit(1); } }
  auth();
  const server = http.createServer((req, res) => serve(req, res).catch((error) => { console.error(`[HTTP] ${error.code || error.message}`); if (!res.headersSent) json(req, res, 500, { error: 'server_error' }); else res.destroy(); }));
  server.on('upgrade', proxyTerminalUpgrade);
  server.requestTimeout = 30000; server.headersTimeout = 10000; server.keepAliveTimeout = 5000;
  server.listen(PORT, LISTEN_HOST, () => console.log(`OpenCode Console on ${LISTEN_HOST}:${PORT}`));
}

module.exports = { createSession, deriveSecret, initPin, initSetup, matchesSecret, pinIsValid, readBody, secretRecord, serve };
