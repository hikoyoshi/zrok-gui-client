const test = require('node:test');
const assert = require('node:assert/strict');

const { extractOwnerScopedShareTokens, redactSmokeText } = require('../scripts/zrok-smoke-test.cjs');

test('extracts only the share token from the row matching the local target', () => {
  const listing = [
    '│ token_fixture_123456 │ public-label-abcdef.shares.zrok.io │ public │ proxy │ 127.0.0.1:49180 │',
    '│ unrelated_token_654321 │ unrelated-label.shares.zrok.io │ public │ proxy │ 127.0.0.1:49181 │',
  ].join('\n');

  assert.deepEqual(
    extractOwnerScopedShareTokens(listing, '127.0.0.1:49180'),
    ['token_fixture_123456'],
  );
});

test('redacts share hosts and tokens from smoke diagnostics', () => {
  const raw = 'share token_fixture_123456 public-label-abcdef.shares.zrok.io';
  const safe = redactSmokeText(raw);

  assert.equal(safe.includes('token_fixture_123456'), false);
  assert.equal(safe.includes('public-label-abcdef.shares.zrok.io'), false);
  assert.match(safe, /\[REDACTED\]/);
});
