const http = require('http');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PROFILE_NAME = 'Verification Auto Repair 49183';
const TARGET_PORT = 49183;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getPage() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const response = await fetch('http://127.0.0.1:9333/json');
      const targets = await response.json();
      if (targets.length) return targets.find((target) => target.type === 'page') || targets[0];
    } catch (_) {}
    await sleep(500);
  }
  throw new Error('No CDP targets');
}

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    pending.get(message.id)(message);
    pending.delete(message.id);
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  function send(method, params = {}) {
    return new Promise((resolve) => {
      const messageId = ++id;
      pending.set(messageId, resolve);
      ws.send(JSON.stringify({ id: messageId, method, params }));
    });
  }
  await send('Runtime.enable');
  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (response.result.exceptionDetails) throw new Error(response.result.exceptionDetails.text || 'Runtime.evaluate failed');
    return response.result.result.value;
  }
  return { ws, evaluate };
}

async function main() {
  const backend = http.createServer((request, response) => {
    response.writeHead(request.method === 'HEAD' ? 501 : 200, { 'content-type': 'text/plain' });
    response.end('auto-repair-ok');
  });
  await new Promise((resolve, reject) => {
    backend.once('error', reject);
    backend.listen(TARGET_PORT, '127.0.0.1', resolve);
  });

  let ws;
  let evaluate;
  let profileId;
  try {
    ({ ws, evaluate } = await connect(await getPage()));
    await evaluate('window.zrokDesktop.updateSettings({ autoRepair: true })');
    const updateCheck = await evaluate('window.zrokDesktop.checkForUpdates()');
    if (!updateCheck.ok || !['current', 'available'].includes(updateCheck.update?.status)) {
      throw new Error(`Update check failed: ${JSON.stringify(updateCheck)}`);
    }
    console.log('PORTABLE_UPDATE_CHECK_OK', `current=${updateCheck.update.currentVersion}`, `latest=${updateCheck.update.latestVersion}`);
    const initialState = await evaluate('window.zrokDesktop.getState()');
    const extractionRoot = path.resolve(initialState.zrokCli.bundledPath, '..', '..', '..', '..');
    const fixtureRoot = path.join(__dirname, '..', 'tests', 'fixtures', 'fake-zrok');
    fs.copyFileSync(path.join(fixtureRoot, 'share'), path.join(extractionRoot, 'share'));
    fs.copyFileSync(path.join(fixtureRoot, 'delete'), path.join(extractionRoot, 'delete'));
    const customBinary = await evaluate(`window.zrokDesktop.updateSettings({ zrokBinaryMode: 'custom', customZrokBinaryPath: ${JSON.stringify(process.execPath)} })`);
    if (!customBinary.ok) throw new Error(`Could not select deterministic test binary: ${JSON.stringify(customBinary)}`);
    const existing = await evaluate(`window.zrokDesktop.getState().then((state) => state.profiles.find((profile) => profile.name === ${JSON.stringify(PROFILE_NAME)}))`);
    if (existing) {
      await evaluate(`window.zrokDesktop.stopProfile(${JSON.stringify(existing.id)})`);
      await evaluate(`window.zrokDesktop.deleteProfile(${JSON.stringify(existing.id)})`);
    }

    const saved = await evaluate(`window.zrokDesktop.saveProfile({ type: 'public-service', name: ${JSON.stringify(PROFILE_NAME)}, target: '127.0.0.1:${TARGET_PORT}', reservedName: '', autoStart: false })`);
    if (!saved.ok) throw new Error(`Profile save failed: ${JSON.stringify(saved)}`);
    profileId = saved.profile.id;

    const started = await evaluate(`window.zrokDesktop.startProfile(${JSON.stringify(profileId)})`);
    if (!started.ok) throw new Error(`Profile start failed: ${JSON.stringify(started)}`);
    const oldProfile = started.state.profiles.find((profile) => profile.id === profileId);
    if (!oldProfile?.pid) throw new Error('Started profile did not expose a process ID');
    const oldPid = oldProfile.pid;
    console.log('AUTO_REPAIR_OLD_PID', oldPid);

    let healthyProfile;
    const healthDeadline = Date.now() + 45000;
    while (Date.now() < healthDeadline) {
      const state = await evaluate('window.zrokDesktop.getState()');
      healthyProfile = state.profiles.find((profile) => profile.id === profileId);
      if (healthyProfile?.lastHealthCheckAt) break;
      await sleep(1000);
    }
    if (!healthyProfile?.lastHealthCheckAt || healthyProfile.healthStatus !== 'healthy') {
      throw new Error(`GET health probe did not accept the HEAD-501 backend: ${JSON.stringify(healthyProfile)}`);
    }
    console.log('BROWSER_COMPATIBLE_HEALTH_OK', `status=${healthyProfile.healthStatus}`, `pid=${healthyProfile.pid}`);

    let publicStatus = 0;
    if (oldProfile.url) {
      try {
        const response = await fetch(oldProfile.url, { signal: AbortSignal.timeout(15000) });
        publicStatus = response.status;
        await response.body?.cancel();
      } catch (_) {}
    }
    if (oldProfile.url && (publicStatus === 0 || publicStatus >= 500)) {
      let outageProfile;
      const outageDeadline = Date.now() + 45000;
      while (Date.now() < outageDeadline) {
        const state = await evaluate('window.zrokDesktop.getState()');
        outageProfile = state.profiles.find((profile) => profile.id === profileId);
        if (outageProfile?.healthStatus === 'remote-outage') break;
        await sleep(1000);
      }
      if (outageProfile?.healthStatus !== 'remote-outage' || outageProfile.pid !== oldPid) {
        throw new Error(`Remote outage restarted the profile: ${JSON.stringify(outageProfile)}`);
      }
      console.log('REMOTE_OUTAGE_NO_RESTART_OK', `status=${publicStatus}`, `pid=${outageProfile.pid}`);
    } else {
      console.log('REMOTE_OUTAGE_NOT_REPRODUCED', `status=${publicStatus}`);
    }

    execFileSync('taskkill.exe', ['/PID', String(oldPid), '/T', '/F'], { stdio: 'ignore' });

    let repairedProfile;
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const state = await evaluate('window.zrokDesktop.getState()');
      repairedProfile = state.profiles.find((profile) => profile.id === profileId);
      if (repairedProfile?.status === 'running' && repairedProfile.pid && repairedProfile.pid !== oldPid) break;
      await sleep(1000);
    }
    if (!repairedProfile || repairedProfile.status !== 'running' || repairedProfile.pid === oldPid) {
      throw new Error(`Profile was not repaired: ${JSON.stringify(repairedProfile)}`);
    }
    console.log('AUTO_REPAIR_NEW_PID', repairedProfile.pid);
    console.log('PORTABLE_AUTO_REPAIR_OK', profileId);
  } finally {
    if (evaluate && profileId) {
      try { await evaluate(`window.zrokDesktop.stopProfile(${JSON.stringify(profileId)})`); } catch (_) {}
      try { await evaluate(`window.zrokDesktop.deleteProfile(${JSON.stringify(profileId)})`); } catch (_) {}
    }
    if (evaluate) {
      try { await evaluate("window.zrokDesktop.updateSettings({ zrokBinaryMode: 'bundled', customZrokBinaryPath: '' })"); } catch (_) {}
    }
    if (ws) ws.close();
    await new Promise((resolve) => backend.close(resolve));
  }
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
