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
const notes = `# zrok Desktop ${pkg.version} Portable Release\n\n## Highlights\n\n- Stable updates download automatically and require confirmation by default. Installation is blocked while services are starting, running or awaiting repair.\n- Portable updates require a signed release manifest. This is separate from Windows Authenticode.\n- Closing an idle window to the tray frees the renderer after three seconds while shares keep running. Unsaved forms and busy windows stay in memory.\n- Diagnostics load on demand. CLI output buffers and local runtime logs have size limits.\n- Hardware acceleration is disabled when the embedded viewer is off at startup.\n- Bundled Windows x64 zrok CLI updated to v2.0.7. This does not clear existing server-side name conflicts.\n\n## Files\n\n- ${exeName}\n- README.md\n- CHANGELOG.md\n- LICENSE\n- THIRD_PARTY_NOTICES.md\n- licenses/zrok/LICENSE\n\n## Quick start\n\n1. Extract this zip to a writable folder.\n2. Run ${exeName}.\n3. Use Settings to verify zrok CLI/account, then create Public or Private service profiles.\n\n## Third-party binary\n\nThis release bundles zrok2 v2.0.7 under the Apache License 2.0. See THIRD_PARTY_NOTICES.md and licenses/zrok/LICENSE.\n\n## Notes\n\n- Portable app stores config under \`data/config.json\` next to the exe after first run.\n- Enable token is not saved; it is only passed to zrok CLI.\n- Windows code signing is not configured for this local MVP build, so SmartScreen may warn.\n`;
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
