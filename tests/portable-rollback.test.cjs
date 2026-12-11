const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { hashFile } = require('../src/main/updater.cjs');

test('Windows helper restores original executable when replacement cannot start', {
  skip: process.platform !== 'win32', timeout: 30000
}, async t => {
  await require('../scripts/build-update-helper.cjs')();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portable rollback '));
  const dir = path.join(root, 'data', 'updates');
  fs.mkdirSync(dir, { recursive: true });
  t.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 800));
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  });
  const target = path.join(root, 'desktop.exe');
  const fixture = path.join(process.env.SystemRoot, 'System32', 'whoami.exe');
  fs.copyFileSync(fixture, target);
  const pending = path.join(dir, 'portable.pending');
  // A real short-lived process that exits without the application's ready signal.
  fs.copyFileSync(path.join(process.env.SystemRoot, 'System32', 'hostname.exe'), pending);
  const parent = spawn(process.execPath, ['-e', 'setTimeout(()=>{},15000)'], { windowsHide: true });
  t.after(() => parent.kill());
  const id = require('node:crypto').randomUUID();
  const helper = spawn(path.join(__dirname, '../output/helper/PortableUpdate.exe'), [], {
    windowsHide: true, stdio: 'ignore',
    env: { ...process.env, ZROK_UPDATE_TARGET: target, ZROK_UPDATE_PARENT: String(parent.pid),
      ZROK_UPDATE_ID: id, ZROK_UPDATE_HASH: await hashFile(pending) }
  });
  const exit = once(helper, 'exit');
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, id)); i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(fs.existsSync(path.join(dir, id)));
  fs.writeFileSync(path.join(dir, id + '.go'), '');
  parent.kill();
  assert.equal((await exit)[0], 3);
  assert.ok(fs.existsSync(path.join(dir, 'failed')));
  assert.equal(await hashFile(target), await hashFile(fixture));
});
