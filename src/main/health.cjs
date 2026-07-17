const http = require('http');
const https = require('https');
const { isServerFailureStatus } = require('./core.cjs');

function checkHttpEndpoint(url, timeoutMs = 8000, classifyServerFailure = true) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      resolve({ ok: false, reason: 'public-unreachable' });
      return;
    }

    const client = parsed.protocol === 'http:' ? http : https;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const request = client.request(parsed, {
      // Browser traffic uses GET. Some valid backends return 5xx for HEAD because
      // they do not implement it, which would make a healthy share look broken.
      method: 'GET',
      headers: { 'user-agent': 'zrok-desktop-health-check/1' }
    }, (response) => {
      const statusCode = Number(response.statusCode || 0);
      response.destroy();
      finish(classifyServerFailure && isServerFailureStatus(statusCode)
        ? { ok: false, reason: 'gateway-unavailable', statusCode }
        : { ok: true, statusCode });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error('Health check timed out')));
    request.once('error', () => finish({ ok: false, reason: 'public-unreachable' }));
    request.end();
  });
}

module.exports = { checkHttpEndpoint };
