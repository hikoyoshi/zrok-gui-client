const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const https = require('https');

const VERSION = 'v2.0.4';
const ASSET_NAME = 'zrok_2.0.4_windows_amd64.tar.gz';
const ASSET_URL = `https://github.com/openziti/zrok/releases/download/${VERSION}/${ASSET_NAME}`;
const EXPECTED_SHA256 = '8e4062a159f65c3735d67d82de0f6a6f59555e9f98a786e80c1e6ab22d92d8c9';
const root = path.join(__dirname, '..');
const targetDir = path.join(root, 'resources', 'bin', 'win32-x64');
const target = path.join(targetDir, 'zrok2.exe');

function download(url, destination) {
  return new Promise((resolve, reject) => {
    https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        response.resume();
        download(new URL(response.headers.location, url).toString(), destination).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`Download failed with HTTP ${response.statusCode}: ${url}`));
        return;
      }
      const output = fs.createWriteStream(destination);
      response.pipe(output);
      output.once('finish', () => output.close(resolve));
      output.once('error', reject);
    }).on('error', reject);
  });
}

function sha256(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function findZrokExecutable(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const candidate = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = findZrokExecutable(candidate);
      if (nested) return nested;
    } else if (entry.name.toLowerCase() === 'zrok2.exe') {
      return candidate;
    }
  }
  return null;
}

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('The bundled zrok2.exe downloader currently supports Windows x64 only.');
  }
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zrok-desktop-'));
  const archive = path.join(tempRoot, ASSET_NAME);
  const extracted = path.join(tempRoot, 'extracted');
  try {
    console.log(`Downloading ${ASSET_URL}`);
    await download(ASSET_URL, archive);
    const actual = sha256(archive);
    if (actual !== EXPECTED_SHA256) {
      throw new Error(`Checksum mismatch for ${ASSET_NAME}: expected ${EXPECTED_SHA256}, got ${actual}`);
    }
    fs.mkdirSync(extracted, { recursive: true });
    const python = [
      'import os, pathlib, tarfile',
      `archive = pathlib.Path(${JSON.stringify(archive)})`,
      `destination = pathlib.Path(${JSON.stringify(extracted)}).resolve()`,
      'with tarfile.open(archive, "r:gz") as bundle:',
      '    for member in bundle.getmembers():',
      '        target = (destination / member.name).resolve()',
      '        if os.path.commonpath([str(destination), str(target)]) != str(destination):',
      '            raise RuntimeError(f"Unsafe archive path: {member.name}")',
      '    bundle.extractall(destination)'
    ].join('\n');
    const result = spawnSync('python', ['-c', python], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`tar.gz extraction failed with exit code ${result.status}`);
    const source = findZrokExecutable(extracted);
    if (!source) throw new Error('The verified archive did not contain zrok2.exe');
    fs.mkdirSync(targetDir, { recursive: true });
    fs.copyFileSync(source, target);
    console.log(`Installed ${target}`);
    console.log(`zrok asset SHA-256: ${actual}`);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`zrok download failed: ${error.message}`);
  process.exit(1);
});
