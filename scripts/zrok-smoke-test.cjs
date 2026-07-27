const http = require('http');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const bundledZrok = path.join(__dirname, '..', 'resources', 'bin', 'win32-x64', 'zrok2.exe');
const zrok = process.env.ZROK_BIN || bundledZrok;
const port = Number(process.env.SPIKE_TEST_PORT || 49180);
const target = `127.0.0.1:${port}`;

function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function extractOwnerScopedShareTokens(listText, target) {
  const found = new Set();
  for (const line of listText.split(/\r?\n/)) {
    if (!line.includes(target)) continue;
    const cells = line.split(/[│|]/).map((cell) => cell.trim()).filter(Boolean);
    const shareToken = cells[0];
    if (/^[a-zA-Z0-9._-]{6,}$/.test(shareToken)) found.add(shareToken);
  }
  return Array.from(found);
}

function redactSmokeText(value) {
  return String(value || '')
    .replace(/\b[a-z0-9._-]{8,}\.shares\.zrok\.io\b/gi, '[REDACTED_HOST]')
    .replace(/\b[a-z0-9._-]{8,}\b/gi, '[REDACTED]');
}

async function main() {
  const version = spawnSync(zrok, ['version'], { encoding: 'utf8' });
  if (version.status !== 0) throw new Error(`zrok version failed: ${redactSmokeText(version.stderr)}`);
  console.log('VERSION_OK', version.stdout.split('\n').filter(Boolean).slice(-1)[0]);

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('zrok desktop spike test server ok\n');
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  console.log('LOCAL_SERVER_OK', target);

  const share = spawn(zrok, ['share', 'public', target, '--headless'], { windowsHide: true });
  let output = '';
  share.stdout.on('data', d => { output += d.toString(); });
  share.stderr.on('data', d => { output += d.toString(); });

  await wait(12000);
  const started = !share.killed && share.exitCode === null;
  console.log('SHARE_PROCESS_RUNNING', started, 'pid=' + share.pid);
  console.log('SHARE_OUTPUT_HEAD', redactSmokeText(output).replace(/\s+/g, ' ').slice(0, 500));
  if (!started) throw new Error(`zrok share did not stay running. Output: ${redactSmokeText(output)}`);

  const tokenMatch = output.match(/([a-z0-9]{8,})\.shares\.zrok\.io/i);
  const shareToken = tokenMatch ? tokenMatch[1] : null;

  share.kill();
  await wait(1200);

  let tokensToDelete = shareToken ? [shareToken] : [];
  if (!tokensToDelete.length) {
    const listed = spawnSync(zrok, ['list', 'shares'], { encoding: 'utf8' });
    const listText = `${listed.stdout || ''}\n${listed.stderr || ''}`;
    tokensToDelete = extractOwnerScopedShareTokens(listText, target);
    console.log('DELETE_SHARE_FALLBACK_COUNT', tokensToDelete.length);
  }

  for (const token of tokensToDelete) {
    const deleted = spawnSync(zrok, ['delete', 'share', token], { encoding: 'utf8' });
    if (deleted.status === 0) {
      console.log('DELETE_SHARE_OK', '[REDACTED]');
    } else {
      console.log('DELETE_SHARE_FAILED', '[REDACTED]', redactSmokeText(deleted.stderr || deleted.stdout).replace(/\s+/g, ' ').slice(0, 300));
      throw new Error('Failed to delete the owner-scoped backend share.');
    }
  }

  const after = spawnSync(zrok, ['list', 'shares'], { encoding: 'utf8' });
  const afterText = `${after.stdout || ''}\n${after.stderr || ''}`;
  if (afterText.includes(target)) throw new Error(`Backend share for ${target} still exists after cleanup.`);

  server.close();
  console.log('STOP_OK');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('SMOKE_TEST_FAILED', err.stack || err.message);
    process.exit(1);
  });
}

module.exports = { extractOwnerScopedShareTokens, redactSmokeText };
