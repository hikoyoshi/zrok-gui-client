const http = require('http');
const { sanitizeSensitiveText } = require('../src/main/core.cjs');

const TARGET_PORT = 49181;
const PROVIDER_NAME = 'Verification Private Provider 49181';
const ACCESS_NAME = 'Verification Private Access 49182';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function startLocalServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => res.end('zrok desktop functional verification ok'));
    server.once('error', reject);
    server.listen(TARGET_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function connect() {
  let targets;
  for (let i = 0; i < 30; i++) {
    try {
      targets = await (await fetch('http://127.0.0.1:9333/json')).json();
      if (targets.length) break;
    } catch (_) {}
    await sleep(500);
  }
  if (!targets || !targets.length) throw new Error('No CDP targets');
  const page = targets.find((t) => t.type === 'page') || targets[0];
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
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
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

function containsToken(value, token) {
  if (!token) return false;
  try {
    return JSON.stringify(value).includes(token);
  } catch (_) {
    return String(value || '').includes(token);
  }
}

function safeDiagnosticText(value, token = '') {
  let text = typeof value === 'string' ? value : (value?.message ? String(value.message) : String(value || ''));
  if (token) text = text.split(token).join('[REDACTED]');
  return sanitizeSensitiveText(text).slice(0, 240);
}

function safeError(error, token = '') {
  const message = safeDiagnosticText(error?.message || error, token);
  return message || 'unknown error';
}

function safeResultSummary(result, token = '') {
  return {
    ok: result?.ok === true,
    hasToken: containsToken(result, token),
    pid: Number.isInteger(result?.pid) ? result.pid : null
  };
}

function closeServer(server) {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

async function cleanupProfile(evaluate, id, cleanupErrors) {
  if (!evaluate || !id) return;
  try {
    await evaluate(`window.zrokDesktop.stopProfile(${JSON.stringify(id)})`);
  } catch (_) {
    cleanupErrors.push(`${id}:stop`);
  }
  try {
    await evaluate(`window.zrokDesktop.deleteProfile(${JSON.stringify(id)})`);
  } catch (_) {
    cleanupErrors.push(`${id}:delete`);
  }
}

async function verifyOwnedResources(evaluate, profileIds, token, cleanupErrors) {
  if (!evaluate) return;
  try {
    const state = await evaluate('window.zrokDesktop.getState()');
    if ((state?.profiles || []).some((profile) => profileIds.includes(profile.id))) {
      cleanupErrors.push('test-profile-remains');
    }
  } catch (_) {
    cleanupErrors.push('profile-cleanup-verification');
  }
  if (!token) return;
  try {
    const result = await evaluate('window.zrokDesktop.listShares()');
    const output = `${result?.stdout || ''}\n${result?.stderr || ''}`;
    if (output.includes(token)) cleanupErrors.push('test-backend-share-remains');
  } catch (_) {
    cleanupErrors.push('backend-share-cleanup-verification');
  }
}

async function cleanupOwnedResources({ evaluate, ws, server, providerId, accessId, token }) {
  const cleanupErrors = [];
  await cleanupProfile(evaluate, accessId, cleanupErrors);
  await cleanupProfile(evaluate, providerId, cleanupErrors);
  await verifyOwnedResources(evaluate, [providerId, accessId].filter(Boolean), token, cleanupErrors);
  try {
    if (ws) ws.close();
  } catch (_) {
    cleanupErrors.push('cdp-close');
  }
  try {
    await closeServer(server);
  } catch (_) {
    cleanupErrors.push('local-server-close');
  }
  return cleanupErrors;
}

async function main() {
  let server;
  let ws;
  let evaluate;
  let providerId;
  let accessId;
  let token;
  let primaryError = null;
  let cleanupErrors = [];

  try {
    server = await startLocalServer();
    ({ ws, evaluate } = await connect());

    const provider = await evaluate(`window.zrokDesktop.saveProfile({type:'private-share', name:${JSON.stringify(PROVIDER_NAME)}, target:'127.0.0.1:${TARGET_PORT}'})`);
    console.log('PRIVATE_PROVIDER_START', JSON.stringify(safeResultSummary(provider)));
    if (!provider?.ok || !provider.profile?.id) throw new Error('provider save failed');
    providerId = provider.profile.id;

    const providerStart = await evaluate(`window.zrokDesktop.startProfile(${JSON.stringify(providerId)})`);
    if (!providerStart?.ok) throw new Error('provider start failed');

    let state;
    let profile;
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      state = await evaluate('window.zrokDesktop.getState()');
      profile = (state?.profiles || []).find((item) => item.id === providerId);
      token = profile?.shareTokens?.[0] || '';
      if (profile?.status === 'running' && token) break;
    }
    console.log('PRIVATE_PROVIDER_STATE', JSON.stringify({
      status: profile?.status || 'missing',
      hasToken: Boolean(token),
      pid: Number.isInteger(profile?.pid) ? profile.pid : null
    }));
    if (!profile || profile.status !== 'running' || !token) throw new Error('private provider did not expose a share token');

    const access = await evaluate(`window.zrokDesktop.saveProfile({type:'private-access', name:${JSON.stringify(ACCESS_NAME)}, shareToken:${JSON.stringify(token)}, bind:'127.0.0.1:49182'})`);
    if (!access?.ok || !access.profile?.id) throw new Error('access save failed');
    accessId = access.profile.id;

    const accessStart = await evaluate(`window.zrokDesktop.startProfile(${JSON.stringify(accessId)})`);
    console.log('PRIVATE_ACCESS_START', JSON.stringify(safeResultSummary(accessStart, token)));
    if (!accessStart?.ok) throw new Error('access start failed');

    await sleep(8000);
    let response;
    let markerFound = false;
    for (let i = 0; i < 12; i++) {
      response = await fetch('http://127.0.0.1:49182/');
      const text = await response.text();
      markerFound = text.includes('zrok desktop functional verification ok');
      if (response.status === 200 && markerFound) break;
      await sleep(2500);
    }
    console.log('PRIVATE_ACCESS_FETCH', JSON.stringify({ status: response?.status || 0, markerFound }));
    if (!markerFound) throw new Error('private access did not proxy local server');
  } catch (error) {
    primaryError = error;
  } finally {
    cleanupErrors = await cleanupOwnedResources({ evaluate, ws, server, providerId, accessId, token });
    for (const phase of cleanupErrors) console.error('PRIVATE_CLEANUP_WARNING', phase);
  }

  if (primaryError) throw new Error(safeError(primaryError, token));
  if (cleanupErrors.length) throw new Error(`cleanup incomplete: ${cleanupErrors.join(', ')}`);
  console.log('PORTABLE_PRIVATE_PROVIDER_ACCESS_OK');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('PORTABLE_PRIVATE_PROVIDER_ACCESS_FAILED', safeError(err));
    process.exit(1);
  });
}

module.exports = {
  containsToken,
  safeDiagnosticText,
  safeError,
  safeResultSummary
};
