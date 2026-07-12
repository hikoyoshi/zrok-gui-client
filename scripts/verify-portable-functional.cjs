async function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function getPage() {
  let targets;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9333/json');
      targets = await res.json();
      if (targets.length) break;
    } catch (_) {}
    await sleep(500);
  }
  if (!targets || !targets.length) throw new Error('No CDP targets');
  return targets.find((t) => t.type === 'page') || targets[0];
}

async function connect(page) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  function send(method, params = {}) {
    return new Promise((resolve) => {
      const msgId = ++id;
      pending.set(msgId, resolve);
      ws.send(JSON.stringify({ id: msgId, method, params }));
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
  const page = await getPage();
  const { ws, evaluate } = await connect(page);
  let initial = '';
  for (let i = 0; i < 30; i++) {
    initial = await evaluate('document.body.innerText');
    if (initial.includes('服務') && initial.includes('診斷')) break;
    await sleep(500);
  }
  for (const text of ['服務', '網址', '設定', '診斷', 'Private']) {
    if (!initial.includes(text)) throw new Error(`Missing UI text ${text}`);
  }

  const save = await evaluate(`window.zrokDesktop.saveProfile({type:'public-service', name:'Verification Public 49181', target:'127.0.0.1:49181', reservedName:''})`);
  if (!save.ok) throw new Error(`save failed ${JSON.stringify(save)}`);
  const profileId = save.profile.id;
  console.log('SAVED_PROFILE', profileId);

  const started = await evaluate(`window.zrokDesktop.startProfile(${JSON.stringify(profileId)})`);
  console.log('START_RESULT', JSON.stringify({ ok: started.ok, message: started.message, stdout: (started.stdout || '').slice(0, 200), stderr: (started.stderr || '').slice(0, 200) }));
  if (!started.ok) throw new Error(`start failed ${JSON.stringify(started)}`);

  await sleep(7000);
  const state = await evaluate('window.zrokDesktop.getState()');
  const profile = state.profiles.find((p) => p.id === profileId);
  console.log('PROFILE_AFTER_7S', JSON.stringify({ status: profile && profile.status, url: profile && profile.url, pid: profile && profile.pid, dataDir: state.dataDir }));
  if (!profile || profile.status !== 'running') throw new Error('profile did not stay running');

  const stopped = await evaluate(`window.zrokDesktop.stopProfile(${JSON.stringify(profileId)})`);
  if (!stopped.ok) throw new Error(`stop failed ${JSON.stringify(stopped)}`);
  await sleep(2000);
  const state2 = await evaluate('window.zrokDesktop.getState()');
  const stoppedProfile = state2.profiles.find((p) => p.id === profileId);
  if (!stoppedProfile || stoppedProfile.status !== 'stopped') throw new Error('profile did not stop cleanly');

  const overview = await evaluate('window.zrokDesktop.overview()');
  if (!overview.account || typeof overview.account.enabled !== 'boolean') throw new Error('overview did not include account status');
  console.log('ACCOUNT_STATUS_OK', JSON.stringify(overview.account).slice(0, 300));

  ws.close();
  console.log('PORTABLE_FUNCTIONAL_PUBLIC_OK', profileId);
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exit(1);
});
