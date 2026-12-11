const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, dialog, Notification, powerMonitor, shell, session } = require('electron');
const path = require('path');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const updater = require('./updater.cjs');
const { prepareReplacement, acknowledgeReplacement } = require('./portable-install.cjs');
const { checkHttpEndpoint } = require('./health.cjs');
const {
  createConfigStore,
  captureStartupOutput,
  parseShareTableTokens,
  parseReservedNames,
  validateReservedName,
  buildZrokArgs,
  sanitizeSensitiveText,
  isSafeRetryCommand,
  isAlreadyAbsentDelete,
  repairBackoffMs,
  isServerFailureStatus,
  isRemoteHealthReason,
  isRepairableHealthReason,
  remoteProbeBackoffMs,
  compareVersions,
  validateZrokShareUrl,
  shouldUseEmbeddedZrokViewer,
  shouldAttachZrokInterstitialHeader
} = require('./core.cjs');

const HEALTH_CHECK_INTERVAL_MS = 60000;
const HEALTH_CHECK_TIMEOUT_MS = 8000;
const HEALTH_FAILURE_THRESHOLD = 3;
const HEALTH_STARTUP_GRACE_MS = 15000;
const HEALTH_RECOVERY_THRESHOLD = 2;
const REPAIR_STABLE_WINDOW_MS = 300000;
const UPDATE_CHECK_INTERVAL_MS = 86400000;
const UPDATE_CHECK_POLL_MS = 3600000;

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
const portableExe = process.platform === 'win32' && app.isPackaged && process.env.PORTABLE_EXECUTABLE_FILE;
const cache = updater.updateCache(path.join(portableDataDir, 'updates'));
fs.mkdirSync(portableDataDir, { recursive: true });
app.setPath('userData', path.join(portableDataDir, 'electron-user-data'));
const configStore = createConfigStore(path.join(portableDataDir, 'config.json'));
// The dashboard only needs 2D rendering. Embedded sites may require WebGL.
if (!shouldUseEmbeddedZrokViewer(configStore.read().settings)) app.disableHardwareAcceleration();
let mainWindow = null;
let releaseWindowTimer;
let keepWindow = false;
let windowBounds;
let wasMaximized = false;
let tray = null;
const logBuffer = [];
let logCharacters = 0;
let logRevision = 0;
const activeShares = new Map();
const embeddedViewers = new Set();
let viewerSequence = 0;
const desiredProfiles = new Set();
const repairStates = new Map();
const repairAttempts = new Map();
let quitCleanupPromise = null;
let healthMonitorTimer = null;
let healthCheckRunning = false;
let updateCheckTimer = null;
let updateJob;
let installing = false;
let starting = 0;
let updateState = {
  status: 'idle',
  currentVersion: app.getVersion(),
  latestVersion: '',
  releaseName: '',
  releaseNotes: '',
  releaseUrl: '',
  checkedAt: null,
  error: ''
};
const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
}

function restoreMainWindow() {
  if (!app.isReady() || app.isQuitting || installing) return;
  clearTimeout(releaseWindowTimer);
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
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
  const clean = sanitizeLog(line);
  // Copy long slices so a short log entry cannot retain an entire output chunk.
  const message = clean.length > 4096 ? Buffer.from(clean.slice(0, 4096)).toString() : clean;
  const entry = `[${new Date().toLocaleTimeString()}] ${message}`;
  logBuffer.push(entry);
  logRevision++;
  logCharacters += entry.length;
  while (logBuffer.length > 800 || logCharacters > 256 * 1024) {
    logCharacters -= logBuffer.shift().length;
  }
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
      resolve({ ok: false, stdout: '', stderr: 'zrok binary not found. Run npm run prepare:zrok or select a verified executable.', exitCode: null });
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

function servicesBusy() {
  return updater.servicesBusy(activeShares, desiredProfiles, repairStates, starting);
}

function updateResult(ok = true) {
  const state = getState();
  return { ok, available: updateState.status === 'available', update: state.update, state };
}

function showCached(manifest) {
  updateState = {
    status: 'available', phase: 'ready', currentVersion: app.getVersion(),
    latestVersion: manifest.version, releaseName: 'zrok Desktop v' + manifest.version,
    releaseUrl: 'https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v' + manifest.version
  };
}

async function restoreUpdate() {
  const settings = configStore.read().settings;
  if (!portableExe) return false;
  const failed = path.join(cache.dir, 'failed');
  try {
    if (fs.existsSync(failed)) {
      cache.discard();
      fs.rmSync(failed);
      updateState.status = 'rollback';
      addLog('Portable update failed. Previous executable retained.');
      return false;
    }
    if (settings.updateMode === 'notify') return false;
    const manifest = await cache.read(app.getVersion(), settings.updateChannel);
    if (manifest) {
      showCached(manifest);
      if (settings.checkForUpdates && settings.updateMode === 'startup') {
        return (await installUpdate(manifest.version, true)).ok;
      }
    }
  } catch (err) {
    addLog('Ignoring invalid cached update: ' + err.message);
    updateState.status = 'error';
  }
  return false;
}

async function checkForAppUpdate(options = {}) {
  const settings = configStore.read().settings;
  const last = Date.parse(settings.lastUpdateCheckAt || '');
  if (installing || app.isQuitting || (!options.manual && (!settings.checkForUpdates ||
      Date.now() - last < UPDATE_CHECK_INTERVAL_MS))) return updateResult();
  if (updateJob) return updateJob.promise;
  const job = new AbortController();
  updateJob = job;
  const timeout = setTimeout(() => job.abort(), 30 * 60 * 1000);
  job.promise = performUpdateCheck(settings, job).finally(() => {
    clearTimeout(timeout);
    if (updateJob === job) updateJob = null;
  });
  return job.promise;
}

async function performUpdateCheck(settings, job) {
  const previous = updateState;
  const signal = job.signal;
  updateState = { currentVersion: app.getVersion(), status: 'checking' };
  broadcastState();
  try {
    const release = await updater.latest(settings.updateChannel, signal);
    signal.throwIfAborted();
    const available = compareVersions(release.version, app.getVersion()) === 1;
    const checkedAt = new Date().toISOString();
    updateState = {
      status: available ? 'available' : 'current', currentVersion: app.getVersion(),
      latestVersion: release.version, releaseName: release.name, releaseUrl: release.url, checkedAt
    };
    configStore.updateSettings({ lastUpdateCheckAt: checkedAt });
    if (available && settings.lastNotifiedUpdateVersion !== release.version) {
      configStore.updateSettings({ lastNotifiedUpdateVersion: release.version });
      notify('zrok Desktop 有新版本', 'v' + release.version + ' 已發布，可從設定頁查看。');
    }
    if (portableExe && settings.updateMode !== 'notify') {
      if (!available || !release.asset) {
        cache.discard();
        if (available) updateState.phase = 'manual';
      } else {
        updateState.phase = 'downloading';
        updateState.percent = 0;
        broadcastState();
        const cached = await cache.read(app.getVersion(), settings.updateChannel).catch(() => null);
        signal.throwIfAborted();
        if (cached?.version !== release.version) {
          cache.discard();
          await cache.download(release, signal, percent => {
            if (signal.aborted) return;
            updateState.percent = percent;
            broadcastState();
          });
        }
        signal.throwIfAborted();
        updateState.phase = 'ready';
        addLog('Verified portable update v' + release.version);
      }
    }
    broadcastState();
    return updateResult();
  } catch (err) {
    if (job !== updateJob || app.isQuitting) return updateResult(false);
    if (updateState.phase === 'downloading') updateState.phase = 'failed';
    else if (previous.phase === 'ready') updateState = previous;
    else updateState.status = 'error';
    addLog('Update failed: ' + err.message);
    broadcastState();
    return updateResult(false);
  }
}

async function installUpdate(version, startup = false) {
  if (!portableExe || installing || updateJob || app.isQuitting || servicesBusy() || keepWindow ||
      updateState.phase !== 'ready' || updateState.latestVersion !== version) return { ok: false };
  installing = true;
  broadcastState();
  let replacement;
  try {
    const settings = configStore.read().settings;
    const manifest = await cache.read(app.getVersion(), settings.updateChannel);
    if (!manifest || manifest.version !== version) throw new Error('Update no longer available');
    replacement = await prepareReplacement(portableExe, cache.dir, manifest);
    // No await between the last service check and locking out new starts.
    if (app.isQuitting || servicesBusy() || keepWindow ||
        (startup && (!settings.checkForUpdates || settings.updateMode !== 'startup'))) {
      replacement.cancel();
      return { ok: false };
    }
    replacement.commit();
    app.isQuitting = true;
    stopHealthMonitor();
    stopUpdateChecks();
    app.quit();
    return { ok: true };
  } catch (err) {
    replacement?.cancel();
    addLog('Portable install failed: ' + err.message);
    updateState.phase = 'failed';
    return { ok: false };
  } finally {
    if (!app.isQuitting) {
      installing = false;
      broadcastState();
    }
  }
}

async function openUpdatePage() {
  if (!updateState.releaseUrl) return { ok: false, error: 'No verified release page is available.', state: getState() };
  await shell.openExternal(updateState.releaseUrl);
  return { ok: true, state: getState() };
}

function startUpdateChecks() {
  if (updateCheckTimer) return;
  setTimeout(() => checkForAppUpdate(), 15000);
  updateCheckTimer = setInterval(() => checkForAppUpdate(), UPDATE_CHECK_POLL_MS);
}

function stopUpdateChecks() {
  updateJob?.abort();
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  updateCheckTimer = null;
}

function autoRepairEnabled() {
  return configStore.read().settings.autoRepair !== false;
}

function clearRepairState(id, resetAttempts = false) {
  const repair = repairStates.get(id);
  if (repair?.timer) clearTimeout(repair.timer);
  repairStates.delete(id);
  if (resetAttempts) repairAttempts.delete(id);
}

function clearAllRepairStates(resetAttempts = false) {
  for (const id of Array.from(repairStates.keys())) clearRepairState(id, resetAttempts);
  if (resetAttempts) repairAttempts.clear();
}

function checkTcpEndpoint(endpoint, timeoutMs = HEALTH_CHECK_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const value = String(endpoint || '');
    const separator = value.lastIndexOf(':');
    const host = value.slice(0, separator);
    const port = Number(value.slice(separator + 1));
    if (!host || !Number.isInteger(port)) {
      resolve({ ok: false, reason: 'local-unreachable' });
      return;
    }
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ ok: true }));
    socket.once('timeout', () => finish({ ok: false, reason: 'local-unreachable' }));
    socket.once('error', () => finish({ ok: false, reason: 'local-unreachable' }));
  });
}

async function checkProfileHealth(profile, runtime) {
  if (!runtime?.child || runtime.child.exitCode !== null) return { ok: false, reason: 'process-exited' };
  const localEndpoint = profile.type === 'private-access' ? profile.bind : profile.target;
  const local = await checkTcpEndpoint(localEndpoint);
  if (!local.ok) return {
    ...local,
    reason: profile.type === 'private-access' ? 'access-listener-unreachable' : 'local-unreachable',
    repairable: profile.type === 'private-access'
  };
  if (profile.type !== 'public-service') return { ok: true };
  const localHttp = await checkHttpEndpoint(`http://${profile.target}`, HEALTH_CHECK_TIMEOUT_MS, false);
  if (!localHttp.ok) return { ok: false, reason: 'local-unhealthy', repairable: false };
  if (localHttp.ok && isServerFailureStatus(localHttp.statusCode)) {
    return { ok: false, reason: 'local-unhealthy', statusCode: localHttp.statusCode, repairable: false };
  }
  const publicUrl = profile.reservedName
    ? `https://${profile.reservedName}.shares.zrok.io`
    : runtime.urls?.[0];
  if (!publicUrl) return { ok: true };
  return { ...(await checkHttpEndpoint(publicUrl)), repairable: false, remote: true };
}

function scheduleRepair(id, reason = 'process-exited') {
  if (app.isQuitting || !desiredProfiles.has(id) || !autoRepairEnabled() || activeShares.has(id)) return;
  const existing = repairStates.get(id);
  if (existing?.timer) return;
  const attempt = (repairAttempts.get(id) || 0) + 1;
  repairAttempts.set(id, attempt);
  const delayMs = repairBackoffMs(attempt);
  const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
  const timer = setTimeout(async () => {
    const current = repairStates.get(id);
    if (!current || current.timer !== timer) return;
    current.timer = null;
    repairStates.set(id, current);
    if (app.isQuitting || !desiredProfiles.has(id) || !autoRepairEnabled()) {
      clearRepairState(id);
      broadcastState();
      return;
    }
    const result = await startProfile(id, { attempts: 1, retryDelayMs: 1000, fromRepair: true });
    if (!result.ok && desiredProfiles.has(id)) scheduleRepair(id, 'startup-failed');
  }, delayMs);
  repairStates.set(id, { attempt, reason, nextRetryAt, timer });
  addLog(`Auto-repair scheduled for profile ${id} in ${Math.round(delayMs / 1000)}s (attempt ${attempt}).`);
  broadcastState();
}

function reconcileAutoRepairSetting(enabled) {
  if (!enabled) {
    clearAllRepairStates(true);
    if (!starting) clearInactiveProfiles();
    broadcastState();
    return;
  }
  for (const id of desiredProfiles) {
    if (!activeShares.has(id)) scheduleRepair(id, 'auto-repair-enabled');
  }
}

async function runHealthChecks() {
  if (healthCheckRunning || app.isQuitting) return;
  healthCheckRunning = true;
  try {
    const profiles = new Map(configStore.read().profiles.map((profile) => [profile.id, profile]));
    for (const [id, runtime] of activeShares) {
      const profile = profiles.get(id);
      if (!profile || runtime.starting || runtime.healthCheckInFlight || runtime.healthStatus === 'repairing') continue;
      const now = Date.now();
      if (now - runtime.startedAt < HEALTH_STARTUP_GRACE_MS) continue;
      if (runtime.nextHealthCheckAt && now < runtime.nextHealthCheckAt) continue;
      runtime.healthCheckInFlight = true;
      try {
        const health = await checkProfileHealth(profile, runtime);
        runtime.lastHealthCheckAt = new Date().toISOString();
        if (health.ok) {
          runtime.healthSuccessCount += 1;
          runtime.nextHealthCheckAt = null;
          const recovering = ['degraded', 'remote-outage'].includes(runtime.healthStatus);
          if (!recovering || runtime.healthSuccessCount >= HEALTH_RECOVERY_THRESHOLD) {
            if (recovering && runtime.healthNoticeReason) {
              notify('zrok Desktop 連線已恢復', `「${profile.name}」已通過連線檢查。`);
              addLog(`Health check recovered for "${profile.name}" after ${runtime.healthSuccessCount} successful checks.`);
            }
            runtime.healthStatus = 'healthy';
            runtime.healthReason = '';
            runtime.healthFailureKey = '';
            runtime.healthFailureCount = 0;
            runtime.healthNoticeReason = '';
          }
          if (now - runtime.startedAt >= REPAIR_STABLE_WINDOW_MS) repairAttempts.delete(id);
        } else {
          const remoteFailure = isRemoteHealthReason(health.reason);
          const failureKey = remoteFailure ? 'remote' : health.reason;
          runtime.healthFailureCount = runtime.healthFailureKey === failureKey ? runtime.healthFailureCount + 1 : 1;
          runtime.healthFailureKey = failureKey;
          runtime.healthSuccessCount = 0;
          runtime.healthStatus = remoteFailure ? 'remote-outage' : 'degraded';
          runtime.healthReason = health.reason;
          runtime.nextHealthCheckAt = remoteFailure ? now + remoteProbeBackoffMs(runtime.healthFailureCount) : null;
          addLog(`Health check failed for "${profile.name}" (${runtime.healthFailureCount}): ${health.reason}${health.statusCode ? ` ${health.statusCode}` : ''}${remoteFailure ? '; remote outage, automatic restart paused' : ''}`);
          const noticeThreshold = remoteFailure ? 1 : HEALTH_FAILURE_THRESHOLD;
          if (runtime.healthFailureCount >= noticeThreshold && runtime.healthNoticeReason !== failureKey) {
            runtime.healthNoticeReason = failureKey;
            notify(
              remoteFailure ? 'zrok 公開服務異常' : 'zrok Desktop 連線異常',
              remoteFailure
                ? `「${profile.name}」的本機服務正常，但 zrok 公開入口無法使用；已暫停自動重啟。`
                : `「${profile.name}」連線檢查失敗。`
            );
          }
          if (runtime.healthFailureCount >= HEALTH_FAILURE_THRESHOLD && isRepairableHealthReason(health.reason) && autoRepairEnabled() && desiredProfiles.has(id)) {
            runtime.healthStatus = 'repairing';
            addLog(`Auto-repair restarting "${profile.name}" after repeated health check failures.`);
            notify('zrok Desktop 自動修復', `「${profile.name}」連線異常，正在重新啟動。`);
            runtime.child.kill();
          }
        }
      } finally {
        runtime.healthCheckInFlight = false;
      }
    }
    broadcastState();
  } finally {
    healthCheckRunning = false;
  }
}

function startHealthMonitor() {
  if (healthMonitorTimer) return;
  healthMonitorTimer = setInterval(() => runHealthChecks(), HEALTH_CHECK_INTERVAL_MS);
  setTimeout(() => runHealthChecks(), HEALTH_STARTUP_GRACE_MS);
}

function stopHealthMonitor() {
  if (healthMonitorTimer) clearInterval(healthMonitorTimer);
  healthMonitorTimer = null;
}

function profileRuntime(profile) {
  const runtime = activeShares.get(profile.id);
  const repair = repairStates.get(profile.id);
  let url = '';
  if (profile.type === 'public-service') url = profile.reservedName ? `https://${profile.reservedName}.shares.zrok.io` : (runtime?.urls?.[0] || '');
  if (profile.type === 'private-share') url = runtime?.shareTokens?.[0] ? `Share token: ${runtime.shareTokens[0]}` : '';
  if (profile.type === 'private-access') url = `http://${profile.bind || '127.0.0.1:9191'}`;
  return {
    ...profile,
    status: runtime ? 'running' : (repair ? 'repairing' : 'stopped'),
    pid: runtime?.child?.pid || null,
    healthStatus: repair ? 'repairing' : (runtime?.healthStatus || (runtime ? 'checking' : 'stopped')),
    healthReason: repair?.reason || runtime?.healthReason || '',
    healthFailureCount: runtime?.healthFailureCount || 0,
    lastHealthCheckAt: runtime?.lastHealthCheckAt || null,
    nextHealthCheckAt: runtime?.nextHealthCheckAt ? new Date(runtime.nextHealthCheckAt).toISOString() : null,
    nextRetryAt: repair?.nextRetryAt || null,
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
    update: { ...updateState, blocked: servicesBusy(), installing, portable: Boolean(portableExe) },
    loginItem: app.getLoginItemSettings ? app.getLoginItemSettings({ path: loginExecutablePath() }) : null,
    profiles: config.profiles.map(profileRuntime),
    runningCount: activeShares.size
  };
}

function isMainWindowSender(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event?.sender === mainWindow.webContents);
}

function isSameViewerOrigin(value, trustedHost) {
  const validated = validateZrokShareUrl(value);
  if (!validated.ok || validated.host !== trustedHost) return false;
  try {
    return new URL(validated.url).origin === `https://${trustedHost}`;
  } catch (_) {
    return false;
  }
}

function unregisterEmbeddedViewer(record) {
  if (!record || record.cleaned) return;
  record.enabled = false;
  record.cleaned = true;
  embeddedViewers.delete(record);
  try {
    record.viewerSession.webRequest.onBeforeSendHeaders(null);
    record.viewerSession.removeAllListeners('will-download');
    record.viewerSession.setPermissionRequestHandler(null);
    record.viewerSession.setPermissionCheckHandler(null);
  } catch (_) {}
  try {
    Promise.resolve(record.viewerSession.clearCache()).catch(() => {});
    Promise.resolve(record.viewerSession.clearStorageData()).catch(() => {});
  } catch (_) {}
}

function closeEmbeddedViewer(record) {
  if (!record) return;
  record.enabled = false;
  unregisterEmbeddedViewer(record);
  if (record.window && !record.window.isDestroyed()) record.window.close();
}

function closeAllEmbeddedViewers() {
  for (const record of Array.from(embeddedViewers)) closeEmbeddedViewer(record);
}

async function createEmbeddedZrokViewer(validatedUrl) {
  const partition = `zrok-viewer-${process.pid}-${++viewerSequence}`;
  const viewerSession = session.fromPartition(partition, { cache: false });
  const record = {
    id: partition,
    viewerSession,
    trustedHost: validatedUrl.host,
    enabled: true,
    cleaned: false,
    ready: false,
    window: null
  };
  let viewer;
  try {
    viewer = new BrowserWindow({
      width: 1100,
      height: 760,
      title: `zrok Share — ${validatedUrl.host}`,
      autoHideMenuBar: true,
      backgroundColor: '#09090b',
      webPreferences: {
        session: viewerSession,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false
      }
    });
    record.window = viewer;
    embeddedViewers.add(record);

    const headerListener = (details, callback) => {
      const webContentsId = record.window?.webContents?.id;
      const isExactViewer = details?.webContentsId === webContentsId;
      const isDocument = details?.resourceType === 'mainFrame';
      const isOrdinaryWebSocket = details?.resourceType === 'webSocket';
      const allowedResource = isDocument || isOrdinaryWebSocket;
      const allowed = record.enabled && isExactViewer && allowedResource
        && shouldAttachZrokInterstitialHeader(details?.url, record.trustedHost, record.enabled);
      if (!allowed) {
        callback({ requestHeaders: details?.requestHeaders || {} });
        return;
      }
      const requestHeaders = { ...(details.requestHeaders || {}) };
      for (const key of Object.keys(requestHeaders)) {
        if (key.toLowerCase() === 'skip_zrok_interstitial') delete requestHeaders[key];
      }
      requestHeaders.skip_zrok_interstitial = '1';
      callback({ requestHeaders });
    };
    record.headerListener = headerListener;
    viewerSession.webRequest.onBeforeSendHeaders(headerListener);
    viewerSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    viewerSession.setPermissionCheckHandler(() => false);
    viewerSession.on('will-download', (event) => event.preventDefault());

    viewer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const denyCrossOriginNavigation = (details) => {
      if (!isSameViewerOrigin(details?.url, record.trustedHost)) details.preventDefault();
    };
    viewer.webContents.on('will-navigate', denyCrossOriginNavigation);
    viewer.webContents.on('will-redirect', denyCrossOriginNavigation);
    viewer.webContents.on('did-finish-load', () => { record.ready = true; });
    viewer.webContents.on('did-fail-load', (_event, _errorCode, _errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame && !record.ready) closeEmbeddedViewer(record);
    });
    viewer.on('closed', () => unregisterEmbeddedViewer(record));

    await viewer.loadURL(validatedUrl.url);
    return { window: viewer, record };
  } catch (_) {
    closeEmbeddedViewer(record);
    throw new Error('Embedded share viewer could not be opened.');
  }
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

function scheduleWindowRelease() {
  clearTimeout(releaseWindowTimer);
  const win = mainWindow;
  if (!win || win.isDestroyed() || win.isVisible() || keepWindow || app.isQuitting) return;
  releaseWindowTimer = setTimeout(() => {
    if (win !== mainWindow || win.isDestroyed() || win.isVisible() || keepWindow || app.isQuitting) return;
    win.destroy();
  }, 3000);
}

function createWindow() {
  const icon = appIconPath();
  keepWindow = false;
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    ...windowBounds,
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
    recordRuntime('renderer-exit', { reason: details.reason, code: details.exitCode });
    console.error('RENDERER_PROCESS_GONE', JSON.stringify(details));
  });
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log('RENDERER_CONSOLE', level, message, `${sourceId}:${line}`);
  });
  if (wasMaximized) mainWindow.maximize();
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) mainWindow.loadURL(devUrl);
  else mainWindow.loadFile(getStaticIndex());
  mainWindow.on('close', (event) => {
    if (!app.isQuitting && configStore.read().settings.closeToTray) {
      event.preventDefault();
      windowBounds = mainWindow.getNormalBounds();
      wasMaximized = mainWindow.isMaximized();
      mainWindow.hide();
      scheduleWindowRelease();
      addLog('Window hidden to tray. Active shares keep running.');
    }
  });
  mainWindow.on('closed', () => {
    clearTimeout(releaseWindowTimer);
    mainWindow = null;
  });
}

function trayIconImage() {
  const png = assetPath('icon.png');
  const ico = assetPath('icon.ico');
  const image = fs.existsSync(png) ? nativeImage.createFromPath(png) : (fs.existsSync(ico) ? nativeImage.createFromPath(ico) : nativeImage.createEmpty());
  if (!image.isEmpty()) image.setTemplateImage(false);
  return image;
}

let traySignature;
function updateTrayMenu() {
  if (!tray) return;
  const state = getState();
  const running = state.profiles.filter((profile) => profile.status !== 'stopped');
  const signature = JSON.stringify([state.config.settings.openAtLogin,
    state.profiles.map(p => [p.id, p.name, p.status])]);
  if (traySignature === signature) return;
  traySignature = signature;
  tray.setToolTip(`zrok Desktop MVP — ${running.length}/${state.profiles.length} 執行中`);
  const profileItems = state.profiles.length
    ? state.profiles.map((profile) => ({
      label: `${profile.status !== 'stopped' ? '■ 停止' : '▶ 啟動'} ${profile.name}`,
      click: async () => {
        if (profile.status !== 'stopped') await stopProfile(profile.id);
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
      if (settled) return;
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
  if (!bin || !fs.existsSync(bin)) throw new Error('zrok binary not found. Run npm run prepare:zrok or select a verified executable.');
  const child = spawn(bin, args, { windowsHide: true });
  let resolveClose;
  const closePromise = new Promise((resolve) => { resolveClose = resolve; });
  const runtime = {
    child,
    output: '',
    shareTokens: [],
    urls: [],
    cleanedUp: false,
    cleanupPromise: null,
    closePromise,
    starting: true,
    intentionalStop: false,
    startedAt: Date.now(),
    healthStatus: 'checking',
    healthReason: '',
    healthFailureKey: '',
    healthFailureCount: 0,
    healthSuccessCount: 0,
    healthNoticeReason: '',
    lastHealthCheckAt: null,
    nextHealthCheckAt: null,
    healthCheckInFlight: false
  };
  activeShares.set(profile.id, runtime);
  addLog(`Starting profile "${profile.name}": ${path.basename(bin)} ${args.join(' ')}`);
  addLog(`Spawned PID ${child.pid}`);

  let previousTokenCount = runtime.shareTokens.length;
  const capture = (chunk) => {
    const text = chunk.toString();
    captureStartupOutput(runtime, text);
    addLog(text.trimEnd());
    if (runtime.shareTokens.length === previousTokenCount) return;
    runtime.urls = profile.type === 'public-service'
      ? runtime.shareTokens.map((token) => `https://${token}.shares.zrok.io`)
      : [];
    previousTokenCount = runtime.shareTokens.length;
    broadcastState();
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.on('error', (err) => addLog(`ERROR for ${profile.name}: ${err.message}`));
  child.on('close', async (code, signal) => {
    recordRuntime('cli-exit', { code, signal, intentional: runtime.intentionalStop });
    addLog(`Profile "${profile.name}" exited. code=${code} signal=${signal}`);
    try {
      await cleanupRuntimeShares(profile, runtime);
    } catch (err) {
      addLog(`Cleanup failed for "${profile.name}": ${err.message}`);
    } finally {
      activeShares.delete(profile.id);
      resolveClose({ code, signal });
      if (!runtime.intentionalStop && !runtime.starting) {
        if (autoRepairEnabled()) scheduleRepair(profile.id, 'process-exited');
        else desiredProfiles.delete(profile.id);
      }
      broadcastState();
    }
  });
  return runtime;
}

function clearInactiveProfiles() {
  for (const id of desiredProfiles) {
    if (!activeShares.has(id)) desiredProfiles.delete(id);
  }
}

async function startProfile(id, options = {}) {
  if (app.isQuitting) return { ok: false, message: 'Application is restarting.', state: getState() };
  starting++;
  try {
    return await startProfileAttempts(id, options);
  } finally {
    starting--;
    if (!starting && !autoRepairEnabled()) clearInactiveProfiles();
    if (!app.isQuitting) broadcastState();
  }
}

async function startProfileAttempts(id, options) {
  const profile = configStore.read().profiles.find((p) => p.id === id);
  if (!profile) return { ok: false, message: 'Profile not found.', state: getState() };
  if (activeShares.has(id)) return { ok: false, message: 'Profile already running.', state: getState() };
  if (!options.fromRepair) {
    desiredProfiles.add(id);
    clearRepairState(id, true);
  }
  const attempts = options.attempts || 3;
  const retryDelayMs = options.retryDelayMs || 2500;
  let lastStartup = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (app.isQuitting || !desiredProfiles.has(id)) return { ok: false, message: 'Start canceled.', state: getState() };
    let runtime;
    try {
      runtime = spawnProfileProcess(profile);
    } catch (err) {
      desiredProfiles.delete(id);
      addLog(`Profile "${profile.name}" could not start: ${err.message}`);
      return { ok: false, message: err.message, state: getState() };
    }
    const startup = await waitForStartup(profile, runtime, 5000);
    lastStartup = startup;
    if (startup.ok) {
      runtime.starting = false;
      runtime.output = '';
      runtime.healthStatus = 'checking';
      runtime.healthFailureCount = 0;
      clearRepairState(id);
      if (!runtime.shareTokens.length && profile.type !== 'private-access') await refreshRuntimeShareTokens(profile, runtime);
      broadcastState();
      setTimeout(() => runHealthChecks(), HEALTH_STARTUP_GRACE_MS);
      notify('zrok Desktop', `「${profile.name}」已啟動`);
      return { ...startup, state: getState() };
    }
    if (!startup.retryable || attempt >= attempts) break;
    addLog(`Retrying profile "${profile.name}" after zrok transient error (${attempt}/${attempts - 1}).`);
    await sleep(retryDelayMs);
  }
  if (lastStartup?.retryable) {
    notify('zrok Desktop 啟動失敗', `「${profile.name}」遇到 zrok service 暫時錯誤，請稍後重試。`);
    if (!options.fromRepair) scheduleRepair(id, 'startup-failed');
  } else if (!options.fromRepair) {
    desiredProfiles.delete(id);
  }
  broadcastState();
  return lastStartup || { ok: false, message: 'Profile failed to start.', state: getState() };
}

async function stopProfile(id) {
  const runtime = activeShares.get(id);
  const profile = configStore.read().profiles.find((p) => p.id === id);
  desiredProfiles.delete(id);
  clearRepairState(id, true);
  if (!runtime) {
    broadcastState();
    return { ok: true, message: 'Profile is not running.', state: getState() };
  }
  const pid = runtime.child.pid;
  addLog(`Stopping PID ${pid}`);
  runtime.intentionalStop = true;
  runtime.child.kill();
  await runtime.closePromise;
  broadcastState();
  notify('zrok Desktop', `「${profile?.name || id}」已停止`);
  return { ok: true, message: `Stopped PID ${pid}`, state: getState() };
}

async function stopAllShares() {
  desiredProfiles.clear();
  clearAllRepairStates(true);
  for (const id of Array.from(activeShares.keys())) await stopProfile(id);
  if (!activeShares.size) notify('zrok Desktop', '所有服務已停止');
  return { ok: true, state: getState() };
}

function requestQuitAfterCleanup() {
  if (quitCleanupPromise) return quitCleanupPromise;
  app.isQuitting = true;
  stopHealthMonitor();
  stopUpdateChecks();
  quitCleanupPromise = (async () => {
    try {
      closeAllEmbeddedViewers();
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
ipcMain.handle('app:logs', (event, revision) => {
  if (!isMainWindowSender(event) || revision === logRevision) return null;
  return { revision: logRevision, text: logBuffer.join('\n') };
});
ipcMain.on('app:keep-window', (event, keep) => {
  if (!isMainWindowSender(event)) return;
  keepWindow = keep === true;
  scheduleWindowRelease();
});
ipcMain.handle('app:checkForUpdates', async () => checkForAppUpdate({ manual: true }));
ipcMain.handle('app:installUpdate', (event, version) => {
  if (!isMainWindowSender(event) || event.senderFrame !== mainWindow.webContents.mainFrame) return { ok: false };
  return installUpdate(version);
});
ipcMain.handle('app:openUpdatePage', async () => openUpdatePage());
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
ipcMain.handle('share:open-public', async (event, id) => {
  if (!isMainWindowSender(event) || typeof id !== 'string' || !id.trim()) {
    return { ok: false, error: 'Public share request was not authorized.' };
  }
  const profile = configStore.read().profiles.find((item) => item.id === id);
  if (!profile || profile.type !== 'public-service') return { ok: false, error: 'Public profile was not found.' };
  const runtime = activeShares.get(id);
  if (!runtime || runtime.child.exitCode !== null) return { ok: false, error: 'Public profile is not running.' };
  const runtimeProfile = profileRuntime(profile);
  const validated = validateZrokShareUrl(runtimeProfile.url);
  if (!validated.ok) return { ok: false, error: 'Public share URL is not trusted.' };

  if (!shouldUseEmbeddedZrokViewer(configStore.read().settings)) {
    try {
      await shell.openExternal(validated.url);
      return { ok: true, mode: 'external', host: validated.host };
    } catch (_) {
      return { ok: false, error: 'Could not open the public share externally.' };
    }
  }

  try {
    await createEmbeddedZrokViewer(validated);
    return { ok: true, mode: 'embedded', host: validated.host };
  } catch (_) {
    return { ok: false, error: 'Could not open the embedded public share viewer.' };
  }
});
ipcMain.handle('settings:update', async (event, settings) => {
  if (!isMainWindowSender(event) || installing) return { ok: false, state: getState() };
  const incomingSettings = settings || {};
  if (Object.prototype.hasOwnProperty.call(incomingSettings, 'skipZrokInterstitial')
    && incomingSettings.skipZrokInterstitial !== true) {
    closeAllEmbeddedViewers();
  }
  const updated = configStore.updateSettings(incomingSettings);
  if (Object.prototype.hasOwnProperty.call(incomingSettings, 'openAtLogin')) {
    applyOpenAtLogin(updated.openAtLogin);
  }
  if (Object.prototype.hasOwnProperty.call(incomingSettings, 'autoRepair')) {
    reconcileAutoRepairSetting(updated.autoRepair !== false);
  }
  if (['checkForUpdates', 'updateChannel', 'updateMode'].some(k => Object.hasOwn(incomingSettings, k))) {
    const pending = updateJob;
    updateJob = null;
    pending?.abort();
    updateState = { status: 'idle', currentVersion: app.getVersion() };
    configStore.updateSettings({ lastUpdateCheckAt: null });
    if (pending) await pending.promise;
    if (updated.checkForUpdates) setTimeout(() => checkForAppUpdate(), 250);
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

// Keep diagnostics local and exclude command lines, URLs, tokens and error messages.
function recordRuntime(event, details = {}) {
  try {
    const file = path.join(portableDataDir, 'runtime.jsonl');
    if (fs.statSync(file, { throwIfNoEntry: false })?.size >= 524288) {
      fs.renameSync(file, file + '.1');
    }
    const { rss, heapUsed } = process.memoryUsage();
    fs.appendFileSync(file, JSON.stringify({ time: new Date().toISOString(), event,
      version: app.getVersion(), pid: process.pid, rss, heapUsed, shares: activeShares.size, ...details }) + '\n');
  } catch { /* A logging failure must not interrupt shares. */ }
}

if (gotSingleInstanceLock) {
  recordRuntime('start');
  process.on('uncaughtExceptionMonitor', (error, origin) =>
    recordRuntime('exception', { origin, type: error?.name }));
  app.on('child-process-gone', (_, details) =>
    recordRuntime('child-exit', { type: details.type, reason: details.reason, code: details.exitCode }));
  app.on('will-quit', () => recordRuntime('quit'));
  setInterval(() => recordRuntime('sample'), 300000).unref();
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.local.zrok-desktop-mvp');
    fs.mkdirSync(portableDataDir, { recursive: true });
    if (await restoreUpdate() || app.isQuitting) return;
    applyOpenAtLogin(configStore.read().settings.openAtLogin);
    createWindow();
    mainWindow.webContents.once('did-finish-load', () => {
      try { acknowledgeReplacement(cache.dir); } catch (err) { addLog('Update acknowledgement failed: ' + err.message); }
    });
    createTray();
    startHealthMonitor();
    startUpdateChecks();
    powerMonitor.on('resume', () => setTimeout(() => runHealthChecks(), 5000));
    setTimeout(() => autoStartProfiles(), 1200);
  });
}
// Subscribing keeps the main process and its shares alive without any windows.
app.on('window-all-closed', () => {});
app.on('before-quit', (event) => {
  if (app.isQuitting) return;
  event.preventDefault();
  requestQuitAfterCleanup();
});
