const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const releaseDir = path.join(root, 'dist', 'release');
const exeName = `zrok-desktop-mvp-${pkg.version}-win-x64-portable.exe`;
const exePath = path.join(root, 'dist', exeName);
if (!fs.existsSync(exePath)) {
  console.error(`Missing portable exe: ${exePath}`);
  process.exit(1);
}
fs.rmSync(releaseDir, { recursive: true, force: true });
fs.mkdirSync(releaseDir, { recursive: true });
for (const file of [exeName, 'README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  const src = file === exeName ? exePath : path.join(root, file);
  fs.copyFileSync(src, path.join(releaseDir, file));
}
fs.mkdirSync(path.join(releaseDir, 'licenses', 'zrok'), { recursive: true });
fs.copyFileSync(path.join(root, 'licenses', 'zrok', 'LICENSE'), path.join(releaseDir, 'licenses', 'zrok', 'LICENSE'));
const notes = `# zrok Desktop ${pkg.version} Portable Release\n\n## Highlights\n\n- Private enable, private access, and share tokens are redacted from logs, diagnostics, summaries, and verifier output.\n- Public shares can optionally use an isolated app-owned embedded viewer with strict trusted-host, permission, download, popup, and navigation policies; it is disabled by default.\n- Health checks now use GET like a browser, preventing false alerts from services that do not implement HEAD.\n- Public zrok 5xx outages are reported without restarting a healthy local process.\n- Unexpected zrok process exits and missing Private listeners still use automatic repair with persistent backoff.\n- Daily and manual update checks notify about newer GitHub Releases without downloading or replacing the portable EXE.\n\n## Files\n\n- ${exeName}\n- README.md\n- CHANGELOG.md\n- LICENSE\n- THIRD_PARTY_NOTICES.md\n- licenses/zrok/LICENSE\n\n## Quick start\n\n1. Extract this zip to a writable folder.\n2. Run ${exeName}.\n3. Use Settings to verify zrok CLI/account, then create Public or Private service profiles.\n\n## Third-party binary\n\nThis release bundles zrok2 v2.0.4 under the Apache License 2.0. See THIRD_PARTY_NOTICES.md and licenses/zrok/LICENSE.\n\n## Notes\n\n- Portable app stores config under \`data/config.json\` next to the exe after first run.\n- Enable token is not saved; it is only passed to zrok CLI.\n- Windows code signing is not configured for this local MVP build, so SmartScreen may warn.\n`;
fs.writeFileSync(path.join(releaseDir, 'RELEASE_NOTES.md'), notes, 'utf8');
const zipPath = path.join(root, 'dist', `zrok-desktop-mvp-${pkg.version}-win-x64-portable-release.zip`);
fs.rmSync(zipPath, { force: true });
const py = `
from pathlib import Path
import zipfile
root = Path(r'''${releaseDir.replace(/\\/g, '\\\\')}''')
zip_path = Path(r'''${zipPath.replace(/\\/g, '\\\\')}''')
with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in root.rglob('*'):
        if p.is_file():
            z.write(p, p.relative_to(root))
print(zip_path)
print(zip_path.stat().st_size)
`;
const result = spawnSync('python', ['-c', py], { encoding: 'utf8' });
if (result.status !== 0) {
  process.stderr.write(result.stderr || result.stdout);
  process.exit(result.status || 1);
}
process.stdout.write(result.stdout);
