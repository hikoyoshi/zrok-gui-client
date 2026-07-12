const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, Notification } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const {
  createConfigStore,
  parseShareTokens,
  parseShareTableTokens,
  parseReservedNames,
  validateReservedName,
  buildZrokArgs,
  sanitizeSensitiveText,
  isSafeRetryCommand,
  isAlreadyAbsentDelete
} = require('./core.cjs');

function appRootDir() {
  return app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '../..');
}

function bundledZrokPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'bin', 'win32-x64', 'zrok2.exe');
  return path.join(appRootDir(), 'resources', 'bin', 'win32-x64', 'zrok2.exe');
}

function portableDataPath() {
  // electron-builder portable extracts the real app to a temp directory. Persist user data next to the portable exe instead.
  if (app.isPackaged && process.env.PORTABLE_EXECUTABLE_DIR) return path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'data');
  return path.join(appRootDir(), 'data');
}

const portableDataDir = portableDataPath();
fs.mkdirSync(portableDataDir, { recursive: true });
app.setPath('userData', path.join(portableDataDir, 'electron-user-data'));
const configStore = createConfigStore(path.join(portableDataDir, 'config.json'));
let mainWindow = null;
let tray = null;
let logBuffer = [];
const activeShares = new Map();
let quitCleanupPromise = null;
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
}

function restoreMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function assetPath(fileName) {
  if (app.isPackaged) return path.join(process.resourcesPath, 'assets', fileName);
  return path.join(appRootDir(), 'resources', 'assets', fileName);
}

function appIconPath() {
  const ico = assetPath('icon.ico');
  const png = assetPath('icon.png');
  if (fs.existsSync(ico)) return ico;
  if (fs.existsSync(png)) return png;
  return null;
}

function loginExecutablePath() {
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function applyOpenAtLogin(openAtLogin) {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(openAtLogin),
      path: loginExecutablePath(),
      args: []
    });
    addLog(`Open at login ${openAtLogin ? 'enabled' : 'disabled'}.`);
  } catch (err) {
    addLog(`Open at login update failed: ${err.message}`);
  }
}

app.on('second-instance', () => {
  restoreMainWindow();
  addLog('Existing zrok Desktop window restored from second launch.');
});

function zrokBin() {
  const settings = configStore.read().settings;
  const configured = settings.customZrokBinaryPath;
  if (settings.zrokBinaryMode === 'custom' && configured && fs.existsSync(configured)) return configured;
  const bundled = bundledZrokPath();
  if (fs.existsSync(bundled)) return bundled;
  if (process.env.ZROK_BIN && fs.existsSync(process.env.ZROK_BIN)) return process.env.ZROK_BIN;
  return '';
}

function sanitizeLog(line) {
  return sanitizeSensitiveText(line);
}

function addLog(line) {
  const entry = `[${new Date().toLocaleTimeString()}] ${sanitizeLog(line)}`;
  logBuffer.push(entry);
  if (logBuffer.length > 800) logBuffer = logBuffer.slice(-800);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('zrok:log', entry);
}

function notify(title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body, icon: appIconPath() || undefined }).show();
    }
  } catch (err) {
    addLog(`Notification failed: ${err.message}`);
  }
}

function transientZrokError(text) {
  return /\b(status\s*)?(502|503|504)\b|bad gateway|service unavailable|gateway timeout|clientVersionCheck/i.test(String(text || ''));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function friendlyZrokError(text) {
  if (transientZrokError(text)) return 'zrok service 暫時不穩（502/503/504），請稍後重試。';
  return String(text || '').trim();
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:state', getState());
  updateTrayMenu();
}

async function runZrok(args, timeoutMs = 20000, options = {}) {
  const attempts = options.attempts || 1;
  const retryDelayMs = options.retryDelayMs || 2000;
  const retryAllowed = options.forceRetry === true || isSafeRetryCommand(args);
  let lastResult = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    lastResult = await runZrokOnce(args, timeoutMs);
    const combined = `${lastResult.stdout || ''}\n${lastResult.stderr || ''}`;
    if (lastResult.ok || attempt >= attempts || !retryAllowed || !transientZrokError(combined)) break;
    addLog(`zrok transient error, retry ${attempt}/${attempts - 1} in ${retryDelayMs}ms: ${friendlyZrokError(combined)}`);
    await sleep(retryDelayMs);
  }
  if (lastResult && !lastResult.ok) {
    const combined = `${lastResult.stdout || ''}\n${lastResult.stderr || ''}`;
    if (isAlreadyAbsentDelete(args, combined)) {
      lastResult = { ...lastResult, ok: true, alreadyAbsent: true };
    } else if (transientZrokError(combined)) {
      lastResult.friendlyMessage = friendlyZrokError(combined);
    }
  }
  return lastResult;
}

function runZrokOnce(args, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const bin = zrokBin();
    if (!bin) {
      resolve({ ok: false, stdout: '', stderr: 'zrok binary not found. Run npm run prepare:zrok or set ZROK_BIN to a verified executable.', exitCode: null });
      return;
    }
    if (!fs.existsSync(bin)) {
      resolve({ ok: false, stdout: '', stderr: `zrok binary not found: ${bin}`, exitCode: null });
      return;
    }
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, stdout, stderr: stderr + '\nCommand timed out', exitCode: null });
    }, timeoutMs);
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    }
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => finish({ ok: false, stdout, stderr: stderr + '\n' + err.message, exitCode: null }));
    child.on('close', (code) => finish({ ok: code === 0, stdout, stderr, exitCode: code }));
  });
}

function profileRuntime(profile) {
  const runtime = activeShares.get(profile.id);
  let url = '';
  if (profile.type === 'public-service') url = profile.reservedName ? `https://${profile.reservedName}.shares.zrok.io` : (runtime?.urls?.[0] || '');
  if (profile.type === 'private-share') url = runtime?.shareTokens?.[0] ? `Share token: ${runtime.shareTokens[0]}` : '';
  if (profile.type === 'private-access') url = `http://${profile.bind || '127.0.0.1:9191'}`;
  return {
    ...profile,
    status: runtime ? 'running' : 'stopped',
    pid: runtime?.child?.pid || null,
    shareTokens: runtime?.shareTokens || [],
    urls: runtime?.urls || (url ? [url] : []),
    url
  };
}

function getState() {
  const config = configStore.read();
  const bin = zrokBin();
  const usingBundled = path.normalize(bin) === path.normalize(bundledZrokPath());
  return {
    config,
    zrokBin: bin,
    dataDir: portableDataDir,
    zrokCli: {
      mode: usingBundled ? 'bundled' : 'custom',
      label: usingBundled ? '使用內建 zrok CLI' : '使用自訂 zrok CLI',
      bundledPath: bundledZrokPath()
    },
    loginItem: app.getLoginItemSettings ? app.getLoginItemSettings({ path: loginExecutablePath() }) : null,
    profiles: config.profiles.map(profileRuntime),
    logs: logBuffer,
    runningCount: activeShares.size
  };
}

function describeOverview(result) {
  const text = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  if (!result.ok) return { enabled: false, label: '尚未啟用或檢查失敗', message: text || 'zrok 尚未啟用，請貼上 enable token 後啟用。' };
  if (/not enabled|enable your environment|no environment|not found/i.test(text)) return { enabled: false, label: '尚未啟用', message: text || 'zrok 尚未啟用。' };
  return { enabled: true, label: '已啟用', message: text || 'zrok environment 已啟用。' };
}

function getStaticIndex() {
  return path.join(__dirname, '../../dist/renderer/index.html');
}

function createWindow() {
  const icon = appIconPath();
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    title: 'zrok Desktop MVP',
    backgroundColor: '#09090b',
    icon: icon || undefined,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('RENDERER_DID_FAIL_LOAD', errorCode, errorDescription, validatedURL);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('RENDERER_PROCESS_GONE', JSON.stringify(details));
  });
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log('RENDERER_CONSOLE', level, message, `${sourceId}:${line}`);
  });
  mainWindow.webContents.on('did-finish-load', async () => {
    try {
      const text = await mainWindow.webContents.executeJavaScript('document.body && document.body.innerText ? document.body.innerText.slice(0, 500) : ""');
      console.log('RENDERER_READY_TEXT', JSON.stringify(text));
    } catch (err) {
      console.error('RENDERER_READY_CHECK_FAILED', err.message);
    }
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(getStaticIndex());
  mainWindow.on('close', (event) => {
    if (!app.isQuitting && configStore.read().settings.closeToTray) {
      event.preventDefault();
      mainWindow.hide();
      addLog('Window hidden to tray. Active shares keep running.');
    }
  });
}

function trayIconImage() {
  const png = assetPath('icon.png');
  const ico = assetPath('icon.ico');
  const image = fs.existsSync(png) ? nativeImage.createFromPath(png) : (fs.existsSync(ico) ? nativeImage.createFromPath(ico) : nativeImage.createEmpty());
  if (!image.isEmpty()) image.setTemplateImage(false);
  return image;
}

function updateTrayMenu() {
  if (!tray) return;
  const state = getState();
  const running = state.profiles.filter((profile) => profile.status === 'running');
  tray.setToolTip(`zrok Desktop MVP — ${running.length}/${state.profiles.length} 執行中`);
  const profileItems = state.profiles.length
    ? state.profiles.map((profile) => ({
      label: `${profile.status === 'running' ? '■ 停止' : '▶ 啟動'} ${profile.name}`,
      click: async () => {
        if (profile.status === 'running') await stopProfile(profile.id);
        else await startProfile(profile.id);
      }
    }))
    : [{ label: '尚無服務設定', enabled: false }];
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `zrok Desktop MVP（${running.length}/${state.profiles.length} 執行中）`, enabled: false },
    { label: '開啟視窗', click: restoreMainWindow },
    { type: 'separator' },
    ...profileItems,
    { type: 'separator' },
    { label: '停止全部服務', enabled: running.length > 0, click: () => stopAllShares() },
    { label: state.config.settings.openAtLogin ? '開機自動啟動：已開啟' : '開機自動啟動：已關閉', enabled: false },
    { type: 'separator' },
    { label: '結束', click: () => requestQuitAfterCleanup() }
  ]));
}

function createTray() {
  tray = new Tray(trayIconImage());
  tray.on('click', restoreMainWindow);
  tray.on('double-click', restoreMainWindow);
  updateTrayMenu();
}

async function deleteShareTokens(tokens) {
  for (const token of tokens || []) {
    if (!token) continue;
    const result = await runZrok(['delete', 'share', token], 15000, { attempts: 3, retryDelayMs: 2000 });
    addLog(result.ok ? `Deleted backend share ${token}` : `Delete share ${token} failed: ${result.stderr || result.stdout}`);
  }
}

async function cleanupRuntimeShares(profile, runtime) {
  if (!runtime) return;
  if (runtime.cleanupPromise) return runtime.cleanupPromise;
  runtime.cleanedUp = true;
  runtime.cleanupPromise = (async () => {
    const cleanupTokens = runtime.shareTokens.length ? runtime.shareTokens : await discoverShareTokensForProfile(profile);
    await deleteShareTokens(cleanupTokens);
  })();
  return runtime.cleanupPromise;
}

async function discoverShareTokensForProfile(profile) {
  if (!profile || profile.type === 'private-access') return [];
  const listed = await runZrok(['list', 'shares'], 15000, { attempts: 3, retryDelayMs: 2000 });
  return parseShareTableTokens(`${listed.stdout || ''}\n${listed.stderr || ''}`, profile);
}

async function refreshRuntimeShareTokens(profile, runtime) {
  if (!profile || !runtime || profile.type === 'private-access') return [];
  const discovered = await discoverShareTokensForProfile(profile);
  runtime.shareTokens = Array.from(new Set([...(runtime.shareTokens || []), ...discovered]));
  runtime.urls = profile.type === 'public-service'
    ? runtime.shareTokens.map((token) => `https://${token}.shares.zrok.io`)
    : [];
  return runtime.shareTokens;
}

function waitForStartup(profile, runtime, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: true, message: 'Profile is running.', state: getState() }), timeoutMs);
    runtime.closePromise.then(({ code, signal }) => {
      const output = runtime.output || '';
      finish({
        ok: false,
        retryable: transientZrokError(output),
        message: transientZrokError(output)
          ? `啟動失敗：「${profile.name}」遇到 zrok service 暫時錯誤，稍後重試。`
          : `啟動失敗：「${profile.name}」立即停止。請到「診斷」查看輸出。`,
        stdout: output,
        stderr: `Process exited during startup. code=${code} signal=${signal}`,
        state: getState()
      });
    });
  });
}

function spawnProfileProcess(profile) {
  const args = buildZrokArgs(profile);
  const bin = zrokBin();
  const child = spawn(bin, args, { windowsHide: true });
  let resolveClose;
  const closePromise = new Promise((resolve) => { resolveClose = resolve; });
  const runtime = { child, output: '', shareTokens: [], urls: [], cleanedUp: false, cleanupPromise: null, closePromise };
  activeShares.set(profile.id, runtime);
  addLog(`Starting profile "${profile.name}": ${path.basename(bin)} ${args.join(' ')}`);
  addLog(`Spawned PID ${child.pid}`);

  let previousTokenCount = runtime.shareTokens.length;
  const capture = (chunk) => {
    const text = chunk.toString();
    runtime.output += text;
    runtime.shareTokens = Array.from(new Set([...runtime.shareTokens, ...parseShareTokens(runtime.output)]));
    runtime.urls = profile.type === 'public-service'
      ? runtime.shareTokens.map((token) => `https://${token}.shares.zrok.io`)
      : [];
    addLog(text.trimEnd());
    if (runtime.shareTokens.length !== previousTokenCount) {
      previousTokenCount = runtime.shareTokens.length;
      broadcastState();
    }
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.on('error', (err) => addLog(`ERROR for ${profile.name}: ${err.message}`));
  child.on('close', async (code, signal) => {
    addLog(`Profile "${profile.name}" exited. code=${code} signal=${signal}`);
    try {
      await cleanupRuntimeShares(profile, runtime);
    } catch (err) {
      addLog(`Cleanup failed for "${profile.name}": ${err.message}`);
    } finally {
      activeShares.delete(profile.id);
      resolveClose({ code, signal });
      broadcastState();
    }
  });
  return runtime;
}

async function startProfile(id, options = {}) {
  const profile = configStore.read().profiles.find((p) => p.id === id);
  if (!profile) return { ok: false, message: 'Profile not found.', state: getState() };
  if (activeShares.has(id)) return { ok: false, message: 'Profile already running.', state: getState() };
  const attempts = options.attempts || 3;
  const retryDelayMs = options.retryDelayMs || 2500;
  let lastStartup = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const runtime = spawnProfileProcess(profile);
    const startup = await waitForStartup(profile, runtime, 5000);
    lastStartup = startup;
    if (startup.ok) {
      if (!runtime.shareTokens.length && profile.type !== 'private-access') await refreshRuntimeShareTokens(profile, runtime);
      broadcastState();
      notify('zrok Desktop', `「${profile.name}」已啟動`);
      return { ...startup, state: getState() };
    }
    activeShares.delete(id);
    if (!startup.retryable || attempt >= attempts) break;
    addLog(`Retrying profile "${profile.name}" after zrok transient error (${attempt}/${attempts - 1}).`);
    await sleep(retryDelayMs);
  }
  if (lastStartup?.retryable) {
    notify('zrok Desktop 啟動失敗', `「${profile.name}」遇到 zrok service 暫時錯誤，請稍後重試。`);
  }
  broadcastState();
  return lastStartup || { ok: false, message: 'Profile failed to start.', state: getState() };
}

async function stopProfile(id) {
  const runtime = activeShares.get(id);
  const profile = configStore.read().profiles.find((p) => p.id === id);
  if (!runtime) return { ok: true, message: 'Profile is not running.', state: getState() };
  const pid = runtime.child.pid;
  addLog(`Stopping PID ${pid}`);
  runtime.child.kill();
  await runtime.closePromise;
  broadcastState();
  notify('zrok Desktop', `「${profile?.name || id}」已停止`);
  return { ok: true, message: `Stopped PID ${pid}`, state: getState() };
}

async function stopAllShares() {
  for (const id of Array.from(activeShares.keys())) await stopProfile(id);
  if (!activeShares.size) notify('zrok Desktop', '所有服務已停止');
  return { ok: true, state: getState() };
}

function requestQuitAfterCleanup() {
  if (quitCleanupPromise) return quitCleanupPromise;
  app.isQuitting = true;
  quitCleanupPromise = (async () => {
    try {
      await stopAllShares();
    } catch (err) {
      addLog(`Quit cleanup failed: ${err.message}`);
    } finally {
      app.quit();
    }
  })();
  return quitCleanupPromise;
}

async function autoStartProfiles() {
  const profiles = configStore.read().profiles.filter((profile) => profile.autoStart);
  if (!profiles.length) {
    addLog('Profile auto-start: no profiles selected.');
    return;
  }
  addLog(`Profile auto-start: starting ${profiles.length} profile(s).`);
  for (const profile of profiles) {
    const result = await startProfile(profile.id, { attempts: 3, retryDelayMs: 3000 });
    if (!result.ok) addLog(`Profile auto-start failed for "${profile.name}": ${result.message || result.stderr || result.stdout}`);
  }
}

ipcMain.handle('zrok:version', async () => runZrok(['version'], 20000, { attempts: 2, retryDelayMs: 1500 }));
ipcMain.handle('zrok:overview', async () => {
  const result = await runZrok(['overview'], 20000, { attempts: 3, retryDelayMs: 2000 });
  return { ...result, account: describeOverview(result) };
});
ipcMain.handle('zrok:enable', async (_event, token) => {
  const safeToken = String(token || '').trim();
  if (!safeToken) return { ok: false, stdout: '', stderr: 'Enable token is required.', exitCode: null };
  addLog('Running zrok enable **** --headless');
  const result = await runZrok(['enable', safeToken, '--headless'], 60000, { attempts: 1 });
  if (!result.ok) return { ...result, account: describeOverview(result) };
  const overview = await runZrok(['overview'], 20000, { attempts: 3, retryDelayMs: 2000 });
  return { ...result, account: describeOverview(overview), overview };
});
ipcMain.handle('zrok:listNames', async () => {
  const result = await runZrok(['list', 'names'], 20000, { attempts: 3, retryDelayMs: 2000 });
  const names = parseReservedNames(result.stdout + '\n' + result.stderr);
  if (result.ok) configStore.updateReservedNames(names);
  return { ...result, names, state: getState() };
});
ipcMain.handle('zrok:createName', async (_event, name) => {
  const validation = validateReservedName(name);
  if (!validation.ok || !validation.value) return { ok: false, stdout: '', stderr: validation.error || 'Name is required.', exitCode: null };
  const result = await runZrok(['create', 'name', validation.value], 30000, { attempts: 1 });
  if (result.ok) {
    const existing = configStore.read().reservedNames.items.map((item) => item.name);
    configStore.updateReservedNames([...existing, validation.value]);
  }
  return { ...result, state: getState() };
});
ipcMain.handle('zrok:deleteName', async (_event, name) => {
  const validation = validateReservedName(name);
  if (!validation.ok || !validation.value) return { ok: false, stdout: '', stderr: validation.error || 'Name is required.', exitCode: null, state: getState() };
  const result = await runZrok(['delete', 'name', validation.value], 30000, { attempts: 3, retryDelayMs: 2500 });
  if (result.ok) {
    configStore.removeReservedName(validation.value);
    addLog(`Deleted reserved name "${validation.value}"`);
  }
  return { ...result, state: getState() };
});
ipcMain.handle('zrok:listShares', async () => runZrok(['list', 'shares'], 20000, { attempts: 3, retryDelayMs: 2000 }));

ipcMain.handle('app:getState', async () => getState());
ipcMain.handle('profile:save', async (_event, profile) => {
  try {
    const saved = configStore.upsertProfile(profile);
    addLog(`Saved profile "${saved.name}"`);
    return { ok: true, profile: saved, state: getState() };
  } catch (err) {
    return { ok: false, error: err.message, state: getState() };
  }
});
ipcMain.handle('profile:delete', async (_event, id) => {
  await stopProfile(id);
  configStore.deleteProfile(id);
  addLog(`Deleted profile ${id}`);
  return { ok: true, state: getState() };
});
ipcMain.handle('share:startProfile', async (_event, id) => startProfile(id));
ipcMain.handle('share:stopProfile', async (_event, id) => stopProfile(id));
ipcMain.handle('share:stopAll', async () => stopAllShares());
ipcMain.handle('settings:update', async (_event, settings) => {
  const updated = configStore.updateSettings(settings || {});
  if (Object.prototype.hasOwnProperty.call(settings || {}, 'openAtLogin')) {
    applyOpenAtLogin(updated.openAtLogin);
  }
  addLog('Updated settings.');
  broadcastState();
  return { ok: true, state: getState() };
});
ipcMain.handle('settings:selectZrokBinary', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '選擇 zrok2.exe',
    properties: ['openFile'],
    filters: [{ name: 'zrok executable', extensions: ['exe'] }]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true, state: getState() };
  const selected = result.filePaths[0];
  configStore.updateSettings({ zrokBinaryMode: 'custom', customZrokBinaryPath: selected });
  addLog(`Selected custom zrok binary: ${selected}`);
  return { ok: true, path: selected, state: getState() };
});

if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
    app.setAppUserModelId('com.local.zrok-desktop-mvp');
    fs.mkdirSync(portableDataDir, { recursive: true });
    applyOpenAtLogin(configStore.read().settings.openAtLogin);
    createWindow();
    createTray();
    setTimeout(() => autoStartProfiles(), 1200);
  });
}
app.on('window-all-closed', (event) => {
  if (!app.isQuitting) event.preventDefault();
});
app.on('before-quit', (event) => {
  if (app.isQuitting) return;
  event.preventDefault();
  requestQuitAfterCleanup();
});
