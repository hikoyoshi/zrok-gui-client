const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const { pipeline } = require('node:stream/promises');
const { parseGitHubRelease, compareVersions } = require('./core.cjs');

const key = crypto.createPublicKey({ key: require('./update-public.json'), format: 'jwk' });
const repo = 'hikoyoshi/zrok-gui-client';
const api = 'https://api.github.com/repos/' + repo + '/releases';
const maxBytes = 300 * 1024 * 1024;
const portableName = version => 'zrok-desktop-mvp-' + version + '-win-x64-portable.exe';
const signedBytes = m => Buffer.from([portableName(m.version), m.size, m.sha256].join('\n'));

function verifyManifest(m, version, publicKey = key) {
  if (!m || m.version !== version || typeof version !== 'string' || version.length > 64 ||
      !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) ||
      !Number.isSafeInteger(m.size) || m.size < 1 || m.size > maxBytes ||
      typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(m.sha256) ||
      typeof m.signature !== 'string' || m.signature.length !== 88 ||
      !crypto.verify(null, signedBytes(m), publicKey, Buffer.from(m.signature, 'base64'))) {
    throw new Error('Invalid update signature or metadata');
  }
  return m;
}

async function hashFile(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function selectRelease(payload, channel) {
  const preview = channel === 'preview';
  let best;
  for (const entry of preview ? payload : [payload]) {
    const release = parseGitHubRelease(entry, preview);
    if (!release || (best && compareVersions(release.version, best.version) !== 1)) continue;
    const file = portableName(release.version);
    const base = 'https://github.com/' + repo + '/releases/download/v' + release.version + '/';
    const has = name => entry.assets?.some(a => a.name === name && a.browser_download_url === base + name);
    const matchesChannel = !entry.prerelease || release.version.includes('-');
    best = { ...release, asset: matchesChannel && has(file) && has(file + '.json') ? base + file : null };
  }
  if (!best) throw new Error('No valid GitHub release');
  return best;
}

function request(url, signal, redirects = 0) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password || target.port || redirects > 4 ||
        !['api.github.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(target.hostname)) {
      throw new Error('Untrusted update URL');
    }
    const req = https.get(target, { signal, headers: { 'User-Agent': 'zrok-desktop' } }, res => {
      if (res.statusCode === 200) return resolve(res);
      res.destroy();
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        return resolve(request(res.headers.location, signal, redirects + 1));
      }
      reject(new Error('Update server returned HTTP ' + res.statusCode));
    });
    req.once('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Update request timed out')));
  });
}

async function json(url, signal, limit) {
  const response = await request(url, signal);
  let data = '';
  response.setEncoding('utf8');
  for await (const chunk of response) {
    data += chunk;
    if (data.length > limit) throw new Error('Oversized update metadata');
  }
  return JSON.parse(data);
}

async function latest(channel, signal) {
  const url = api + (channel === 'preview' ? '?per_page=30' : '/latest');
  return selectRelease(await json(url, signal, 2097152), channel);
}

async function streamUpdate(source, destination, manifest, signal, progress) {
  let size = 0;
  const hash = crypto.createHash('sha256');
  let last = 0;
  await pipeline(source, async function* (chunks) {
    for await (const chunk of chunks) {
      size += chunk.length;
      if (size > manifest.size) throw new Error('Oversized download');
      hash.update(chunk);
      if (Date.now() - last >= 500) {
        progress(Math.floor(100 * size / manifest.size));
        last = Date.now();
      }
      yield chunk;
    }
  }, fs.createWriteStream(destination, { flags: 'wx' }), { signal });
  if (size !== manifest.size || hash.digest('hex') !== manifest.sha256) throw new Error('Update checksum mismatch');
}

function updateCache(dir) {
  const file = path.join(dir, 'portable.pending');
  const metadata = path.join(dir, 'manifest.json');
  const part = file + '.part';
  function discard() {
    fs.rmSync(metadata, { force: true });
    fs.rmSync(file, { force: true });
    fs.rmSync(part, { force: true });
    fs.rmSync(metadata + '.part', { force: true });
  }
  async function read(current, channel) {
    if (!fs.existsSync(metadata)) return null;
    if (fs.statSync(metadata).size > 4096) throw new Error('Oversized manifest');
    const m = JSON.parse(fs.readFileSync(metadata, 'utf8'));
    verifyManifest(m, m.version);
    if (compareVersions(m.version, current) !== 1 || (channel !== 'preview' && m.version.includes('-'))) {
      discard();
      return null;
    }
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size !== m.size || await hashFile(file) !== m.sha256) throw new Error('Invalid cached update');
    return m;
  }
  async function download(release, signal, progress) {
    const m = verifyManifest(await json(release.asset + '.json', signal, 4096), release.version);
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(part, { force: true });
    fs.rmSync(metadata + '.part', { force: true });
    try {
      await streamUpdate(await request(release.asset, signal), part, m, signal, progress);
      signal.throwIfAborted();
      fs.writeFileSync(metadata + '.part', JSON.stringify(m), { flag: 'wx' });
      fs.renameSync(part, file);
      fs.renameSync(metadata + '.part', metadata);
      return m;
    } finally {
      fs.rmSync(part, { force: true });
      fs.rmSync(metadata + '.part', { force: true });
    }
  }
  return { dir, file, read, discard, download };
}

function servicesBusy(active, desired, repairs, starting) {
  return Boolean(active.size || desired.size || repairs.size || starting);
}

module.exports = { latest, selectRelease, portableName, signedBytes, verifyManifest, hashFile,
  updateCache, streamUpdate, servicesBusy };
