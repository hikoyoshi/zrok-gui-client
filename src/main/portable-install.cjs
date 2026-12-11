const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

function prepareReplacement(target, dir, manifest) {
  const id = randomUUID();
  const stage = path.join(dir, id);
  // Run outside the NSIS extraction directory so the launcher can clean up.
  const helper = path.join(dir, 'PortableUpdate.exe');
  fs.rmSync(helper, { force: true });
  fs.copyFileSync(path.join(process.resourcesPath, 'PortableUpdate.exe'), helper, fs.constants.COPYFILE_EXCL);
  const child = spawn(helper, [], {
    cwd: dir, stdio: 'ignore', windowsHide: true, detached: true,
    env: { ...process.env, ZROK_UPDATE_TARGET: target, ZROK_UPDATE_ID: id,
      ZROK_UPDATE_PARENT: String(process.pid), ZROK_UPDATE_HASH: manifest.sha256 }
  });
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 30000;
    const timer = setInterval(() => {
      if (Date.now() >= deadline) return fail();
      if (!fs.existsSync(stage)) return;
      clearInterval(timer);
      child.removeListener('exit', fail);
      child.unref();
      resolve({
        commit() {
          if (child.exitCode !== null) throw new Error('Updater exited');
          fs.writeFileSync(stage + '.go', '', { flag: 'wx' });
        },
        cancel() {
          child.kill();
          fs.rmSync(stage, { force: true });
        }
      });
    }, 100);
    function fail() {
      clearInterval(timer);
      child.kill();
      reject(new Error('Could not prepare portable update'));
    }
    child.once('error', fail);
    child.once('exit', fail);
  });
}

function acknowledgeReplacement(dir) {
  const id = process.env.ZROK_UPDATE_ID;
  if (!/^[a-f0-9-]{36}$/.test(id)) return;
  const stage = path.join(dir, id);
  if (fs.existsSync(stage + '.go')) fs.writeFileSync(stage + '.ok', '');
  delete process.env.ZROK_UPDATE_ID;
}

module.exports = { prepareReplacement, acknowledgeReplacement };
