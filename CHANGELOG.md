# Changelog

## 0.2.6 Browser-compatible health probes

### Fixed

- Health checks now use HTTP GET, matching normal browser traffic, instead of HEAD.
- Healthy services that do not implement HEAD no longer trigger false 5xx outage warnings.
- Health probes stop after receiving response headers, so page bodies are not downloaded.

### Verified

- Added regression coverage for a backend where HEAD returns 501 while GET returns 200.
- Confirmed genuine GET 503 responses are still reported as service failures.

## 0.2.5 Health policy and portable update notifications

### Fixed

- Public zrok endpoint 5xx and network failures no longer restart a healthy local zrok process.
- Remote outages use two, five, and fifteen minute probe intervals and require two successful checks before recovery.
- Automatic restart remains limited to unexpected zrok process exits and missing Private access listeners.
- Repair attempts remain exponential across short-lived restarts and reset only after a stable five-minute run.
- Health and recovery desktop notifications are rate-limited per incident.

### Added

- Added automatic daily and manual update checks against this repository's verified latest GitHub Release metadata.
- Added in-app and desktop notifications when a newer portable version is available.
- Update actions only open the verified GitHub Release page; the app never downloads or replaces its portable executable.
- Added English, Traditional Chinese, Simplified Chinese, and Japanese update and remote-outage UI text.

### Verified

- 29 core tests, production renderer build, packaged asset paths, and the live zrok share lifecycle passed.
- Desktop and 390 px mobile layouts passed without horizontal overflow for update and remote-outage states.
- The packaged app checked the real GitHub Releases API without downloading an asset.
- A packaged 503 scenario preserved the existing zrok PID, while a forced process termination produced a new PID through automatic repair.

## 0.2.2 Public preparation

### Added

- Public-source documentation for general users.
- MIT license for the original project code.
- Apache-2.0 third-party notice for bundled zrok2 v2.0.4.
- Pinned Windows x64 zrok download script with SHA-256 verification.
- Release archive inclusion of project and third-party license files.

### Security / distribution

- Removed developer-machine binary path fallbacks from the public source.
- Source repository excludes runtime data, build artifacts, dependencies, and downloaded zrok binaries.
- Portable releases retain zrok's separate Apache-2.0 attribution.

## 0.2.2 Reserved URL and localization build

### Added

- Added a delete button for recorded reserved URLs with a confirmation dialog.
- Reserved URL deletion now calls `zrok delete name <name>`, removes the local cached record, and clears matching profile `reservedName` references so affected services fall back to temporary URLs.
- Added interface language selection in Settings: English, Traditional Chinese, Simplified Chinese, and Japanese.
- The interface defaults to the detected local language when supported, otherwise English.

### Verified

- Unit/build checks.
- Browser UI checks across desktop, tablet-width, and mobile-width viewports with no horizontal overflow.
- Language switching checks for Traditional Chinese, English, and Japanese.
- Reserved URL delete confirmation flow.

## 0.2.1 Portable bugfix build

### Fixed

- Shortened transient UI notices so command output no longer overflows normal pages.
- Added notice auto-dismiss on tab change and a manual close button.
- Account enable now refreshes the enabled/not-enabled status immediately after a successful `zrok enable`.
- Stopping a running profile now cleans backend share tokens only once instead of also repeating cleanup from the child-process close handler.

### Compatibility

- Windows portable build remains x64-only.
- Supported target is Windows 10/11 x64. Windows 7/8/8.1 and 32-bit Windows are outside the Electron 43 / bundled zrok x64 support scope.

## 0.2.0 MVP verification build

### Added

- Windows x64 portable Electron build.
- Bundled zrok CLI at `resources/bin/win32-x64/zrok2.exe`.
- Four-tab UI: Services, Names, Settings, Diagnostics.
- Public service profiles with optional reserved names.
- Private provider and private access profiles.
- Portable config persistence next to the exe under `data/config.json`.
- zrok account overview and enable-token flow without saving the token.
- Diagnostics logs and command result panel.
- Backend share cleanup using `zrok delete share <token>`.
- Startup failure detection for zrok processes that exit immediately.
- Fallback share token discovery using `zrok list shares`.
- Tray resident behavior with profile quick start/stop menu.
- Single-instance guard: launching the exe again restores the existing window instead of opening a second GUI.
- Optional user-controlled open-at-login setting, default off.
- Per-profile auto-start after app launch, default off.
- Retry/backoff for transient zrok API 502/503/504 errors.
- Tray/desktop notifications for service start/stop/failure.
- Release zip creation script and release notes bundle.

### Changed

- Portable data path now uses `PORTABLE_EXECUTABLE_DIR` so config is stored beside the portable exe, not in the temp extraction directory.
- Vite production assets use relative `./assets/...` paths to avoid packaged app black screen under `file://`.
- Private token parser supports zrok JSON log escaped newline output.

### Removed / intentionally out of scope

- Windows Credential Manager / keytar secret storage.
- Share folder / folder share GUI.

### Verified

- `npm test` passing, including 17 unit tests and zrok smoke test.
- Packaged public functional E2E passing.
- Packaged persistence E2E passing.
- Packaged private provider/access E2E passing.
- Backend share cleanup confirmed with `zrok2.exe list shares`.

### Known remaining work

- Code signing / SmartScreen release process requires a real certificate and is not configured for this local MVP build.
