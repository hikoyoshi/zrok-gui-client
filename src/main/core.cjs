const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PROFILE_TYPES = ['public-service', 'private-share', 'private-access'];

const DEFAULT_CONFIG = {
  version: 1,
  settings: {
    closeToTray: true,
    openAtLogin: false,
    autoRepair: true,
    checkForUpdates: true,
    updateMode: 'confirm',
    updateChannel: 'stable',
    lastUpdateCheckAt: null,
    lastNotifiedUpdateVersion: '',
    zrokBinaryMode: 'bundled',
    customZrokBinaryPath: '',
    language: '',
    skipZrokInterstitial: false
  },
  reservedNames: {
    items: [],
    lastSyncedAt: null
  },
  profiles: []
};

function validateReservedName(name) {
  const value = String(name || '').trim();
  if (!value) return { ok: true, value: '' };
  if (value.length < 3 || value.length > 63) return { ok: false, error: 'Reserved name must be 3-63 characters.' };
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value)) {
    return { ok: false, error: 'Use lowercase letters, numbers, and hyphens; cannot start/end with hyphen.' };
  }
  if (value.includes('--')) return { ok: false, error: 'Avoid consecutive hyphens.' };
  return { ok: true, value };
}

function validateTarget(target) {
  const value = String(target || '').trim();
  const match = value.match(/^([a-zA-Z0-9_.-]+):(\d{1,5})$/);
  if (!match) return { ok: false, error: 'Target must look like 127.0.0.1:3000 or localhost:8080.' };
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'Port must be 1-65535.' };
  return { ok: true, value: `${match[1]}:${port}`, host: match[1], port };
}

function validateShareToken(token) {
  const value = String(token || '').trim();
  if (!value) return { ok: false, error: 'Share token is required.' };
  if (!/^[a-zA-Z0-9_-]{6,}$/.test(value)) return { ok: false, error: 'Share token looks invalid.' };
  return { ok: true, value };
}

const ZROK_SHARE_SUFFIX = '.shares.zrok.io';
const ZROK_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isSafeAsciiUrlInput(value) {
  return !/[\u0000-\u001f\u007f-\u009f]/.test(value) && !/[^\x00-\x7f]/.test(value);
}

function validateZrokShareHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (!host.endsWith(ZROK_SHARE_SUFFIX)) return { ok: false, error: 'Host is not a zrok public share.' };
  const label = host.slice(0, -ZROK_SHARE_SUFFIX.length);
  if (!label || label.includes('.') || label.startsWith('xn--') || !ZROK_LABEL_PATTERN.test(label)) {
    return { ok: false, error: 'Host must contain exactly one safe zrok share label.' };
  }
  return { ok: true, host, label };
}

function validateZrokShareUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || !isSafeAsciiUrlInput(raw)) return { ok: false, error: 'Share URL must be a non-empty ASCII URL.' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    return { ok: false, error: 'Share URL is malformed.' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    return { ok: false, error: 'Share URL must use HTTPS without credentials or a non-default port.' };
  }
  const host = validateZrokShareHostname(parsed.hostname);
  if (!host.ok) return host;
  return { ok: true, url: parsed.toString(), host: host.host, label: host.label };
}

function shouldUseEmbeddedZrokViewer(settings) {
  return settings?.skipZrokInterstitial === true;
}

function shouldAttachZrokInterstitialHeader(requestUrl, trustedHost, enabled) {
  if (enabled !== true) return false;
  const trusted = validateZrokShareHostname(trustedHost);
  if (!trusted.ok) return false;
  const raw = String(requestUrl || '');
  if (!raw || !isSafeAsciiUrlInput(raw)) return false;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    return false;
  }
  if (!['https:', 'wss:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.port) return false;
  return parsed.hostname.toLowerCase() === trusted.host;
}

function parseShareTokens(text) {
  const normalized = String(text || '').replace(/\\\\n/g, '\n').replace(/\\n/g, '\n');
  const tokens = new Set();
  const endpointRe = /\b([a-z0-9]{8,})\.shares\.zrok\.io\b/gi;
  let match;
  while ((match = endpointRe.exec(normalized))) tokens.add(match[1]);
  const privateRe = /\bzrok2\s+access\s+private\s+([a-zA-Z0-9_-]{6,})\b/gi;
  while ((match = privateRe.exec(normalized))) tokens.add(match[1]);
  return Array.from(tokens);
}

function captureStartupOutput(runtime, text) {
  if (!runtime.starting) return;
  runtime.output = (runtime.output + text).slice(-32768);
  if (!runtime.shareTokens.length) {
    // A private token may be split between two stdout chunks.
    runtime.shareTokens = parseShareTokens(runtime.output.replace(/\bzrok2\s+access\s+private\s+[a-zA-Z0-9_-]+$/i, ''));
  }
}

function parseShareTableTokens(text, profile = {}) {
  const tokens = new Set();
  const target = profile.target || '';
  const reservedUrl = profile.reservedName ? `${profile.reservedName}.shares.zrok.io` : '';
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!((target && line.includes(target)) || (reservedUrl && line.includes(reservedUrl)))) continue;
    const match = line.match(/│\s*([a-z0-9]{8,})\s*│/i);
    if (match) tokens.add(match[1]);
  }
  return Array.from(tokens);
}

function sanitizeSensitiveText(text) {
  return String(text || '')
    .replace(/(enable\s+)[^\s]+/gi, '$1****')
    .replace(/(access\s+private\s+)[a-zA-Z0-9_-]{6,}\b/gi, '$1****')
    .replace(/((?:delete\s+share|backend\s+share|share\s+token|private\s+token)\s*[:=]?\s+)[a-zA-Z0-9_-]{6,}\b/gi, '$1****');
}

function isSafeRetryCommand(args) {
  const normalized = Array.isArray(args) ? args.map((arg) => String(arg || '').toLowerCase()) : [];
  if (normalized.length === 1 && ['version', 'overview'].includes(normalized[0])) return true;
  if (normalized[0] === 'list' && ['names', 'shares'].includes(normalized[1])) return true;
  if (normalized[0] === 'delete' && ['name', 'share'].includes(normalized[1])) return true;
  return false;
}

function isAlreadyAbsentDelete(args, text) {
  const normalized = Array.isArray(args) ? args.map((arg) => String(arg || '').toLowerCase()) : [];
  if (normalized[0] !== 'delete' || !['name', 'share'].includes(normalized[1])) return false;
  return /(?:not found|does not exist|doesn't exist|no such (?:share|name)|already deleted)/i.test(String(text || ''));
}

function repairBackoffMs(attempt, baseMs = 5000, maxMs = 300000) {
  const normalizedAttempt = Math.max(1, Number(attempt) || 1);
  return Math.min(maxMs, baseMs * (2 ** (normalizedAttempt - 1)));
}

function isGatewayFailureStatus(statusCode) {
  return [502, 503, 504].includes(Number(statusCode));
}

function isServerFailureStatus(statusCode) {
  const value = Number(statusCode);
  return Number.isInteger(value) && value >= 500 && value <= 599;
}

function isRemoteHealthReason(reason) {
  return ['gateway-unavailable', 'public-unreachable'].includes(String(reason || ''));
}

function isRepairableHealthReason(reason) {
  return ['process-exited', 'access-listener-unreachable'].includes(String(reason || ''));
}

function remoteProbeBackoffMs(failureCount) {
  const count = Math.max(1, Number(failureCount) || 1);
  if (count === 1) return 120000;
  if (count === 2) return 300000;
  return 900000;
}

function parseVersion(value) {
  const match = String(value || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || ''
  };
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  for (const key of ['major', 'minor', 'patch']) {
    if (a[key] !== b[key]) return a[key] > b[key] ? 1 : -1;
  }
  if (a.prerelease === b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease, 'en', { numeric: true }) > 0 ? 1 : -1;
}

function parseGitHubRelease(payload, includePreview = false) {
  if (!payload || typeof payload !== 'object' || payload.draft) return null;
  const version = String(payload.tag_name || '').replace(/^v/i, '');
  const parsed = parseVersion(version);
  if (!parsed || version.length > 64 || (!includePreview && (payload.prerelease || parsed.prerelease))) return null;
  const releaseUrl = 'https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v' + version;
  if (payload.html_url !== releaseUrl) return null;
  return {
    version,
    name: String(payload.name || payload.tag_name || `v${version}`).slice(0, 160),
    notes: String(payload.body || '').slice(0, 4000),
    publishedAt: payload.published_at || null,
    url: releaseUrl
  };
}

function parseReservedNames(text) {
  const names = new Set();
  const re = /\b([a-z0-9][a-z0-9-]*[a-z0-9])\.shares\.zrok\.io\b/gi;
  let match;
  while ((match = re.exec(String(text || '')))) names.add(match[1]);
  return Array.from(names).sort();
}

function createProfile(input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Profile name is required.');
  const type = input.type || 'public-service';
  if (!PROFILE_TYPES.includes(type)) throw new Error('Unsupported profile type.');

  const reserved = validateReservedName(input.reservedName || '');
  if (!reserved.ok) throw new Error(reserved.error);

  let targetValue = '';
  let shareTokenValue = '';
  let bindValue = '';

  if (type === 'public-service' || type === 'private-share') {
    const target = validateTarget(input.target);
    if (!target.ok) throw new Error(target.error);
    targetValue = target.value;
  }

  if (type === 'private-access') {
    const shareToken = validateShareToken(input.shareToken);
    if (!shareToken.ok) throw new Error(shareToken.error);
    const bind = validateTarget(input.bind || '127.0.0.1:9191');
    if (!bind.ok) throw new Error(`Bind ${bind.error}`);
    shareTokenValue = shareToken.value;
    bindValue = bind.value;
  }

  const now = new Date().toISOString();
  return {
    id: input.id || `profile_${crypto.randomUUID()}`,
    name,
    type,
    target: targetValue,
    reservedName: type === 'public-service' ? reserved.value : '',
    shareToken: shareTokenValue,
    bind: bindValue,
    autoStart: Boolean(input.autoStart),
    createdAt: input.createdAt || now,
    updatedAt: now
  };
}

function buildZrokArgs(profile) {
  if (profile.type === 'private-share') return ['share', 'private', profile.target, '--headless'];
  if (profile.type === 'private-access') return ['access', 'private', profile.shareToken, '--bind', profile.bind || '127.0.0.1:9191', '--headless'];
  const args = ['share', 'public', profile.target, '--headless'];
  if (profile.reservedName) args.splice(3, 0, '-n', `public:${profile.reservedName}`);
  return args;
}

function ensureConfigShape(config) {
  const incomingSettings = (config && config.settings) || {};
  return {
    ...DEFAULT_CONFIG,
    ...(config || {}),
    settings: {
      ...DEFAULT_CONFIG.settings,
      ...incomingSettings,
      updateMode: ['notify', 'startup'].includes(incomingSettings.updateMode) ? incomingSettings.updateMode : 'confirm',
      updateChannel: incomingSettings.updateChannel === 'preview' ? 'preview' : 'stable',
      skipZrokInterstitial: incomingSettings.skipZrokInterstitial === true
    },
    reservedNames: {
      ...DEFAULT_CONFIG.reservedNames,
      ...((config && config.reservedNames) || {}),
      items: Array.isArray(config && config.reservedNames && config.reservedNames.items) ? config.reservedNames.items : []
    },
    profiles: Array.isArray(config && config.profiles) ? config.profiles : []
  };
}

function normalizeReservedNameItems(names, now = new Date().toISOString()) {
  return Array.from(new Set((names || [])
    .map((name) => String(name || '').trim())
    .filter(Boolean)))
    .sort()
    .map((name) => ({
      name,
      url: `https://${name}.shares.zrok.io`,
      lastSeenAt: now
    }));
}

function createConfigStore(configPath) {
  function read() {
    if (!fs.existsSync(configPath)) return ensureConfigShape(DEFAULT_CONFIG);
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    return ensureConfigShape(parsed);
  }
  function write(config) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(ensureConfigShape(config), null, 2), 'utf8');
    return read();
  }
  function listProfiles() {
    return read().profiles;
  }
  function upsertProfile(input) {
    const config = read();
    const existing = input.id ? config.profiles.find((p) => p.id === input.id) : null;
    const profile = createProfile({ ...existing, ...input, createdAt: existing?.createdAt });
    const nextProfiles = existing
      ? config.profiles.map((p) => (p.id === profile.id ? profile : p))
      : [...config.profiles, profile];
    write({ ...config, profiles: nextProfiles });
    return profile;
  }
  function deleteProfile(id) {
    const config = read();
    write({ ...config, profiles: config.profiles.filter((p) => p.id !== id) });
    return true;
  }
  function updateSettings(settings) {
    const config = read();
    return write({ ...config, settings: { ...config.settings, ...settings } }).settings;
  }
  function updateReservedNames(names) {
    const config = read();
    const now = new Date().toISOString();
    const reservedNames = {
      items: normalizeReservedNameItems(names, now),
      lastSyncedAt: now
    };
    write({ ...config, reservedNames });
    return reservedNames;
  }
  function removeReservedName(name) {
    const target = String(name || '').trim();
    const config = read();
    const remainingNames = config.reservedNames.items
      .map((item) => item.name)
      .filter((itemName) => itemName !== target);
    const reservedNames = {
      items: normalizeReservedNameItems(remainingNames, new Date().toISOString()),
      lastSyncedAt: config.reservedNames.lastSyncedAt
    };
    const profiles = config.profiles.map((profile) => (
      profile.reservedName === target ? { ...profile, reservedName: '', updatedAt: new Date().toISOString() } : profile
    ));
    write({ ...config, reservedNames, profiles });
    return reservedNames;
  }
  return { read, write, listProfiles, upsertProfile, deleteProfile, updateSettings, updateReservedNames, removeReservedName };
}

module.exports = {
  PROFILE_TYPES,
  DEFAULT_CONFIG,
  validateReservedName,
  validateTarget,
  validateShareToken,
  validateZrokShareUrl,
  shouldUseEmbeddedZrokViewer,
  shouldAttachZrokInterstitialHeader,
  parseShareTokens,
  captureStartupOutput,
  parseShareTableTokens,
  sanitizeSensitiveText,
  isSafeRetryCommand,
  isAlreadyAbsentDelete,
  repairBackoffMs,
  isGatewayFailureStatus,
  isServerFailureStatus,
  isRemoteHealthReason,
  isRepairableHealthReason,
  remoteProbeBackoffMs,
  compareVersions,
  parseGitHubRelease,
  parseReservedNames,
  normalizeReservedNameItems,
  createProfile,
  buildZrokArgs,
  ensureConfigShape,
  createConfigStore
};
