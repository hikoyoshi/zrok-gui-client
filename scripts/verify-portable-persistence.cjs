async function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function main() {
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
  const state = await evaluate('window.zrokDesktop.getState()');
  const matches = state.profiles.filter((p) => p.name === 'Verification Public 49181');
  console.log('PERSISTED_MATCHES', matches.length, JSON.stringify({ dataDir: state.dataDir, profiles: state.profiles.map((p) => ({ id: p.id, name: p.name, type: p.type, target: p.target })) }));
  if (!matches.length) throw new Error('Saved profile was not loaded after portable restart');
  for (const profile of matches) await evaluate(`window.zrokDesktop.deleteProfile(${JSON.stringify(profile.id)})`);
  const after = await evaluate('window.zrokDesktop.getState()');
  if (after.profiles.some((p) => p.name === 'Verification Public 49181')) throw new Error('Verification profile cleanup failed');
  ws.close();
  console.log('PORTABLE_PERSISTENCE_OK');
}
main().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
