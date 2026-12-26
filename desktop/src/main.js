'use strict';
const { app, BrowserWindow, ipcMain, session, Menu, clipboard, dialog, shell, webContents, webFrameMain, nativeTheme, powerMonitor, systemPreferences, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Store } = require('./store');
const { Vpn, tcpPing } = require('./vpn');
const { Blocker } = require('./blocker');
const { ELECTRON_TYPES, site } = require('./filters');
const KeyParser = require('./keyparser');
const { Terminal } = require('./terminal');
const privacy = require('./privacy');
const { AppLock, wipeDir, WIPE_MARK } = require('./applock');
const widgets = require('./widgets');
const favicon = require('./favicon');
const updater = require('./updater');

app.setName('PulsNET');
// папка данных осталась от прежнего названия (Sail): так после обновления сохраняются вкладки, закладки, пароль и ключи VPN
// (если папка не задана явно ключом --user-data-dir)
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'Sail'));
// чтобы сайты видели обычный Chrome, а не Electron (иначе Google не пускает в аккаунт и т. п.)
const chromeVersion = process.versions.chrome;
const UA_OS = { win32: 'Windows NT 10.0; Win64; x64', darwin: 'Macintosh; Intel Mac OS X 10_15_7' }[process.platform] || 'X11; Linux x86_64';
const UA = `Mozilla/5.0 (${UA_OS}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeVersion.split('.')[0]}.0.0.0 Safari/537.36`;
const IS_MAC = process.platform === 'darwin';
app.userAgentFallback = UA;

// Вход в аккаунт Google: он не пускает «встроенные» браузеры на Chromium, а Firefox пускает.
// На страницах входа представляемся Firefox (заголовки здесь, JS-признаки — в page-preload.js).
const SIGNIN_HOST = /^accounts\.(google|youtube)\.[a-z.]+$/;
function firefoxUA() {
  const v = Math.max(140, 140 + Math.floor((Date.now() - Date.UTC(2025, 5, 24)) / (28 * 864e5)));
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
}

const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) { app.quit(); }

const dataDir = app.getPath('userData');
// после удаления данных (пароль-ловушка, неверные пароли) — дочищаем то, что прошлый процесс держал открытым
const wipeMark = path.join(dataDir, WIPE_MARK);
if (firstInstance && fs.existsSync(wipeMark)) { wipeDir(dataDir); try { fs.unlinkSync(wipeMark); } catch { /* ок */ } }
const store = new Store(dataDir);
const appLock = new AppLock(dataDir);
// «Аппаратное ускорение» (как в Chrome): выключается до запуска движка, поэтому действует после перезапуска
if (store.get('settings').hardwareAcceleration === false) app.disableHardwareAcceleration();
let appLocked = appLock.enabled; // экран входа показан
let dataOpen = !appLock.enabled; // вход уже был: до него закладки, история и вкладки не отдаются
const resourcesDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
const blocker = new Blocker(path.join(__dirname, '..', 'assets', 'blocklist.txt'), path.join(__dirname, '..', 'assets', 'filters'));
let win = null;

function send(channel, ...args) { if (win && !win.isDestroyed()) win.webContents.send(channel, ...args); }

const vpn = new Vpn(store, dataDir, resourcesDir, s => { applyProxy(); applyRtc(); send('vpn:state', s); });

// ---------- сессии: основная (persist) и частные (в памяти) ----------
const configured = new WeakSet();
const blockedPerTab = new Map(); // webContentsId → {count, hosts:{}}

function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }
function fullHost(url) { try { return new URL(url).hostname; } catch { return ''; } }

/** Блокировка рекламы работает на странице этой вкладки. */
function adsActive(pageUrl) {
  const s = store.get('settings');
  const h = hostOf(pageUrl);
  return s.blockAds && !(h && s.adAllowlist.includes(h));
}

function countBlocked(wc, host) {
  if (!wc) return;
  const st = blockedPerTab.get(wc.id) || { count: 0, hosts: {} };
  st.count++; st.hosts[host] = (st.hosts[host] || 0) + 1;
  blockedPerTab.set(wc.id, st);
  send('tab:blocked', wc.id, st.count);
}

/** Тема окна: dark | light | system (сайты тоже получают prefers-color-scheme). */
function applyTheme() {
  const t = (store.get('settings') || {}).theme || 'dark';
  if (nativeTheme.themeSource !== t) nativeTheme.themeSource = t;
}
/** Акцентный цвет Windows (#rrggbb) — для стиля «Android 17», как цвета обоев на телефоне. */
function systemAccent() {
  try { const a = systemPreferences.getAccentColor(); if (/^[0-9a-f]{6}/i.test(a)) return '#' + a.slice(0, 6); } catch { /* не Windows/macOS */ }
  return null;
}
/** Цвет-основа стиля Android: свой из настроек или акцент системы. */
function seedColor() {
  const c = (store.get('settings') || {}).androidColor;
  return (c && c !== 'system' && /^#[0-9a-f]{6}$/i.test(c)) ? c : (systemAccent() || '#6750a4');
}
function mixHex(a, b, t) { // t — доля цвета a
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  return '#' + x.map((v, i) => Math.round(v * t + y[i] * (1 - t)).toString(16).padStart(2, '0')).join('');
}
function themeColors() {
  const st = (store.get('settings') || {}).style;
  if (st === 'android') {
    const seed = seedColor();
    return nativeTheme.shouldUseDarkColors ? { bg: mixHex(seed, '#121114', 0.06), fg: '#e6e1e9' } : { bg: mixHex(seed, '#f1f0f4', 0.07), fg: '#1c1b1f' };
  }
  const safari = st === 'safari';
  if (nativeTheme.shouldUseDarkColors) return safari ? { bg: '#1f1f21', fg: '#f5f5f7' } : { bg: '#000000', fg: '#ffffff' };
  return safari ? { bg: '#f6f6f6', fg: '#1d1d1f' } : { bg: '#f2f2f0', fg: '#111111' };
}
/** Цвета заголовка окна (кнопки «свернуть/закрыть») под тему и стиль. */
function refreshWindowTheme() {
  if (!win) return;
  const c = themeColors();
  try { win.setTitleBarOverlay({ color: c.bg, symbolColor: c.fg }); } catch { /* не Windows */ }
  win.setBackgroundColor(c.bg);
  send('theme', nativeTheme.shouldUseDarkColors);
  send('accent', seedColor());
}
nativeTheme.on('updated', refreshWindowTheme);

function setupSession(ses) {
  if (configured.has(ses)) return;
  configured.add(ses);
  ses.setUserAgent(UA);
  const preload = path.join(__dirname, 'page-preload.js');
  try { ses.registerPreloadScript({ type: 'frame', filePath: preload }); }
  catch { try { ses.setPreloads([preload]); } catch { /* нет такого API */ } }
  const priv = !ses.isPersistent();
  ses.webRequest.onBeforeSendHeaders((details, cb) => {
    let h = details.requestHeaders;
    const host = privacy.hostOf(details.url);
    // сторонние cookie: страница одного сайта не отдаёт чужим сайтам их cookie (счётчики, рекламные сети)
    if (cookiesBlocked(details, host, priv)) h = privacy.stripHeader(h, 'cookie').headers;
    if (SIGNIN_HOST.test(host)) {
      const o = {};
      for (const [k, v] of Object.entries(h)) if (!/^sec-ch-ua/i.test(k)) o[k] = v;
      o['User-Agent'] = firefoxUA();
      h = o;
    }
    cb({ requestHeaders: h });
  });
  ses.webRequest.onHeadersReceived((details, cb) => {
    if (!details.responseHeaders || !cookiesBlocked(details, privacy.hostOf(details.url), priv)) return cb({});
    cb({ responseHeaders: privacy.stripHeader(details.responseHeaders, 'set-cookie').headers });
  });
  // разрешения: камера, микрофон, геолокация — только с согласия; уведомления и доступ к устройствам — нет
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    if (privacy.HARMLESS.has(permission) || permission === 'mediaKeySystem') return cb(true);
    const what = privacy.permissionName(permission, details);
    if (!what || !wc || wc.getType() !== 'webview') return cb(false);
    const origin = originOf(details.requestingUrl || wc.getURL());
    const key = `${sessionId(ses)}|${origin}|${permission}|${what}`;
    if (permissionDecisions.has(key)) return cb(permissionDecisions.get(key));
    askPermission(wc, origin, what).then(ok => { permissionDecisions.set(key, ok); cb(ok); });
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    if (privacy.HARMLESS.has(permission) || permission === 'mediaKeySystem') return true;
    const what = privacy.permissionName(permission, details);
    if (!what) return false;
    const o = originOf(origin || (details && details.requestingUrl) || '');
    const prefix = `${sessionId(ses)}|${o}|${permission}|`;
    for (const [k, v] of permissionDecisions) if (v && k.startsWith(prefix)) return true;
    return false;
  });
  ses.webRequest.onBeforeRequest((details, cb) => {
    const s = store.get('settings');
    if (!s.blockAds || details.resourceType === 'mainFrame') return cb({});
    const wc = details.webContentsId != null ? webContents.fromId(details.webContentsId) : null;
    const pageUrl = wc ? wc.getURL() : '';
    if (pageUrl && !adsActive(pageUrl)) return cb({});
    const type = ELECTRON_TYPES[details.resourceType] || ELECTRON_TYPES.other;
    if (blocker.shouldBlock(details.url, fullHost(pageUrl), type)) {
      countBlocked(wc, fullHost(details.url));
      return cb({ cancel: true });
    }
    cb({});
  });
  ses.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads');
    let target = path.join(dir, item.getFilename());
    for (let i = 1; fs.existsSync(target); i++) {
      const ext = path.extname(item.getFilename());
      target = path.join(dir, `${path.basename(item.getFilename(), ext)} (${i})${ext}`);
    }
    item.setSavePath(target);
    const id = crypto.randomBytes(4).toString('hex');
    send('download', { id, name: path.basename(target), state: 'progress', received: 0, total: item.getTotalBytes() });
    item.on('updated', () => send('download', { id, name: path.basename(target), state: 'progress', received: item.getReceivedBytes(), total: item.getTotalBytes() }));
    item.once('done', (_e2, state) => send('download', { id, name: path.basename(target), path: target, state }));
  });
  applyProxyTo(ses);
}

// ---------- приватность ----------
function originOf(url) { try { return new URL(url).origin; } catch { return ''; } }

/** Сайт страницы вкладки, из которой идёт запрос (для подзапросов и фреймов). */
function topHostOf(details) {
  try { if (details.frame && details.frame.top && details.frame.top.url) return privacy.hostOf(details.frame.top.url); } catch { /* фрейм закрыт */ }
  const wc = details.webContentsId != null ? webContents.fromId(details.webContentsId) : null;
  return wc ? privacy.hostOf(wc.getURL()) : '';
}
function cookiesBlocked(details, host, priv) {
  if (details.resourceType === 'mainFrame') return false;
  return privacy.blockCookies(host, topHostOf(details), store.get('settings'), priv);
}

const sessionIds = new WeakMap();
let sessionSeq = 0;
function sessionId(ses) { if (!sessionIds.has(ses)) sessionIds.set(ses, ++sessionSeq); return sessionIds.get(ses); }

// какие разрешения человек уже дал (до перезапуска PulsNET; у каждой частной вкладки свои)
const permissionDecisions = new Map();
const pendingPermissions = new Map();
function askPermission(wc, origin, what) {
  return new Promise(resolve => {
    const id = crypto.randomBytes(4).toString('hex');
    const timer = setTimeout(() => { pendingPermissions.delete(id); resolve(false); }, 60000);
    pendingPermissions.set(id, ok => { clearTimeout(timer); resolve(!!ok); });
    send('permission:ask', { id, wcId: wc.id, host: privacy.hostOf(origin) || origin, what });
  });
}
ipcMain.on('permission:answer', (_e, id, ok) => { const r = pendingPermissions.get(id); pendingPermissions.delete(id); if (r) r(ok); });

// фрейм чужого сайта спрашивает, можно ли ему document.cookie (page-preload.js)
ipcMain.on('privacy:frameCookies', (e, host, top) => {
  try { e.returnValue = privacy.blockCookies(String(host || ''), String(top || ''), store.get('settings'), !e.sender.session.isPersistent()); }
  catch { e.returnValue = false; }
});

// WebRTC: с VPN — только через прокси (сайт не узнает настоящий IP), без VPN — без локальных адресов
const pageContents = new Set();
function rtcPolicy() {
  const s = store.get('settings');
  if (s.blockWebRtc === false) return 'default';
  return vpn.state.status === 'connected' ? 'disable_non_proxied_udp' : 'default_public_interface_only';
}
function applyRtc() { const p = rtcPolicy(); pageContents.forEach(wc => { if (!wc.isDestroyed()) wc.setWebRTCIPHandlingPolicy(p); }); }

function proxyConfig() {
  const st = vpn.state;
  const s = store.get('settings');
  if (st.status === 'connected' && st.rules) {
    return { proxyRules: st.rules, proxyBypassRules: [s.bypass, '<local>'].filter(Boolean).join(',') };
  }
  return { mode: 'direct' };
}

const sessions = new Set();
function applyProxyTo(ses) { sessions.add(ses); ses.setProxy(proxyConfig()).then(() => ses.closeAllConnections && ses.closeAllConnections()).catch(() => {}); }
function applyProxy() { sessions.forEach(applyProxyTo); }

// ---------- окно ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 720, minHeight: 480,
    backgroundColor: themeColors().bg,
    title: 'PulsNET',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    // macOS: свои кнопки окна («светофор») слева в полосе вкладок; Windows: кнопки поверх справа
    ...(IS_MAC
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: themeColors().bg, symbolColor: themeColors().fg, height: 40 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      webviewTag: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  // вкладки: предзагрузка сайта (page-preload.js) нужна и во фреймах чужих сайтов внутри страницы
  win.webContents.on('will-attach-webview', (_e, wp) => {
    wp.nodeIntegrationInSubFrames = true;
    wp.nodeIntegration = false;
    wp.contextIsolation = true;
    delete wp.preload;
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => { win = null; });
  // частные вкладки запираются, когда окно свёрнуто
  win.on('minimize', () => {
    send('private-lock');
    if (!appLock.enabled) return;
    clearTimeout(lockTimer);
    if (!appLock.delay) lockApp(); else lockTimer = setTimeout(lockApp, appLock.delay * 1000);
  });
  win.on('restore', () => clearTimeout(lockTimer));
}

// macOS: ссылки из других программ (если PulsNET — браузер по умолчанию) приходят событием open-url
let pendingOpenUrl = null;
app.on('open-url', (e, url) => {
  e.preventDefault();
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
    if (win.isMinimized()) win.restore();
    win.focus();
    send('open-tab', url);
  } else pendingOpenUrl = url;
});

app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  const url = argv.find(a => /^https?:\/\//i.test(a));
  if (url) send('open-tab', url);
});

app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return;
  setupSession(contents.session);
  contents.setUserAgent(UA);
  pageContents.add(contents);
  contents.setWebRTCIPHandlingPolicy(rtcPolicy());
  contents.once('destroyed', () => pageContents.delete(contents));
  // всплывающие окна и target=_blank → новая вкладка PulsNET
  contents.setWindowOpenHandler(({ url, disposition }) => {
    const page = contents.getURL();
    if (/^https?:/.test(url) && adsActive(page) && blocker.isPopupAd(url, fullHost(page))) {
      countBlocked(contents, fullHost(url));
      send('toast', 'Рекламное окно заблокировано');
      return { action: 'deny' };
    }
    if (/^https?:|^about:blank/.test(url)) send('open-tab', url, disposition === 'background-tab');
    else shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  // переход всей вкладки на рекламу (клик по странице, который уводит на рекламный сайт)
  contents.on('will-navigate', (ev) => {
    const page = contents.getURL();
    const url = ev.url;
    if (!/^https?:/.test(page) || !/^https?:/.test(url) || !adsActive(page)) return;
    if (site(fullHost(url)) === site(fullHost(page))) return;
    if (blocker.isNavigationAd(url, fullHost(page))) {
      ev.preventDefault();
      countBlocked(contents, fullHost(url));
      send('toast', 'Переход на рекламу заблокирован');
    }
  });
  // скрытие рекламных блоков (правила ## из EasyList и AdGuard)
  contents.on('did-navigate', (_ev, url) => {
    if (!/^https?:/.test(url) || !adsActive(url)) return;
    const css = blocker.cosmeticCss(fullHost(url), fullHost(url), true);
    if (css) contents.insertCSS(css, { cssOrigin: 'user' }).catch(() => {});
  });
  contents.on('did-frame-navigate', (_ev, url, _code, _status, isMainFrame, pid, rid) => {
    if (isMainFrame || !/^https?:/.test(url)) return;
    const page = contents.getURL();
    if (!adsActive(page)) return;
    const css = blocker.cosmeticCss(fullHost(url), fullHost(page), false);
    if (!css) return;
    try {
      const frame = webFrameMain.fromId(pid, rid);
      if (frame) frame.executeJavaScript(`(function(){var s=document.createElement('style');s.textContent=${JSON.stringify(css)};(document.head||document.documentElement).appendChild(s)})()`).catch(() => {});
    } catch { /* фрейм уже закрыт */ }
  });
  // счётчик заблокированного — с новой страницы (не на старте перехода: отменённый переход его бы сбросил)
  contents.on('did-navigate', () => { blockedPerTab.delete(contents.id); });
  contents.on('context-menu', (_ev, p) => {
    const items = [];
    if (p.linkURL) {
      items.push({ label: 'Открыть в новой вкладке', click: () => send('open-tab', p.linkURL, false) });
      items.push({ label: 'Открыть в фоновой вкладке', click: () => send('open-tab', p.linkURL, true) });
      items.push({ label: 'Открыть в частной вкладке', click: () => send('open-tab', p.linkURL, false, true) });
      items.push({ type: 'separator' });
      items.push({ label: 'Копировать адрес ссылки', click: () => clipboard.writeText(p.linkURL) });
      if (p.linkText && p.linkText.trim()) items.push({ label: 'Копировать текст ссылки', click: () => clipboard.writeText(p.linkText.trim()) });
      items.push({ label: 'Скачать по ссылке', click: () => contents.downloadURL(p.linkURL) });
      items.push({ type: 'separator' });
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push({ label: 'Открыть картинку в новой вкладке', click: () => send('open-tab', p.srcURL, true) });
      items.push({ label: 'Сохранить картинку', click: () => contents.downloadURL(p.srcURL) });
      items.push({ label: 'Копировать картинку', click: () => contents.copyImageAt(p.x, p.y) });
      items.push({ label: 'Копировать адрес картинки', click: () => clipboard.writeText(p.srcURL) });
      items.push({ type: 'separator' });
    }
    if (p.selectionText) {
      items.push({ label: 'Копировать', role: 'copy' });
      const q = p.selectionText.trim().slice(0, 80);
      items.push({ label: `Найти «${q.length > 30 ? q.slice(0, 30) + '…' : q}»`, click: () => send('search', p.selectionText.trim()) });
    }
    if (p.isEditable) {
      items.push({ label: 'Вырезать', role: 'cut' }, { label: 'Копировать', role: 'copy' }, { label: 'Вставить', role: 'paste' }, { label: 'Выделить всё', role: 'selectAll' });
    }
    if (items.length) items.push({ type: 'separator' });
    items.push({ label: 'Назад', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() });
    items.push({ label: 'Обновить', click: () => contents.reload() });
    items.push({ type: 'separator' });
    items.push({ label: 'Посмотреть код (F12)', click: () => contents.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  // горячие клавиши, пока фокус внутри страницы
  contents.on('before-input-event', (ev, input) => {
    if (input.type !== 'keyDown') return;
    const k = input.key.toLowerCase();
    const ctrl = input.control || input.meta;
    const combo = (ctrl ? 'ctrl+' : '') + (input.shift ? 'shift+' : '') + (input.alt ? 'alt+' : '') + k;
    const handled = ['ctrl+t', 'ctrl+w', 'ctrl+l', 'ctrl+tab', 'ctrl+shift+tab', 'ctrl+shift+n', 'ctrl+`', 'ctrl+f', 'ctrl+d', 'ctrl+h',
      'ctrl+shift+t', 'f5', 'ctrl+r', 'f12', 'ctrl+=', 'ctrl++', 'ctrl+-', 'ctrl+0', 'alt+arrowleft', 'alt+arrowright', 'ctrl+[', 'ctrl+]', 'escape', 'f11', 'ctrl+e', 'ctrl+shift+l'];
    if (handled.includes(combo) || /^ctrl\+[1-9]$/.test(combo)) {
      if (combo === 'escape') { send('key', combo); return; }
      ev.preventDefault();
      send('key', combo);
    }
  });
});

// ---------- IPC ----------
ipcMain.handle('store:get', (_e, key) => {
  if (!dataOpen && key !== 'settings') return Array.isArray(store.get(key)) ? [] : {};
  return store.get(key);
});
ipcMain.handle('store:set', (_e, key, value) => {
  if (!dataOpen) return false;
  if (key === 'settings' && value) value.widgets = widgets.sanitize(value.widgets); store.set(key, value); if (key === 'settings') { applyProxy(); applyTheme(); refreshWindowTheme(); applyRtc(); } return true; });
ipcMain.handle('app:info', () => ({
  version: app.getVersion(), platform: process.platform, chrome: chromeVersion, electron: process.versions.electron,
  blocklist: blocker.size, rules: blocker.rules, dark: nativeTheme.shouldUseDarkColors, accent: seedColor(), systemAccent: systemAccent(),
  startUrl: pendingOpenUrl || process.argv.slice(1).find(a => /^https?:\/\//i.test(a)) || null, downloads: app.getPath('downloads'), dataDir,
}));
// значок сайта для вкладки: через сессию самой вкладки (VPN, cookie сайта), с запасным /favicon.ico
const faviconCache = new Map();
ipcMain.handle('tab:favicon', async (_e, id, list, pageUrl) => {
  if (appLocked) return null;
  const wc = webContents.fromId(Number(id));
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') return null;
  for (const u of favicon.candidates(list, pageUrl)) {
    if (u.startsWith('data:')) { if (u.length < 400 * 1024) return { data: u, url: null }; continue; }
    if (faviconCache.has(u)) return { data: faviconCache.get(u), url: u };
    try {
      const r = await wc.session.fetch(u, { headers: { Accept: 'image/avif,image/webp,image/svg+xml,image/*,*/*;q=0.8' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const data = favicon.toDataUrl(Buffer.from(await r.arrayBuffer()));
      if (!data) continue;
      faviconCache.set(u, data);
      if (faviconCache.size > 300) faviconCache.delete(faviconCache.keys().next().value);
      return { data, url: u };
    } catch { /* следующий вариант */ }
  }
  return null;
});
// превью вкладки при наведении: снимок страницы (и скрытой вкладки тоже — stayHidden), уменьшенный до 480 px
ipcMain.handle('tab:thumb', async (_e, id) => {
  if (appLocked) return null;
  const wc = webContents.fromId(Number(id));
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') return null;
  try {
    const img = await wc.capturePage(undefined, { stayHidden: true });
    if (img.isEmpty()) return null;
    return 'data:image/jpeg;base64,' + img.resize({ width: 480, quality: 'good' }).toJPEG(78).toString('base64');
  } catch { return null; }
});
// ---------------- обновления ----------------
// Проверяем подписанный version.json на сервере; установщик скачиваем в «Загрузки» и сверяем SHA-256.
let updateAbort = null;
const UPD = { platform: process.env.PULSNET_UPDATE_PLATFORM || process.platform, arch: process.arch }; // переменная — для проверки на Linux
function updateFetch(url, opts) {
  const ses = session.fromPartition('persist:sail'); // через VPN, если он включён
  setupSession(ses);
  return ses.fetch(url, opts);
}
ipcMain.handle('update:check', async () => {
  try {
    return await updater.check(updateFetch, { ...UPD, current: app.getVersion() });
  } catch (e) {
    return { error: e.name === 'TimeoutError' ? 'сервер не отвечает' : String(e.message || e) };
  }
});
ipcMain.handle('update:download', async (_e, file) => {
  // файл берём только из свежей проверки, а не из того, что прислала страница
  const r = await updater.check(updateFetch, { ...UPD, current: app.getVersion() }).catch(e => ({ error: e.message }));
  if (!r.update || r.update.file.name !== (file && file.name)) return { error: r.error || 'обновление больше не актуально' };
  updateAbort = new AbortController();
  try {
    let lastSent = 0;
    const p = await updater.download(updateFetch, r.update.file, app.getPath('downloads'), f => {
      if (f - lastSent > 0.01 || f >= 1) { lastSent = f; send('update:progress', f); }
    }, updateAbort.signal);
    return { path: p };
  } catch (e) {
    return { error: e.name === 'AbortError' ? 'отменено' : String(e.message || e) };
  } finally { updateAbort = null; }
});
ipcMain.handle('update:cancel', () => { if (updateAbort) updateAbort.abort(); });
ipcMain.handle('update:install', async (_e, p) => {
  const dir = app.getPath('downloads');
  if (typeof p !== 'string' || path.dirname(p) !== dir || !/^PulsNET-[A-Za-z0-9._-]+\.(exe|zip)$/.test(path.basename(p)) || !fs.existsSync(p)) return { error: 'файл не найден' };
  if (process.platform === 'win32') {
    const err = await shell.openPath(p); // установщик сам закроет старую версию
    if (err) return { error: err };
    setTimeout(() => app.quit(), 800);
  } else {
    shell.showItemInFolder(p); // на Mac: распаковать и перетащить PulsNET в «Программы» с заменой
    await shell.openPath(p);
  }
  return { ok: true };
});
ipcMain.handle('app:gpu', () => { try { return app.getGPUFeatureStatus(); } catch { return {}; } });
ipcMain.on('app:relaunch', () => { store.flush(); app.relaunch(); app.quit(); });
ipcMain.handle('tab:blockedInfo', (_e, id) => blockedPerTab.get(id) || { count: 0, hosts: {} });
ipcMain.handle('session:setup', (_e, partition) => { setupSession(session.fromPartition(partition)); return true; });
ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
ipcMain.handle('shell:showItem', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('clipboard:write', (_e, t) => clipboard.writeText(t));
ipcMain.handle('clipboard:read', () => clipboard.readText());
async function clearAllData() {
  for (const ses of sessions) {
    await ses.clearStorageData().catch(() => {});
    await ses.clearCache().catch(() => {});
    await ses.clearAuthCache().catch(() => {});
  }
  store.set('history', []);
  store.set('favicons', {});
}
ipcMain.handle('data:clear', async () => { await clearAllData(); return true; });

// частные вкладки: PIN и запрет снимков экрана
let pinFails = 0, pinBlockedUntil = 0;
ipcMain.handle('pin:set', (_e, pin) => {
  const s = store.get('settings');
  s.privatePin = pin ? privacy.hashPin(pin) : null;
  store.set('settings', s);
  return !!s.privatePin;
});
ipcMain.handle('pin:check', (_e, pin) => {
  const now = Date.now();
  if (now < pinBlockedUntil) return { ok: false, wait: Math.ceil((pinBlockedUntil - now) / 1000) };
  const ok = privacy.checkPin(pin, store.get('settings').privatePin);
  if (ok) { pinFails = 0; return { ok: true }; }
  if (++pinFails >= 5) { pinBlockedUntil = now + 30000 * (pinFails - 4); return { ok: false, wait: 30 * (pinFails - 4) }; }
  return { ok: false };
});
// ---------- виджеты и фон стартовой страницы ----------
const widgetCache = new Map(); // ключ → {time, value}
async function netGet(url, binary) {
  const ses = session.fromPartition('persist:sail'); // через VPN, если он включён
  setupSession(ses);
  const r = await ses.fetch(url, { signal: AbortSignal.timeout(12000), headers: { Accept: binary ? 'image/*' : 'application/json' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return binary ? Buffer.from(await r.arrayBuffer()) : r.text();
}
async function cached(key, ttl, load) {
  const c = widgetCache.get(key);
  if (c && Date.now() - c.time < ttl) return c.value;
  try {
    const value = await load();
    widgetCache.set(key, { time: Date.now(), value });
    return value;
  } catch (e) {
    if (c) return Object.assign({ stale: true }, c.value); // старые данные лучше пустого виджета
    return { error: e.name === 'TimeoutError' ? 'нет ответа' : 'нет сети' };
  }
}
const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;
ipcMain.handle('widgets:weather', (_e, lat, lon) => cached(`w:${num(lat).toFixed(2)},${num(lon).toFixed(2)}`, 15 * 60e3,
  async () => widgets.parseWeather(await netGet(widgets.weatherUrl(num(lat), num(lon))))));
ipcMain.handle('widgets:rates', () => cached('rates', 60 * 60e3, async () => widgets.parseRates(await netGet(widgets.RATES_URL))));
ipcMain.handle('widgets:traffic', (_e, lat, lon) => cached(`t:${num(lat).toFixed(2)},${num(lon).toFixed(2)}`, 5 * 60e3, async () => {
  const b = await netGet(widgets.trafficImageUrl(num(lat), num(lon)), true);
  return { image: 'data:image/png;base64,' + b.toString('base64'), page: widgets.trafficPageUrl(num(lat), num(lon)) };
}));
ipcMain.handle('widgets:cities', async (_e, q) => {
  if (!String(q || '').trim()) return [];
  try { return widgets.parseCities(await netGet(widgets.cityUrl(q))); } catch { return { error: 'нет сети' }; }
});

const wallpaperFile = path.join(dataDir, 'wallpaper.jpg');
ipcMain.handle('wallpaper:pick', async () => {
  if (!dataOpen) return null;
  const r = await dialog.showOpenDialog(win, { title: 'Фон стартовой страницы', properties: ['openFile'],
    filters: [{ name: 'Картинки', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  let img = nativeImage.createFromPath(r.filePaths[0]);
  if (img.isEmpty()) return { error: 'Не удалось открыть картинку' };
  const { width } = img.getSize();
  if (width > 2560) img = img.resize({ width: 2560, quality: 'best' }); // меньше файл и быстрее стартовая
  fs.writeFileSync(wallpaperFile, img.toJPEG(88));
  const s = store.get('settings'); s.wallpaper = Date.now(); store.set('settings', s);
  return { ok: true, settings: s };
});
ipcMain.handle('wallpaper:get', () => {
  if (!dataOpen || !store.get('settings').wallpaper) return null;
  try { return 'data:image/jpeg;base64,' + fs.readFileSync(wallpaperFile).toString('base64'); } catch { return null; }
});
ipcMain.handle('wallpaper:clear', () => {
  try { fs.unlinkSync(wallpaperFile); } catch { /* нет файла */ }
  const s = store.get('settings'); s.wallpaper = 0; store.set('settings', s);
  return s;
});

// ---------- живые обои: своё видео или GIF ----------
const LIVE_EXT = { mp4: 'video/mp4', webm: 'video/webm', m4v: 'video/mp4', gif: 'image/gif' };
const liveFile = ext => path.join(dataDir, 'livewall.' + ext);
function removeLiveFiles() {
  for (const ext of Object.keys(LIVE_EXT)) { try { fs.unlinkSync(liveFile(ext)); } catch { /* нет файла */ } }
}
ipcMain.handle('livewall:pick', async () => {
  if (!dataOpen) return null;
  const r = await dialog.showOpenDialog(win, { title: 'Живые обои: видео или GIF', properties: ['openFile'],
    filters: [{ name: 'Видео и GIF', extensions: Object.keys(LIVE_EXT) }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const src = r.filePaths[0];
  const ext = path.extname(src).slice(1).toLowerCase();
  if (!LIVE_EXT[ext]) return { error: 'Поддерживаются MP4, WebM и GIF' };
  let size = 0;
  try { size = fs.statSync(src).size; } catch { return { error: 'Не удалось открыть файл' }; }
  if (size > 300 * 1024 * 1024) return { error: 'Файл больше 300 МБ — выберите покороче или сожмите' };
  removeLiveFiles();
  try { fs.copyFileSync(src, liveFile(ext)); } catch (e) { return { error: 'Не удалось сохранить: ' + e.message }; }
  const s = store.get('settings'); s.liveWall = 'file'; s.liveWallExt = ext; s.liveWallAt = Date.now(); store.set('settings', s);
  return { ok: true, settings: s };
});
ipcMain.handle('livewall:get', () => {
  const s = store.get('settings');
  if (!dataOpen || s.liveWall !== 'file' || !LIVE_EXT[s.liveWallExt]) return null;
  try { return { mime: LIVE_EXT[s.liveWallExt], data: fs.readFileSync(liveFile(s.liveWallExt)) }; } catch { return null; }
});
ipcMain.handle('livewall:clearFile', () => { removeLiveFiles(); return true; });

// ---------- вход в PulsNET по паролю ----------
let lockTimer = null, wiping = false;
function lockState() {
  return { enabled: appLock.enabled, locked: appLocked, wipeAfter: appLock.wipeAfter, delay: appLock.delay, hasDuress: appLock.hasDuress, fails: appLock.fails };
}
function lockApp() {
  if (!appLock.enabled || appLocked) return;
  appLocked = true;
  send('app-lock');
}
/** Удалить всё (как после переустановки) и открыть пустой PulsNET. */
async function wipeEverything() {
  if (wiping) return;
  wiping = true;
  store.save = store.flush = () => {}; // ничего больше не пишем
  if (win && !win.isDestroyed()) win.hide();
  try { fs.writeFileSync(wipeMark, '1'); } catch { /* ок */ }
  try { vpn.disconnect(true); } catch { /* ок */ }
  const all = new Set([...sessions, session.defaultSession, session.fromPartition('persist:sail')]);
  const quick = p => Promise.race([p.catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  for (const ses of all) {
    await quick(ses.clearStorageData());
    await quick(ses.clearCache());
    await quick(ses.clearAuthCache());
  }
  removeLiveFiles();
  for (const f of ['sail.json', 'sail.json.tmp', 'lock.json', 'wallpaper.jpg', '.ssh', 'known_hosts.json', 'xray-config.json']) {
    try { fs.rmSync(path.join(dataDir, f), { recursive: true, force: true }); } catch { /* ок */ }
  }
  app.relaunch();
  app.exit(0);
}
ipcMain.handle('lock:state', () => lockState());
ipcMain.handle('lock:lock', () => { lockApp(); return lockState(); });
ipcMain.handle('lock:unlock', (_e, pw) => {
  if (wiping) return { wipe: true };
  const r = appLock.check(String(pw || ''));
  if (r === 'ok') { appLocked = false; dataOpen = true; return { ok: true }; }
  if (r === 'wipe') { setTimeout(wipeEverything, 50); return { wipe: true }; }
  return r;
});
ipcMain.handle('lock:configure', (_e, op) => {
  if (appLocked || wiping) return { error: 'PulsNET заперт' };
  const pw = String(op.password || ''), cur = String(op.current || '');
  const needCurrent = ['disable', 'change', 'duress'].includes(op.type);
  if (needCurrent && !appLock.isMain(cur)) return { error: 'Неверный текущий пароль' };
  const short = pw.length < 4 ? 'Пароль — не короче 4 символов' : null;
  switch (op.type) {
    case 'enable': if (short) return { error: short }; appLock.setPassword(pw); dataOpen = true; break;
    case 'disable': appLock.disable(); break;
    case 'change':
      if (short) return { error: short };
      if (appLock.isDuress(pw)) return { error: 'Совпадает с паролем-ловушкой' };
      appLock.setPassword(pw); break;
    case 'duress':
      if (op.password === null) { appLock.setDuress(null); break; }
      if (short) return { error: short };
      if (appLock.isMain(pw)) return { error: 'Ловушка должна отличаться от пароля' };
      appLock.setDuress(pw); break;
    case 'wipeAfter': if (![0, 1, 3, 5, 10].includes(op.value)) return { error: 'bad' }; appLock.setWipeAfter(op.value); break;
    case 'delay': if (![0, 30, 60, 300].includes(op.value)) return { error: 'bad' }; appLock.setDelay(op.value); break;
    default: return { error: 'bad' };
  }
  return { ok: true, state: lockState() };
});

ipcMain.on('privacy:protect', (_e, on) => { if (win && !win.isDestroyed()) win.setContentProtection(!!on); });

// VPN
ipcMain.handle('vpn:state', () => vpn.state);
ipcMain.handle('vpn:connect', async () => { const s = store.get('settings'); s.vpnEnabled = true; store.set('settings', s); await vpn.connect(); return vpn.state; });
ipcMain.handle('vpn:disconnect', async () => { const s = store.get('settings'); s.vpnEnabled = false; store.set('settings', s); await vpn.disconnect(); return vpn.state; });
ipcMain.handle('vpn:select', async (_e, id) => {
  const s = store.get('settings'); s.activeProfileId = id; store.set('settings', s);
  if (s.vpnEnabled) await vpn.connect();
  return vpn.state;
});
ipcMain.handle('vpn:import', async (_e, text) => {
  const t = String(text || '').trim();
  if (KeyParser.isSubscriptionUrl(t)) return importSubscription(t);
  const list = KeyParser.parseAll(t);
  if (!list.length) throw new Error('Не удалось распознать ключ. Поддерживаются vless, vmess, trojan, ss, socks5, http(s), WireGuard, ссылки подписок');
  store.update('profiles', ps => ps.concat(list));
  const s = store.get('settings');
  if (!s.activeProfileId) { s.activeProfileId = list[0].id; store.set('settings', s); }
  return { added: list.length };
});
ipcMain.handle('vpn:deleteProfile', (_e, id) => { store.update('profiles', ps => ps.filter(p => p.id !== id)); return true; });
ipcMain.handle('vpn:deleteSub', (_e, id) => {
  store.update('subscriptions', ss => ss.filter(x => x.id !== id));
  store.update('profiles', ps => ps.filter(p => p.subId !== id));
  return true;
});
ipcMain.handle('vpn:refreshSub', (_e, id) => { const sub = store.get('subscriptions').find(x => x.id === id); return sub ? importSubscription(sub.url, sub) : { added: 0 }; });
ipcMain.handle('vpn:ping', async (_e, id) => {
  const p = store.get('profiles').find(x => x.id === id);
  return p ? tcpPing(p.host, p.port) : -1;
});
ipcMain.handle('vpn:log', () => vpn.log.slice(-30));

function hwid() {
  const s = store.get('settings');
  if (!s.hwid) { s.hwid = crypto.randomBytes(16).toString('hex'); store.set('settings', s); }
  return s.hwid;
}

async function importSubscription(url, existing) {
  const res = await vpn.fetchSubscription(url, hwid());
  const sub = existing || store.get('subscriptions').find(x => x.url === url.trim()) || { id: KeyParser.newId(), url: url.trim(), name: '' };
  sub.name = res.title || sub.name || hostOf(url);
  sub.userInfo = res.userInfo;
  sub.updated = Date.now();
  const s = store.get('settings');
  const oldActive = store.get('profiles').find(p => p.id === s.activeProfileId);
  res.profiles.forEach(p => { p.subId = sub.id; });
  store.update('subscriptions', ss => ss.filter(x => x.id !== sub.id).concat([sub]));
  store.update('profiles', ps => ps.filter(p => p.subId !== sub.id).concat(res.profiles));
  // тот же сервер остаётся выбранным после обновления
  if (oldActive && oldActive.subId === sub.id) {
    const same = res.profiles.find(p => p.name === oldActive.name) || res.profiles[0];
    s.activeProfileId = same.id; store.set('settings', s);
  } else if (!s.activeProfileId) { s.activeProfileId = res.profiles[0].id; store.set('settings', s); }
  return { added: res.profiles.length, name: sub.name };
}

// Терминал
const pendingAsks = new Map();
const terminal = new Terminal({
  dataDir,
  downloadsDir: app.getPath('downloads'),
  emit: m => {
    if (m.kind === 'clipboard') { clipboard.writeText(m.text); return; }
    send('term:event', m);
  },
  ask: (prompt, secret) => new Promise(resolve => {
    const id = crypto.randomBytes(4).toString('hex');
    pendingAsks.set(id, resolve);
    send('term:ask', { id, prompt, secret });
  }),
  pickFiles: async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Файлы для отправки на сервер', properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  },
  proxy: () => (vpn.state.status === 'connected' && vpn.state.socksPort) || null,
});
ipcMain.on('term:run', (_e, line) => terminal.run(line));
ipcMain.on('term:answer', (_e, id, text) => { const r = pendingAsks.get(id); pendingAsks.delete(id); if (r) r(text); });
ipcMain.on('term:interrupt', () => {
  for (const [id, r] of pendingAsks) { pendingAsks.delete(id); r(null); }
  terminal.interrupt();
});
ipcMain.on('term:key', (_e, k) => terminal.sendKey(k));
ipcMain.on('term:disconnect', () => terminal.disconnect());
ipcMain.handle('term:state', () => ({ cwd: terminal.cwd, ssh: terminal.ssh ? terminal.ssh.host : null }));
ipcMain.handle('net:fetch', async (_e, url) => {
  const ses = session.fromPartition('persist:sail');
  setupSession(ses);
  const r = await ses.fetch(url, { headers: { 'User-Agent': 'curl/8.10 (PulsNET)' } });
  return { status: r.status, text: (await r.text()).slice(0, 4000) };
});

app.whenReady().then(async () => {
  // На macOS без меню не работают ⌘C / ⌘V / ⌘Q и т. п. — оставляем минимальное.
  // ⌘H занят «Историей», поэтому пункта «Скрыть» нет.
  Menu.setApplicationMenu(IS_MAC ? Menu.buildFromTemplate([
    { label: 'PulsNET', submenu: [{ role: 'about', label: 'О PulsNET' }, { type: 'separator' }, { role: 'quit', label: 'Выйти из PulsNET' }] },
    { label: 'Правка', submenu: [
      { role: 'undo', label: 'Отменить' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' },
      { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' },
      { role: 'pasteAndMatchStyle', label: 'Вставить без оформления' }, { role: 'selectAll', label: 'Выделить всё' },
    ] },
    { label: 'Окно', submenu: [{ role: 'minimize', label: 'Свернуть' }, { role: 'zoom', label: 'Изменить масштаб окна' }, { role: 'togglefullscreen', label: 'Во весь экран' }] },
  ]) : null);
  applyTheme();
  setupSession(session.fromPartition('persist:sail'));
  createWindow();
  if (store.get('settings').vpnEnabled) vpn.connect();
  powerMonitor.on('lock-screen', () => { send('private-lock'); lockApp(); });
  try { systemPreferences.on('accent-color-changed', refreshWindowTheme); } catch { /* не Windows */ }
  powerMonitor.on('suspend', () => { send('private-lock'); lockApp(); });
});

app.on('window-all-closed', () => { app.quit(); });
// «Очищать при выходе»: история, cookie, кэш и открытые вкладки
let quitCleaned = false;
app.on('before-quit', e => {
  if (!quitCleaned && store.get('settings').clearOnExit) {
    e.preventDefault();
    quitCleaned = true;
    if (win && !win.isDestroyed()) win.hide();
    clearAllData().finally(() => { store.set('session', []); app.quit(); });
    return;
  }
  if (store.get('settings').clearOnExit) store.set('session', []);
  vpn.disconnect(true);
  store.flush();
});
