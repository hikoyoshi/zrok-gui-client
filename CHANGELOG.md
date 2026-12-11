# Changelog

## 0.2.9-rc.3 Portable updates

- Download verified updates in the background and ask before restarting by default.
- Offer notify-only and next-launch modes plus an optional pre-release channel.
- Block installation during active shares, starts and repairs. Keep a backup for early startup failures.
- Require signed Ed25519 update metadata and an exact SHA-256 match.

## 0.2.9-rc.2 Reduced tray memory usage

- Release the idle renderer three seconds after closing to the tray. Keep active shares running and preserve busy windows and unsaved forms.
- Load diagnostics only while visible and limit in-memory logs to 800 entries and 256 Ki characters.
- Disable hardware acceleration when the embedded viewer is off at startup.

## 0.2.9-rc.1 Long-running sessions

- Bound the CLI startup buffer and avoid unnecessary tray menu rebuilds.
- Record periodic memory samples and lifecycle events in a size-limited local `data/runtime.jsonl` log with one rotated backup.

## 0.2.8 Bundled zrok CLI update

### Changed

- Updated the bundled Windows x64 zrok CLI from v2.0.4 to v2.0.7.
- Pinned the upstream v2.0.7 Windows archive SHA-256 and updated third-party notices.
- Existing portable profiles, reserved URL labels, and language settings remain compatible.

### Reserved URL conflicts

- An HTTP 409 name conflict can persist after an old share has been deleted because of a stale hosted-controller name mapping.
- Updating the client alone does not clear an existing server-side mapping. Recover the affected reservation only after verifying ownership and that no live share uses it.

### Verified

- All 40 existing automated tests, renderer build, and packaged asset checks passed.

## 0.2.7 Secure share viewer and token redaction

### Security

- Private `zrok enable` and `access private` tokens are redacted from logs, diagnostics, summaries, and portable verifier output.
- Private verification output uses safe status summaries and never serializes token-bearing command responses.
- Public share URLs are validated as exact HTTPS single-label `*.shares.zrok.io` hosts with no credentials, custom ports, nested labels, or IDNA lookalikes.
- Embedded public-share viewers use isolated non-persistent sessions with popup, permission, download, and cross-origin navigation restrictions.

### Added

- Added a default-off App-owned embedded viewer option for Public shares.
- Added separate Open share and Copy URL actions with explicit browser-warning boundary text.
- Added English, Traditional Chinese, Simplified Chinese, and Japanese UI strings for the new viewer flow.

### Verified

- 38 core tests, syntax checks, renderer build, packaged asset checks, and Windows x64 portable packaging passed.
- Packaged 0.2.7 CDP verification confirmed renderer loading, strict viewer settings, invalid profile rejection, and packaged manifest version 0.2.7.
- Private provider/access, public functional, persistence, auto-repair, and embedded viewer E2E flows passed with test resources cleaned up.
- Smoke verification correlates backend cleanup to the owner-scoped share row and never deletes by public URL label.
- Smoke diagnostics redact share hosts, tokens, and token-bearing command errors.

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

## 0.2.3 Automatic connection repair

### Added

- Added an automatic repair setting, enabled by default.
- Added 60-second service health checks with a 15-second startup grace period.
- zrok is restarted after three consecutive repairable failures, using exponential retry delays capped at five minutes.
- Unexpected zrok process exits are detected and restarted automatically.
- Service cards now show checking, connection issue, and repairing states in all four interface languages.

### Safety

- Local backend failures are reported without restarting zrok, preventing reconnect loops when the local app itself is unavailable or returns 502/503/504.
- Manual stop, stop all, profile deletion, disabling automatic repair, and app exit cancel pending repairs.
- Health checks do not overlap, and sleep/resume triggers a delayed recheck.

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
