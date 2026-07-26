import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity, ArrowUpRight, Box, Check, ChevronRight, CircleHelp, Clipboard,
  Command, Container, Copy, Cpu, ExternalLink, HardDrive, Keyboard, LayoutDashboard,
  LogOut, Menu, Plus, RefreshCw, Search, Server, ShieldCheck, Smartphone,
  Star, TerminalSquare, Trash2, Wifi, X, Zap,
} from 'lucide-react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const FAVORITES_KEY = 'opencode.favorite-sessions';
const RECENT_KEY = 'opencode.recent-sessions';
const SERVERS_KEY = 'opencode.server-profiles';
let csrfToken = '';

const api = async (path, options) => {
  const method = options?.method || 'GET';
  const headers = { ...(options?.headers || {}) };
  if (!['GET', 'HEAD'].includes(method) && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const response = await fetch(path, { credentials: 'same-origin', ...options, headers });
  if (response.status === 401) window.location.reload();
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error({
      invalid_session_name: 'Имя: только буквы, цифры, _ и -',
      session_exists: 'Сессия уже запущена',
      session_not_found: 'Сессия уже закрыта',
      session_create_failed: 'Не удалось создать сессию',
      session_delete_failed: 'Не удалось удалить сессию',
      rate_limited: 'Слишком много попыток. Повторите позже',
      csrf_failed: 'Сессия устарела. Обновите страницу',
      invalid_host: 'Проверьте host или IP',
      invalid_port: 'SSH port должен быть от 1 до 65535',
      target_not_allowed: 'Private/reserved адрес запрещен политикой сервера',
      dns_failed: 'Не удалось определить IP сервера',
      ssh_unreachable: 'SSH сервер не отвечает или host key недоступен',
      ssh_dependency_missing: 'На управляющем сервере не установлен sshpass',
      ssh_auth_failed: 'SSH не принял пароль или ключ',
      ssh_timeout: 'SSH подключение превысило таймаут',
      host_key_scan_expired: 'Fingerprint устарел. Выполните проверку снова',
      host_key_confirmation_failed: 'Fingerprint не совпадает',
      platform_mismatch: 'Обнаружена другая операционная система',
      probe_invalid_output: 'Сервер подключен, но не удалось прочитать системные данные',
      terminal_unavailable: 'Терминал временно недоступен',
    }[body.error] || `Request failed: ${response.status}`);
  }
  return response.json();
};

const readStorage = (key) => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
const writeStorage = (key, value) => localStorage.setItem(key, JSON.stringify(value));

function Login() {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (pin.length < 4) return setError('Введите PIN длиной от 4 цифр');
    const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
    if (response.ok) window.location.reload();
    else { setPin(''); setError(response.status === 429 ? 'Слишком много попыток' : 'Неверный PIN-код'); }
  };
  return <main className="login-shell"><form className="login-panel" onSubmit={submit}>
    <div className="brand-mark"><TerminalSquare size={22} /></div><p className="eyebrow">OPENCODE CONSOLE</p><h1>Вход в панель</h1><p className="muted">Управление терминалом и VPS</p>
    <div className="pin-display" aria-label="PIN-код">{[0, 1, 2, 3].map((i) => <span key={i} className={pin[i] ? 'filled' : ''} />)}{pin.length > 4 && <span className="filled" />}</div>
    <label className="pin-label" htmlFor="pin-code">PIN-код</label><input id="pin-code" className="pin-input" type="password" inputMode="numeric" pattern="[0-9]*" minLength="4" maxLength="32" autoComplete="one-time-code" autoFocus value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setError(''); }} aria-label="PIN-код" />
    <button className="primary-button login-button" type="submit">Продолжить <ChevronRight size={17} /></button><p className={`form-error ${error ? 'visible' : ''}`}>{error || ' '}</p>
  </form></main>;
}

function SetupWizard({ onComplete }) {
  const [mode, setMode] = useState('guided');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (pin.length < 4 || pin.length > 32 || !/^\d+$/.test(pin)) return setError('PIN должен содержать от 4 до 32 цифр');
    if (pin !== confirmPin) return setError('PIN-коды не совпадают');
    if (!code.trim()) return setError('Введите одноразовый код из терминала установщика');
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.trim(), pin, confirmPin }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error({ invalid_setup_code: 'Неверный или просроченный код', setup_complete: 'Установка уже завершена', rate_limited: 'Слишком много попыток. Повторите позже' }[body.error] || 'Не удалось завершить настройку');
      onComplete();
    } catch (setupError) { setError(setupError.message); } finally { setBusy(false); }
  };
  return <main className="login-shell"><section className="setup-panel">
    <div className="setup-header"><div className="brand-mark"><TerminalSquare size={22} /></div><div><p className="eyebrow">FIRST RUN SETUP</p><h1>Настройка панели</h1><p className="muted">Создайте PIN перед первым входом. Код действует один раз.</p></div></div>
    <div className="setup-modes"><button type="button" className={mode === 'guided' ? 'active' : ''} onClick={() => setMode('guided')}><Zap size={16} /><span><strong>Быстрый режим</strong><small>Для первого запуска</small></span></button><button type="button" className={mode === 'advanced' ? 'active' : ''} onClick={() => setMode('advanced')}><Command size={16} /><span><strong>Advanced</strong><small>Проверить параметры вручную</small></span></button></div>
    <form className="setup-form" onSubmit={submit}><label>Одноразовый код<input autoFocus value={code} onChange={(e) => { setCode(e.target.value); setError(''); }} placeholder="Код из консоли VDS" autoComplete="one-time-code" /></label><label>Новый PIN<input type="password" inputMode="numeric" minLength="4" maxLength="32" value={pin} onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setError(''); }} placeholder="4-32 цифры" /></label><label>Повторите PIN<input type="password" inputMode="numeric" minLength="4" maxLength="32" value={confirmPin} onChange={(e) => { setConfirmPin(e.target.value.replace(/\D/g, '')); setError(''); }} placeholder="Еще раз" /></label>{mode === 'advanced' && <div className="setup-advanced"><ShieldCheck size={16} /><span>PIN хранится только как salted scrypt hash в файле с правами 600. Одноразовый код удаляется после успешной настройки.</span></div>}{error && <p className="form-error visible">{error}</p>}<button className="primary-button login-button" disabled={busy} type="submit">{busy ? 'Проверка...' : 'Завершить настройку'} <ChevronRight size={17} /></button></form>
    <p className="setup-note">Код печатается установщиком один раз. Если он потерян, запусти установщик с сохранением текущего PIN или удали setup state после резервной копии.</p>
  </section></main>;
}

function Metric({ icon: Icon, label, value, percent, tone = 'lime' }) {
  return <div className="metric-row"><div className="metric-icon"><Icon size={16} /></div><div className="metric-copy"><span>{label}</span><strong>{value}</strong>{percent !== undefined && <div className="progress"><i className={tone} style={{ width: `${Math.min(percent, 100)}%` }} /></div>}</div></div>;
}

function StatusPill({ ok = true, children }) { return <span className={`status-pill ${ok ? 'online' : 'offline'}`}><i />{children}</span>; }

function CommandPalette({ onClose, onAction }) {
  const [query, setQuery] = useState('');
  const actions = [
    { label: 'Открыть терминал', hint: 'Desktop', icon: TerminalSquare, action: () => onAction('/terminal') },
    { label: 'Открыть мобильный терминал', hint: 'Touch', icon: Smartphone, action: () => onAction('/terminal?mobile=1') },
    { label: 'Обновить мониторинг', hint: 'Refresh', icon: RefreshCw, action: () => onAction('refresh') },
    { label: 'Создать opencode workspace', hint: 'tmux', icon: Plus, action: () => onAction('create:opencode') },
    { label: 'Скачать проект ZIP', hint: 'Release', icon: ArrowUpRight, action: () => onAction('/download/opencode-console-v3.zip') },
  ];
  const filtered = actions.filter((item) => `${item.label} ${item.hint}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="palette-backdrop" onMouseDown={onClose}><div className="command-palette" onMouseDown={(e) => e.stopPropagation()}>
    <div className="palette-search"><Search size={18} /><input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Что нужно сделать?" /><kbd>ESC</kbd></div>
    <div className="palette-list">{filtered.map(({ label, hint, icon: Icon, action }) => <button key={label} onClick={action}><Icon size={17} /><span>{label}</span><small>{hint}</small><ChevronRight size={15} /></button>)}{!filtered.length && <div className="palette-empty">Ничего не найдено</div>}</div>
    <div className="palette-footer"><span><Command size={12} /> Ctrl K</span><span>Enter выбрать</span></div>
  </div></div>;
}

function HelpDialog({ onClose }) {
  return <div className="palette-backdrop" onMouseDown={onClose}>
    <section className="help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title" onMouseDown={(event) => event.stopPropagation()}>
      <div className="help-header"><div><p className="eyebrow">SUPPORT</p><h2 id="help-title">Справка OpenCode</h2></div><button className="icon-button" title="Закрыть" onClick={onClose}><X size={17} /></button></div>
      <div className="help-grid">
        <div className="help-card"><TerminalSquare size={17} /><strong>Терминал</strong><span>Откройте рабочую сессию через кнопку «Открыть терминал» или карточку workspace.</span></div>
        <div className="help-card"><Keyboard size={17} /><strong>Горячие клавиши</strong><span><kbd>Ctrl/Cmd + K</kbd> открывает командную палитру. <kbd>Esc</kbd> закрывает окна.</span></div>
        <div className="help-card"><Smartphone size={17} /><strong>Телефон</strong><span>Используйте «Мобильный режим»: снизу появится панель Tab, стрелок, Esc и Enter.</span></div>
        <div className="help-card"><Server size={17} /><strong>Проблемы с VPS</strong><span>Проверьте `systemctl status opencode-dashboard opencode-terminal opencode-mobile` по SSH.</span></div>
      </div>
      <div className="help-footer"><span>Документация включена в ZIP-релиз</span><a className="secondary-button" href="/download/opencode-console-v3.zip"><ArrowUpRight size={14} /> скачать ZIP</a></div>
    </section>
  </div>;
}

function ServerDialog({ onClose, onSave }) {
  const [step, setStep] = useState('target');
  const [form, setForm] = useState({ name: '', host: '', port: '22', username: 'root', environment: 'production', note: '', platform: 'auto', authType: 'password', password: '', privateKey: '', passphrase: '' });
  const [scan, setScan] = useState(null); const [candidate, setCandidate] = useState(null); const [confirmedFingerprint, setConfirmedFingerprint] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const scanHost = async (event) => {
    event.preventDefault(); setBusy(true); setError('');
    try { const result = await api('/api/vds/host-key-scans', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: form.host.trim(), port: Number(form.port) }) }); setScan(result); setCandidate(result.candidates[0]); setConfirmedFingerprint(''); setStep('fingerprint'); }
    catch (scanError) { setError(scanError.message); } finally { setBusy(false); }
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!candidate || confirmedFingerprint.trim() !== candidate.fingerprint) return setError('Сверьте fingerprint и вставьте его полностью');
    if (!form.name.trim()) return setError('Добавьте название сервера');
    setBusy(true); setError('');
    try {
      const credential = form.authType === 'password' ? { password: form.password } : { privateKey: form.privateKey, ...(form.passphrase ? { passphrase: form.passphrase } : {}) };
      const server = await api('/api/vds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: form.name.trim(), environment: form.environment, note: form.note.trim(), connection: { platform: form.platform, username: form.username.trim() }, hostKeyConfirmation: { scanId: scan.scanId, candidateId: candidate.candidateId, confirmedFingerprint: confirmedFingerprint.trim() }, credential }) });
      setForm((value) => ({ ...value, password: '', privateKey: '', passphrase: '' })); onSave(server);
    } catch (saveError) { setError(saveError.message); } finally { setBusy(false); }
  };
  return <div className="palette-backdrop" onMouseDown={onClose}><section className="server-dialog" role="dialog" aria-modal="true" aria-labelledby="server-title" onMouseDown={(event) => event.stopPropagation()}>
    <div className="help-header"><div><p className="eyebrow">SECURE SSH CONNECTION</p><h2 id="server-title">Добавить VDS</h2></div><button className="icon-button" aria-label="Закрыть" onClick={onClose}><X size={17} /></button></div>
    {step === 'target' ? <form className="server-form" onSubmit={scanHost}><p className="dialog-copy inline">Сначала получим SSH host key. Пароль или ключ на этом шаге не отправляются.</p><label>Host или IP<input autoFocus value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} placeholder="vds.example.com" /></label><div className="form-split"><label>SSH port<input inputMode="numeric" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value.replace(/\D/g, '') })} /></label><label>ОС<select value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}><option value="auto">Определить автоматически</option><option value="ubuntu">Ubuntu/Debian</option><option value="windows">Windows Server</option></select></label></div>{error && <p className="form-error visible" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>Отмена</button><button type="submit" disabled={busy} className="primary-button">{busy ? 'Проверка...' : 'Получить fingerprint'} <ChevronRight size={16} /></button></div></form> : <form className="server-form" onSubmit={submit}><div className="fingerprint-card"><ShieldCheck size={18} /><div><strong>{candidate.algorithm}</strong><code>{candidate.fingerprint}</code><small>{candidate.address}:{scan.port}. Сверьте код в консоли хостинга.</small></div></div><label>Подтверждение fingerprint<input autoFocus value={confirmedFingerprint} onChange={(e) => setConfirmedFingerprint(e.target.value)} placeholder={candidate.fingerprint} /></label><div className="form-split"><label>Название<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Production EU" maxLength="80" /></label><label>SSH пользователь<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} placeholder="root или ubuntu" /></label></div><div className="form-split"><label>Авторизация<select value={form.authType} onChange={(e) => setForm({ ...form, authType: e.target.value, password: '', privateKey: '', passphrase: '' })}><option value="password">Пароль</option><option value="privateKey">SSH private key</option></select></label><label>Окружение<select value={form.environment} onChange={(e) => setForm({ ...form, environment: e.target.value })}><option value="production">Production</option><option value="staging">Staging</option><option value="development">Development</option></select></label></div>{form.authType === 'password' ? <label>SSH пароль<input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label> : <><label>Private key<textarea value={form.privateKey} onChange={(e) => setForm({ ...form, privateKey: e.target.value })} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" /></label><label>Passphrase, если есть<input type="password" autoComplete="new-password" value={form.passphrase} onChange={(e) => setForm({ ...form, passphrase: e.target.value })} /></label></>}<label>Заметка<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Frankfurt / 4 vCPU" maxLength="500" /></label>{error && <p className="form-error visible" role="alert">{error}</p>}<div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => { setStep('target'); setError(''); }}>Назад</button><button type="submit" disabled={busy} className="primary-button"><Plus size={16} /> {busy ? 'Подключение...' : 'Проверить и добавить'}</button></div></form>}
  </section></div>;
}

function Dashboard() {
  const [info, setInfo] = useState(null); const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false);
  const [name, setName] = useState(''); const [query, setQuery] = useState(''); const [onlyFavorites, setOnlyFavorites] = useState(false); const [help, setHelp] = useState(false); const [serverDialog, setServerDialog] = useState(() => sessionStorage.getItem('opencode.first-run-vds') === '1'); const [servers, setServers] = useState([]);
  const [favorites, setFavorites] = useState(readStorage(FAVORITES_KEY)); const [recent, setRecent] = useState(readStorage(RECENT_KEY)); const [notice, setNotice] = useState(''); const [error, setError] = useState(''); const [palette, setPalette] = useState(false);
  const refresh = async (quiet = false) => { if (!quiet) setRefreshing(true); try { setInfo(await api('/api/info')); setError(''); } catch { setError('Не удалось получить данные сервера'); } setLoading(false); setRefreshing(false); };
  useEffect(() => { sessionStorage.removeItem('opencode.first-run-vds'); refresh(); api('/api/vds').then((data) => setServers(data.servers || [])).catch(() => {}); const timer = setInterval(() => refresh(true), 15000); return () => clearInterval(timer); }, []);
  useEffect(() => { const keydown = (event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPalette((value) => !value); } if (event.key === 'Escape') setPalette(false); }; window.addEventListener('keydown', keydown); return () => window.removeEventListener('keydown', keydown); }, []);
  const toast = (message) => { setNotice(message); window.setTimeout(() => setNotice(''), 2800); };
  const toggleFavorite = (session) => { const next = favorites.includes(session) ? favorites.filter((item) => item !== session) : [...favorites, session]; setFavorites(next); writeStorage(FAVORITES_KEY, next); };
  const openSession = (session, mobile = false) => { const next = [session, ...recent.filter((item) => item !== session)].slice(0, 5); setRecent(next); writeStorage(RECENT_KEY, next); window.location.href = `/terminal?${mobile ? 'mobile=1&' : ''}arg=${encodeURIComponent(session)}`; };
  const createSession = async (eventOrName) => { if (eventOrName?.preventDefault) eventOrName.preventDefault(); const sessionName = typeof eventOrName === 'string' ? eventOrName : name.trim(); if (!sessionName) return; try { const result = await api('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: sessionName }) }); setName(''); if (result.exists) toast(`Сессия ${sessionName} уже запущена`); else { toast(`Сессия ${sessionName} создана`); refresh(true); } } catch (e) { toast(e.message); } };
  const deleteSession = async (session) => { if (!window.confirm(`Удалить сессию ${session}?`)) return; try { await api(`/api/sessions/${encodeURIComponent(session)}`, { method: 'DELETE' }); setFavorites(favorites.filter((item) => item !== session)); writeStorage(FAVORITES_KEY, favorites.filter((item) => item !== session)); toast('Сессия удалена'); refresh(true); } catch (e) { toast(e.message); } };
  const copyLink = async (session) => { const link = `${window.location.origin}/terminal?arg=${encodeURIComponent(session)}`; try { await navigator.clipboard.writeText(link); toast('Ссылка скопирована'); } catch { toast(link); } };
  const paletteAction = (action) => { setPalette(false); if (action === 'refresh') refresh(); else if (action.startsWith('create:')) createSession(action.slice(7)); else window.location.href = action; };
  const saveServer = (server) => { setServers((current) => [server, ...current.filter((item) => item.id !== server.id)]); setServerDialog(false); toast('VDS проверен и добавлен'); };
  const removeServer = async (id) => { if (!window.confirm('Удалить подключение и зашифрованные credentials?')) return; try { await api(`/api/vds/${id}`, { method: 'DELETE' }); setServers((current) => current.filter((server) => server.id !== id)); toast('VDS удален'); } catch (removeError) { toast(removeError.message); } };
  const logout = async () => { try { await api('/api/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); window.location.reload(); } catch (logoutError) { toast(logoutError.message); } };
  const sessions = info?.sessions || [];
  const filteredSessions = useMemo(() => sessions.filter((session) => session.toLowerCase().includes(query.toLowerCase()) && (!onlyFavorites || favorites.includes(session))), [sessions, query, onlyFavorites, favorites]);
  if (loading) return <div className="loading-screen"><RefreshCw className="spin" size={22} /><span>Подключение к VPS</span></div>;
  const cpu = Number(info?.cpu_pct) || 0; const memory = Number(info?.mem_pct) || 0; const disk = Number(info?.disk_pct) || 0; const docker = info?.docker || []; const projects = info?.projects || []; const processes = info?.processes || [];
  return <div className="app-shell">
    <header className="topbar"><a className="brand" href="/"><span className="brand-mark small"><TerminalSquare size={17} /></span><span>OpenCode <b>Console</b></span></a><div className="top-search"><Search size={15} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти workspace" /><kbd>⌘ K</kbd></div><div className="top-actions"><StatusPill ok={!error && Boolean(info)}>{error ? 'offline' : `${info?.hostname || 'VPS'} online`}</StatusPill><button className="icon-button" title="Command palette" onClick={() => setPalette(true)}><Command size={17} /></button><button className="icon-button" title="Обновить данные" onClick={() => refresh()}><RefreshCw className={refreshing ? 'spin' : ''} size={17} /></button><button className="icon-button" title="Выйти" onClick={logout}><LogOut size={17} /></button></div></header>
    <main className="content"><section className="welcome-row"><div><p className="eyebrow">SERVER OVERVIEW</p><h1>Панель управления</h1><p className="muted">Мониторинг и доступ к рабочим терминалам</p></div><div className="last-update"><Activity size={14} /> автообновление 15 сек</div></section>
      {error && <div className="alert error"><X size={16} />{error}</div>}
      <section className="terminal-hero"><div className="hero-copy"><div className="section-icon lime"><TerminalSquare size={20} /></div><div><p className="eyebrow">TERMINAL ACCESS</p><h2>Рабочие терминалы</h2><p className="muted">Откройте сессию в браузере на любом устройстве</p></div></div><div className="terminal-actions"><a className="primary-button" href="/terminal"><TerminalSquare size={16} /> Открыть терминал <ArrowUpRight size={15} /></a><a className="secondary-button" href="/terminal?mobile=1"><Smartphone size={16} /> Мобильный режим</a><button className="ghost-button" onClick={() => setPalette(true)}><Keyboard size={15} /> Горячие действия</button></div></section>
      <section className="panel servers-panel"><div className="panel-heading"><div><p className="eyebrow">VDS FLEET</p><h2>Мои серверы <span className="count">{servers.length}</span></h2><p className="muted">Проверенные SSH-подключения Ubuntu и Windows Server</p></div><button className="primary-button" onClick={() => setServerDialog(true)}><Plus size={16} /> Добавить VDS</button></div>{servers.length ? <div className="server-list">{servers.map((server) => <div className="server-card" key={server.id}><div className="server-avatar"><Server size={18} /></div><div className="server-card-copy"><strong>{server.name}</strong><span>{server.connection.host}:{server.connection.port} · {server.connection.platform} · {server.note || server.environment}</span></div><StatusPill ok={server.health?.status !== 'offline'}>{server.health?.status || 'unknown'}</StatusPill><button className="session-open" onClick={async () => { try { const health = await api(`/api/vds/${server.id}/probe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); setServers((current) => current.map((item) => item.id === server.id ? { ...item, health } : item)); toast('VDS отвечает'); } catch (probeError) { toast(probeError.message); } }} title="Проверить подключение"><RefreshCw size={16} /></button><button className="session-delete" onClick={() => removeServer(server.id)} title="Удалить подключение"><Trash2 size={15} /></button></div>)}</div> : <div className="server-empty"><div className="server-empty-icon"><Server size={20} /></div><div><strong>Добавьте первый VDS</strong><span>Панель проверит SSH fingerprint, авторизацию и автоматически определит Ubuntu или Windows Server.</span></div><button className="secondary-button" onClick={() => setServerDialog(true)}><Plus size={15} /> Добавить</button></div>}</section>
      <section className="quick-row"><span className="quick-label"><Zap size={14} /> быстрый запуск</span>{['opencode', 'project', 'dev'].map((item) => <button key={item} className="quick-chip" onClick={() => createSession(item)}><Plus size={13} /> {item}</button>)}<span className="quick-hint">Ctrl K для всех команд</span></section>
      <div className="dashboard-grid"><section className="panel system-panel"><div className="panel-heading"><div><p className="eyebrow">RESOURCES</p><h2>Состояние системы</h2></div><Server size={20} className="heading-icon" /></div><div className="metrics"><Metric icon={Cpu} label="Процессор" value={`${cpu}% · load ${info?.load || '0'}`} percent={cpu} tone={cpu > 85 ? 'red' : cpu > 65 ? 'amber' : 'lime'} /><Metric icon={Zap} label="Память" value={`${info?.mem_used || '-'} / ${info?.mem_total || '-'}`} percent={memory} tone={memory > 80 ? 'red' : memory > 60 ? 'amber' : 'lime'} /><Metric icon={HardDrive} label="Диск /" value={info?.disk || '-'} percent={disk} tone={disk > 80 ? 'red' : disk > 60 ? 'amber' : 'lime'} /></div><div className="system-footer"><span>{info?.cores || '-'} CPU cores</span><span>{info?.kernel || 'kernel unavailable'}</span><span>{info?.uptime || 'uptime unavailable'}</span></div></section>
        <section className="panel security-panel"><div className="panel-heading"><div><p className="eyebrow">PROTECTION</p><h2>Безопасность</h2></div><ShieldCheck size={20} className="heading-icon" /></div><div className="security-list"><div><span><Check size={14} /> Firewall</span><strong>{info?.ufw || 0} rules</strong></div><div><span><Check size={14} /> Fail2ban</span><strong>{info?.fail2ban || 0} blocked</strong></div><div><span><Check size={14} /> Hardening</span><strong>{info?.lynis === '?' ? 'n/a' : `${info?.lynis || 0}/100`}</strong></div></div>{docker.length > 0 && <div className="docker-line"><Container size={14} /><span>Docker</span><strong>{docker.map((item) => item.name).join(', ')}</strong></div>}</section></div>
      <section className="panel activity-panel"><div className="panel-heading"><div><p className="eyebrow">LIVE ACTIVITY</p><h2>Что сейчас запущено</h2><p className="muted">Данные из tmux и процесса VDS</p></div><Activity size={20} className="heading-icon" /></div><div className="activity-grid"><div><div className="activity-label"><TerminalSquare size={14} /> WORKSPACES <span>{(info?.workspaces || []).length}</span></div>{projects.length ? <div className="project-list">{projects.map((project) => <div className="project-row" key={`${project.path}-${project.session}`}><div className="project-dot" /><div><strong>{project.name}</strong><span>{project.session} · {project.command}</span><small>{project.path}</small></div></div>)}</div> : <div className="activity-empty">Нет pane с открытым проектом</div>}</div><div><div className="activity-label"><Activity size={14} /> TOP PROCESSES <span>{processes.length}</span></div><div className="process-list">{processes.slice(0, 6).map((process) => <div className="process-row" key={`${process.pid}-${process.command}`}><span>{process.command}</span><strong>{process.cpu}%</strong><small>{process.args || `pid ${process.pid}`}</small></div>)}</div></div></div></section>
      <section className="panel sessions-panel"><div className="panel-heading"><div><p className="eyebrow">TMUX WORKSPACES</p><h2>Сессии <span className="count">{sessions.length}</span></h2></div><div className="session-heading-actions"><button className={`filter-button ${onlyFavorites ? 'active' : ''}`} title="Только избранные" onClick={() => setOnlyFavorites(!onlyFavorites)}><Star size={15} /> {favorites.length}</button><Wifi size={20} className="heading-icon" /></div></div><div className="session-toolbar"><label className="session-search"><Search size={15} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Фильтр по имени..." /></label><span className="session-hint">{filteredSessions.length} из {sessions.length}</span></div><div className="recent-row">{recent.filter((item) => sessions.includes(item)).map((item) => <button key={item} className="recent-chip" onClick={() => openSession(item)}><span />{item}</button>)}</div><div className="session-list">{filteredSessions.length ? filteredSessions.map((session) => <div className="session-item" key={session}><div className="session-status" /><div className="session-name"><strong>{session}</strong><span>{recent.includes(session) ? 'recent workspace' : 'tmux workspace'}</span></div><button className={`session-star ${favorites.includes(session) ? 'active' : ''}`} title="Избранное" onClick={() => toggleFavorite(session)}><Star size={16} /></button><button className="session-copy" title="Скопировать ссылку" onClick={() => copyLink(session)}><Copy size={15} /></button><button className="session-open" title="Открыть сессию" onClick={() => openSession(session)}><ArrowUpRight size={17} /></button><button className="session-delete" title="Удалить сессию" onClick={() => deleteSession(session)}><Trash2 size={16} /></button></div>) : <div className="empty-state"><Box size={22} /><span>{onlyFavorites ? 'Нет избранных сессий' : query ? 'Ничего не найдено' : 'Нет активных сессий'}</span></div>}</div><form className="create-session" onSubmit={createSession}><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Имя новой сессии" maxLength="32" pattern="[a-zA-Z0-9_-]+" /><button className="primary-button" type="submit"><Plus size={17} /> Создать сессию</button></form></section>
      <footer className="footer"><span>OpenCode Console v3.0</span><span>VPS: {info?.hostname || '-'}</span><a href="/download/opencode-console-v3.zip"><ArrowUpRight size={14} /> скачать ZIP</a><button className="footer-action" onClick={() => setHelp(true)}><CircleHelp size={14} /> помощь</button></footer>
    </main><nav className="mobile-nav"><button onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><LayoutDashboard size={18} /><span>Обзор</span></button><button onClick={() => setPalette(true)}><Command size={18} /><span>Команды</span></button><a href="/terminal"><TerminalSquare size={18} /><span>Терминал</span></a><button onClick={logout}><LogOut size={18} /><span>Выйти</span></button></nav><div className={`toast ${notice ? 'show' : ''}`} role="status" aria-live="polite">{notice}</div>{palette && <CommandPalette onClose={() => setPalette(false)} onAction={paletteAction} />}{help && <HelpDialog onClose={() => setHelp(false)} />}{serverDialog && <ServerDialog onClose={() => setServerDialog(false)} onSave={saveServer} />}
  </div>;
}

function App() { const [auth, setAuth] = useState(null); const [setup, setSetup] = useState(null); const [bootstrapError, setBootstrapError] = useState(false); useEffect(() => { Promise.all([api('/api/auth'), api('/api/setup/status')]).then(([authData, setupData]) => { csrfToken = authData.csrfToken || ''; setAuth(authData.auth); setSetup(setupData.setupRequired); }).catch(() => setBootstrapError(true)); }, []); if (bootstrapError) return <div className="loading-screen"><span>Панель временно недоступна</span><button className="secondary-button" onClick={() => window.location.reload()}>Повторить</button></div>; if (auth === null || setup === null) return <div className="loading-screen"><RefreshCw className="spin" size={22} /></div>; return auth ? <Dashboard /> : setup ? <SetupWizard onComplete={() => { sessionStorage.setItem('opencode.first-run-vds', '1'); window.location.reload(); }} /> : <Login />; }
createRoot(document.getElementById('root')).render(<App />);
