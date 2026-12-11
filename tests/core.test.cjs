const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  validateReservedName,
  validateTarget,
  parseShareTokens,
  captureStartupOutput,
  parseShareTableTokens,
  parseReservedNames,
  normalizeReservedNameItems,
  createProfile,
  buildZrokArgs,
  createConfigStore,
  sanitizeSensitiveText,
  isSafeRetryCommand,
  isAlreadyAbsentDelete,
  repairBackoffMs,
  isGatewayFailureStatus,
  isServerFailureStatus,
  isRemoteHealthReason,
  isRepairableHealthReason,
  remoteProbeBackoffMs,
  compareVersions,
  parseGitHubRelease,
  ensureConfigShape,
  validateZrokShareUrl,
  shouldUseEmbeddedZrokViewer,
  shouldAttachZrokInterstitialHeader
} = require('../src/main/core.cjs');
const {
  containsToken,
  safeDiagnosticText,
  safeError,
  safeResultSummary
} = require('../scripts/verify-portable-private.cjs');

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

test('share output stays bounded and ignores later traffic after startup', () => {
  const runtime = { starting: true, output: '', shareTokens: [] };
  captureStartupOutput(runtime, 'x'.repeat(100000) + '\nexample123.shares.');
  captureStartupOutput(runtime, 'zrok.io\n');
  assert.deepEqual(runtime.shareTokens, ['example123']);
  assert.ok(runtime.output.length <= 32768);
  runtime.starting = false;
  const before = runtime.output;
  for (let i = 0; i < 100000; i++) captureStartupOutput(runtime, 'other1234.shares.zrok.io\n');
  assert.equal(runtime.output, before);
  assert.deepEqual(runtime.shareTokens, ['example123']);
});

test('a split private token is not captured before the delimiter arrives', () => {
  const runtime = { starting: true, output: '', shareTokens: [] };
  captureStartupOutput(runtime, 'zrok2 access private abcdef');
  assert.deepEqual(runtime.shareTokens, []);
  captureStartupOutput(runtime, 'ghi123\n');
  assert.deepEqual(runtime.shareTokens, ['abcdefghi123']);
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

test('sanitizeSensitiveText masks private tokens by command semantics across production log shapes', () => {
  const cases = [
    ['zrok2 access private FAKE_PRIVATE_TOKEN_123', 'FAKE_PRIVATE_TOKEN_123'],
    ['zrok2.exe access private FAKE_PRIVATE_TOKEN_124', 'FAKE_PRIVATE_TOKEN_124'],
    ['CUSTOM-ZROK.EXE access private FAKE_PRIVATE_TOKEN_125', 'FAKE_PRIVATE_TOKEN_125'],
    ['Starting profile "demo": zrok2.exe access private FAKE_PRIVATE_TOKEN_126 --bind 127.0.0.1:9191', 'FAKE_PRIVATE_TOKEN_126'],
    ['CUSTOM-ZROK.EXE ACCESS PRIVATE Fake_Private_Token_127 --bind 127.0.0.1:9191', 'Fake_Private_Token_127'],
    ['access private FAKE_PRIVATE_TOKEN_128 --bind 127.0.0.1:9191', 'FAKE_PRIVATE_TOKEN_128'],
    ['first access private FAKE_PRIVATE_TOKEN_129 then access private FAKE_PRIVATE_TOKEN_130', 'FAKE_PRIVATE_TOKEN_129'],
    ['diagnostic line one\nCUSTOM-ZROK.EXE access private FAKE_PRIVATE_TOKEN_131\ndiagnostic line three', 'FAKE_PRIVATE_TOKEN_131']
  ];

  for (const [text, token] of cases) {
    const sanitized = sanitizeSensitiveText(text);
    assert.equal(sanitized.includes(token), false, `token leaked for: ${text}`);
    assert.match(sanitized, /access private \*{4}/i, `command was not masked for: ${text}`);
  }

  const bound = sanitizeSensitiveText('CUSTOM-ZROK.EXE access private FAKE_PRIVATE_TOKEN_132 --bind 127.0.0.1:9191');
  assert.match(bound, /--bind 127\.0\.0\.1:9191/);
  assert.equal(sanitizeSensitiveText(bound), bound, 'sanitizer must be idempotent');
});

test('sanitizeSensitiveText preserves public commands and existing secret redaction cases', () => {
  const publicText = 'zrok2.exe access public PUBLIC_ENDPOINT_TOKEN --bind 127.0.0.1:9191';
  assert.equal(sanitizeSensitiveText(publicText), publicText);

  const text = 'zrok enable enable-token-133 delete share DELETE_TOKEN_134 backend share BACKEND_TOKEN_135 share token SHARE_TOKEN_136 private token PRIVATE_TOKEN_137';
  const sanitized = sanitizeSensitiveText(text);
  for (const token of ['enable-token-133', 'DELETE_TOKEN_134', 'BACKEND_TOKEN_135', 'SHARE_TOKEN_136', 'PRIVATE_TOKEN_137']) {
    assert.equal(sanitized.includes(token), false, `existing token leaked: ${token}`);
  }
});

test('private verifier emits token-safe summaries and diagnostics', () => {
  const token = 'REAL_PRIVATE_TOKEN_987654';
  const result = { ok: true, pid: 4321, stdout: `zrok2.exe access private ${token}` };
  const summary = safeResultSummary(result, token);
  assert.deepEqual(summary, { ok: true, hasToken: true, pid: 4321 });
  assert.equal(containsToken(summary, token), false);
  assert.equal(JSON.stringify(summary).includes(token), false);
  assert.equal(safeDiagnosticText(`provider failed with ${token}`, token).includes(token), false);
  assert.equal(safeError(new Error(`access output included ${token}`), token).includes(token), false);
});

test('validateZrokShareUrl accepts only the app-owned public share URL shape', () => {
  for (const value of [
    'https://abc123xyz9.shares.zrok.io/',
    'https://my-demo.shares.zrok.io/path?query=1',
    'https://MY-DEMO.shares.zrok.io/path?query=1'
  ]) {
    const result = validateZrokShareUrl(value);
    assert.equal(result.ok, true, value);
    assert.equal(result.host, new URL(value).hostname);
  }
  assert.equal(validateZrokShareUrl('https://MY-DEMO.shares.zrok.io/path').host, 'my-demo.shares.zrok.io');
});

test('validateZrokShareUrl rejects unsafe schemes, hosts, credentials, ports, and lookalikes', () => {
  const invalid = [
    'http://abc123xyz9.shares.zrok.io/',
    'file:///C:/secret.txt',
    'javascript:alert(1)',
    'data:text/html,hello',
    'https://user:pass@abc123xyz9.shares.zrok.io/',
    'https://abc123xyz9.shares.zrok.io:444/',
    'https://shares.zrok.io/',
    'https://foo.bar.shares.zrok.io/',
    'https://foo.shares.zrok.io.evil.example/',
    'https://evil.example/?next=foo.shares.zrok.io',
    'https://foo.shares.zrok.io\u0000/',
    'https://ｅｖｉｌ.shares.zrok.io/',
    'https://xn--evil-9ta.shares.zrok.io/',
    '//foo.shares.zrok.io/path',
    'not a URL'
  ];
  for (const value of invalid) assert.equal(validateZrokShareUrl(value).ok, false, value);
});

test('interstitial setting is default-off and only strict true enables embedded viewer', () => {
  assert.equal(shouldUseEmbeddedZrokViewer({}), false);
  assert.equal(shouldUseEmbeddedZrokViewer({ skipZrokInterstitial: false }), false);
  assert.equal(shouldUseEmbeddedZrokViewer({ skipZrokInterstitial: 'true' }), false);
  assert.equal(shouldUseEmbeddedZrokViewer({ skipZrokInterstitial: 1 }), false);
  assert.equal(shouldUseEmbeddedZrokViewer({ skipZrokInterstitial: null }), false);
  assert.equal(shouldUseEmbeddedZrokViewer({ skipZrokInterstitial: true }), true);
  assert.equal(ensureConfigShape({ settings: {} }).settings.skipZrokInterstitial, false);
  assert.equal(ensureConfigShape({ settings: { skipZrokInterstitial: true } }).settings.skipZrokInterstitial, true);
  assert.equal(ensureConfigShape({ settings: { skipZrokInterstitial: 'true' } }).settings.skipZrokInterstitial, false);
});

test('interstitial header policy allows only exact trusted HTTPS and ordinary WSS hosts', () => {
  const trusted = 'my-demo.shares.zrok.io';
  assert.equal(shouldAttachZrokInterstitialHeader('https://my-demo.shares.zrok.io/', trusted, true), true);
  assert.equal(shouldAttachZrokInterstitialHeader('wss://my-demo.shares.zrok.io/socket', trusted, true), true);
  for (const value of [
    'https://my-demo.shares.zrok.io/',
    'wss://my-demo.shares.zrok.io/socket',
    'https://evil-my-demo.shares.zrok.io/',
    'https://my-demo.shares.zrok.io.evil.example/',
    'https://other-demo.shares.zrok.io/',
    'http://my-demo.shares.zrok.io/',
    'ws://my-demo.shares.zrok.io/socket',
    'https://user:pass@my-demo.shares.zrok.io/',
    'https://my-demo.shares.zrok.io:444/',
    'https://example.com/'
  ]) {
    const expected = value === 'https://my-demo.shares.zrok.io/' || value === 'wss://my-demo.shares.zrok.io/socket';
    assert.equal(shouldAttachZrokInterstitialHeader(value, trusted, true), expected, value);
    assert.equal(shouldAttachZrokInterstitialHeader(value, trusted, false), false, `disabled: ${value}`);
  }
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

test('repair backoff grows exponentially and caps at five minutes', () => {
  assert.equal(repairBackoffMs(1), 5000);
  assert.equal(repairBackoffMs(4), 40000);
  assert.equal(repairBackoffMs(20), 300000);
});

test('gateway health failures include 502, 503, and 504 only', () => {
  assert.equal(isGatewayFailureStatus(502), true);
  assert.equal(isGatewayFailureStatus(503), true);
  assert.equal(isGatewayFailureStatus(504), true);
  assert.equal(isGatewayFailureStatus(429), false);
  assert.equal(isGatewayFailureStatus(500), false);
});

test('health policy never restarts zrok for public or local backend failures', () => {
  assert.equal(isServerFailureStatus(500), true);
  assert.equal(isServerFailureStatus(599), true);
  assert.equal(isServerFailureStatus(429), false);
  assert.equal(isRemoteHealthReason('gateway-unavailable'), true);
  assert.equal(isRemoteHealthReason('public-unreachable'), true);
  assert.equal(isRepairableHealthReason('gateway-unavailable'), false);
  assert.equal(isRepairableHealthReason('public-unreachable'), false);
  assert.equal(isRepairableHealthReason('local-unreachable'), false);
  assert.equal(isRepairableHealthReason('process-exited'), true);
  assert.equal(isRepairableHealthReason('access-listener-unreachable'), true);
});

test('remote outage probes back off from two to fifteen minutes', () => {
  assert.equal(remoteProbeBackoffMs(1), 120000);
  assert.equal(remoteProbeBackoffMs(2), 300000);
  assert.equal(remoteProbeBackoffMs(3), 900000);
  assert.equal(remoteProbeBackoffMs(50), 900000);
});

test('application versions compare without treating prereleases as stable', () => {
  assert.equal(compareVersions('0.2.5', '0.2.4'), 1);
  assert.equal(compareVersions('v0.2.5', '0.2.5'), 0);
  assert.equal(compareVersions('0.2.5-beta.1', '0.2.5'), -1);
  assert.equal(compareVersions('invalid', '0.2.5'), null);
});

test('GitHub release metadata accepts only the verified project release page', () => {
  const release = parseGitHubRelease({
    tag_name: 'v0.2.5',
    name: 'zrok Desktop v0.2.5',
    body: 'Portable release',
    published_at: '2026-07-16T00:00:00Z',
    html_url: 'https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v0.2.5',
    draft: false,
    prerelease: false
  });
  assert.equal(release.version, '0.2.5');
  assert.equal(release.url, 'https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v0.2.5');
  assert.equal(parseGitHubRelease({ ...release, tag_name: 'v0.2.6', html_url: 'https://example.com/releases/v0.2.6' }), null);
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
  assert.equal(config.settings.autoRepair, true);
  assert.equal(config.settings.checkForUpdates, true);
  assert.equal(config.settings.lastUpdateCheckAt, null);
  assert.equal(config.settings.lastNotifiedUpdateVersion, '');
});
