# Third-party notices

This project is an unofficial third-party desktop client. It is not affiliated with or endorsed by NetFoundry, OpenZiti, or the zrok project.

## zrok2

This application can download and bundle `zrok2` version `v2.0.4` for Windows x64.

- Project: [openziti/zrok](https://github.com/openziti/zrok)
- Version: `v2.0.4` (`6ff92039`)
- License: [Apache License 2.0](https://github.com/openziti/zrok/blob/v2.0.4/LICENSE)
- Source release: [zrok v2.0.4](https://github.com/openziti/zrok/releases/tag/v2.0.4)
- Windows x64 asset: `zrok_2.0.4_windows_amd64.tar.gz`
- Asset SHA-256: `8e4062a159f65c3735d67d82de0f6a6f59555e9f98a786e80c1e6ab22d92d8c9`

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
