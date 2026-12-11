# Third-party notices

This project is an unofficial third-party desktop client. It is not affiliated with or endorsed by NetFoundry, OpenZiti, or the zrok project.

## zrok2

This application can download and bundle `zrok2` version `v2.0.7` for Windows x64.

- Project: [openziti/zrok](https://github.com/openziti/zrok)
- Version: `v2.0.7` (`79300f73`)
- License: [Apache License 2.0](https://github.com/openziti/zrok/blob/v2.0.7/LICENSE)
- Source release: [zrok v2.0.7](https://github.com/openziti/zrok/releases/tag/v2.0.7)
- Windows x64 asset: `zrok_2.0.7_windows_amd64.tar.gz`
- Asset SHA-256: `5741570ddd73d5a2b409ab8b4dc6af2d3e06cafbb4cad216efecd141e74a39de`

The zrok license is separate from this project's MIT license. The download script verifies the pinned asset checksum before extracting `zrok2.exe`.

## JavaScript dependencies

The application and its build tooling use third-party packages distributed under their own licenses. The exact versions are pinned in `package-lock.json`.

| Package / component | License | Upstream |
|---|---|---|
| Electron | MIT | https://github.com/electron/electron |
| React | MIT | https://github.com/facebook/react |
| React DOM | MIT | https://github.com/facebook/react |
| lucide-react | ISC | https://github.com/lucide-icons/lucide |
| Vite | MIT | https://github.com/vitejs/vite |
| @vitejs/plugin-react | MIT | https://github.com/vitejs/vite-plugin-react |
| electron-builder | MIT | https://github.com/electron-userland/electron-builder |
| TypeScript | Apache-2.0 | https://github.com/microsoft/TypeScript |
| concurrently | MIT | https://github.com/open-cli-tools/concurrently |
| cross-env | MIT | https://github.com/kentcdodds/cross-env |
| wait-on | MIT | https://github.com/jeffbski/wait-on |

Each dependency remains subject to its own license and copyright notices. If the dependency set changes, regenerate or review this notice before publishing a release.
