const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { checkHttpEndpoint } = require('../src/main/health.cjs');

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const { port } = server.address();
    await run(`http://127.0.0.1:${port}/`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('health probe uses GET when a backend does not implement HEAD', async () => {
  const methods = [];
  await withServer((request, response) => {
    methods.push(request.method);
    response.writeHead(request.method === 'HEAD' ? 501 : 200);
    response.end('healthy');
  }, async (url) => {
    assert.deepEqual(await checkHttpEndpoint(url), { ok: true, statusCode: 200 });
  });
  assert.deepEqual(methods, ['GET']);
});

test('health probe still reports a real GET server failure', async () => {
  await withServer((_request, response) => {
    response.writeHead(503);
    response.end('unavailable');
  }, async (url) => {
    assert.deepEqual(await checkHttpEndpoint(url), {
      ok: false,
      reason: 'gateway-unavailable',
      statusCode: 503
    });
  });
});
