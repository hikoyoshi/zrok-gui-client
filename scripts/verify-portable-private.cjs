async function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
const http = require('http');

function startLocalServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => res.end('zrok desktop functional verification ok'));
    server.once('error', reject);
    server.listen(49181, '127.0.0.1', () => resolve(server));
  });
}
async function connect() {
  let targets;
  for (let i = 0; i < 30; i++) {
    try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); if (targets.length) break; } catch (_) {}
    await sleep(500);
  }
  if (!targets || !targets.length) throw new Error('No CDP targets');
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => { const msg = JSON.parse(event.data); if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  function send(method, params = {}) { return new Promise((resolve) => { const msgId = ++id; pending.set(msgId, resolve); ws.send(JSON.stringify({ id: msgId, method, params })); }); }
  await send('Runtime.enable');
  async function evaluate(expression) { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.text || 'eval failed'); return r.result.result.value; }
  return { ws, evaluate };
}

async function main() {
  const server = await startLocalServer();
  const { ws, evaluate } = await connect();
  const provider = await evaluate(`window.zrokDesktop.saveProfile({type:'private-share', name:'Verification Private Provider 49181', target:'127.0.0.1:49181'})`);
  if (!provider.ok) throw new Error(`provider save failed ${JSON.stringify(provider)}`);
  const providerId = provider.profile.id;
  const providerStart = await evaluate(`window.zrokDesktop.startProfile(${JSON.stringify(providerId)})`);
  console.log('PRIVATE_PROVIDER_START', JSON.stringify({ ok: providerStart.ok, message: providerStart.message, stdout: (providerStart.stdout || '').slice(0, 200), stderr: (providerStart.stderr || '').slice(0, 200) }));
  if (!providerStart.ok) throw new Error(`provider start failed ${JSON.stringify(providerStart)}`);
  let state;
  let p;
  let token;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    state = await evaluate('window.zrokDesktop.getState()');
    p = state.profiles.find((x) => x.id === providerId);
    token = p && p.shareTokens && p.shareTokens[0];
    if (p && p.status === 'running' && token) break;
  }
  console.log('PRIVATE_PROVIDER_STATE', JSON.stringify({ status: p && p.status, token, pid: p && p.pid }));
  if (!p || p.status !== 'running' || !token) throw new Error('private provider did not expose share token');

  const access = await evaluate(`window.zrokDesktop.saveProfile({type:'private-access', name:'Verification Private Access 49182', shareToken:${JSON.stringify(token)}, bind:'127.0.0.1:49182'})`);
  if (!access.ok) throw new Error(`access save failed ${JSON.stringify(access)}`);
  const accessId = access.profile.id;
  const accessStart = await evaluate(`window.zrokDesktop.startProfile(${JSON.stringify(accessId)})`);
  console.log('PRIVATE_ACCESS_START', JSON.stringify({ ok: accessStart.ok, message: accessStart.message, stdout: (accessStart.stdout || '').slice(0, 200), stderr: (accessStart.stderr || '').slice(0, 200) }));
  if (!accessStart.ok) throw new Error(`access start failed ${JSON.stringify(accessStart)}`);
  await sleep(8000);
  let response;
  let text = '';
  for (let i = 0; i < 12; i++) {
    response = await fetch('http://127.0.0.1:49182/');
    text = await response.text();
    if (response.status === 200 && text.includes('zrok desktop functional verification ok')) break;
    await sleep(2500);
  }
  console.log('PRIVATE_ACCESS_FETCH', response.status, text.slice(0, 120));
  if (!text.includes('zrok desktop functional verification ok')) throw new Error('private access did not proxy local server');

  await evaluate(`window.zrokDesktop.stopProfile(${JSON.stringify(accessId)})`);
  await sleep(1000);
  await evaluate(`window.zrokDesktop.stopProfile(${JSON.stringify(providerId)})`);
  await sleep(2000);
  await evaluate(`window.zrokDesktop.deleteProfile(${JSON.stringify(accessId)})`);
  await evaluate(`window.zrokDesktop.deleteProfile(${JSON.stringify(providerId)})`);
  ws.close();
  server.close();
  console.log('PORTABLE_PRIVATE_PROVIDER_ACCESS_OK', token);
}
main().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
