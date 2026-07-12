const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  validateReservedName,
  validateTarget,
  parseShareTokens,
  parseShareTableTokens,
  parseReservedNames,
  normalizeReservedNameItems,
  createProfile,
  buildZrokArgs,
  createConfigStore,
  sanitizeSensitiveText,
  isSafeRetryCommand,
  isAlreadyAbsentDelete
} = require('../src/main/core.cjs');

test('validateReservedName accepts safe zrok names', () => {
  assert.deepEqual(validateReservedName('my-demo-123'), { ok: true, value: 'my-demo-123' });
});

test('validateReservedName rejects unsafe names', () => {
  assert.equal(validateReservedName('-bad').ok, false);
  assert.equal(validateReservedName('BadUpper').ok, false);
  assert.equal(validateReservedName('bad_underscore').ok, false);
});

test('validateTarget accepts host port and normalizes numeric port', () => {
  assert.deepEqual(validateTarget('127.0.0.1:03000'), { ok: true, value: '127.0.0.1:3000', host: '127.0.0.1', port: 3000 });
});

test('validateTarget rejects invalid ports', () => {
  assert.equal(validateTarget('127.0.0.1:99999').ok, false);
  assert.equal(validateTarget('127.0.0.1:notaport').ok, false);
});

test('parseShareTokens extracts zrok endpoint tokens', () => {
  const text = 'access at abc123xyz9.shares.zrok.io and abc123xyz9.shares.zrok.io';
  assert.deepEqual(parseShareTokens(text), ['abc123xyz9']);
});

test('parseShareTokens extracts private access command token', () => {
  const text = 'allow other to access your share with the following command:\nzrok2 access private cijtw5d65eux';
  assert.deepEqual(parseShareTokens(text), ['cijtw5d65eux']);
});

test('parseShareTokens extracts private token from JSON escaped newline log', () => {
  const text = `{"msg":"allow other to access your share with the following command:\\nzrok2 access private 0fd4z3166rug"}`;
  assert.deepEqual(parseShareTokens(text), ['0fd4z3166rug']);
});

test('parseShareTableTokens extracts only the matching row from multiple shares', () => {
  const text = [
    '│ other123 │ other-demo.shares.zrok.io │ public │ proxy │ http://127.0.0.1:4000 │',
    '│ matching123 │ example-demo.shares.zrok.io │ public │ proxy │ http://127.0.0.1:3000 │'
  ].join('\n');
  assert.deepEqual(parseShareTableTokens(text, { target: '127.0.0.1:3000' }), ['matching123']);
});

test('parseShareTableTokens does not return unrelated endpoint tokens', () => {
  const text = [
    'access at unrelated-demo.shares.zrok.io',
    '│ matching123 │ example-demo.shares.zrok.io │ public │ proxy │ http://127.0.0.1:3000 │'
  ].join('\n');
  assert.deepEqual(parseShareTableTokens(text, { target: '127.0.0.1:3000' }), ['matching123']);
});

test('parseShareTableTokens matches a reserved-name row without returning other rows', () => {
  const text = [
    '│ other123 │ other-demo.shares.zrok.io │ public │ proxy │ http://127.0.0.1:4000 │',
    '│ matching123 │ example-demo.shares.zrok.io │ public │ proxy │ http://127.0.0.1:3000 │'
  ].join('\n');
  assert.deepEqual(parseShareTableTokens(text, { reservedName: 'example-demo' }), ['matching123']);
});

test('sanitizeSensitiveText masks enable and private share tokens', () => {
  const text = 'zrok enable enable-token-123 zrok2 access private private-token-456 delete share private-token-456';
  const sanitized = sanitizeSensitiveText(text);
  assert.equal(sanitized.includes('enable-token-123'), false);
  assert.equal(sanitized.includes('private-token-456'), false);
  assert.match(sanitized, /enable \*{4}/i);
  assert.match(sanitized, /access private \*{4}/i);
});

test('isSafeRetryCommand allows reads and idempotent deletes but not creates', () => {
  assert.equal(isSafeRetryCommand(['version']), true);
  assert.equal(isSafeRetryCommand(['overview']), true);
  assert.equal(isSafeRetryCommand(['list', 'shares']), true);
  assert.equal(isSafeRetryCommand(['delete', 'share', 'abc123xyz9']), true);
  assert.equal(isSafeRetryCommand(['delete', 'name', 'example-demo']), true);
  assert.equal(isSafeRetryCommand(['enable', 'enable-token-123', '--headless']), false);
  assert.equal(isSafeRetryCommand(['create', 'name', 'example-demo']), false);
});

test('isAlreadyAbsentDelete recognizes safe delete reconciliation', () => {
  assert.equal(isAlreadyAbsentDelete(['delete', 'share', 'abc123xyz9'], 'share not found'), true);
  assert.equal(isAlreadyAbsentDelete(['delete', 'name', 'example-demo'], 'name does not exist'), true);
  assert.equal(isAlreadyAbsentDelete(['create', 'name', 'example-demo'], 'name not found'), false);
});

test('parseReservedNames extracts example overview names', () => {
  const text = ['example-demo.shares.zrok.io', 'my-demo.shares.zrok.io'].join('\n');
  assert.deepEqual(parseReservedNames(text), ['example-demo', 'my-demo']);
});


test('createProfile validates and builds public service profile', () => {
  const profile = createProfile({ name: 'Local App', target: 'localhost:5173', reservedName: 'local-app' });
  assert.equal(profile.name, 'Local App');
  assert.equal(profile.target, 'localhost:5173');
  assert.equal(profile.reservedName, 'local-app');
  assert.equal(profile.type, 'public-service');
  assert.ok(profile.id.startsWith('profile_'));
});

test('createProfile supports private share provider', () => {
  const profile = createProfile({ type: 'private-share', name: 'Private API', target: '127.0.0.1:8080' });
  assert.equal(profile.type, 'private-share');
  assert.equal(profile.target, '127.0.0.1:8080');
  assert.deepEqual(buildZrokArgs(profile), ['share', 'private', '127.0.0.1:8080', '--headless']);
});

test('createProfile supports private access consumer', () => {
  const profile = createProfile({ type: 'private-access', name: 'Access Partner', shareToken: 'abc123xyz9', bind: '127.0.0.1:9191' });
  assert.equal(profile.type, 'private-access');
  assert.equal(profile.shareToken, 'abc123xyz9');
  assert.deepEqual(buildZrokArgs(profile), ['access', 'private', 'abc123xyz9', '--bind', '127.0.0.1:9191', '--headless']);
});

test('buildZrokArgs supports public reserved name', () => {
  const profile = createProfile({ name: 'Local App', target: 'localhost:5173', reservedName: 'local-app' });
  assert.deepEqual(buildZrokArgs(profile), ['share', 'public', 'localhost:5173', '-n', 'public:local-app', '--headless']);
});

test('config store persists profile CRUD', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zrok-mvp-test-'));
  const store = createConfigStore(path.join(dir, 'config.json'));
  const created = store.upsertProfile({ name: 'A', target: '127.0.0.1:3000', reservedName: 'a-demo' });
  assert.equal(store.listProfiles().length, 1);
  const updated = store.upsertProfile({ ...created, name: 'B' });
  assert.equal(updated.name, 'B');
  assert.equal(store.listProfiles()[0].name, 'B');
  store.deleteProfile(created.id);
  assert.equal(store.listProfiles().length, 0);
});

test('normalizeReservedNameItems creates cached URL records', () => {
  const items = normalizeReservedNameItems(['z-demo', 'a-demo', 'z-demo'], '2026-01-01T00:00:00.000Z');
  assert.deepEqual(items, [
    { name: 'a-demo', url: 'https://a-demo.shares.zrok.io', lastSeenAt: '2026-01-01T00:00:00.000Z' },
    { name: 'z-demo', url: 'https://z-demo.shares.zrok.io', lastSeenAt: '2026-01-01T00:00:00.000Z' }
  ]);
});

test('config store persists reserved names cache', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zrok-names-test-'));
  const store = createConfigStore(path.join(dir, 'config.json'));
  const saved = store.updateReservedNames(['my-demo']);
  assert.equal(saved.items[0].name, 'my-demo');
  assert.equal(store.read().reservedNames.items[0].url, 'https://my-demo.shares.zrok.io');
  assert.ok(store.read().reservedNames.lastSyncedAt);
});

test('config store removes reserved names and clears profile references', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zrok-remove-name-test-'));
  const store = createConfigStore(path.join(dir, 'config.json'));
  store.updateReservedNames(['my-demo', 'keep-demo']);
  store.upsertProfile({ name: 'A', target: '127.0.0.1:3000', reservedName: 'my-demo' });
  const updated = store.removeReservedName('my-demo');
  assert.deepEqual(updated.items.map((item) => item.name), ['keep-demo']);
  assert.equal(store.read().profiles[0].reservedName, '');
});

test('config store has bundled zrok defaults for beginner UI', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zrok-settings-test-'));
  const store = createConfigStore(path.join(dir, 'config.json'));
  const config = store.read();
  assert.equal(config.settings.zrokBinaryMode, 'bundled');
  assert.equal(config.settings.customZrokBinaryPath, '');
  assert.equal(config.settings.language, '');
});
