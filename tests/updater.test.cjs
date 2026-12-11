const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { ensureConfigShape } = require('../src/main/core.cjs');
const { selectRelease, verifyManifest, signedBytes, portableName, servicesBusy,
  hashFile, streamUpdate } = require('../src/main/updater.cjs');

test('legacy preferences migrate to stable and confirm without enabling disabled checks', () => {
  const { settings } = ensureConfigShape({ settings: { checkForUpdates: false } });
  assert.equal(settings.updateMode, 'confirm');
  assert.equal(settings.updateChannel, 'stable');
  assert.equal(settings.checkForUpdates, false);
  assert.equal(ensureConfigShape({}).settings.checkForUpdates, true);
  assert.equal(ensureConfigShape({ settings: { updateMode: 'invalid' } }).settings.updateMode, 'confirm');
});

const base = 'https://github.com/hikoyoshi/zrok-gui-client/releases/';
function release(version) {
  return {
    tag_name: 'v' + version, html_url: base + 'tag/v' + version, prerelease: version.includes('-'),
    assets: [portableName(version), portableName(version) + '.json'].map(name => ({
      name, browser_download_url: base + 'download/v' + version + '/' + name
    }))
  };
}
test('select highest allowed version with exact EXE and signed metadata paths', () => {
  const stable = release('1.0.0');
  const preview = release('1.1.0-rc.2');
  assert.equal(selectRelease(stable, 'stable').asset, stable.assets[0].browser_download_url);
  assert.throws(() => selectRelease(preview, 'stable'));
  assert.throws(() => selectRelease({ ...preview, prerelease: false }, 'stable'));
  assert.equal(selectRelease([stable, preview, { ...release('2.0.0'), draft: true }], 'preview').version, '1.1.0-rc.2');
  stable.assets[0].browser_download_url = 'https://example.org/test.exe';
  assert.equal(selectRelease(stable, 'stable').asset, null);
  preview.assets.pop();
  assert.equal(selectRelease([preview], 'preview').asset, null);
});

test('signed package binds platform, version, hash and size to a trusted release key', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const m = { version: '1.0.0', size: 10, sha256: '1'.repeat(64) };
  m.signature = crypto.sign(null, signedBytes(m), privateKey).toString('base64');
  assert.equal(verifyManifest(m, m.version, publicKey), m);
  assert.throws(() => verifyManifest(m, m.version));
  assert.throws(() => verifyManifest(m, '2.0.0', publicKey));
  for (const change of [{ size: 11 }, { sha256: '0'.repeat(64) }, { signature: '' }, { version: '2.0.0' }]) {
    assert.throws(() => verifyManifest({ ...m, ...change }, change.version || m.version, publicKey));
  }
});

test('streamed download rejects truncated, oversized, modified and cancelled content', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const m = { size: 4, sha256: crypto.createHash('sha256').update('test').digest('hex') };
  const controller = new AbortController();
  const stream = (value, file) => streamUpdate(Readable.from([Buffer.from(value)]), path.join(dir, file), m, controller.signal, () => {});
  await stream('test', 'good');
  assert.equal(await hashFile(path.join(dir, 'good')), m.sha256);
  for (const bad of ['a', 'test1', 'tttt']) await assert.rejects(stream(bad, bad));
  controller.abort();
  await assert.rejects(stream('test', 'cancelled'));
});

test('active, desired, repairing and in-flight starts independently block updates', () => {
  const empty = new Set();
  const active = new Set(['profile']);
  assert.equal(servicesBusy(empty, empty, empty, 0), false);
  assert.equal(servicesBusy(active, empty, empty, 0), true);
  assert.equal(servicesBusy(empty, active, empty, 0), true);
  assert.equal(servicesBusy(empty, empty, active, 0), true);
  assert.equal(servicesBusy(empty, empty, empty, 1), true);
});
