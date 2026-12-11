# zrok Desktop

非官方的 zrok 桌面客戶端（unofficial third-party desktop client），使用 React、Electron 與 Vite，讓 Windows 使用者透過 GUI 管理 zrok 的 Public / Private connections，不需要直接操作 command line。

An unofficial third-party desktop client for zrok, built with React, Electron, and Vite. It provides a graphical way to manage zrok Public and Private connections on Windows without using the command line directly.

> **重要聲明（Important notice）**
>
> 本專案不隸屬於 NetFoundry、OpenZiti 或 zrok 官方，也未經官方背書。
>
> This project is not affiliated with or endorsed by NetFoundry, OpenZiti, or the zrok project.

## Current Release / 目前版本

Windows x64 免安裝版：[最新正式版](https://github.com/hikoyoshi/zrok-gui-client/releases/latest) 或 [0.2.9-rc.2 預發行版](https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v0.2.9-rc.2)。預發行版降低縮至系統匣時的記憶體用量。請依版本說明核對 SHA-256。

Windows x64 portable downloads: [latest stable release](https://github.com/hikoyoshi/zrok-gui-client/releases/latest) or [0.2.9-rc.2 pre-release](https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v0.2.9-rc.2) with reduced tray memory usage. Verify the SHA-256 against the release notes.

## Features / 功能

- Windows x64 portable application / Windows x64 免安裝 portable application
- Public service：將本機 HTTP service 透過 zrok 公開
- Public service: expose a local HTTP service through zrok
- Reserved names：管理固定網址
- Reserved names: manage stable zrok URLs
- Private provider：建立 private share
- Private provider: create a private share
- Private access：使用 private share token 建立本機 access
- Private access: connect to a private share from a local bind address
- 啟動、停止與刪除 profiles / Start, stop, and delete profiles
- Tray 常駐與 single-instance 保護 / System tray mode and single-instance protection
- 可選的 Windows login 啟動 / Optional Windows login startup
- 設定、command result、overview、share listing 與診斷紀錄
- Settings, command results, account overview, share listing, and diagnostics
- log boundary 自動遮蔽 enable token、private token 與 share token
- Sensitive enable, private, and share tokens are redacted at the log boundary
- 遠端 zrok 服務異常不會觸發重啟風暴；程序退出與 Private listener 中斷可自動修復
- Remote zrok outages do not trigger restart loops; process exits and Private listener failures can be repaired automatically
- 從 0.2.9-rc.3 起，預設每天檢查正式版，在背景下載、驗證，等使用者確認後再更新。
- Starting with 0.2.9-rc.3, the portable app checks daily for stable updates, downloads them in the background and asks before installing.
- Public share 可選擇使用 App 內嵌 viewer；viewer 預設關閉，且只允許可信的 HTTPS `*.shares.zrok.io` host
- Public shares can optionally open in an app-owned embedded viewer; it is disabled by default and accepts only trusted HTTPS `*.shares.zrok.io` hosts
- 內嵌 viewer 預設拒絕 permission、download、popup 與跨來源導覽
- The embedded viewer rejects permissions, downloads, popups, and cross-origin navigation by default

## Download and Run / 下載與啟動

請從 GitHub Releases 下載最新的 Windows x64 portable zip。

1. 將 zip 解壓縮到可寫入的資料夾。
2. 執行 `zrok-desktop-mvp-VERSION-win-x64-portable.exe`。
3. 第一次啟動後，開啟「設定」確認 zrok CLI 與帳號狀態。
4. 在「服務」建立第一個 Public 或 Private profile。

Download the latest Windows x64 portable zip from GitHub Releases.

1. Extract the zip to a writable folder.
2. Run `zrok-desktop-mvp-VERSION-win-x64-portable.exe`.
3. On first launch, open **Settings** and check the zrok CLI and account status.
4. Create your first Public or Private profile under **Services**.

目前 executable 尚未使用 Windows code signing；Windows SmartScreen 可能顯示警告。執行前請確認下載來源、release notes 與 checksum。

The executable is not currently code-signed for Windows, so SmartScreen may display a warning. Verify the download source, release notes, and checksum before running it.

## First-time zrok Setup / 第一次設定 zrok 帳號

本 App 使用本機的 `zrok2` CLI。若帳號尚未啟用：

1. 在 zrok 官方服務建立或取得帳號。
2. 在 App 的「設定」輸入 enable token。
3. App 會將 token 傳給 zrok CLI，但不會保存 enable token。
4. 完成後回到「服務」建立 Public 或 Private profile。

This application uses the local `zrok2` CLI. If your environment is not enabled yet:

1. Create or obtain an account from the official zrok service.
2. Enter the enable token in the application's **Settings** page.
3. The app passes the token to the zrok CLI but does not save the enable token.
4. Return to **Services** and create a Public or Private profile.

zrok CLI 本身的 account、environment 與 credential 管理仍由 zrok 負責；請遵守 zrok 服務提供者的使用條款與隱私政策。

The zrok CLI remains responsible for account, environment, and credential management. Follow the terms of service and privacy policy of the zrok service you use.

## Public Service / Public 服務

Public profile 需要：

A Public profile requires:

- Profile name / Profile 名稱
- 本機 target，例如 `127.0.0.1:8080` / A local target such as `127.0.0.1:8080`
- 可選的 reserved name / An optional reserved name

啟動後，App 會顯示 zrok public URL。停止 profile 時，App 會先結束本機 process，再只清理與該 profile 對應的 backend share。

After startup, the app displays the zrok public URL. When a profile is stopped, the app terminates its local process and cleans up only the backend share associated with that profile.

## Public Share Viewer / Public 分享 viewer

Public share 的 App 內嵌 viewer 是 optional，且設定預設關閉。啟用後，App 只接受 HTTPS、單一 ASCII label 的 `*.shares.zrok.io` URL；不接受 credentials、巢狀 host、custom port 或 Unicode／punycode lookalike。

The app-owned embedded viewer is optional and disabled by default. When enabled, it accepts only HTTPS `*.shares.zrok.io` URLs with a single ASCII label; credentials, nested hosts, custom ports, and Unicode/punycode lookalikes are rejected.

內嵌 viewer 使用獨立、非持久化的 session，預設拒絕 permission request、download、popup／新視窗與跨來源導覽。外部瀏覽器或 Telegram 中可能出現的 zrok warning/interstitial，不會被宣稱為已移除。

The embedded viewer uses an isolated, non-persistent session and rejects permission requests, downloads, popups/new windows, and cross-origin navigation by default. Warnings or interstitials shown by an external browser or Telegram are not claimed to be removed.

## Reserved Names / 固定網址

Reserved name 可讓 Public service 使用較穩定的網址，而不是每次啟動都取得 temporary URL。

A reserved name lets a Public service use a more stable URL instead of receiving a temporary URL on every startup.

你可以在 App 中查詢、建立與刪除 reserved names。刪除 reserved name 後，相關 profile 會回到 temporary URL；實際可用性仍取決於 zrok account 與 service environment。

You can list, create, and delete reserved names in the app. After a reserved name is deleted, affected profiles fall back to a temporary URL. Availability depends on your zrok account and service environment.

## Private Provider and Access / Private Provider 與 Access

### Private provider / Private provider

Private provider 會建立 private share，並產生 private share token。

A Private provider creates a private share and produces a private share token.

### Private access / Private access

Private access profile 可以使用 private share token，在本機 bind address 上建立 access connection。

A Private access profile can use the private share token to create a local access connection on a bind address.

Private share token 是敏感資料。請不要把 token 貼到 GitHub issue、screenshot、公開聊天、log 或 repository。

Private share tokens are sensitive. Do not paste them into GitHub issues, screenshots, public chats, logs, or repositories.

## Tray and Startup Behavior / Tray 與自動啟動

- 關閉主視窗時，App 可以縮到 system tray，讓服務繼續執行。
- Closing the main window can minimize the app to the system tray while services continue running.
- 重複啟動不會開啟第二個 GUI；既有視窗會被喚回。
- Launching the app again does not create a second GUI; the existing window is restored.
- 可以從 tray 快捷啟動、停止 profile 或結束 App。
- Profiles can be started, stopped, or managed from the tray menu.
- Windows login startup 是可選功能，預設關閉。
- Windows login startup is optional and disabled by default.
- 每個 profile 的 auto-start 也是可選功能，預設關閉。
- Per-profile auto-start is also optional and disabled by default.

## Data and Privacy / 資料與隱私

Portable app 的 runtime data 會放在 executable 附近：

The portable app stores runtime data next to the executable:

```text
data/config.json
data/electron-user-data/
```

這些資料可能包含設定、local storage、cache 與執行狀態，不應提交到 source repository 或公開分享。

These files may contain settings, local storage, cache, and runtime state. Do not commit or publicly share them.

其他安全行為：

Additional security behavior:

- enable token 不由本 App 保存。
- The app does not save the enable token.
- 一般 diagnostics log 會遮蔽 enable token、private token 與 share token。
- General diagnostics logs redact enable, private, and share tokens.
- 使用 custom zrok binary 時，請自行確認 binary 的來源、版本與 checksum。
- When using a custom zrok binary, verify its source, version, and checksum yourself.
- 啟用自動更新檢查時，App 每天最多向 GitHub Releases API 查詢一次；不會上傳 profile、token 或使用資料。
- When automatic update checks are enabled, the app queries the GitHub Releases API at most once per day and does not upload profiles, tokens, or usage data.
- zrok backend service 的資料處理與服務條款由 zrok service provider 負責。
- Data handling and service terms for the zrok backend are governed by the zrok service provider.

## Known Limitations / 已知限制

- 目前只支援 Windows x64。
- Currently supports Windows x64 only.
- Windows executable 尚未 code sign。
- The Windows executable is not currently code-signed.
- Windows SmartScreen 可能顯示未識別的 publisher 警告。
- Windows SmartScreen may show an unknown-publisher warning.

## Portable updates / 免安裝版更新

舊版需先手動升級一次。請在服務停止時完整退出程式，備份原本的 `data`，將新 EXE 放在相同目錄。程式內更新會沿用原檔名，實際版本以「設定」為準。

「設定」可選擇僅通知、下載後確認（預設）、下次啟動時安裝，並可選擇是否接收預發行版。既有的自動檢查關閉設定會保留。服務運行、啟動或等待修復時無法安裝。關閉至系統匣不算重新啟動。

The Windows portable build uses a writable local folder and a small .NET Framework helper. Updates keep the original filename and adjacent data. The helper waits for exit, replaces the launcher, and keeps the old EXE in `data/updates/previous.exe`. If the replacement exits before reporting the first window load, the helper attempts to restore the old EXE. No running services are stopped for installation. The startup mode applies an already verified download before profile auto-start.

### Publishing signed updates

On the Windows signing account, run `npm run dist:portable`, then `npm run release:sign` and `npm run release:zip`. Publish the EXE, its adjacent `.exe.json` and ZIP together under tag `v<version>`. Use a version suffix such as `-rc.3` for pre-releases. Verify the release artifacts before publishing.

The update manifest binds the Windows x64 filename, size and SHA-256 to the Ed25519 key in `src/main/update-public.json`. This is independent of Authenticode. The local signing key is protected with Windows DPAPI under `%LOCALAPPDATA%\zrok-desktop-release`. Never commit or ship private keys. A different key cannot update existing installations. Missing signatures require manual download; invalid updates are rejected.
- Share folder / folder share GUI 不在目前 MVP 範圍。
- Share-folder / folder-share GUI is outside the current MVP scope.
- Windows Credential Manager / keytar 尚未整合。
- Windows Credential Manager / keytar integration is not currently included.
- 這是可運作的 MVP，migration 與部分 edge cases 仍可能持續改善。
- This is a functional MVP; migration behavior and some edge cases may continue to improve.

## License / 授權

本專案原始碼採 MIT License，請參考 [`LICENSE`](LICENSE)。

The original source code in this project is licensed under the MIT License. See [`LICENSE`](LICENSE).

本專案可以下載並在 portable release 中 bundle `zrok2` v2.0.7；zrok 是獨立的 Apache License 2.0 元件，請參考 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 與 [`licenses/zrok/LICENSE`](licenses/zrok/LICENSE)。

This project may download and bundle `zrok2` v2.0.7 in portable releases. zrok is a separate Apache License 2.0 component. See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and [`licenses/zrok/LICENSE`](licenses/zrok/LICENSE).

## Report Issues / 回報問題

回報問題前，請先移除：

Before reporting an issue, remove:

- URL、token、environment name / URLs, tokens, and environment names
- local path / local filesystem paths
- account identifiers / account identifiers
- credential、cookie 與其他敏感資料 / credentials, cookies, and other sensitive data

請不要直接附上完整 diagnostics log，除非已確認其中沒有敏感資訊。

Do not attach complete diagnostic logs unless you have confirmed that they contain no sensitive information.
