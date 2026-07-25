const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

function collectFiles(relativePath, predicate) {
  const absolute = path.join(root, relativePath);
  const stat = fs.statSync(absolute);
  if (stat.isFile()) return predicate(absolute) ? [absolute] : [];
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(absolute, entry.name);
    if (entry.isDirectory()) return collectFiles(path.relative(root, child), predicate);
    return entry.isFile() && predicate(child) ? [child] : [];
  });
}

test('active production sources contain no known default credentials or constant PIN', () => {
  const files = [
    path.join(root, 'web-server.cjs'),
    ...collectFiles('lib', (file) => file.endsWith('.cjs')),
    ...collectFiles('src', (file) => /\.(?:js|jsx|ts|tsx)$/.test(file)),
    ...collectFiles('deploy', (file) => file.endsWith('.service')),
    ...['start-dashboard.sh', 'ttyd-run.sh', 'ttyd-run-mobile.sh', 'ttyd-menu.sh', 'install-vds.sh', 'update-vds.sh'].map((file) => path.join(root, file)),
  ];
  const forbidden = [
    { name: 'default admin credentials', pattern: /admin\s*:\s*admin/i },
    { name: 'known default password', pattern: new RegExp(['nexus', '2024'].join(''), 'i') },
    { name: 'constant PIN assignment', pattern: /\bconst\s+PIN\s*=/ },
  ];

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const rule of forbidden) {
      assert.doesNotMatch(source, rule.pattern, `${path.relative(root, file)} contains ${rule.name}`);
    }
  }
});

test('ttyd wrappers bind only to loopback and require the proxy authentication header', () => {
  for (const wrapper of ['ttyd-run.sh', 'ttyd-run-mobile.sh']) {
    const source = read(wrapper);
    assert.match(source, /exec \/usr\/bin\/ttyd\b/, wrapper);
    assert.match(source, /(?:^|\s)-i\s+127\.0\.0\.1(?:\s|$)/m, `${wrapper} must bind to loopback`);
    assert.match(source, /(?:^|\s)-H\s+X-OpenCode-Auth(?:\s|$)/m, `${wrapper} must require the proxy auth header`);
    assert.doesNotMatch(source, /(?:^|\s)-i\s+(?:0\.0\.0\.0|::)(?:\s|$)/m, `${wrapper} must not bind publicly`);
  }
});

test('terminal HTTP and WebSocket proxies stay on loopback and inject authentication', () => {
  const source = read('web-server.cjs');
  const loopbackTargets = source.match(/http\.request\(\{ host: '127\.0\.0\.1'/g) || [];
  const authHeaders = source.match(/'x-opencode-auth': 'authenticated'/g) || [];

  assert.equal(loopbackTargets.length, 2, 'both HTTP and WebSocket terminal proxies must use loopback');
  assert.equal(authHeaders.length, 2, 'both HTTP and WebSocket terminal proxies must inject authentication');
  assert.match(source, /delete headers\.cookie/);
  assert.match(source, /if \(!target \|\| !sameOrigin\(req\).*!session\(req\)\)/);
});

test('web server source defines the complete browser security header contract', () => {
  const source = read('web-server.cjs');
  for (const header of [
    'X-Content-Type-Options',
    'X-Frame-Options',
    'Referrer-Policy',
    'Permissions-Policy',
    'Cross-Origin-Opener-Policy',
    'Content-Security-Policy',
    'Strict-Transport-Security',
  ]) {
    assert.match(source, new RegExp(`['"]${header}['"]`), header);
  }
  assert.match(source, /frame-ancestors 'none'/);
  assert.match(source, /object-src 'none'/);
  assert.match(source, /base-uri 'none'/);
});

test('all state-changing HTTP routes are present behind origin and CSRF checks', () => {
  const source = read('web-server.cjs');
  const routeContracts = [
    ["pathname === '/api/setup'", "req.method === 'POST'"],
    ["pathname === '/api/login'", "req.method === 'POST'"],
    ["pathname === '/api/logout'", "req.method === 'POST'"],
    ["pathname === '/api/sessions'", "req.method === 'POST'"],
    ["sessionMatch", "req.method === 'DELETE'"],
    ["pathname === '/api/vds/host-key-scans'", "req.method === 'POST'"],
    ["pathname === '/api/vds'", "req.method === 'POST'"],
    ["vdsMatch[2] === 'probe'", "req.method === 'POST'"],
    ["!vdsMatch[2]", "req.method === 'DELETE'"],
  ];

  for (const fragments of routeContracts) {
    for (const fragment of fragments) assert.equal(source.includes(fragment), true, `missing route contract fragment: ${fragment}`);
  }

  assert.match(source, /function sameOrigin\(/);
  assert.match(source, /req\.headers\['sec-fetch-site'\] === 'cross-site'/);
  assert.match(source, /req\.headers\['x-csrf-token'\]/);
  assert.match(source, /crypto\.timingSafeEqual/);
  assert.equal((source.match(/if \(!mutationAllowed\(req/g) || []).length, 9, 'every mutating route must call mutationAllowed');
});
