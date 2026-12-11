import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Play, Square, Terminal, ShieldCheck, Copy, RotateCw, Plus, Trash2, Save, KeyRound, Globe2, Settings, ListChecks, Wrench, LockKeyhole, Languages, CircleArrowUp, ExternalLink } from 'lucide-react';
import { LANGUAGE_OPTIONS, detectLanguage, getDictionary } from './i18n.js';
import './styles.css';

const previewParams = new URLSearchParams(window.location.search);
const previewProfiles = previewParams.has('remoteOutage') ? [{
  id: 'browser-profile',
  type: 'public-service',
  name: 'Public API',
  target: '127.0.0.1:3000',
  reservedName: 'browser-demo',
  status: 'running',
  healthStatus: 'remote-outage',
  healthReason: 'gateway-unavailable',
  url: 'https://browser-demo.shares.zrok.io'
}] : [];
const previewUpdate = previewParams.has('updateAvailable')
  ? { status: 'available', currentVersion: '0.2.5', latestVersion: '0.2.6', releaseName: 'zrok Desktop v0.2.6', releaseNotes: 'Preview release', releaseUrl: 'https://github.com/hikoyoshi/zrok-gui-client/releases/tag/v0.2.6', checkedAt: new Date().toISOString(), error: '' }
  : { status: 'current', currentVersion: '0.2.5', latestVersion: '0.2.5', releaseName: '', releaseNotes: '', releaseUrl: '', checkedAt: new Date().toISOString(), error: '' };

const mockState = {
  zrokBin: 'Browser preview mode: Electron preload not available',
  dataDir: 'Browser preview mode',
  zrokCli: { mode: 'bundled', label: 'Using bundled zrok CLI', bundledPath: 'resources/bin/win32-x64/zrok2.exe' },
  runningCount: previewProfiles.length,
  config: { settings: { zrokBinaryMode: 'bundled', customZrokBinaryPath: '', closeToTray: true, openAtLogin: false, autoRepair: true, checkForUpdates: true, skipZrokInterstitial: false, language: '' }, reservedNames: { items: [], lastSyncedAt: null }, profiles: previewProfiles },
  update: previewUpdate,
  profiles: previewProfiles,
  logs: ['Browser preview mode: open with npm run dev for real zrok controls.']
};

const api = window.zrokDesktop || {
  version: async () => ({ ok: true, stdout: 'Browser preview mode: zrok version requires Electron.', stderr: '', exitCode: 0 }),
  overview: async () => ({ ok: true, stdout: 'Browser preview mode: overview ok.', account: { enabled: true, label: 'Enabled', message: 'Browser preview: enabled' } }),
  enable: async () => ({ ok: false, stderr: 'Browser preview mode: enable disabled.' }),
  listNames: async () => ({ ok: true, names: ['browser-demo'], state: { ...mockState, config: { ...mockState.config, reservedNames: { items: [{ name: 'browser-demo', url: 'https://browser-demo.shares.zrok.io', lastSeenAt: new Date().toISOString() }], lastSyncedAt: new Date().toISOString() } } } }),
  createName: async (name) => ({ ok: true, stdout: `Browser preview: would create ${name}`, state: mockState }),
  deleteName: async (name) => ({ ok: true, stdout: `Browser preview: would delete ${name}`, state: { ...mockState, config: { ...mockState.config, reservedNames: { items: [], lastSyncedAt: new Date().toISOString() } } } }),
  listShares: async () => ({ ok: true, stdout: 'Browser preview: no shares.' }),
  getState: async () => mockState,
  checkForUpdates: async () => ({ ok: true, available: false, update: mockState.update, state: mockState }),
  openUpdatePage: async () => ({ ok: true, state: mockState }),
  saveProfile: async (p) => ({ ok: true, state: { ...mockState, profiles: [{ ...p, id: 'browser-profile', status: 'stopped', url: p.reservedName ? `https://${p.reservedName}.shares.zrok.io` : '' }] } }),
  deleteProfile: async () => ({ ok: true, state: mockState }),
  startProfile: async () => ({ ok: true, state: mockState, message: 'Browser preview: started' }),
  stopProfile: async () => ({ ok: true, state: mockState }),
  stopAll: async () => ({ ok: true, state: mockState }),
  openPublicShare: async (profileId) => ({ ok: true, mode: 'preview', profileId, state: mockState }),
  updateSettings: async (settings) => ({ ok: true, state: { ...mockState, config: { ...mockState.config, settings: { ...mockState.config.settings, ...settings } } } }),
  selectZrokBinary: async () => ({ ok: false, canceled: true, state: mockState }),
  getLogs: async () => ({ revision: 1, text: mockState.logs.join('\n') }),
  keepWindow: () => {},
  onState: () => () => {}
};

function outputText(result) {
  if (!result) return '';
  if (result.account) return `${result.account.label}\n${result.account.message}`;
  return result.message || result.stdout || result.stderr || result.error || JSON.stringify(result, null, 2);
}

function noticeText(label, response, t) {
  if (response?.ok === false) return t('failed', { label });
  if (label === t('syncNames')) return t('synced');
  if (response?.account) return response.account.enabled ? t('enabled') : t('notEnabled');
  return t('done', { label });
}

function emptyForm() {
  return { id: '', type: 'public-service', name: '', target: '127.0.0.1:3000', reservedName: '', shareToken: '', bind: '127.0.0.1:9191', autoStart: false };
}

function DiagnosticLog() {
  const [text, setText] = useState('');
  useEffect(() => {
    let revision = -1;
    let disposed = false;
    let timer;
    async function refresh() {
      const logs = document.hidden ? null : await api.getLogs(revision);
      if (disposed) return;
      if (logs) {
        revision = logs.revision;
        setText(logs.text);
      }
      timer = setTimeout(refresh, 1000);
    }
    refresh();
    return () => { disposed = true; clearTimeout(timer); };
  }, []);
  return <pre>{text || 'No logs yet.'}</pre>;
}

function App() {
  const [state, setState] = useState(mockState);
  const [activeTab, setActiveTab] = useState('services');
  const [form, setForm] = useState(emptyForm());
  const [enableToken, setEnableToken] = useState('');
  const [nameToCreate, setNameToCreate] = useState('');
  const [result, setResult] = useState('');
  const [notice, setNotice] = useState(null);
  const [accountStatus, setAccountStatus] = useState(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getState().then(setState);
    const offState = api.onState(setState);
    return offState;
  }, []);

  const keepWindow = Boolean(busy || enableToken || nameToCreate || JSON.stringify(form) !== JSON.stringify(emptyForm()));
  useEffect(() => { api.keepWindow(keepWindow); }, [keepWindow]);

  const reservedItems = state.config?.reservedNames?.items || [];
  const settings = state.config?.settings || {};
  const detectedLanguage = useMemo(() => detectLanguage(navigator.languages?.[0] || navigator.language), []);
  const language = settings.language || detectedLanguage;
  const dictionary = useMemo(() => getDictionary(language), [language]);
  const t = (key, params = {}) => {
    const value = dictionary[key];
    return typeof value === 'function' ? value(params) : (value || key);
  };
  const runningProfiles = useMemo(() => state.profiles.filter((p) => p.status !== 'stopped'), [state.profiles]);
  const cliLabel = (state.zrokCli?.mode || settings.zrokBinaryMode) === 'custom' ? t('customCli') : t('bundledCli');

  function statusLabel(profile) {
    if (profile.status === 'repairing' || profile.healthStatus === 'repairing') return t('repairing');
    if (profile.healthStatus === 'remote-outage') return t('zrokServiceIssue');
    if (profile.healthStatus === 'degraded') return t('connectionIssue');
    if (profile.healthStatus === 'checking') return t('checking');
    return profile.status === 'running' ? t('running') : t('stopped');
  }

  function healthReasonLabel(profile) {
    const reasons = {
      'local-unreachable': 'healthLocalUnreachable',
      'local-unhealthy': 'healthLocalUnhealthy',
      'access-listener-unreachable': 'healthAccessListenerUnreachable',
      'gateway-unavailable': 'healthGatewayUnavailable',
      'public-unreachable': 'healthPublicUnreachable',
      'process-exited': 'healthProcessExited',
      'startup-failed': 'healthStartupFailed'
    };
    return t(reasons[profile.healthReason] || 'healthRepairScheduled');
  }

  function typeLabel(type) {
    if (type === 'private-share') return t('privateProvider');
    if (type === 'private-access') return t('privateAccess');
    return t('publicService');
  }

  async function run(label, fn, options = {}) {
    setBusy(true);
    try {
      const response = await fn();
      if (response?.state) setState(response.state);
      if (response?.account) setAccountStatus(response.account);
      setResult(`${label}\n${outputText(response)}`);
      if (!options.deferNotice) setNotice({ ok: response?.ok !== false, text: options.notice || noticeText(label, response, t) });
      if (options.toDiagnostics) setActiveTab('diagnostics');
      return response;
    } catch (err) {
      setResult(`${label}\nERROR: ${err.message}`);
      setNotice({ ok: false, text: t('failed', { label }) });
      return { ok: false, error: err.message };
    } finally { setBusy(false); }
  }

  async function checkAccount() {
    return run(t('checkAccount'), () => api.overview());
  }

  async function saveProfile(event) {
    event.preventDefault();
    const response = await run(t('saveProfile'), () => api.saveProfile(form));
    if (response.ok) setForm(emptyForm());
  }

  async function listNames() {
    await run(t('syncNames'), () => api.listNames());
  }

  async function createName() {
    const response = await run(t('createName'), () => api.createName(nameToCreate));
    if (response.ok) setNameToCreate('');
  }

  async function changeLanguage(nextLanguage) {
    const response = await run(t('language'), () => api.updateSettings({ language: nextLanguage }), { deferNotice: true });
    if (response?.ok !== false) {
      const nextDictionary = getDictionary(nextLanguage);
      const nextLanguageLabel = typeof nextDictionary.language === 'function' ? nextDictionary.language() : nextDictionary.language;
      const doneLabel = typeof nextDictionary.done === 'function' ? nextDictionary.done({ label: nextLanguageLabel }) : `${nextLanguageLabel} complete`;
      setNotice({ ok: true, text: doneLabel });
    }
    return response;
  }

  async function checkAppUpdate() {
    try {
      const response = await api.checkForUpdates();
      if (response?.state) setState(response.state);
      const available = response?.update?.status === 'available' || response?.available;
      setResult(`${t('checkAppUpdate')}\n${available ? t('updateAvailableVersion', { version: response.update.latestVersion }) : (response?.ok === false ? t('updateCheckFailed') : t('appUpToDate'))}`);
      setNotice({ ok: response?.ok !== false, text: response?.ok === false ? t('updateCheckFailed') : (available ? t('updateAvailableVersion', { version: response.update.latestVersion }) : t('appUpToDate')) });
      if (available) setDismissedUpdateVersion('');
      return response;
    } catch (err) {
      setNotice({ ok: false, text: t('updateCheckFailed') });
      return { ok: false, error: err.message };
    }
  }

  const update = state.update || {};
  const updating = update.installing || update.status === 'checking' || update.phase === 'downloading';
  const ready = update.phase === 'ready';
  const installBlocked = update.blocked || keepWindow || updating;
  const updateDetail = update.installing ? t('installing')
    : update.phase === 'downloading' ? t('downloading') + ' ' + update.percent + '%'
    : update.phase === 'failed' ? t('updateFailed')
    : update.phase === 'manual' ? t('updateManual')
    : ready ? t('ready') : '';

  async function confirmUpdate() {
    if (!ready || installBlocked || !window.confirm(t('confirmInstall'))) return;
    const response = await api.installUpdate(update.latestVersion).catch(() => null);
    if (!response?.ok) setNotice({ ok: false, text: t('updateFailed') });
  }

  async function deleteReservedName(item) {
    if (!window.confirm(t('deleteNameConfirm', { name: item.name }))) return;
    const response = await run(t('deleteName'), () => api.deleteName(item.name), { notice: t('deleteNameDone') });
    if (response.ok && form.reservedName === item.name) setForm((current) => ({ ...current, reservedName: '' }));
  }

  async function copy(text) {
    await navigator.clipboard.writeText(text);
    setResult(`${t('copied')}\n${text}`);
    setNotice({ ok: true, text: t('copied') });
  }

  async function openPublicShare(profile) {
    const response = await run(t('openShare'), () => api.openPublicShare(profile.id), { deferNotice: true });
    if (response?.ok === false) {
      setNotice({ ok: false, text: t('openShareFailed') });
      return response;
    }
    const noticeKey = response?.mode === 'embedded'
      ? 'openedInApp'
      : response?.mode === 'external'
        ? 'openedExternally'
        : 'previewOpened';
    setNotice({ ok: true, text: t(noticeKey) });
    return response;
  }

  function editProfile(profile) {
    setForm({ ...emptyForm(), ...profile });
    setActiveTab('services');
  }

  const tabs = [
    { id: 'services', label: t('services'), icon: ListChecks },
    { id: 'names', label: t('names'), icon: Globe2 },
    { id: 'settings', label: t('settings'), icon: Settings },
    { id: 'diagnostics', label: t('diagnostics'), icon: Terminal }
  ];

  return <main className="app">
    <section className="hero compact">
      <div>
        <p className="eyebrow">zrok Desktop Client</p>
        <h1>zrok Desktop</h1>
        <p className="sub">{t('heroSubtitle')}</p>
      </div>
      <div className={`status ${runningProfiles.length ? 'running' : 'stopped'}`}>
        <span>{runningProfiles.length ? t('running') : t('notStarted')}</span>
        <strong>{t('serviceCount', { running: runningProfiles.length, total: state.profiles.length })}</strong>
      </div>
    </section>

    <nav className="tabs">{tabs.map((tab) => { const Icon = tab.icon; return <button key={tab.id} className={`tab ${activeTab === tab.id ? 'active' : ''}`} onClick={() => { setActiveTab(tab.id); setNotice(null); }}><Icon size={16}/>{tab.label}</button>; })}</nav>
    {update.status === 'available' && activeTab !== 'settings' && dismissedUpdateVersion !== update.latestVersion && <div className="notice update-notice">
      <span>{t('updateAvailableVersion', { version: update.latestVersion })} {updateDetail}</span>
      <span className="notice-actions"><button className="link-button" onClick={() => { setActiveTab('settings'); setNotice(null); }}><CircleArrowUp size={15}/>{t('appUpdates')}</button><button className="notice-close" aria-label={t('closeNotice')} onClick={() => setDismissedUpdateVersion(update.latestVersion)}>×</button></span>
    </div>}
    {notice && activeTab !== 'diagnostics' && <div className={`notice ${notice.ok ? 'good' : 'bad'}`}><span>{notice.text}</span><span className="notice-actions"><button className="link-button" onClick={() => { setActiveTab('diagnostics'); setNotice(null); }}>{t('viewDiagnostics')}</button><button className="notice-close" aria-label={t('closeNotice')} onClick={() => setNotice(null)}>×</button></span></div>}

    {activeTab === 'services' && <section className="tab-panel">
      <div className="setup-strip">
        <div className="step-card good"><span>1</span><strong>{t('stepZrok')}</strong><small>{cliLabel}</small></div>
        <div className={`step-card ${reservedItems.length ? 'good' : ''}`}><span>2</span><strong>{t('stepUrlToken')}</strong><small>{reservedItems.length ? t('fixedUrlCount', { count: reservedItems.length }) : t('urlTokenEmpty')}</small></div>
        <div className={`step-card ${state.profiles.length ? 'good' : ''}`}><span>3</span><strong>{t('stepServices')}</strong><small>{state.profiles.length ? t('savedProfileCount', { count: state.profiles.length }) : t('firstService')}</small></div>
      </div>
      <section className="grid main-grid">
        <form className="card" onSubmit={saveProfile}>
          <h2><Save size={18}/> {form.id ? t('editService') : t('addService')}</h2>
          <p className="muted">{t('settingsSavedJson')}</p>
          <label>{t('serviceType')}</label>
          <select value={form.type} onChange={(e) => setForm({ ...emptyForm(), id: form.id, name: form.name, type: e.target.value })}>
            <option value="public-service">{t('publicServiceOption')}</option>
            <option value="private-share">{t('privateShareOption')}</option>
            <option value="private-access">{t('privateAccessOption')}</option>
          </select>
          <label>{t('name')}</label>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('namePlaceholder')} required />
          {(form.type === 'public-service' || form.type === 'private-share') && <>
            <label>{t('target')}</label>
            <input value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} placeholder={t('targetPlaceholder')} required />
          </>}
          {form.type === 'public-service' && <>
            <label>{t('reservedUrl')}</label>
            <select value={form.reservedName} onChange={(e) => setForm({ ...form, reservedName: e.target.value })}>
              <option value="">{t('temporaryUrlOption')}</option>
              {reservedItems.map((item) => <option key={item.name} value={item.name}>{item.name}.shares.zrok.io</option>)}
            </select>
            <div className="hint">{t('fixedUrlHint')}</div>
          </>}
          {form.type === 'private-share' && <div className="hint">{t('privateShareHint')}</div>}
          {form.type === 'private-access' && <>
            <label>{t('privateToken')}</label>
            <input value={form.shareToken} onChange={(e) => setForm({ ...form, shareToken: e.target.value })} placeholder={t('privateTokenPlaceholder')} required />
            <label>{t('bind')}</label>
            <input value={form.bind} onChange={(e) => setForm({ ...form, bind: e.target.value })} placeholder="127.0.0.1:9191" required />
            <div className="hint">{t('privateAccessHint')}</div>
          </>}
          <div className="choice"><label><input type="checkbox" checked={Boolean(form.autoStart)} onChange={(e) => setForm({ ...form, autoStart: e.target.checked })}/> {t('autoStartProfile')}</label><p className="hint">{t('autoStartHint')}</p></div>
          <div className="actions"><button type="submit" disabled={busy}><Save size={16}/> {t('saveSettings')}</button><button type="button" className="secondary" onClick={() => setForm(emptyForm())}>{t('clear')}</button></div>
        </form>

        <div className="profiles">
          {state.profiles.length === 0 && <div className="card empty">{t('noProfiles')}</div>}
          {state.profiles.map((profile) => <div className="card profile" key={profile.id}>
            <div className="profile-head">
              <div><h2>{profile.name}</h2><p className="muted mono">{typeLabel(profile.type)} {profile.target ? `｜${t('local')}：${profile.target}` : ''}{profile.bind ? `｜${t('entry')}：${profile.bind}` : ''}{profile.autoStart ? `｜${t('autoStart')}` : ''}</p></div>
              <span className={`pill ${profile.status} ${profile.healthStatus || ''}`}>{statusLabel(profile)}</span>
            </div>
            {profile.url && <p className="url">{profile.url}</p>}
            {(['degraded', 'repairing', 'remote-outage'].includes(profile.healthStatus)) && <p className={`health-note ${profile.healthStatus}`}>{healthReasonLabel(profile)}</p>}
            <div className="actions">
              <button onClick={() => run(`${t('start')} ${profile.name}`, () => api.startProfile(profile.id))} disabled={busy || profile.status !== 'stopped'}><Play size={16}/> {t('start')}</button>
              <button className="danger" onClick={() => run(`${t('stop')} ${profile.name}`, () => api.stopProfile(profile.id))} disabled={busy || profile.status === 'stopped'}><Square size={16}/> {t('stop')}</button>
              {profile.type === 'public-service' && profile.url && <button onClick={() => openPublicShare(profile)} disabled={busy || profile.status !== 'running'}><ExternalLink size={16}/> {t('openShare')}</button>}
              {profile.url && <button className="secondary" onClick={() => copy(profile.url)}><Copy size={16}/> {profile.type === 'public-service' ? t('copyUrl') : t('copy')}</button>}
              <button className="secondary" onClick={() => editProfile(profile)}>{t('edit')}</button>
              <button className="ghost-danger" onClick={() => run(`${t('delete')} ${profile.name}`, () => api.deleteProfile(profile.id))}><Trash2 size={16}/> {t('delete')}</button>
            </div>
          </div>)}
        </div>
      </section>
    </section>}

    {activeTab === 'names' && <section className="tab-panel grid two-col">
      <div className="card">
        <h2><Globe2 size={18}/> {t('fixedUrls')}</h2>
        <p className="muted">{t('reservedIntro')} <code>my-demo</code> → <code>https://my-demo.shares.zrok.io</code>.</p>
        <div className="inline-row"><input value={nameToCreate} onChange={(e) => setNameToCreate(e.target.value)} placeholder="my-demo" /><button onClick={createName} disabled={busy || !nameToCreate}><Plus size={16}/> {t('create')}</button></div>
        <div className="actions"><button onClick={listNames} disabled={busy}><RotateCw size={16}/> {t('syncFromZrok')}</button></div>
        <p className="muted">{t('lastSync')}：{state.config?.reservedNames?.lastSyncedAt ? new Date(state.config.reservedNames.lastSyncedAt).toLocaleString() : t('neverSynced')}</p>
      </div>
      <div className="card">
        <h2>{t('recordedUrls')}</h2>
        {reservedItems.length === 0 && <p className="muted">{t('noNames')}</p>}
        <div className="name-list">{reservedItems.map((item) => <div className="name-row-shell" key={item.name}>
          <button className="name-row" title={t('useName')} onClick={() => { setForm((f) => ({ ...f, type: 'public-service', reservedName: item.name })); setActiveTab('services'); setNotice(null); }}><strong>{item.name}</strong><span>{item.url}</span></button>
          <button className="name-delete" title={t('deleteName')} aria-label={`${t('deleteName')} ${item.name}`} onClick={() => deleteReservedName(item)} disabled={busy}><Trash2 size={16}/></button>
        </div>)}</div>
      </div>
    </section>}

    {activeTab === 'settings' && <section className="tab-panel grid two-col">
      <div className="card">
        <h2><ShieldCheck size={18}/> {t('zrokCli')}</h2>
        <p className="muted">{t('cliIntro')}</p>
        <div className="choice"><label><input type="radio" checked={(settings.zrokBinaryMode || 'bundled') === 'bundled'} onChange={() => run(t('switchBundled'), () => api.updateSettings({ zrokBinaryMode: 'bundled', customZrokBinaryPath: '' }))}/> {t('useBundledCli')}</label></div>
        <div className="choice"><label><input type="radio" checked={settings.zrokBinaryMode === 'custom'} onChange={() => run(t('switchCustom'), () => api.updateSettings({ zrokBinaryMode: 'custom' }))}/> {t('useCustomCli')}</label></div>
        <p className="muted mono">{t('current')}：{cliLabel}</p>
        <p className="muted mono">{t('configFile')}：{state.dataDir ? `${state.dataDir}\\config.json` : ''}</p>
        {settings.customZrokBinaryPath && <p className="muted mono">{t('custom')}：{settings.customZrokBinaryPath}</p>}
        <div className="choice"><label><input type="checkbox" checked={Boolean(settings.openAtLogin)} onChange={(e) => run(e.target.checked ? t('openLoginOn') : t('openLoginOff'), () => api.updateSettings({ openAtLogin: e.target.checked }))}/> {t('openAtLogin')}</label><p className="hint">{t('openAtLoginHint')}</p></div>
        <div className="choice"><label><input type="checkbox" checked={settings.autoRepair !== false} onChange={(e) => run(e.target.checked ? t('autoRepairOn') : t('autoRepairOff'), () => api.updateSettings({ autoRepair: e.target.checked }))}/> {t('autoRepair')}</label><p className="hint">{t('autoRepairHint')}</p></div>
        <div className="choice"><label><input type="checkbox" checked={settings.skipZrokInterstitial === true} onChange={(e) => run(e.target.checked ? t('skipInterstitialOn') : t('skipInterstitialOff'), () => api.updateSettings({ skipZrokInterstitial: e.target.checked }))}/> {t('skipZrokInterstitial')}</label><p className="hint">{t('skipZrokInterstitialHint')}</p></div>
        <div className="actions"><button className="secondary" onClick={() => run(t('selectZrok'), () => api.selectZrokBinary())}>{t('chooseFile')}</button><button onClick={() => run(t('zrokVersion'), () => api.version())}>{t('checkVersion')}</button></div>
      </div>
      <div className="settings-stack">
        <div className="card update-card">
          <h2><CircleArrowUp size={18}/> {t('appUpdates')}</h2>
          <p className="muted">{t('currentVersion')}：<strong>v{state.update?.currentVersion || '—'}</strong></p>
          {update.status === 'available' && <div className={`update-status ${update.phase === 'failed' ? 'error' : 'available'}`} role="status">
            <strong>{t('updateAvailableVersion', { version: update.latestVersion })}</strong>
            <span>{updateDetail || update.releaseName}</span>
            {update.phase === 'downloading' && <progress value={update.percent} max="100" aria-label={t('downloading')}/>}
            {ready && update.blocked && <span>{t('updateBlocked')}</span>}
            {ready && !update.blocked && keepWindow && <span>{t('updateDraft')}</span>}
            {ready && settings.updateMode === 'startup' && settings.checkForUpdates && <span>{t('updateStartup')}</span>}
          </div>}
          {update.status === 'rollback' && <div className="update-status error">{t('updateRolledBack')}</div>}
          {state.update?.status === 'current' && <div className="update-status current">{t('appUpToDate')}</div>}
          {state.update?.status === 'error' && <div className="update-status error">{t('updateCheckFailed')}</div>}
          {state.update?.status === 'checking' && <div className="update-status checking">{t('checkingUpdates')}</div>}
          <div className="choice"><label><input type="checkbox" checked={settings.checkForUpdates !== false} onChange={(e) => run(e.target.checked ? t('updateChecksOn') : t('updateChecksOff'), () => api.updateSettings({ checkForUpdates: e.target.checked }))}/> {t('automaticUpdateChecks')}</label><p className="hint">{t('updateChecksHint')}</p></div>
          <label htmlFor="update-mode">{t('updateMode')}</label>
          <select id="update-mode" disabled={busy || update.installing} value={settings.updateMode || 'confirm'} onChange={e => run(t('updateMode'), () => api.updateSettings({ updateMode: e.target.value }))}>
            <option value="notify">{t('notifyMode')}</option>
            <option value="confirm">{t('confirmMode')}</option>
            <option value="startup">{t('startupMode')}</option>
          </select>
          <label htmlFor="update-channel">{t('updateChannel')}</label>
          <select id="update-channel" disabled={busy || update.installing} value={settings.updateChannel || 'stable'} onChange={e => run(t('updateChannel'), () => api.updateSettings({ updateChannel: e.target.value }))}>
            <option value="stable">{t('stableChannel')}</option>
            <option value="preview">{t('previewChannel')}</option>
          </select>
          <div className="actions">
            {ready && <button onClick={confirmUpdate} disabled={installBlocked}><CircleArrowUp size={16}/> {t('installUpdate')}</button>}
            <button className={ready ? 'secondary' : ''} onClick={checkAppUpdate} disabled={busy || updating}><RotateCw size={16}/> {t('checkAppUpdate')}</button>
            {update.status === 'available' && <button className="secondary" onClick={() => api.openUpdatePage()}><ExternalLink size={16}/> {t('viewRelease')}</button>}
          </div>
        </div>
        <div className="card language-card">
          <h2><Languages size={18}/> {t('language')}</h2>
          <select value={language} onChange={(e) => changeLanguage(e.target.value)}>
            {LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <p className="hint">{t('languageHint')}</p>
        </div>
        <div className="card">
          <h2><KeyRound size={18}/> {t('zrokAccount')}</h2>
          <p className="muted">{t('tokenHint')}</p>
          {accountStatus && <div className={`account-status ${accountStatus.enabled ? 'good' : 'bad'}`}><strong>{accountStatus.enabled ? t('enabled') : t('notEnabled')}</strong></div>}
          <label>{t('enableToken')}</label>
          <div className="inline-row"><input type="password" value={enableToken} onChange={(e) => setEnableToken(e.target.value)} placeholder={t('enableTokenPlaceholder')} /><button onClick={() => run('zrok enable', () => api.enable(enableToken))} disabled={busy || !enableToken}><LockKeyhole size={16}/> {t('enable')}</button></div>
          <div className="actions"><button className="secondary" onClick={checkAccount}>{t('checkEnabled')}</button></div>
        </div>
      </div>
    </section>}

    {activeTab === 'diagnostics' && <section className="tab-panel grid logs-grid">
      <div className="card logs"><h2><Terminal size={18}/> {t('logs')}</h2><DiagnosticLog /></div>
      <div className="card result"><h2><Wrench size={18}/> {t('commandResult')}</h2><div className="actions"><button className="danger" onClick={() => run(t('stopAll'), () => api.stopAll())} disabled={busy || !runningProfiles.length}>{t('stopAll')}</button><button onClick={() => run('List shares', () => api.listShares())} disabled={busy}>{t('listShares')}</button><button onClick={() => run('zrok overview', () => api.overview())} disabled={busy}>Overview</button></div><pre>{result || t('diagnosticsPlaceholder')}</pre></div>
    </section>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
