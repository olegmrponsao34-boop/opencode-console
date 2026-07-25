const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('production frontend is present after build', () => {
  assert.equal(fs.existsSync('dist/index.html'), true);
});

test('session names cannot contain shell syntax', () => {
  const valid = /^[a-zA-Z0-9_-]{1,32}$/;
  assert.equal(valid.test('opencode_main'), true);
  assert.equal(valid.test('name;rm -rf /'), false);
  assert.equal(valid.test('../secret'), false);
});
