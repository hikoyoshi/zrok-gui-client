const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { version } = require('../package.json');

const keyDir = path.join(process.env.LOCALAPPDATA, 'zrok-desktop-release');
const privatePath = path.join(keyDir, 'signing-key.dpapi');
const publicPath = path.join(__dirname, '../src/main/update-public.json');

// Protect the release key under this Windows account. Never pass key bytes as arguments.
function dpapi(operation, bytes) {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$bytes = [Convert]::FromBase64String([Console]::ReadLine())",
    "$result = [Security.Cryptography.ProtectedData]::" + operation + "($bytes, $null, 'CurrentUser')",
    "[Console]::Write([Convert]::ToBase64String($result))"
  ].join('\n');
  const result = spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { input: bytes.toString('base64') + '\n', windowsHide: true, encoding: 'utf8' });
  if (result.status !== 0 || !result.stdout) throw new Error('Windows key protection failed');
  return Buffer.from(result.stdout, 'base64');
}

if (process.argv[2] === '--init') {
  if (fs.existsSync(publicPath) || fs.existsSync(privatePath)) throw new Error('Signing key already exists');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(keyDir, { recursive: true });
  const secret = privateKey.export({ format: 'der', type: 'pkcs8' });
  fs.writeFileSync(privatePath, dpapi('Protect', secret), { flag: 'wx' });
  fs.writeFileSync(publicPath, JSON.stringify(publicKey.export({ format: 'jwk' }), null, 2) + '\n', { flag: 'wx' });
} else {
  const { portableName, signedBytes, verifyManifest, hashFile } = require('../src/main/updater.cjs');
  async function sign() {
    const file = path.resolve(process.argv[2] || 'dist', portableName(version));
    const secret = dpapi('Unprotect', fs.readFileSync(privatePath));
    const key = crypto.createPrivateKey({ key: secret, format: 'der', type: 'pkcs8' });
    const manifest = { version, size: fs.statSync(file).size, sha256: await hashFile(file) };
    manifest.signature = crypto.sign(null, signedBytes(manifest), key).toString('base64');
    verifyManifest(manifest, version);
    fs.writeFileSync(file + '.json', JSON.stringify(manifest, null, 2) + '\n');
    console.log('Upload alongside the portable EXE: ' + file + '.json');
  }
  sign().catch(err => { console.error(err.message); process.exitCode = 1; });
}
