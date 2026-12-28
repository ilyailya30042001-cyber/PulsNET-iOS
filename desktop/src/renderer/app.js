'use strict';
/* global sail, icon */
// PulsNET для Windows: вкладки на <webview>, адресная строка, стартовая страница с кнопкой CRM,
// панели VPN / настройки / закладки / история / загрузки, терминал.

const $ = s => document.querySelector(s);
// macOS: ⌘ вместо Ctrl в подсказках, «macOS» вместо «Windows» в текстах, названия стилей — как в PulsNET для iPhone
const MAC = sail.platform === 'darwin';
const OS = MAC ? 'macOS' : 'Windows';
const kb = k => MAC ? String(k).replace(/Ctrl\+Shift\+/g, '⇧⌘').replace(/Ctrl\+/g, '⌘') : k;
const STYLE_NAMES = MAC
  ? { nothing: 'Красный', safari: 'Синий', android: 'Фиолетовый' }
  : { nothing: 'Nothing', safari: 'Safari', android: 'Android 17' };
document.documentElement.classList.toggle('mac', MAC);
// подсказки в разметке (title="… (Ctrl+T)") — тоже с ⌘
if (MAC) document.querySelectorAll('[title]').forEach(el => { el.title = kb(el.title); });
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

const SEARCH = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  yandex: { name: 'Яндекс', url: 'https://yandex.ru/search/?text=' },
  duck: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
};

const state = {
  tabs: [], current: null, settings: null, bookmarks: [], history: [], downloads: [],
  vpn: { status: 'off' }, privateSeq: 0, closed: [], panel: null, info: {}, favicons: {},
};

// ---------------- адреса ----------------
function toUrl(text) {
  const t = text.trim();
  if (!t) return null;
  if (/^(https?|file|about|chrome|view-source):/i.test(t)) return t;
  if (/^localhost(:\d+)?(\/|$)/i.test(t) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(t)) return 'http://' + t;
  if (!/\s/.test(t) && /^[^\s/]+\.[a-zа-яё]{2,}(:\d+)?(\/.*)?$/i.test(t)) return 'https://' + t;
  return (SEARCH[state.settings.searchEngine] || SEARCH.google).url + encodeURIComponent(t);
}

// ---------------- вкладки ----------------
let seq = 0;
function newTab(url, { background = false, priv = false, after = null } = {}) {
  const tab = { id: ++seq, url: '', title: 'Новая вкладка', favicon: null, start: true, loading: false, blocked: 0, private: priv, pinned: false, webview: null, wcId: null, zoom: 1 };
  if (priv) tab.partition = `sail-private-${++state.privateSeq}`; else tab.partition = 'persist:sail';
  const at = after ? state.tabs.indexOf(after) + 1 : 0;
  if (at > 0) state.tabs.splice(Math.max(at, pinnedCount()), 0, tab); else state.tabs.push(tab);
  if (url) navigate(tab, url);
  if (!background) select(tab); else renderTabs();
  saveSession();
  return tab;
}

function createWebview(tab) {
  const wv = document.createElement('webview');
  wv.setAttribute('partition', tab.partition);
  wv.setAttribute('allowpopups', '');
  wv.setAttribute('webpreferences', 'contextIsolation=yes, spellcheck=no');
  tab.webview = wv;
  if (tab.private) sail.setupSession(tab.partition);
  wv.addEventListener('dom-ready', () => {
    tab.wcId = wv.getWebContentsId();
    if (tab.zoom !== 1) wv.setZoomFactor(tab.zoom);
  });
  wv.addEventListener('did-start-loading', () => { tab.loading = true; tab.error = null; updateChrome(tab); });
  wv.addEventListener('did-stop-loading', () => {
    tab.loading = false; updateChrome(tab);
    // сайт не передал значок — пробуем /favicon.ico
    if (!tab.favicon && !tab.start && !tab.error) loadFavicon(tab, []);
    if (tab === state.current) setTimeout(() => { if (tab === state.current) grabThumb(tab); }, 800);
  });
  wv.addEventListener('page-title-updated', e => { tab.title = e.title; updateChrome(tab); saveSession(); });
  wv.addEventListener('page-favicon-updated', e => loadFavicon(tab, e.favicons));
  const onNav = e => {
    if (e.isMainFrame === false) return;
    const newHost = hostOf(e.url);
    if (newHost !== hostOf(tab.url)) { tab.blocked = 0; tab.favicon = null; }
    tab.url = e.url;
    tab.start = false;
    updateChrome(tab);
    saveSession();
  };
  wv.addEventListener('did-navigate', e => {
    onNav(e);
    if (!tab.private && /^https?:/.test(e.url)) addHistory(tab.title, e.url);
  });
  wv.addEventListener('did-navigate-in-page', e => { if (e.isMainFrame) onNav(e); });
  wv.addEventListener('did-fail-load', e => {
    if (!e.isMainFrame || e.errorCode === -3) return; // -3 — отменено (обычное дело при переходах)
    tab.error = { code: e.errorCode, desc: e.errorDescription, url: e.validatedURL };
    updateChrome(tab);
  });
  wv.addEventListener('enter-html-full-screen', () => document.body.classList.add('fullscreen'));
  wv.addEventListener('leave-html-full-screen', () => document.body.classList.remove('fullscreen'));
  wv.addEventListener('found-in-page', e => {
    const r = e.result;
    if (r.finalUpdate) $('#find-count').textContent = r.matches ? `${r.activeMatchOrdinal}/${r.matches}` : '0/0';
  });
  wv.addEventListener('console-message', e => {
    if (e.level >= 3 || /Mixed Content|CORS|blocked|Refused|net::/i.test(e.message)) {
      tab.console = (tab.console || []).concat(`${e.message} (${(e.sourceId || '').split('/').pop()}:${e.line})`).slice(-30);
    }
  });
  $('#views').appendChild(wv);
  return wv;
}

function navigate(tab, text) {
  const url = toUrl(text);
  if (!url) return;
  tab.start = false;
  tab.url = url;
  tab.error = null;
  if (!tab.webview) { createWebview(tab).src = url; }
  else tab.webview.loadURL(url).catch(() => {});
  if (tab === state.current) updateChrome(tab);
  saveSession();
}

function select(tab) {
  const prev = state.current;
  if (prev && prev !== tab) grabThumb(prev); // снимок для превью, пока вкладка ещё на экране
  hidePeek();
  state.current = tab;
  state.tabs.forEach(t => t.webview && t.webview.classList.toggle('active', t === tab && !t.start));
  renderTabs();
  updateChrome(tab);
  closeFind();
  if (tab.start) setTimeout(() => { const i = $('#start-q'); if (i) i.focus(); }, 30);
}

function closeTab(tab) {
  const i = state.tabs.indexOf(tab);
  if (i < 0) return;
  if (!tab.private && tab.url) state.closed.push(tab.url);
  if (tab.webview) tab.webview.remove();
  state.tabs.splice(i, 1);
  if (!state.tabs.length) newTab();
  else if (state.current === tab) select(state.tabs[Math.min(i, state.tabs.length - 1)]);
  else renderTabs();
  saveSession();
}

function goHome(tab) {
  tab.start = true;
  tab.title = 'Новая вкладка';
  tab.url = '';
  if (tab.webview) { tab.webview.remove(); tab.webview = null; tab.wcId = null; }
  select(tab);
  saveSession();
}

let saveTimer = null;
function saveSession() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    sail.set('session', state.tabs.filter(t => !t.private && t.url).map(t => ({ url: t.url, title: t.title, active: t === state.current, pinned: !!t.pinned })));
  }, 400);
}

// ---------------- закрепление и порядок вкладок ----------------
/** Закреплённые вкладки всегда идут первыми. */
function pinnedCount() { return state.tabs.filter(t => t.pinned).length; }

function setPinned(tab, on) {
  if (tab.private || !!tab.pinned === on) return;
  const i = state.tabs.indexOf(tab);
  state.tabs.splice(i, 1);
  tab.pinned = on;
  // вкладка уже вынута из списка: место сразу после закреплённых — и для закреплённой, и для открепленной
  state.tabs.splice(pinnedCount(), 0, tab);
  renderTabs();
  saveSession();
}

/** Переставить вкладку на место [to] (индекс в списке без неё), не выходя из своей группы. */
function moveTab(tab, to) {
  const from = state.tabs.indexOf(tab);
  if (from < 0) return;
  state.tabs.splice(from, 1);
  const pins = pinnedCount();
  const lo = tab.pinned ? 0 : pins, hi = tab.pinned ? pins : state.tabs.length;
  state.tabs.splice(Math.min(hi, Math.max(lo, to)), 0, tab);
  renderTabs();
  saveSession();
}

function closeOtherTabs(tab) {
  state.tabs.filter(t => t !== tab && !t.pinned).forEach(t => closeTab(t));
}

function showTabMenu(tab, x, y) {
  const idx = state.tabs.indexOf(tab);
  const items = [
    ['pin', tab.pinned ? 'Открепить' : 'Закрепить', '', () => setPinned(tab, !tab.pinned), tab.private],
    ['reload', 'Обновить', '', () => tab.webview && tab.webview.reload(), tab.start],
    ['copy', 'Дублировать', '', () => newTab(tab.url, { priv: tab.private, after: tab }), tab.start],
    ['plus', 'Новая вкладка справа', '', () => newTab(null, { priv: tab.private, after: tab })],
    'sep',
    ['close', 'Закрыть', 'Ctrl+W', () => closeTab(tab)],
    ['close', 'Закрыть другие', '', () => closeOtherTabs(tab), !state.tabs.some(t => t !== tab && !t.pinned)],
    ['close', 'Закрыть вкладки справа', '', () => state.tabs.slice(idx + 1).filter(t => !t.pinned).forEach(t => closeTab(t)),
      !state.tabs.slice(idx + 1).some(t => !t.pinned)],
  ];
  popMenu(items, { x, y });
}

// перетаскивание вкладок мышью
let dragTab = null;
function dropIndex(e, el, t) {
  const r = el.getBoundingClientRect();
  const before = e.clientX < r.left + r.width / 2;
  let i = state.tabs.indexOf(t) + (before ? 0 : 1);
  if (state.tabs.indexOf(dragTab) < i) i--; // индекс в списке без перетаскиваемой
  return { i, before };
}
function clearDropMarks() { document.querySelectorAll('.tab.drop-before, .tab.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after')); }

function renderTabs() {
  const box = $('#tabs');
  box.innerHTML = '';
  state.tabs.forEach(t => {
    const hidden = isLocked(t);
    const el = document.createElement('div');
    el.className = 'tab' + (t === state.current ? ' active' : '') + (t.private ? ' private' : '') + (t.loading ? ' loading' : '') + (t.pinned ? ' pinned' : '');
    el.draggable = true;
    el.addEventListener('dragstart', e => {
      hidePeek();
      dragTab = t;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', t.url || '');
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => { dragTab = null; clearDropMarks(); el.classList.remove('dragging'); });
    el.addEventListener('dragover', e => {
      if (!dragTab || dragTab === t || !!dragTab.pinned !== !!t.pinned) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const { before } = dropIndex(e, el, t);
      clearDropMarks();
      el.classList.add(before ? 'drop-before' : 'drop-after');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
    el.addEventListener('drop', e => {
      if (!dragTab || dragTab === t || !!dragTab.pinned !== !!t.pinned) return;
      e.preventDefault();
      const moving = dragTab;
      const { i } = dropIndex(e, el, t);
      dragTab = null;
      clearDropMarks();
      moveTab(moving, i);
    });
    el.addEventListener('contextmenu', e => { e.preventDefault(); hidePeek(); showTabMenu(t, e.clientX, e.clientY); });
    el.dataset.id = t.id; // подсказку показывает превью (#tabpeek), системную не ставим
    const letter = (t.start ? 'P' : (hostOf(t.url)[0] || '?')).toUpperCase();
    el.innerHTML = (t.favicon && !t.start && !hidden ? `<img src="${esc(t.favicon)}" alt="">` : `<span class="fav" style="${t.private ? 'background:#5b3a73' : ''}">${t.private ? '∞' : esc(letter)}</span>`) +
      `<span class="t">${esc(t.start || hidden ? (t.private ? 'Частная вкладка' : 'Новая вкладка') : t.title || t.url)}</span><span class="x" title="Закрыть (${kb('Ctrl+W')})">${icon('close')}</span>`;
    const img = el.querySelector('img');
    if (img) img.onerror = () => { t.favicon = null; renderTabs(); };
    el.addEventListener('mousedown', e => {
      hidePeek();
      if (e.button === 1) { e.preventDefault(); return; } // колёсико: без автопрокрутки, закрытие — при отпускании
      if (e.button !== 0 || e.target.closest('.x')) return;
      select(t);
    });
    // нажатие колёсика закрывает вкладку (как в Chrome — при отпускании кнопки)
    el.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } });
    el.querySelector('.x').addEventListener('click', e => { e.stopPropagation(); closeTab(t); });
    box.appendChild(el);
  });
  const act = box.querySelector('.tab.active');
  if (act) act.scrollIntoView({ inline: 'nearest' });
}

/** Значок сайта рядом с названием вкладки: грузится через сессию вкладки (VPN, cookie), приходит data: URL. */
async function loadFavicon(tab, list) {
  if (!tab.wcId || tab.start) return;
  const host = hostOf(tab.url);
  const r = await sail.favicon(tab.wcId, list || [], tab.url).catch(() => null);
  if (!r || !state.tabs.includes(tab) || hostOf(tab.url) !== host) return;
  tab.favicon = r.data;
  // для плиток стартовой страницы запоминаем адрес значка (не частные вкладки)
  if (r.url && !tab.private && state.favicons[host] !== r.url) { state.favicons[host] = r.url; sail.set('favicons', state.favicons); }
  renderTabs();
}

// ---------------- превью вкладки при наведении ----------------
const peek = { tab: null, timer: null, shown: false };
const THUMB_FRESH_MS = 4000;

/** Снимок страницы вкладки для превью (хранится только в памяти). */
async function grabThumb(t) {
  if (!t || t.start || !t.wcId || t.error) return;
  const url = await sail.tabThumb(t.wcId).catch(() => null);
  if (url && state.tabs.includes(t)) { t.thumb = url; t.thumbAt = Date.now(); t.thumbUrl = t.url; if (peek.tab === t && peek.shown) fillPeek(t); }
}

function hidePeek() {
  clearTimeout(peek.timer);
  peek.tab = null; peek.shown = false;
  const p = $('#tabpeek'); if (p) p.classList.remove('on');
}

function fillPeek(t) {
  const p = $('#tabpeek');
  const host = t.start ? '' : hostOf(t.url);
  const thumb = !t.start && t.thumb && t.thumbUrl === t.url ? `<img src="${t.thumb}" alt="">` :
    t.start ? `<div class="pk-start">PulsNET</div>` : `<div class="pk-none">${esc((host[0] || '?').toUpperCase())}</div>`;
  p.innerHTML = `<div class="pk-img">${thumb}</div><div class="pk-t">${esc(t.start ? (t.private ? 'Частная вкладка' : 'Новая вкладка') : t.title || t.url)}</div>` +
    (host ? `<div class="pk-h">${t.favicon ? `<img src="${esc(t.favicon)}" alt="">` : ''}${esc(host)}</div>` : '') +
    (t.private ? '<div class="pk-h">Частная вкладка</div>' : '');
}

function showPeek(t, el) {
  if (!el.isConnected || t === state.current || isLocked(t) || appLockedUi) return;
  peek.shown = true;
  fillPeek(t);
  const p = $('#tabpeek');
  const r = el.getBoundingClientRect();
  p.style.left = Math.max(8, Math.min(r.left, innerWidth - 300)) + 'px';
  p.style.top = (r.bottom + 6) + 'px';
  p.classList.add('on');
  if (!t.thumbAt || Date.now() - t.thumbAt > THUMB_FRESH_MS || t.thumbUrl !== t.url) grabThumb(t);
}

$('#tabs').addEventListener('mouseover', e => {
  const el = e.target.closest('.tab');
  const t = el && state.tabs.find(x => String(x.id) === el.dataset.id);
  if (!t || t === peek.tab) return;
  const wasShown = peek.shown;
  hidePeek();
  if (t === state.current) return;
  peek.tab = t;
  // первое превью — с задержкой, дальше при переходе по вкладкам — сразу
  peek.timer = setTimeout(() => showPeek(t, el), wasShown ? 0 : 450);
});
$('#tabs').addEventListener('mouseleave', hidePeek);
$('#tabs').addEventListener('wheel', hidePeek, { passive: true });
window.addEventListener('blur', hidePeek);

function updateChrome(tab) {
  if (tab !== state.current) { renderTabs(); return; }
  renderTabs();
  const wv = tab.webview;
  const addr = $('#address');
  if (document.activeElement !== addr) addr.value = tab.start ? '' : tab.url;
  $('#back').disabled = !(wv && tab.wcId && wv.canGoBack());
  $('#forward').disabled = !(wv && tab.wcId && wv.canGoForward());
  $('#reload').innerHTML = icon(tab.loading ? 'stop' : 'reload');
  $('#reload').title = tab.loading ? 'Остановить' : 'Обновить (F5)';
  const secure = /^https:/.test(tab.url);
  $('#lock').innerHTML = tab.start ? icon('search') : icon(secure ? 'lock' : 'unlock');
  $('#lock').className = (!tab.start && !secure && tab.url) ? 'insecure' : '';
  const p = $('#progress');
  p.classList.toggle('on', tab.loading);
  p.style.width = tab.loading ? '70%' : '100%';
  const bm = state.bookmarks.find(b => b.url === tab.url);
  $('#star').innerHTML = icon(bm ? 'star' : 'starOutline');
  $('#star').classList.toggle('on', !!bm);
  $('#star').style.visibility = tab.start ? 'hidden' : 'visible';
  renderShield();
  const locked = isLocked(tab);
  if (locked) { if (document.activeElement !== addr) addr.value = ''; $('#star').style.visibility = 'hidden'; $('#shield').style.display = 'none'; }
  state.tabs.forEach(t => t.webview && t.webview.classList.toggle('active', t === tab && !t.start && !t.error && !locked));
  renderStart();
  renderError(tab);
  renderLock(tab);
  protectWindow(tab);
  document.title = tab.start || locked ? 'PulsNET' : `${tab.title} — PulsNET`;
}

// ---------------- частные вкладки: PIN и защита от снимков экрана ----------------
let privLocked = false;
function isLocked(tab) { return !!(tab && tab.private && privLocked && state.settings && state.settings.privatePin); }

let protectedNow = null;
function protectWindow(tab) {
  const on = !!(tab && tab.private && state.settings.hidePrivate !== false);
  if (on !== protectedNow) { protectedNow = on; sail.protect(on); }
}

function renderLock(tab) {
  let el = $('#privlock');
  if (!isLocked(tab)) { if (el) el.remove(); return; }
  if (el) return;
  el = document.createElement('div');
  el.id = 'privlock';
  el.innerHTML = `<div class="lock-card">${icon('lock')}<h3>Частные вкладки заблокированы</h3><p>Введите PIN, чтобы открыть их</p>
    <input id="pin-in" type="password" inputmode="numeric" autocomplete="off" maxlength="32" placeholder="PIN">
    <div class="lock-err" id="pin-err"></div>
    <div class="modal-actions"><button class="btn" id="pin-leave">К обычным вкладкам</button><button class="btn red" id="pin-ok">Открыть</button></div></div>`;
  $('#content').appendChild(el);
  const input = el.querySelector('#pin-in');
  const go = async () => {
    const r = await sail.checkPin(input.value);
    if (r.ok) { privLocked = false; updateChrome(state.current); return; }
    input.value = '';
    el.querySelector('#pin-err').textContent = r.wait ? `Слишком много попыток. Подождите ${r.wait} с` : 'Неверный PIN';
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  el.querySelector('#pin-ok').onclick = go;
  el.querySelector('#pin-leave').onclick = () => { const t = state.tabs.slice().reverse().find(x => !x.private); if (t) select(t); else newTab(); };
  setTimeout(() => input.focus(), 30);
}

function lockPrivate() {
  if (!state.settings.privatePin) return;
  privLocked = true;
  if (state.current) updateChrome(state.current);
}

function editPin() {
  const has = !!state.settings.privatePin;
  modal(`<h3>PIN для частных вкладок</h3><p>Частные вкладки запираются, когда окно свёрнуто, компьютер заблокирован (Win+L) или ушёл в сон, и при запуске PulsNET.</p>
    <label>${has ? 'Новый PIN' : 'PIN'} (от 4 символов)</label><input id="pin1" type="password" autocomplete="off" maxlength="32">
    <label>Ещё раз</label><input id="pin2" type="password" autocomplete="off" maxlength="32">
    <div class="lock-err" id="pin-msg"></div>
    <div class="modal-actions">${has ? '<button class="btn ghost" id="pin-off">Убрать PIN</button>' : ''}<button class="btn" id="m-no">Отмена</button><button class="btn red" id="m-yes">Сохранить</button></div>`, card => {
    card.querySelector('#m-no').onclick = closeModal;
    const off = card.querySelector('#pin-off');
    if (off) off.onclick = async () => { await sail.setPin(null); state.settings = await sail.get('settings'); privLocked = false; closeModal(); toast('PIN убран'); renderPanel(); };
    card.querySelector('#m-yes').onclick = async () => {
      const a = card.querySelector('#pin1').value, b = card.querySelector('#pin2').value;
      if (a.length < 4) { card.querySelector('#pin-msg').textContent = 'Слишком короткий PIN'; return; }
      if (a !== b) { card.querySelector('#pin-msg').textContent = 'PIN не совпадает'; return; }
      await sail.setPin(a);
      state.settings = await sail.get('settings');
      closeModal(); toast('PIN сохранён'); renderPanel();
    };
    setTimeout(() => card.querySelector('#pin1').focus(), 30);
  });
}

// ---------------- вход в PulsNET по паролю ----------------
let appLockedUi = false;
/** Экран входа на всё окно. Promise выполняется после верного пароля. */
function showAppLock() {
  if ($('#applock')) return Promise.resolve();
  appLockedUi = true;
  document.body.classList.add('app-locked');
  closeMenu();
  if (!$('#modal').hidden) $('#modal').hidden = true;
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.id = 'applock';
    el.innerHTML = `<div class="lock-card">${icon('lock')}<h3>PulsNET</h3><p>Введите пароль</p>
      <input id="al-in" type="password" autocomplete="off" maxlength="128" placeholder="Пароль">
      <div class="lock-err" id="al-err"></div>
      <div class="modal-actions"><button class="btn red" id="al-ok">Войти</button></div></div>`;
    document.body.appendChild(el);
    const input = el.querySelector('#al-in'), err = el.querySelector('#al-err'), ok = el.querySelector('#al-ok');
    const go = async () => {
      if (!input.value || ok.disabled) return;
      ok.disabled = true; ok.textContent = 'Проверка…';
      const r = await sail.lock.unlock(input.value);
      input.value = ''; ok.disabled = false; ok.textContent = 'Войти';
      if (r.ok) {
        el.remove(); appLockedUi = false; document.body.classList.remove('app-locked');
        if (state.current) updateChrome(state.current);
        resolve(); return;
      }
      if (r.wipe) { el.querySelector('.lock-card').innerHTML = `${icon('lock')}<h3>PulsNET</h3><p>Подождите…</p>`; return; }
      err.textContent = r.left == null ? 'Неверный пароль'
        : r.left === 1 ? 'Неверный пароль. Ещё одна ошибка — и все данные PulsNET будут удалены'
          : `Неверный пароль. Осталось попыток: ${r.left}`;
      input.focus();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    ok.onclick = go;
    setTimeout(() => input.focus(), 30);
  });
}
sail.on.appLock(() => showAppLock());

const WIPE_CHOICES = [[0, 'Не удалять'], [1, 'После 1 ошибки'], [3, 'После 3 ошибок'], [5, 'После 5 ошибок'], [10, 'После 10 ошибок']];
const DELAY_CHOICES = [[0, 'При сворачивании'], [30, 'Через 30 секунд'], [60, 'Через 1 минуту'], [300, 'Через 5 минут']];

/** Окно с полями пароля для настроек входа. kind: enable | disable | change | duress */
function editAppLock(kind) {
  const L = state.lock || {};
  const fields = {
    enable: [['p1', 'Новый пароль (от 4 символов)'], ['p2', 'Ещё раз']],
    disable: [['cur', 'Текущий пароль']],
    change: [['cur', 'Текущий пароль'], ['p1', 'Новый пароль'], ['p2', 'Ещё раз']],
    duress: [['cur', 'Текущий пароль'], ['p1', 'Пароль-ловушка'], ['p2', 'Ещё раз']],
  }[kind];
  const title = { enable: 'Пароль на вход', disable: 'Выключить пароль', change: 'Сменить пароль', duress: 'Пароль-ловушка' }[kind];
  const text = {
    enable: (MAC ? 'Отдельный от пароля Mac. PulsNET спросит его при запуске, после сворачивания окна, блокировки экрана и сна.' : 'Отдельный от PIN и пароля Windows. PulsNET спросит его при запуске, после сворачивания окна, блокировки компьютера (Win+L) и сна.') + ' Забудете — останется только удалить данные PulsNET.',
    duress: 'Если ввести его вместо пароля, PulsNET молча удалит все данные и откроется пустым.',
  }[kind] || '';
  modal(`<h3>${title}</h3>${text ? `<p>${text}</p>` : ''}
    ${fields.map(([id, label]) => `<label>${label}</label><input id="al-${id}" type="password" autocomplete="off" maxlength="128">`).join('')}
    <div class="lock-err" id="al-msg"></div>
    <div class="modal-actions">${kind === 'duress' && L.hasDuress ? '<button class="btn ghost" id="al-del">Удалить ловушку</button>' : ''}<button class="btn" id="m-no">Отмена</button><button class="btn red" id="m-yes">${kind === 'disable' ? 'Выключить' : 'Сохранить'}</button></div>`, card => {
    const v = id => (card.querySelector('#al-' + id) || {}).value || '';
    const msg = t => { card.querySelector('#al-msg').textContent = t; };
    const send = async op => {
      const r = await sail.lock.configure(op);
      if (r.error) { msg(r.error); return; }
      state.lock = r.state; closeModal(); renderPanel();
      toast({ enable: 'Пароль задан', disable: 'Вход без пароля', change: 'Пароль изменён', duress: op.password === null ? 'Ловушка удалена' : 'Пароль-ловушка задан' }[kind]);
    };
    card.querySelector('#m-no').onclick = closeModal;
    const del = card.querySelector('#al-del');
    if (del) del.onclick = () => send({ type: 'duress', current: v('cur'), password: null });
    card.querySelector('#m-yes').onclick = () => {
      if (kind !== 'disable') {
        if (v('p1').length < 4) return msg('Не короче 4 символов');
        if (v('p1') !== v('p2')) return msg('Пароли не совпадают');
      }
      send({ type: kind, current: v('cur'), password: v('p1') });
    };
    card.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') card.querySelector('#m-yes').click(); }));
    setTimeout(() => card.querySelector('input').focus(), 30);
  });
}

// ---------------- разрешения сайтов ----------------
const permQueue = [];
function nextPermission() {
  if (!permQueue.length || !$('#modal').hidden) return;
  const p = permQueue.shift();
  let answered = false;
  const answer = ok => { if (answered) return; answered = true; sail.answerPermission(p.id, ok); closeModal(); setTimeout(nextPermission, 50); };
  modal(`<h3>Разрешение</h3><p><b>${esc(p.host)}</b> просит доступ: ${esc(p.what)}.</p><p>Решение действует, пока PulsNET открыт.</p>
    <div class="modal-actions"><button class="btn" id="m-no">Запретить</button><button class="btn red" id="m-yes">Разрешить</button></div>`, card => {
    card.querySelector('#m-no').onclick = () => answer(false);
    card.querySelector('#m-yes').onclick = () => answer(true);
  });
  const watch = setInterval(() => { if (answered) return clearInterval(watch); if ($('#modal').hidden) { clearInterval(watch); answer(false); } }, 300);
}

// ---------------- сторонние cookie для сайта ----------------
const siteOf = h => h.split('.').filter(Boolean).slice(-2).join('.');
function cookiesAllowedHere(host) { const l = state.settings.cookieAllowlist || []; return l.some(d => host === d || host.endsWith('.' + d)); }
async function toggleCookiesForSite() {
  const host = hostOf(state.current.url);
  if (!host) return;
  const s = state.settings;
  const l = s.cookieAllowlist || [];
  s.cookieAllowlist = cookiesAllowedHere(host) ? l.filter(d => !(host === d || host.endsWith('.' + d))) : l.concat(siteOf(host));
  await sail.set('settings', s);
  toast(cookiesAllowedHere(host) ? `Сторонние cookie разрешены на ${siteOf(host)}` : `Сторонние cookie запрещены на ${siteOf(host)}`);
  if (state.current.webview) state.current.webview.reload();
}

function renderError(tab) {
  let el = $('#errpage');
  if (!tab.error || tab.start) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'errpage'; el.className = 'error-page'; $('#content').appendChild(el); }
  const vpnHint = state.vpn.status === 'connected' ? 'Сейчас включён VPN — попробуйте другой сервер или выключите его.' : 'Если сайт заблокирован у провайдера, включите VPN.';
  el.innerHTML = `<div><h1>НЕ ОТКРЫЛОСЬ</h1><p>${esc(hostOf(tab.error.url) || tab.error.url)}<br>${esc(tab.error.desc)} (${tab.error.code})</p><p>${esc(vpnHint)}</p>
    <button class="btn red" id="err-retry">Повторить</button> <button class="btn" id="err-vpn">VPN</button></div>`;
  el.querySelector('#err-retry').onclick = () => { tab.error = null; tab.webview.reload(); updateChrome(tab); };
  el.querySelector('#err-vpn').onclick = () => openPanel('vpn');
}

// ---------------- блокировщик ----------------
function renderShield() {
  const tab = state.current;
  const s = state.settings;
  const sh = $('#shield');
  const host = hostOf(tab && tab.url);
  if (!tab || tab.start || !host) { sh.style.display = 'none'; return; }
  sh.style.display = '';
  const off = !s.blockAds || s.adAllowlist.includes(host);
  sh.className = 'pill ' + (off ? 'off' : 'on');
  sh.innerHTML = icon('shield') + (off ? 'выкл' : String(tab.blocked || 0));
  sh.title = off ? `Блокировка рекламы выключена для ${host}` : `Заблокировано на странице: ${tab.blocked || 0}. Нажмите, чтобы выключить для ${host}`;
}

async function toggleAdsForSite() {
  const host = hostOf(state.current.url);
  if (!host) return;
  const s = state.settings;
  s.adAllowlist = s.adAllowlist.includes(host) ? s.adAllowlist.filter(h => h !== host) : s.adAllowlist.concat(host);
  await sail.set('settings', s);
  toast(s.adAllowlist.includes(host) ? `Блокировка выключена для ${host}` : `Блокировка включена для ${host}`);
  if (state.current.webview) state.current.webview.reload();
  renderShield();
}

// ---------------- стартовая страница ----------------
function renderStart() {
  const tab = state.current;
  const start = $('#start');
  if (!tab || !tab.start || isLocked(tab)) { start.hidden = true; LiveWall.hide(); CatPlay.setVisible(false, false); return; }
  start.hidden = false;
  CatPlay.setVisible(true, catButtonShown());
  start.classList.toggle('private', tab.private);
  applyWallpaper();
  const s = state.settings;
  const favs = state.bookmarks.filter(b => b.favorite);
  const freq = {};
  state.history.forEach(h => { const k = hostOf(h.url); if (k) { freq[k] = freq[k] || { n: 0, url: h.url, title: h.title }; freq[k].n++; } });
  const often = Object.entries(freq).sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  const tile = (url, title, del) => `<div class="tile" data-url="${esc(url)}" title="${esc(url)}">
      <div class="fi" data-letter="${esc((hostOf(url)[0] || '?').toUpperCase())}"><img src="${esc(faviconOf(url))}" alt=""></div>
      <div class="tt">${esc(title || hostOf(url))}</div>${del ? `<span class="del icon-btn small" data-del="${esc(url)}" title="Убрать из Избранного">${icon('close')}</span>` : ''}</div>`;
  start.innerHTML = `<div class="start-inner">
    <div class="logo">P<span class="lo">ULS</span>NET</div>
    <div class="sub">${tab.private ? 'частная вкладка' : 'браузер мастерской'}</div>
    ${tab.private ? '<div class="private-note">История, cookie и данные этой вкладки не сохраняются и стираются при закрытии.</div>' : ''}
    <div class="start-search">${icon('search')}<input id="start-q" placeholder="Поиск в ${esc((SEARCH[s.searchEngine] || SEARCH.google).name)} или адрес сайта" spellcheck="false"></div>
    ${tab.private || s.showCrm === false ? '' : `<div class="crm-card" id="start-crm">${icon('handyman')}<div><div class="n">${esc(s.crmName || 'CRM')}</div>
      <div class="h">${s.crmUrl ? 'Админка · ' + esc(hostOf(s.crmUrl) || s.crmUrl) : 'Нажмите, чтобы указать адрес админки'}</div></div>
      <span class="edit" id="start-crm-edit">Изменить</span></div>`}
    ${!tab.private && s.showWidgets !== false ? `<div class="section-title wg-head"><span>Виджеты</span><span class="wg-edit-btn" id="wg-edit">${widgetEdit ? 'Готово' : 'Изменить'}</span></div>
      <div class="widgets${widgetEdit ? ' editing' : ''}" id="widgets"></div>` : ''}
    ${favs.length ? `<div class="section-title">Избранное</div><div class="grid">${favs.map(b => tile(b.url, b.title, true)).join('')}</div>` : ''}
    ${often.length && !tab.private ? `<div class="section-title">Часто посещаемые</div><div class="grid">${often.map(([, v]) => tile(v.url, v.title)).join('')}</div>` : ''}
  </div>`;
  if ($('#widgets')) { renderWidgets(); $('#wg-edit').onclick = () => { widgetEdit = !widgetEdit; renderStart(); }; }
  start.querySelectorAll('.fi img').forEach(img => img.addEventListener('error', () => { const fi = img.parentElement; img.remove(); fi.textContent = fi.dataset.letter; }));
  const q = $('#start-q');
  q.addEventListener('keydown', e => { if (e.key === 'Enter' && q.value.trim()) navigate(tab, q.value); });
  const crm = $('#start-crm');
  if (crm) {
    crm.onclick = e => { if (e.target.closest('#start-crm-edit')) editCrm(); else openCrm(); };
  }
  start.querySelectorAll('.tile').forEach(t => t.addEventListener('click', e => {
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); setBookmarks(state.bookmarks.map(b => b.url === del.dataset.del ? Object.assign({}, b, { favorite: false }) : b)); renderStart(); return; }
    if (e.ctrlKey || e.button === 1) newTab(t.dataset.url, { background: true }); else navigate(tab, t.dataset.url);
  }));
}

/** Значок сайта: запомненный со вкладки или /favicon.ico самого сайта. */
function faviconOf(url) {
  const h = hostOf(url);
  const known = state.favicons[h];
  if (known) return known;
  try { return new URL('/favicon.ico', url).toString(); } catch { return ''; }
}

// ---------------- фон и виджеты стартовой страницы ----------------
let wallUrl = null, widgetEdit = false;
async function loadWallpaper() { wallUrl = await sail.wallpaper.get(); applyWallpaper(); }
/** Скрытая фишка: кнопка «Снегопад и котик» появляется сама с 1 декабря и пропадает 1 марта. */
function isWinter(d = new Date()) { const m = d.getMonth(); return m === 11 || m <= 1; }
function catButtonShown() { return isWinter(); }

const LIVE_WALLS = { snow: 'Снегопад', stars: 'Звёздное небо', aurora: 'Северное сияние', flow: 'Переливы', file: 'Своё видео или GIF' };
let liveLoading = null;
function applyWallpaper() {
  const start = $('#start');
  const s = state.settings;
  const shown = !start.hidden && state.current && !state.current.private;
  const live = shown && LIVE_WALLS[s.liveWall] ? s.liveWall : '';
  if (live === 'file' && LiveWall.fileKey !== s.liveWallAt) {
    // видео читается с диска один раз, потом живёт в памяти как blob
    if (!liveLoading) liveLoading = sail.livewall.get().then(f => {
      liveLoading = null;
      if (f) { LiveWall.show('file', { mime: f.mime, data: f.data, key: s.liveWallAt }); applyWallpaper(); }
    });
  } else if (live) LiveWall.show(live);
  else LiveWall.hide();
  const pic = !live && !!(wallUrl && s.wallpaper && shown);
  const on = pic || !!live;
  start.classList.toggle('has-wall', on);
  start.classList.toggle('has-live', !!live);
  start.classList.toggle('dim', on && s.wallpaperDim !== false);
  start.style.setProperty('--wall', pic ? `url("${wallUrl}")` : 'none');
}

const WTYPES = {
  clock: ['Часы', 'Время и дата'], weather: ['Погода', 'Температура и прогноз'], traffic: ['Пробки', 'Карта пробок города'],
  currency: ['Курсы валют', 'USD, EUR, CNY по ЦБ РФ'], vpn: ['VPN', 'Статус, включить одним нажатием'], note: ['Заметка', 'Короткий текст под рукой'],
};
const MOSCOW = { city: 'Москва', lat: 55.7558, lon: 37.6173 };
const wdata = {}; // ключ → {loading} | данные | {error, at}
function wkey(w) { return w.type === 'currency' ? 'rates' : `${w.type}:${(+w.lat).toFixed(2)},${(+w.lon).toFixed(2)}`; }
function wload(w) {
  const k = wkey(w), d = wdata[k];
  if (d && (d.loading || !d.error || Date.now() - d.at < 60000)) return d;
  wdata[k] = { loading: true };
  const p = w.type === 'weather' ? sail.widgets.weather(w.lat, w.lon) : w.type === 'traffic' ? sail.widgets.traffic(w.lat, w.lon) : sail.widgets.rates();
  p.then(v => { wdata[k] = v.error ? { error: v.error, at: Date.now() } : Object.assign(v, { at: Date.now() }); renderWidgets(); })
    .catch(() => { wdata[k] = { error: 'нет сети', at: Date.now() }; renderWidgets(); });
  return wdata[k];
}
const WEMOJI = c => c === 0 ? '☀️' : c <= 2 ? '🌤️' : c === 3 ? '☁️' : c <= 48 ? '🌫️' : c <= 67 || (c >= 80 && c <= 82) ? '🌧️' : c <= 77 || c === 85 || c === 86 ? '❄️' : '⛈️';
const WDESC = { 0: 'Ясно', 1: 'Преимущественно ясно', 2: 'Переменная облачность', 3: 'Пасмурно', 45: 'Туман', 48: 'Туман', 51: 'Морось', 53: 'Морось', 55: 'Морось',
  56: 'Ледяная морось', 57: 'Ледяная морось', 61: 'Небольшой дождь', 63: 'Дождь', 65: 'Сильный дождь', 66: 'Ледяной дождь', 67: 'Ледяной дождь',
  71: 'Небольшой снег', 73: 'Снег', 75: 'Сильный снег', 77: 'Снежная крупа', 80: 'Ливень', 81: 'Ливень', 82: 'Ливень', 85: 'Снегопад', 86: 'Снегопад',
  95: 'Гроза', 96: 'Гроза с градом', 99: 'Гроза с градом' };
const deg = t => `${Math.round(t) < 0 ? '−' : ''}${Math.abs(Math.round(t))}°`;
const pad2 = x => String(x).padStart(2, '0');

function widgetBody(w) {
  const status = d => d.loading ? '<div class="wg-muted">Загрузка…</div>' : `<div class="wg-muted">Не загрузилось: ${esc(d.error)}</div>`;
  switch (w.type) {
    case 'clock': {
      const now = new Date();
      return `<div class="wg-time">${pad2(now.getHours())}:${pad2(now.getMinutes())}</div>
        <div class="wg-muted">${esc(now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }))}</div>`;
    }
    case 'weather': {
      const d = wload(w);
      const head = `<div class="wg-label">${esc(w.city || 'Город')}</div>`;
      if (d.loading || d.error) return head + status(d);
      const days = w.wide ? `<div class="wg-days">${d.days.slice(1, 4).map(x => `<div><span>${esc(new Date(x.date + 'T12:00').toLocaleDateString('ru-RU', { weekday: 'short' }))}</span>
        <b>${WEMOJI(x.code)}</b><span>${deg(x.max)} / ${deg(x.min)}</span></div>`).join('')}</div>` : '';
      return `${head}<div class="wg-row"><div class="wg-temp">${deg(d.temp)}</div><div class="wg-emoji">${WEMOJI(d.code)}</div></div>
        <div class="wg-muted">${esc(WDESC[d.code] || '')}${w.wide ? ` · ощущается ${deg(d.feels)} · ветер ${Math.round(d.wind)} м/с` : ''}</div>${days}`;
    }
    case 'traffic': {
      const d = wload(w);
      if (d.loading || d.error) return `<div class="wg-label">Пробки · ${esc(w.city || '')}</div>${status(d)}`;
      return `<img class="wg-map" src="${esc(d.image)}" alt=""><div class="wg-label wg-over">Пробки · ${esc(w.city || '')}</div>`;
    }
    case 'currency': {
      const d = wload(w);
      const head = `<div class="wg-label">Курсы ЦБ${d.date ? ' · ' + esc(d.date.split('-').reverse().join('.')) : ''}</div>`;
      if (d.loading || d.error) return head + status(d);
      return head + `<div class="wg-rates">${d.list.map(x => {
        const ch = x.value - x.prev;
        return `<div><span class="c">${x.code}</span><span class="v">${x.value.toFixed(2).replace('.', ',')} ₽</span>
          <span class="${ch > 0 ? 'up' : ch < 0 ? 'down' : ''}">${ch > 0 ? '▲' : ch < 0 ? '▼' : ''}${Math.abs(ch).toFixed(2).replace('.', ',')}</span></div>`;
      }).join('')}</div>`;
    }
    case 'vpn': {
      const v = state.vpn || {};
      const on = v.status === 'connected', busy = v.status === 'connecting';
      return `<div class="wg-label">VPN</div><div class="wg-row"><span class="wg-led ${v.status || ''}"></span>
        <div class="wg-big">${on ? 'Включён' : busy ? 'Подключение…' : v.status === 'error' ? 'Ошибка' : 'Выключен'}</div></div>
        <div class="wg-muted">${esc(on ? (v.profile || '') : v.status === 'error' ? (v.message || '') : 'Нажмите, чтобы ' + (busy ? 'отменить' : 'включить'))}</div>`;
    }
    case 'note':
      return `<div class="wg-label">Заметка</div><div class="wg-note">${w.text ? esc(w.text) : '<span class="wg-muted">Нажмите, чтобы написать</span>'}</div>`;
  }
  return '';
}

function renderWidgets() {
  const box = $('#widgets');
  if (!box) return;
  const list = state.settings.widgets || [];
  box.innerHTML = list.map((w, i) => `<div class="wg wg-${w.type}${w.wide ? ' wide' : ''}" data-i="${i}">${widgetBody(w)}
    ${widgetEdit ? `<div class="wg-tools">
      <span data-act="left" title="Левее">‹</span><span data-act="right" title="Правее">›</span>
      <span data-act="wide">${w.wide ? 'Уже' : 'Шире'}</span>
      ${w.type === 'weather' || w.type === 'traffic' ? '<span data-act="city" title="Город">Город</span>' : ''}
      <span data-act="del" class="del" title="Убрать">✕</span></div>` : ''}</div>`).join('') +
    (widgetEdit ? `<div class="wg wg-add" id="wg-add">${icon('plus')}<span>Добавить виджет</span></div>` : '') +
    (!list.length && !widgetEdit ? '<div class="wg-muted" style="grid-column:1/-1">Виджетов нет — «Изменить», чтобы добавить</div>' : '');
  box.querySelectorAll('.wg-map').forEach(img => img.addEventListener('error', () => img.remove()));
  box.querySelectorAll('.wg[data-i]').forEach(el => el.addEventListener('click', e => {
    const i = Number(el.dataset.i), w = list[i];
    const act = e.target.closest('[data-act]');
    if (act) { e.stopPropagation(); widgetAction(i, act.dataset.act); return; }
    if (widgetEdit) { if (w.type === 'note') editNote(i); else if (w.type === 'weather' || w.type === 'traffic') pickCity(i); return; }
    if (w.type === 'vpn') { const st = (state.vpn || {}).status; st === 'connected' || st === 'connecting' ? sail.vpn.disconnect() : sail.vpn.connect(); }
    else if (w.type === 'note') editNote(i);
    else if (w.type === 'traffic') { const d = wdata[wkey(w)]; if (d && d.page) newTab(d.page); else { delete wdata[wkey(w)]; renderWidgets(); } }
    else if (w.type === 'weather') newTab(`https://yandex.ru/pogoda/?lat=${(+w.lat).toFixed(4)}&lon=${(+w.lon).toFixed(4)}`);
    else if (w.type === 'currency') newTab('https://www.cbr.ru/currency_base/daily/');
  }));
  const add = $('#wg-add');
  if (add) add.onclick = addWidget;
}

async function saveWidgets(list) {
  state.settings.widgets = list;
  await sail.set('settings', state.settings);
  state.settings = await sail.get('settings');
  renderStart();
}
function widgetAction(i, act) {
  const list = state.settings.widgets.slice();
  const w = Object.assign({}, list[i]);
  if (act === 'del') list.splice(i, 1);
  else if (act === 'wide') { w.wide = !w.wide; list[i] = w; }
  else if (act === 'left' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
  else if (act === 'right' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
  else if (act === 'city') return pickCity(i);
  saveWidgets(list);
}
function addWidget() {
  modal(`<h3>Добавить виджет</h3><div class="wg-pick">${Object.entries(WTYPES).map(([k, [t, sub]]) => `<div class="row click" data-t="${k}"><div class="grow"><div class="title">${t}</div><div class="hint">${sub}</div></div></div>`).join('')}</div>
    <div class="modal-actions"><button class="btn" id="m-no">Отмена</button></div>`, card => {
    card.querySelector('#m-no').onclick = closeModal;
    card.querySelectorAll('[data-t]').forEach(el => el.onclick = () => {
      const type = el.dataset.t;
      const w = { id: Date.now().toString(36), type, wide: type === 'weather' || type === 'currency' || type === 'traffic' };
      if (type === 'weather' || type === 'traffic') Object.assign(w, MOSCOW);
      closeModal();
      saveWidgets([...(state.settings.widgets || []), w]).then(() => { if (w.city) pickCity(state.settings.widgets.length - 1); });
    });
  });
}
function pickCity(i) {
  modal(`<h3>Город</h3><input id="city-q" placeholder="Название города" autocomplete="off"><div class="wg-pick" id="city-list"></div>
    <div class="modal-actions"><button class="btn" id="m-no">Готово</button></div>`, card => {
    card.querySelector('#m-no').onclick = closeModal;
    const q = card.querySelector('#city-q'), out = card.querySelector('#city-list');
    let timer = null, seq = 0;
    q.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const my = ++seq;
        out.innerHTML = '<div class="hint" style="padding:8px">Поиск…</div>';
        const r = await sail.widgets.cities(q.value);
        if (my !== seq) return;
        if (r.error) { out.innerHTML = `<div class="hint" style="padding:8px">Не удалось найти: ${esc(r.error)}</div>`; return; }
        out.innerHTML = r.map((c, k) => `<div class="row click" data-k="${k}"><div class="grow"><div class="title">${esc(c.name)}</div><div class="hint">${esc(c.region)}</div></div></div>`).join('')
          || '<div class="hint" style="padding:8px">Ничего не нашлось</div>';
        out.querySelectorAll('[data-k]').forEach(el => el.onclick = () => {
          const c = r[Number(el.dataset.k)];
          const list = state.settings.widgets.slice();
          list[i] = Object.assign({}, list[i], { city: c.name, lat: c.lat, lon: c.lon });
          closeModal(); saveWidgets(list);
        });
      }, 350);
    });
    setTimeout(() => q.focus(), 30);
  });
}
function editNote(i) {
  const w = state.settings.widgets[i];
  modal(`<h3>Заметка</h3><textarea id="note-t" rows="5" maxlength="500" style="width:100%">${esc(w.text || '')}</textarea>
    <div class="modal-actions"><button class="btn" id="m-no">Отмена</button><button class="btn red" id="m-yes">Сохранить</button></div>`, card => {
    card.querySelector('#m-no').onclick = closeModal;
    card.querySelector('#m-yes').onclick = () => {
      const list = state.settings.widgets.slice();
      list[i] = Object.assign({}, w, { text: card.querySelector('#note-t').value });
      closeModal(); saveWidgets(list);
    };
    setTimeout(() => card.querySelector('#note-t').focus(), 30);
  });
}
// часы на стартовой
setInterval(() => {
  if ($('#start').hidden) return;
  document.querySelectorAll('.wg-clock').forEach(el => {
    const i = Number(el.dataset.i), w = (state.settings.widgets || [])[i];
    if (w) el.innerHTML = widgetBody(w) + (el.querySelector('.wg-tools') ? el.querySelector('.wg-tools').outerHTML : '');
  });
}, 10000);

// ---------------- CRM ----------------
function openCrm() {
  const s = state.settings;
  if (!s.crmUrl) { editCrm(true); return; }
  const host = hostOf(s.crmUrl);
  const existing = state.tabs.find(t => !t.private && hostOf(t.url) === host);
  if (existing) { select(existing); return; }
  const cur = state.current;
  if (cur && cur.start && !cur.private) navigate(cur, s.crmUrl); else newTab(s.crmUrl);
}

function editCrm(openAfter) {
  const s = state.settings;
  modal(`<h3>Кнопка CRM</h3><p>Адрес админки вашей CRM — кнопка будет открывать его сразу.</p>
    <label>Название</label><input id="crm-name" value="${esc(s.crmName || 'CRM')}">
    <label>Адрес админки</label><input id="crm-url" placeholder="https://crm.example.ru/admin" value="${esc(s.crmUrl)}">
    <div class="modal-actions">${s.crmUrl ? '<button class="btn ghost" id="crm-reset">Сбросить</button>' : ''}<button class="btn" id="crm-cancel">Отмена</button><button class="btn red" id="crm-save">Сохранить и открыть</button></div>`,
  card => {
    const url = card.querySelector('#crm-url');
    url.focus();
    const save = async () => {
      let u = url.value.trim();
      if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
      s.crmUrl = u; s.crmName = card.querySelector('#crm-name').value.trim() || 'CRM';
      await sail.set('settings', s);
      closeModal(); refreshAll();
      if (u && openAfter !== false) openCrm();
    };
    card.querySelector('#crm-save').onclick = save;
    url.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    card.querySelector('#crm-cancel').onclick = closeModal;
    const r = card.querySelector('#crm-reset');
    if (r) r.onclick = async () => { s.crmUrl = ''; s.crmName = 'CRM'; await sail.set('settings', s); closeModal(); refreshAll(); };
  });
}

function renderCrmButton() {
  const s = state.settings;
  $('#crm').hidden = s.showCrm === false;
  $('#crm').innerHTML = icon('handyman') + esc(s.crmName || 'CRM');
  $('#crm').title = s.crmUrl ? `Админка: ${s.crmUrl}\nПравый клик — изменить` : 'Указать адрес админки CRM';
}

// ---------------- закладки и история ----------------
function setBookmarks(list) { state.bookmarks = list; sail.set('bookmarks', list); }

function toggleBookmark() {
  const tab = state.current;
  if (!tab || tab.start) return;
  const has = state.bookmarks.find(b => b.url === tab.url);
  if (has) { setBookmarks(state.bookmarks.filter(b => b !== has)); toast('Удалено из закладок'); }
  else { setBookmarks(state.bookmarks.concat({ id: Date.now().toString(36), title: tab.title, url: tab.url, favorite: true })); toast('Добавлено в Избранное — оно на стартовой странице'); }
  updateChrome(tab);
}

let histTimer = null;
function addHistory(title, url) {
  const h = state.history.filter(x => x.url !== url);
  h.unshift({ title: title || url, url, time: Date.now() });
  state.history = h.slice(0, 3000);
  clearTimeout(histTimer);
  histTimer = setTimeout(() => sail.set('history', state.history), 1500);
}

// ---------------- адресная строка и подсказки ----------------
let sgIndex = -1;
function suggestions(q) {
  const ql = q.toLowerCase();
  const seen = new Set();
  const out = [];
  const push = (title, url) => { if (!seen.has(url) && out.length < 8) { seen.add(url); out.push({ title, url }); } };
  if (['crm', 'срм', 'админка'].includes(ql) && state.settings.crmUrl) push(`${state.settings.crmName} — админка`, state.settings.crmUrl);
  state.bookmarks.forEach(b => { if ((b.title + b.url).toLowerCase().includes(ql)) push(b.title, b.url); });
  state.history.forEach(h => { if ((h.title + h.url).toLowerCase().includes(ql)) push(h.title, h.url); });
  return out;
}

function renderSuggest() {
  const q = $('#address').value.trim();
  const box = $('#suggest');
  if (!q) { box.hidden = true; return; }
  const list = suggestions(q);
  if (!list.length) { box.hidden = true; return; }
  sgIndex = -1;
  box.innerHTML = list.map((s, i) => `<div class="sg" data-i="${i}" data-url="${esc(s.url)}"><span class="t">${esc(s.title)}</span><span class="u">${esc(s.url)}</span></div>`).join('');
  box.hidden = false;
  box.querySelectorAll('.sg').forEach(el => el.addEventListener('mousedown', e => { e.preventDefault(); go(el.dataset.url); }));
}

function go(text) {
  $('#suggest').hidden = true;
  const t = text.trim();
  if (!t) return;
  if (['crm', 'срм', 'админка'].includes(t.toLowerCase())) { openCrm(); return; }
  navigate(state.current, t);
  $('#address').blur();
}

$('#address').addEventListener('input', renderSuggest);
$('#address').addEventListener('focus', () => setTimeout(() => $('#address').select(), 0));
$('#address').addEventListener('blur', () => setTimeout(() => { $('#suggest').hidden = true; if (state.current) $('#address').value = state.current.start ? '' : state.current.url; }, 120));
$('#address').addEventListener('keydown', e => {
  const items = [...document.querySelectorAll('#suggest .sg')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!items.length) return;
    e.preventDefault();
    sgIndex = (sgIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((el, i) => el.classList.toggle('sel', i === sgIndex));
    $('#address').value = items[sgIndex].dataset.url;
  } else if (e.key === 'Enter') {
    go($('#address').value);
  } else if (e.key === 'Escape') {
    $('#suggest').hidden = true;
    $('#address').value = state.current.start ? '' : state.current.url;
    $('#address').blur();
  }
});

// ---------------- кнопки панели ----------------
function setIcons() {
  $('#back').innerHTML = icon('back');
  $('#forward').innerHTML = icon('forward');
  $('#reload').innerHTML = icon('reload');
  $('#newtab').innerHTML = icon('plus');
  $('#term-btn').innerHTML = icon('terminal');
  $('#menu-btn').innerHTML = icon('menu');
  $('#panel-close').innerHTML = icon('close');
  $('#find-prev').innerHTML = icon('up');
  $('#find-next').innerHTML = icon('down');
  $('#find-close').innerHTML = icon('close');
}
$('#back').onclick = () => { const w = state.current.webview; if (w && w.canGoBack()) w.goBack(); };
$('#forward').onclick = () => { const w = state.current.webview; if (w && w.canGoForward()) w.goForward(); };
$('#reload').onclick = () => { const t = state.current; if (!t.webview) return; if (t.loading) t.webview.stop(); else { t.error = null; t.webview.reload(); } };
$('#newtab').onclick = () => newTab();
$('#star').onclick = toggleBookmark;
$('#shield').onclick = toggleAdsForSite;
$('#crm').onclick = openCrm;
$('#crm').oncontextmenu = e => { e.preventDefault(); editCrm(false); };
$('#vpnpill').onclick = () => openPanel('vpn');
$('#term-btn').onclick = () => toggleTerminal();
$('#menu-btn').onclick = e => showMenu(e.currentTarget);
$('#panel-close').onclick = closePanel;
$('#tabs').addEventListener('dblclick', e => { if (!e.target.closest('.tab')) newTab(); });

function showMenu(anchor) {
  closeMenu();
  const tab = state.current;
  const page = tab && !tab.start;
  const items = [
    ['plus', 'Новая вкладка', 'Ctrl+T', () => newTab()],
    ['private', 'Частная вкладка', 'Ctrl+Shift+N', () => newTab(null, { priv: true })],
    'sep',
    ['bookmarks', 'Закладки', 'Ctrl+B', () => openPanel('bookmarks')],
    ['history', 'История', 'Ctrl+H', () => openPanel('history')],
    ['download', 'Загрузки', 'Ctrl+J', () => openPanel('downloads')],
    'sep',
    ['find', 'Найти на странице', 'Ctrl+F', () => openFind(), !page],
    ['diag', 'Диагностика страницы', '', () => { toggleTerminal(true); runTerm('diag'); }, !page],
    ['code', 'Инструменты разработчика', 'F12', () => tab.webview && tab.webview.openDevTools(), !page],
    ...(page && !tab.private && state.settings.blockThirdPartyCookies && hostOf(tab.url) ? [['cookie',
      cookiesAllowedHere(hostOf(tab.url)) ? 'Запретить сторонние cookie здесь' : 'Разрешить сторонние cookie здесь',
      '', toggleCookiesForSite]] : []),
    'sep',
    ['handyman', `${state.settings.crmName || 'CRM'}: изменить адрес`, '', () => editCrm(false)],
    ['vpn', 'VPN и прокси', '', () => openPanel('vpn')],
    ['terminal', 'Терминал', 'Ctrl+`', () => toggleTerminal(true)],
    ['claude', 'Claude', '', () => newTab('https://claude.ai')],
    ['settings', 'Настройки', '', () => openPanel('settings')],
    ...(state.lock && state.lock.enabled ? [['lock', 'Запереть PulsNET', 'Ctrl+Shift+L', () => sail.lock.lock()]] : []),
  ];
  popMenu(items, { anchor });
}

/** Всплывающее меню: под кнопкой [anchor] или в точке x, y (правая кнопка мыши). */
function popMenu(items, { anchor = null, x = 0, y = 0 } = {}) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  m.id = 'menu';
  m.innerHTML = items.map((it, i) => it === 'sep' ? '<div class="sep"></div>'
    : `<div class="mi" data-i="${i}" style="${it[4] ? 'opacity:.35;pointer-events:none' : ''}">${icon(it[0])}<span>${esc(it[1])}</span><span class="k">${kb(it[2])}</span></div>`).join('');
  document.body.appendChild(m);
  if (anchor) {
    const r = anchor.getBoundingClientRect();
    m.style.top = (r.bottom + 6) + 'px';
    m.style.left = Math.max(8, r.right - m.offsetWidth) + 'px';
  } else {
    m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
    m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px';
  }
  m.querySelectorAll('.mi').forEach(el => el.addEventListener('click', () => { closeMenu(); items[el.dataset.i][3](); }));
  setTimeout(() => document.addEventListener('mousedown', outside), 0);
  function outside(e) { if (!m.contains(e.target)) { closeMenu(); document.removeEventListener('mousedown', outside); } }
}
function closeMenu() { const m = $('#menu'); if (m) m.remove(); }

// ---------------- поиск на странице ----------------
function openFind() {
  const t = state.current;
  if (!t || !t.webview) return;
  $('#findbar').hidden = false;
  $('#find-input').focus();
  $('#find-input').select();
}
function closeFind() {
  $('#findbar').hidden = true;
  state.tabs.forEach(t => { if (t.webview && t.wcId) t.webview.stopFindInPage('clearSelection'); });
}
function find(forward = true, findNext = true) {
  const q = $('#find-input').value;
  const w = state.current.webview;
  if (!w) return;
  if (!q) { w.stopFindInPage('clearSelection'); $('#find-count').textContent = ''; return; }
  w.findInPage(q, { forward, findNext });
}
$('#find-input').addEventListener('input', () => find(true, false));
$('#find-input').addEventListener('keydown', e => { if (e.key === 'Enter') find(!e.shiftKey); if (e.key === 'Escape') closeFind(); });
$('#find-next').onclick = () => find(true);
$('#find-prev').onclick = () => find(false);
$('#find-close').onclick = closeFind;

// ---------------- панели ----------------
function openPanel(name, section = null) {
  if (name === 'settings') state.setSec = section;
  state.panel = name;
  $('#panel').hidden = false;
  renderPanel();
}
function closePanel() { state.panel = null; $('#panel').hidden = true; }

function renderPanel() {
  if (!state.panel) return;
  const titles = { vpn: 'VPN и прокси', settings: 'Настройки', bookmarks: 'Закладки', history: 'История', downloads: 'Загрузки' };
  $('#panel-title').textContent = titles[state.panel];
  const body = $('#panel-body');
  ({ vpn: renderVpnPanel, settings: renderSettings, bookmarks: renderBookmarks, history: renderHistory, downloads: renderDownloads })[state.panel](body);
}

function sw(on) { return `<span class="switch${on ? ' on' : ''}"></span>`; }

async function renderVpnPanel(body) {
  const [profiles, subs] = await Promise.all([sail.get('profiles'), sail.get('subscriptions')]);
  const s = state.settings;
  const v = state.vpn;
  const statusText = { off: 'Выключен', connecting: 'Подключение…', connected: 'Подключён', error: 'Ошибка' }[v.status];
  const active = profiles.find(p => p.id === s.activeProfileId);
  const fmt = n => n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' ГБ' : (n / 1048576).toFixed(0) + ' МБ';
  const subInfo = u => {
    const m = {}; (u || '').split(';').forEach(kv => { const [k, val] = kv.split('='); if (k && val) m[k.trim()] = Number(val); });
    if (!m.total && !m.expire) return '';
    const used = (m.upload || 0) + (m.download || 0);
    const exp = m.expire ? ` · до ${new Date(m.expire * 1000).toLocaleDateString('ru-RU')}` : '';
    return `${fmt(used)}${m.total ? ' из ' + fmt(m.total) : ''}${exp}` + (m.total ? `<div class="bar"><div style="width:${Math.min(100, used / m.total * 100)}%"></div></div>` : '');
  };
  body.innerHTML = `
    <div class="group"><div class="row click" id="vpn-toggle"><div class="grow"><div class="title">VPN в браузере</div>
      <div class="hint">${esc(statusText)}${v.profile ? ' · ' + esc(v.profile) : active ? ' · ' + esc(active.name) : ''}</div></div>${sw(v.status === 'connected' || v.status === 'connecting')}</div>
      ${v.status === 'error' ? `<div class="row"><div class="err">${esc(v.message)}</div></div>` : ''}</div>
    <div class="group"><div class="row" style="flex-direction:column;align-items:stretch">
      <textarea id="vpn-key" placeholder="Вставьте ключ (vless://, vmess://, trojan://, ss://, socks5://, WireGuard) или ссылку подписки"></textarea>
      <div style="display:flex;gap:8px;margin-top:8px"><button class="btn" id="vpn-paste">Вставить из буфера</button><button class="btn red" id="vpn-add">Добавить</button></div>
      <div id="vpn-msg"></div></div></div>
    ${subs.length ? `<div class="section-title">Подписки</div><div class="group">${subs.map(x => `<div class="row"><div class="grow"><div class="title">${esc(x.name || hostOf(x.url))}</div>
      <div class="hint wrap">${subInfo(x.userInfo) || esc(hostOf(x.url))}</div></div>
      <button class="btn" data-refresh="${x.id}">Обновить</button><button class="icon-btn small" data-delsub="${x.id}" title="Удалить подписку">${icon('close')}</button></div>`).join('')}</div>` : ''}
    <div class="section-title">Серверы (${profiles.length})${profiles.length ? ' · <a href="#" id="ping-all" style="color:inherit">проверить все</a>' : ''}</div>
    <div class="group">${profiles.length ? profiles.map(p => `<div class="row click${p.id === s.activeProfileId ? ' sel' : ''}" data-pick="${p.id}">
      <div class="grow"><div class="title">${esc(p.name)}</div><div class="hint">${esc(p.type)} · ${esc(p.host)}:${p.port}</div></div>
      <span class="ping" id="ping-${p.id}"></span><button class="icon-btn small" data-del="${p.id}" title="Удалить">${icon('close')}</button></div>`).join('')
      : '<div class="empty">Добавьте ключ или ссылку подписки — те же, что в PulsNET на телефоне.</div>'}</div>
    <div class="hint" style="color:var(--muted);margin:10px 4px">VPN работает только для браузера PulsNET (и SSH из терминала), остальные программы ходят напрямую. Ядро — Xray.</div>`;
  $('#vpn-toggle').onclick = async () => {
    if (state.vpn.status === 'connected' || state.vpn.status === 'connecting') await sail.vpn.disconnect(); else sail.vpn.connect();
  };
  const msg = (t, ok) => { $('#vpn-msg').innerHTML = `<div class="${ok ? 'okmsg' : 'err'}">${esc(t)}</div>`; };
  const add = async () => {
    const text = $('#vpn-key').value.trim();
    if (!text) return;
    $('#vpn-add').disabled = true; msg('Загружаю…', true);
    try {
      const r = await sail.vpn.import(text);
      toast(r.name ? `Подписка «${r.name}»: ${r.added} серверов` : `Добавлено: ${r.added}`);
      state.settings = await sail.get('settings');
      renderPanel();
    } catch (e) { msg(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); $('#vpn-add').disabled = false; }
  };
  $('#vpn-add').onclick = add;
  $('#vpn-paste').onclick = async () => { $('#vpn-key').value = await sail.paste(); add(); };
  body.querySelectorAll('[data-pick]').forEach(el => el.addEventListener('click', async e => {
    if (e.target.closest('[data-del]')) return;
    await sail.vpn.select(el.dataset.pick);
    state.settings = await sail.get('settings');
    renderPanel();
  }));
  body.querySelectorAll('[data-del]').forEach(el => el.addEventListener('click', async e => { e.stopPropagation(); await sail.vpn.deleteProfile(el.dataset.del); renderPanel(); }));
  body.querySelectorAll('[data-delsub]').forEach(el => el.addEventListener('click', async () => { await sail.vpn.deleteSub(el.dataset.delsub); renderPanel(); }));
  body.querySelectorAll('[data-refresh]').forEach(el => el.addEventListener('click', async () => {
    el.textContent = '…';
    try { const r = await sail.vpn.refreshSub(el.dataset.refresh); toast(`Обновлено: ${r.added} серверов`); } catch (e) { toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    renderPanel();
  }));
  const pingAll = $('#ping-all');
  if (pingAll) pingAll.onclick = e => {
    e.preventDefault();
    profiles.forEach(async p => {
      const el = document.getElementById('ping-' + p.id); if (el) el.textContent = '…';
      const ms = await sail.vpn.ping(p.id);
      const el2 = document.getElementById('ping-' + p.id);
      if (el2) { el2.textContent = ms < 0 ? 'нет ответа' : ms + ' мс'; el2.className = 'ping ' + (ms < 0 ? 'bad' : ms < 300 ? 'good' : ''); }
    });
  };
}

const ANDROID_COLORS = ['system', '#6750a4', '#0b57d0', '#146c2e', '#b3261e', '#8b5000', '#006a6a', '#7d5260'];

const SET_SECTIONS = [
  ['general', 'Основные', 'settings', '#8e8e93'], ['look', 'Оформление', 'palette', '#af52de'], ['start', 'Стартовая страница', 'home', '#0a84ff'],
  ['ads', 'Блокировка рекламы', 'shield', '#ff453a'], ['privacy', 'Приватность', 'cookie', '#ff9f0a'], ['private', 'Частные вкладки и данные', 'private', '#5e5ce6'],
  ['lock', 'Вход в PulsNET', 'lock', '#30b0c7'], ['vpn', 'VPN и прокси', 'vpn', '#34c759'], ['about', 'О программе', 'info', '#636366'],
];
const SET_GROUPS = [['general', 'look', 'start'], ['ads', 'privacy', 'private', 'lock'], ['vpn'], ['about']];

async function renderSettings(body) {
  const s = state.settings;
  const info = state.info;
  const L = state.lock = await sail.lock.state();
  const sec = state.setSec && SET_SECTIONS.some(x => x[0] === state.setSec) ? state.setSec : null;
  const look = STYLE_NAMES[s.style || 'nothing'] + ' · ' + ({ dark: 'тёмная', light: 'светлая', system: 'как в ' + OS }[s.theme || 'dark']);
  const vpnNow = state.vpn && state.vpn.status === 'connected' ? 'включён' : 'выключен';
  const value = {
    general: (SEARCH[s.searchEngine] || SEARCH.google).name + (s.crmUrl ? ' · CRM ' + hostOf(s.crmUrl) : ''),
    look, start: (s.wallpaper ? 'свой фон' : 'без фона') + ' · ' + (s.showWidgets !== false ? 'виджеты' : 'без виджетов'),
    ads: s.blockAds ? 'включена' : 'выключена', privacy: s.blockThirdPartyCookies ? 'сторонние cookie запрещены' : 'сторонние cookie разрешены',
    private: s.privatePin ? 'PIN задан' : 'без PIN', lock: L.enabled ? 'пароль задан' : 'выключен', vpn: vpnNow, about: info.version || '',
  };
  const part = (k, html) => `<div class="set-sec" data-sec="${k}"${sec === k ? '' : ' hidden'}>${html}</div>`;
  body.innerHTML = `
    <div class="set-index"${sec ? ' hidden' : ''}>
      ${SET_GROUPS.map(g => `<div class="group">${g.map(k => { const it = SET_SECTIONS.find(x => x[0] === k);
        return `<div class="row click set-link" data-go="${k}"><span class="set-ic" style="background:${it[3]}">${icon(it[2])}</span>
          <div class="grow"><div class="title">${it[1]}</div><div class="hint">${esc(value[k] || '')}</div></div><span class="chev">›</span></div>`; }).join('')}</div>`).join('')}
    </div>
    ${sec ? `<div class="set-back" id="set-back">‹ Настройки</div>` : ''}
    ${part('general', `<div class="group">
      <div class="row"><div class="grow"><div class="title">Поисковая система</div></div>
        <select id="set-search">${Object.entries(SEARCH).map(([k, v]) => `<option value="${k}"${k === s.searchEngine ? ' selected' : ''}>${v.name}</option>`).join('')}</select></div>
      <div class="row click" id="set-crm"><div class="grow"><div class="title">CRM</div><div class="hint">${esc(s.crmUrl || 'адрес не указан')}</div></div></div>
      <div class="row click" id="set-crm-show"><div class="grow"><div class="title">Кнопка CRM</div><div class="hint wrap">На панели и на стартовой странице. Без кнопки админка открывается командой crm в адресной строке</div></div>${sw(s.showCrm !== false)}</div>
      <div class="row"><div class="grow"><div class="title">Исключения для VPN</div><div class="hint">Эти адреса открываются напрямую</div>
        <input type="text" id="set-bypass" value="${esc(s.bypass)}" style="margin-top:6px"></div></div>
      <div class="row click" id="set-dl"><div class="grow"><div class="title">Папка загрузок</div><div class="hint">${esc(info.downloads || '')}</div></div></div>
    </div>
    <div class="group">
      <div class="row click" id="set-hwaccel"><div class="grow"><div class="title">Аппаратное ускорение</div>
        <div class="hint wrap">Видео и анимации на видеокарте. Если звук отстаёт от видео или картинка дёргается — попробуйте выключить. Нужен перезапуск PulsNET</div></div>${sw(s.hardwareAcceleration !== false)}</div>
    </div>`)}
    ${part('look', `<div class="group">
      <div class="row"><div class="grow"><div class="title">Стиль</div><div class="hint wrap">${MAC ? 'Красный — в стиле Nothing OS, Синий — в стиле iOS, Фиолетовый — в стиле Android' : 'Nothing — чёрно-белый с красным, Safari — как браузер Apple, Android 17 — Material 3 Expressive'}</div></div>
        <select id="set-style">${['nothing', 'safari', 'android'].map(k => [k, STYLE_NAMES[k]]).map(([k, v]) => `<option value="${k}"${k === (s.style || 'nothing') ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
      ${(s.style === 'android') ? `<div class="row"><div class="grow"><div class="title">Цвет</div><div class="hint wrap">${info.systemAccent ? (MAC ? 'Как в macOS — акцентный цвет из «Оформления»' : 'Как в Windows — цвет акцента из «Персонализации»') : 'Основа для всей палитры'}</div>
        <div class="android-colors">${ANDROID_COLORS.map(c => `<span class="cdot${c === 'system' ? ' sys' : ''}${(s.androidColor || 'system') === c ? ' sel' : ''}" data-c="${c}" title="${c === 'system' ? 'Как в ' + OS : c}" style="${c === 'system' ? '' : 'background:' + c}"></span>`).join('')}</div></div></div>` : ''}
      ${(s.style === 'safari') ? `<div class="row"><div class="grow"><div class="title">Прозрачность стекла</div><div class="hint wrap">Меню, подсказки и окна: 0 — матовое, 100 — прозрачное</div></div>
        <input type="range" id="set-glass" min="0" max="100" step="1" value="${Number.isFinite(s.glass) ? s.glass : 65}" style="width:160px"><span id="set-glass-v" style="width:28px;text-align:right">${Number.isFinite(s.glass) ? s.glass : 65}</span></div>` : ''}
      <div class="row"><div class="grow"><div class="title">Тема</div><div class="hint wrap">Сайты тоже получают светлую или тёмную версию</div></div>
        <select id="set-theme">${[['dark', 'Тёмное'], ['light', 'Светлое'], ['system', 'Как в ' + OS]].map(([k, v]) => `<option value="${k}"${k === (s.theme || 'dark') ? ' selected' : ''}>${v}</option>`).join('')}</select></div>
    </div>`)}
    ${part('start', `<div class="group">
      <div class="row"><div class="grow"><div class="title">Фон</div><div class="hint wrap">${s.wallpaper ? 'Своя картинка' : 'Без картинки'}</div></div>
        ${s.wallpaper ? '<button class="btn ghost" id="set-wall-off">Убрать</button>' : ''}<button class="btn" id="set-wall">${s.wallpaper ? 'Сменить' : 'Выбрать картинку'}</button></div>
      <div class="row"><div class="grow"><div class="title">Живые обои</div><div class="hint wrap">Анимированный фон вместо картинки${s.liveWall === 'file' ? ' · свой файл' : ''}</div></div>
        ${s.liveWall === 'file' ? '<button class="btn ghost" id="set-live-file">Другой файл</button>' : ''}
        <select id="set-live"><option value="">Нет</option>${Object.entries(LIVE_WALLS).map(([k, v]) => `<option value="${k}"${k === s.liveWall ? ' selected' : ''}>${v}${k === 'file' && s.liveWall !== 'file' ? '…' : ''}</option>`).join('')}</select></div>
      ${s.wallpaper || s.liveWall ? `<div class="row click" id="set-wall-dim"><div class="grow"><div class="title">Затемнять фон</div><div class="hint wrap">Чтобы надписи и виджеты читались на светлой картинке</div></div>${sw(s.wallpaperDim !== false)}</div>` : ''}
      <div class="row click" id="set-widgets"><div class="grow"><div class="title">Виджеты</div><div class="hint wrap">Часы, погода, пробки, курсы валют, VPN и заметка. Порядок и размер — «Изменить» на стартовой</div></div>${sw(s.showWidgets !== false)}</div>
    </div>`)}
    ${part('ads', `<div class="group">
      <div class="row click" id="set-ads"><div class="grow"><div class="title">Блокировать рекламу и трекеры</div>
        <div class="hint">${info.blocklist ? info.blocklist.toLocaleString('ru-RU') + ' доменов и ' + (info.rules || 0).toLocaleString('ru-RU') + ' правил EasyList и AdGuard' : ''}</div></div>${sw(s.blockAds)}</div>
      ${s.adAllowlist.length ? `<div class="row click" id="set-allow"><div class="grow"><div class="title">Исключения (${s.adAllowlist.length})</div><div class="hint">${esc(s.adAllowlist.join(', '))}</div></div><span class="hint">очистить</span></div>` : ''}
    </div>`)}
    ${part('privacy', `<div class="group">
      <div class="row click" id="set-3pc"><div class="grow"><div class="title">Блокировать сторонние cookie</div>
        <div class="hint wrap">Счётчики и рекламные сети не узнают вас на разных сайтах. В частных вкладках — всегда</div></div>${sw(s.blockThirdPartyCookies)}</div>
      <div class="row click" id="set-3pc-list"><div class="grow"><div class="title">Сайты, где сторонние cookie разрешены (${(s.cookieAllowlist || []).length})</div>
        <div class="hint">${esc((s.cookieAllowlist || []).join(', ') || 'нет')}</div></div><span class="hint">изменить</span></div>
      <div class="row click" id="set-rtc"><div class="grow"><div class="title">Защита от утечки IP (WebRTC)</div>
        <div class="hint wrap">С VPN звонки и WebRTC идут только через VPN, без VPN сайты не видят адреса в домашней сети</div></div>${sw(s.blockWebRtc !== false)}</div>
      <div class="row"><div class="grow"><div class="title">Камера, микрофон, местоположение</div>
        <div class="hint wrap">Только после вашего «Разрешить». Уведомления, USB, MIDI и другие устройства сайтам запрещены</div></div></div>
    </div>`)}
    ${part('private', `<div class="group">
      <div class="row click" id="set-hidepriv"><div class="grow"><div class="title">Скрывать частные вкладки</div>
        <div class="hint wrap">Не видны на скриншотах, в записи и демонстрации экрана</div></div>${sw(s.hidePrivate !== false)}</div>
      <div class="row click" id="set-pin"><div class="grow"><div class="title">PIN для частных вкладок</div>
        <div class="hint wrap">${s.privatePin ? 'Включён · запираются при сворачивании окна, блокировке компьютера и запуске' : 'Выключен'}</div></div><span class="hint">${s.privatePin ? 'изменить' : 'задать'}</span></div>
      <div class="row click" id="set-clearexit"><div class="grow"><div class="title">Очищать при выходе</div>
        <div class="hint wrap">История, cookie (выход из сайтов), кэш и открытые вкладки удаляются при закрытии PulsNET</div></div>${sw(s.clearOnExit)}</div>
    </div>
    <div class="group">
      <div class="row click" id="set-clear"><div class="grow"><div class="title" style="color:#ff6b6b">Очистить историю, cookie и кэш</div></div></div>
    </div>`)}
    ${part('lock', `<div class="group">
      <div class="row click" id="set-applock"><div class="grow"><div class="title">Пароль на вход</div>
        <div class="hint wrap">${MAC ? 'Свой пароль, не пароль Mac. Спрашивается при запуске, после сворачивания, блокировки экрана и сна' : 'Свой пароль, не PIN Windows. Спрашивается при запуске, после сворачивания, Win+L и сна'}</div></div>${sw(L.enabled)}</div>
      ${L.enabled ? `<div class="row click" id="set-al-change"><div class="grow"><div class="title">Сменить пароль</div></div><span class="hint">изменить</span></div>
      <div class="row"><div class="grow"><div class="title">Удалять данные</div><div class="hint wrap">После неверных паролей подряд</div></div>
        <select id="set-al-wipe">${WIPE_CHOICES.map(([k, t]) => `<option value="${k}"${k === L.wipeAfter ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="row click" id="set-al-duress"><div class="grow"><div class="title">Пароль-ловушка</div>
        <div class="hint wrap">Введённый вместо пароля — молча удаляет все данные</div></div><span class="hint">${L.hasDuress ? 'задан · изменить' : 'задать'}</span></div>
      <div class="row"><div class="grow"><div class="title">Запирать</div></div>
        <select id="set-al-delay">${DELAY_CHOICES.map(([k, t]) => `<option value="${k}"${k === L.delay ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
      <div class="row click" id="set-al-now"><div class="grow"><div class="title">Запереть сейчас</div></div><span class="hint">${kb('Ctrl+Shift+L')}</span></div>` : ''}
    </div>
    ${L.enabled ? `<div class="hint wrap" style="color:var(--muted);margin:6px 4px 0;line-height:1.5">Удаляются вкладки, история, закладки, cookie (выход из всех сайтов), кэш, настройки, ключи VPN и SSH — как после переустановки.
      Файлы в папке загрузок остаются. ${MAC ? 'Вход по Touch ID не сделан: macOS всегда пускает и по паролю Mac, а пароль PulsNET должен быть отдельным.' : 'Вход по отпечатку на ПК не сделан: Windows Hello всегда пускает и по PIN Windows, а пароль PulsNET должен быть отдельным.'}</div>` : ''}
`)}
    ${part('about', `    <div class="group"><div class="row"><div class="grow"><div class="title">PulsNET для ${OS} ${esc(info.version || '')}</div>
      <div class="hint wrap">Chromium ${esc(info.chrome || '')} · Electron ${esc(info.electron || '')}</div></div>
      <button class="btn" id="set-update">Проверить обновления</button></div></div>
    <div class="hint" style="color:var(--muted);margin:10px 4px;line-height:1.6">${MAC ? `Горячие клавиши: ⌘T — вкладка, ⌘W — закрыть, ⇧⌘T — вернуть закрытую,
      ⌘L — адрес, ⌃Tab — следующая, ⌘1…9 — по номеру, ⇧⌘N — частная, ⌘F — поиск, ⌘D — в закладки,
      ⌘\` — терминал, ⌘[ и ⌘] — назад и вперёд, F12 (fn+F12) — инструменты разработчика, ⌘± — масштаб, ⌘Q — выйти.` : `Горячие клавиши: Ctrl+T — вкладка, Ctrl+W — закрыть, Ctrl+Shift+T — вернуть закрытую,
      Ctrl+L — адрес, Ctrl+Tab — следующая, Ctrl+1…9 — по номеру, Ctrl+Shift+N — частная, Ctrl+F — поиск, Ctrl+D — в закладки,
      Ctrl+\` — терминал, F12 — инструменты разработчика, Ctrl+колесо / Ctrl+± — масштаб.`}</div>`)}`;
  $('#panel-title').textContent = sec ? SET_SECTIONS.find(x => x[0] === sec)[1] : 'Настройки';
  body.scrollTop = 0;
  body.querySelectorAll('.set-link').forEach(el => el.onclick = () => {
    if (el.dataset.go === 'vpn') { openPanel('vpn'); return; }
    state.setSec = el.dataset.go; renderPanel();
  });
  if ($('#set-back')) $('#set-back').onclick = () => { state.setSec = null; renderPanel(); };
  $('#set-search').onchange = async e => { s.searchEngine = e.target.value; await sail.set('settings', s); refreshAll(); };
  $('#set-theme').onchange = async e => { s.theme = e.target.value; await sail.set('settings', s); };
  if ($('#set-glass')) {
    $('#set-glass').oninput = e => { const v = +e.target.value; $('#set-glass-v').textContent = v; document.documentElement.style.setProperty('--glass', String(v / 100)); };
    $('#set-glass').onchange = async e => { s.glass = +e.target.value; await sail.set('settings', s); applyTheme(); };
  }
  $('#set-style').onchange = async e => { s.style = e.target.value; await sail.set('settings', s); applyTheme(); renderPanel(); };
  body.querySelectorAll('.cdot').forEach(el => el.addEventListener('click', async () => { s.androidColor = el.dataset.c; await sail.set('settings', s); renderPanel(); }));
  $('#set-ads').onclick = async () => { s.blockAds = !s.blockAds; await sail.set('settings', s); renderPanel(); renderShield(); };
  const allow = $('#set-allow');
  if (allow) allow.onclick = async () => { s.adAllowlist = []; await sail.set('settings', s); renderPanel(); renderShield(); };
  $('#set-crm').onclick = () => editCrm(false);
  if ($('#set-update')) $('#set-update').onclick = () => checkUpdate(true);
  $('#set-bypass').onchange = async e => { s.bypass = e.target.value; await sail.set('settings', s); };
  $('#set-dl').onclick = () => sail.openPath(info.downloads);
  const flip = (id, key, def) => { $(id).onclick = async () => { s[key] = !(s[key] === undefined ? def : s[key]); await sail.set('settings', s); renderPanel(); if (state.current) updateChrome(state.current); }; };
  flip('#set-3pc', 'blockThirdPartyCookies', true);
  flip('#set-rtc', 'blockWebRtc', true);
  flip('#set-hidepriv', 'hidePrivate', true);
  flip('#set-clearexit', 'clearOnExit', false);
  $('#set-pin').onclick = editPin;
  flip('#set-widgets', 'showWidgets', true);
  $('#set-hwaccel').onclick = async () => {
    s.hardwareAcceleration = s.hardwareAcceleration === false;
    await sail.set('settings', s); renderPanel();
    modal(`<h3>Перезапустить PulsNET?</h3><p>Аппаратное ускорение ${s.hardwareAcceleration ? 'включится' : 'выключится'} после перезапуска. Вкладки откроются снова.</p>
      <div class="modal-actions"><button class="btn" id="m-no">Позже</button><button class="btn red" id="m-yes">Перезапустить</button></div>`, card => {
      card.querySelector('#m-no').onclick = closeModal;
      card.querySelector('#m-yes').onclick = () => sail.relaunch();
    });
  };
  if ($('#set-wall-dim')) flip('#set-wall-dim', 'wallpaperDim', true);
  $('#set-crm-show').onclick = async () => { s.showCrm = s.showCrm === false; await sail.set('settings', s); refreshAll(); };
  const pickLive = async () => {
    const r = await sail.livewall.pick();
    if (r && r.error) toast(r.error);
    if (r && r.settings) { state.settings = r.settings; LiveWall.dropFile(); }
    renderPanel(); renderStart();
  };
  $('#set-live').onchange = async e => {
    const v = e.target.value;
    if (v === 'file') { await pickLive(); return; }
    if (s.liveWall === 'file') { await sail.livewall.clearFile(); LiveWall.dropFile(); }
    s.liveWall = v; await sail.set('settings', s);
    renderPanel(); renderStart();
  };
  if ($('#set-live-file')) $('#set-live-file').onclick = pickLive;
  $('#set-wall').onclick = async () => {
    const r = await sail.wallpaper.pick();
    if (!r) return;
    if (r.error) { toast(r.error); return; }
    state.settings = r.settings; await loadWallpaper(); renderPanel(); if (state.current) updateChrome(state.current);
  };
  if ($('#set-wall-off')) $('#set-wall-off').onclick = async () => {
    state.settings = await sail.wallpaper.clear(); wallUrl = null; applyWallpaper(); renderPanel();
  };
  $('#set-applock').onclick = () => editAppLock(L.enabled ? 'disable' : 'enable');
  if (L.enabled) {
    $('#set-al-change').onclick = () => editAppLock('change');
    $('#set-al-duress').onclick = () => editAppLock('duress');
    $('#set-al-now').onclick = () => sail.lock.lock();
    const opt = type => async e => { const r = await sail.lock.configure({ type, value: Number(e.target.value) }); if (r.state) state.lock = r.state; renderPanel(); };
    $('#set-al-wipe').onchange = opt('wipeAfter');
    $('#set-al-delay').onchange = opt('delay');
  }
  $('#set-3pc-list').onclick = () => modal(`<h3>Сторонние cookie</h3><p>На этих сайтах (и их поддоменах) сторонние cookie разрешены — нужно, если вход идёт через второй домен (VK ID, Госуслуги). Через запятую.</p>
    <textarea id="cl-list" rows="4" style="width:100%">${esc((s.cookieAllowlist || []).join(', '))}</textarea>
    <div class="modal-actions"><button class="btn" id="m-no">Отмена</button><button class="btn red" id="m-yes">Сохранить</button></div>`, card => {
    card.querySelector('#m-no').onclick = closeModal;
    card.querySelector('#m-yes').onclick = async () => {
      s.cookieAllowlist = [...new Set(card.querySelector('#cl-list').value.split(/[\s,;]+/).map(x => x.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '')).filter(Boolean))];
      await sail.set('settings', s); closeModal(); renderPanel();
    };
  });
  $('#set-clear').onclick = () => modal(`<h3>Очистить данные?</h3><p>История, cookie (выход из всех сайтов) и кэш будут удалены. Закладки и VPN останутся.</p>
    <div class="modal-actions"><button class="btn" id="m-no">Отмена</button><button class="btn red" id="m-yes">Очистить</button></div>`, card => {
    card.querySelector('#m-no').onclick = closeModal;
    card.querySelector('#m-yes').onclick = async () => { await sail.clearData(); state.history = []; closeModal(); toast('Данные очищены'); refreshAll(); };
  });
}

function listRows(items, emptyText, del) {
  if (!items.length) return `<div class="empty">${emptyText}</div>`;
  return `<div class="group">${items.map((x, i) => `<div class="row click" data-url="${esc(x.url)}"><div class="grow"><div class="title">${esc(x.title || x.url)}</div><div class="hint">${esc(x.url)}${x.time ? ' · ' + new Date(x.time).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : ''}</div></div>
    ${del ? `<button class="icon-btn small" data-i="${i}" title="Удалить">${icon('close')}</button>` : ''}</div>`).join('')}</div>`;
}

function bindRows(body, onDel) {
  body.querySelectorAll('[data-url]').forEach(el => el.addEventListener('click', e => {
    if (e.target.closest('[data-i]')) return;
    const t = state.current;
    if (e.ctrlKey || e.button === 1) newTab(el.dataset.url, { background: true }); else navigate(t, el.dataset.url);
  }));
  if (onDel) body.querySelectorAll('[data-i]').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); onDel(Number(el.dataset.i)); }));
}

function renderBookmarks(body) {
  body.innerHTML = listRows(state.bookmarks, 'Закладок пока нет. Звёздочка в адресной строке или Ctrl+D добавляет сайт в Избранное.', true);
  bindRows(body, i => { setBookmarks(state.bookmarks.filter((_, j) => j !== i)); renderPanel(); renderStart(); });
}

function renderHistory(body) {
  body.innerHTML = `<input type="text" id="hist-q" placeholder="Поиск по истории" style="width:100%;margin:6px 0">
    <div id="hist-list"></div>`;
  const draw = () => {
    const q = $('#hist-q').value.toLowerCase();
    const list = state.history.filter(h => !q || (h.title + h.url).toLowerCase().includes(q)).slice(0, 300);
    $('#hist-list').innerHTML = listRows(list, 'История пуста', false);
    bindRows($('#hist-list'));
  };
  $('#hist-q').addEventListener('input', draw);
  draw();
}

function renderDownloads(body) {
  if (!state.downloads.length) { body.innerHTML = `<div class="empty">Загрузок пока нет.<br>Файлы сохраняются в ${esc(state.info.downloads || 'Загрузки')}</div>`; return; }
  body.innerHTML = `<div class="group">${state.downloads.map(d => `<div class="row${d.path ? ' click' : ''}" data-path="${esc(d.path || '')}"><div class="grow"><div class="title">${esc(d.name)}</div>
    <div class="hint">${d.state === 'progress' ? (d.total ? Math.floor(d.received / d.total * 100) + '%' : fmtSize(d.received)) : d.state === 'completed' ? 'Готово · открыть' : 'Не удалось'}</div></div>
    ${d.path ? `<button class="btn" data-show="${esc(d.path)}">Папка</button>` : ''}</div>`).join('')}</div>`;
  body.querySelectorAll('[data-path]').forEach(el => el.addEventListener('click', e => { if (e.target.closest('[data-show]') || !el.dataset.path) return; sail.openPath(el.dataset.path); }));
  body.querySelectorAll('[data-show]').forEach(el => el.addEventListener('click', () => sail.showItem(el.dataset.show)));
}

function fmtSize(n) { return n < 1048576 ? (n / 1024).toFixed(0) + ' КБ' : (n / 1048576).toFixed(1) + ' МБ'; }

// ---------------- всплывашки и окна ----------------
let toastTimer = null;
function toast(text, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="btn" id="toast-act">${esc(action.label)}</button>` : ''}`;
  t.hidden = false;
  if (action) $('#toast-act').onclick = () => { t.hidden = true; action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 6000 : 2600);
}

function modal(html, bind) {
  const m = $('#modal');
  m.querySelector('.modal-card').innerHTML = html;
  m.hidden = false;
  bind(m.querySelector('.modal-card'));
}
function closeModal() { $('#modal').hidden = true; setTimeout(nextPermission, 50); }
$('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });

// ---------------- терминал ----------------
const term = { lines: 0, partial: null, progress: null, asking: null, history: [], hIndex: -1, ssh: null, running: false, cwd: '' };

function termLine(text, kind) {
  const out = $('#term-out');
  const div = document.createElement('div');
  div.className = kind;
  div.textContent = text;
  out.appendChild(div);
  term.lines++;
  while (term.lines > 3000) { out.firstChild.remove(); term.lines--; }
  out.scrollTop = out.scrollHeight;
  return div;
}

// Поток с сервера (с ANSI-кодами) → строки; незавершённая строка (приглашение) показывается и обновляется.
const ansi = { buf: '' };
function stripAnsi(s) {
  return s.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b[()][0-9A-Za-z]/g, '').replace(/\x1b[=>78DME]/g, '');
}
function applyBackspaces(s) {
  let out = '';
  for (const ch of s) { if (ch === '\b') out = out.slice(0, -1); else if (ch !== '\x07') out += ch; }
  return out;
}
function feedRemote(chunk) {
  ansi.buf += chunk;
  // незаконченная ESC-последовательность в конце — подождать следующий кусок
  const tail = ansi.buf.match(/\x1b(\[[0-9;?]*[ -/]*|\][^\x07]*)?$/);
  let text = ansi.buf;
  if (tail) { text = ansi.buf.slice(0, tail.index); ansi.buf = ansi.buf.slice(tail.index); } else ansi.buf = '';
  text = stripAnsi(text);
  const parts = text.split('\n');
  const last = parts.pop();
  if (term.partial) { parts.length ? parts[0] = term.partial.textContent + parts[0] : null; }
  parts.forEach((p, i) => {
    let line = applyBackspaces(p.replace(/\r$/, ''));
    if (line.includes('\r')) line = line.split('\r').pop();
    if (i === 0 && term.partial) { term.partial.textContent = line; term.partial = null; }
    else termLine(line, 'out');
  });
  let rest = applyBackspaces(last);
  if (rest.includes('\r')) rest = rest.split('\r').pop();
  if (term.partial) term.partial.textContent = parts.length ? rest : applyBackspaces(term.partial.textContent + last).split('\r').pop();
  else if (rest) term.partial = termLine(rest, 'out');
  if (parts.length && rest === '' && term.partial) term.partial = null;
  $('#term-out').scrollTop = $('#term-out').scrollHeight;
}

function termPrompt() {
  const p = term.asking ? term.asking.prompt : term.ssh ? `${term.ssh} ›` : `${term.cwd || '~'}>`;
  $('#term-prompt').textContent = p;
  $('#term-in').type = term.asking && term.asking.secret ? 'password' : 'text';
  $('#term-where').textContent = term.ssh ? `SSH: ${term.ssh}` : term.running ? 'выполняется… (Стоп — прервать)' : '';
}

sail.on.termEvent(m => {
  switch (m.kind) {
    case 'remote': feedRemote(m.text); break;
    case 'progress':
      if (term.progress) term.progress.textContent = m.text; else term.progress = termLine(m.text, 'out');
      break;
    case 'progressEnd': term.progress = null; break;
    case 'state': term.running = m.running; term.ssh = m.ssh; term.cwd = m.cwd; if (!m.ssh) term.partial = null; termPrompt(); break;
    case 'downloaded': toast('Файл скачан', { label: 'Показать', run: () => sail.showItem(m.text) }); break;
    default: term.partial = null; term.progress = null; termLine(m.text, m.kind);
  }
});
sail.on.termAsk(a => {
  term.asking = a;
  term.partial = null;
  toggleTerminal(true);
  termPrompt();
  $('#term-in').focus();
});

const DIAG_JS = `(function(){
  var p=document.createElement('div');p.style.cssText='position:fixed;top:0;left:0;width:1px;visibility:hidden;height:100vh';document.documentElement.appendChild(p);
  var vh=p.getBoundingClientRect().height;p.style.height='100dvh';var dvh=p.getBoundingClientRect().height;p.remove();
  var vv=window.visualViewport||{};
  return ['окно сайта: '+innerWidth+'×'+innerHeight+', экран '+screen.width+'×'+screen.height+', dpr '+devicePixelRatio,
    'visualViewport: '+Math.round(vv.width)+'×'+Math.round(vv.height)+', масштаб '+(vv.scale||'?'),
    'единицы высоты: 100vh='+Math.round(vh)+', 100dvh='+Math.round(dvh),
    'видимость '+document.visibilityState+', фокус '+document.hasFocus(),
    'UA '+navigator.userAgent].join(' | ');
})()`;

async function runTerm(line) {
  const cmd = line.trim();
  if (term.asking) {
    termLine(`${term.asking.prompt} ${term.asking.secret ? '•'.repeat(Math.min(line.length, 8)) : line}`, 'in');
    sail.term.answer(term.asking.id, line);
    term.asking = null; termPrompt();
    return;
  }
  if (term.ssh || term.running) { sail.term.run(line); return; }
  if (!cmd) return;
  if (term.history[term.history.length - 1] !== cmd) term.history.push(cmd);
  term.hIndex = -1;
  termLine(`${$('#term-prompt').textContent} ${cmd}`, 'in');
  const [name, ...args] = cmd.split(/\s+/);
  switch (name.toLowerCase()) {
    case 'help': case '?': HELP.split('\n').forEach(l => termLine(l, 'info')); return;
    case 'clear': case 'cls': $('#term-out').innerHTML = ''; term.lines = 0; return;
    case 'exit': toggleTerminal(false); return;
    case 'open': if (args.length) newTab(args.join(' ')); else termLine('использование: open <адрес>', 'err'); return;
    case 'claude': newTab('https://claude.ai'); return;
    case 'crm': case 'срм': openCrm(); return;
    case 'tabs': state.tabs.forEach((t, i) => termLine(`${i + 1}. ${t.private ? '[частная] ' : ''}${t.title} — ${t.start ? 'стартовая' : t.url}`, 'out')); return;
    case 'vpn': {
      if (args[0] === 'on') { sail.vpn.connect(); termLine('Подключаю…', 'info'); return; }
      if (args[0] === 'off') { await sail.vpn.disconnect(); termLine('VPN выключен', 'info'); return; }
      if (args[0] === 'log') { (await sail.vpn.log()).forEach(l => termLine(l, 'out')); return; }
      const v = state.vpn;
      termLine(v.status === 'connected' ? `ВКЛ: ${v.profile}` : v.status === 'error' ? `Ошибка: ${v.message}` : v.status === 'connecting' ? 'Подключается…' : 'ВЫКЛ. Команды: vpn on | off | log', v.status === 'error' ? 'err' : 'info');
      return;
    }
    case 'ip': {
      try { const r = await sail.fetch('https://api.ipify.org'); termLine(`Внешний IP браузера: ${r.text.trim()} ${state.vpn.status === 'connected' ? '(через VPN)' : '(напрямую)'}`, 'info'); }
      catch (e) { termLine('Ошибка: ' + e.message, 'err'); }
      return;
    }
    case 'diag': return diag();
  }
  sail.term.run(cmd);
}

const MEDIA_DIAG_JS = `(async function(){
  var audio=null;
  try { var c=new AudioContext(); await new Promise(function(r){setTimeout(r,300)});
    audio={rate:c.sampleRate, out:Math.round((c.outputLatency||0)*1000), base:Math.round((c.baseLatency||0)*1000)}; c.close(); } catch(e) {}
  var vids=[].slice.call(document.querySelectorAll('video')).filter(function(v){return v.videoWidth}).map(function(v){
    var q=v.getVideoPlaybackQuality?v.getVideoPlaybackQuality():{};
    var b=0; for(var i=0;i<v.buffered.length;i++) if(v.buffered.start(i)<=v.currentTime&&v.buffered.end(i)>=v.currentTime) b=v.buffered.end(i)-v.currentTime;
    return {w:v.videoWidth,h:v.videoHeight,paused:v.paused,t:v.currentTime.toFixed(1),buf:b.toFixed(1),dropped:q.droppedVideoFrames||0,total:q.totalVideoFrames||0};
  });
  return {audio:audio, videos:vids};
})()`;

async function diag() {
  const tab = state.current;
  if (!tab || !tab.webview || !tab.wcId) { termLine('diag: сначала откройте сайт', 'err'); return; }
  termLine(`— Диагностика: ${tab.url.slice(0, 100)}`, 'info');
  try {
    const r = await tab.webview.executeJavaScript(DIAG_JS);
    r.split(' | ').forEach(l => termLine(l, 'out'));
  } catch (e) { termLine('не удалось выполнить скрипт на странице: ' + e.message, 'err'); }
  const s = state.settings;
  const host = hostOf(tab.url);
  termLine(`фильтр рекламы: ${!s.blockAds ? 'выключен' : s.adAllowlist.includes(host) ? 'выключен для этого сайта' : 'включён'}`, 'out');
  const b = await sail.blockedInfo(tab.wcId);
  const hosts = Object.entries(b.hosts || {}).sort((x, y) => y[1] - x[1]);
  if (hosts.length) { termLine(`заблокировано на этом сайте (${b.count}):`, 'info'); hosts.slice(0, 15).forEach(([h, n]) => termLine(`  ${h} ×${n}`, 'out')); }
  // звук и видео: задержка звукового вывода, пропущенные кадры, аппаратное декодирование
  try {
    const m = await tab.webview.executeJavaScript(MEDIA_DIAG_JS, true);
    if (m.audio) termLine(`звук: вывод ${m.audio.rate} Гц, задержка вывода ${m.audio.out} мс (буфер ${m.audio.base} мс)`, 'out');
    m.videos.forEach((v, i) => termLine(`видео ${i + 1}: ${v.w}×${v.h}, ${v.paused ? 'на паузе' : 'играет'}, позиция ${v.t} с, в буфере ${v.buf} с, пропущено кадров ${v.dropped} из ${v.total}`, v.total && v.dropped / v.total > 0.05 ? 'err' : 'out'));
    if (!m.videos.length) termLine('видео на странице не найдено (включите видео и повторите diag)', 'out');
  } catch (e) { termLine('звук и видео: не удалось проверить — ' + e.message, 'err'); }
  const g = await sail.gpu();
  termLine(`ускорение: ${state.settings.hardwareAcceleration === false ? 'выключено в настройках' : 'включено'}; декодирование видео — ${g.video_decode || '?'}, композиция — ${g.gpu_compositing || '?'}, растеризация — ${g.rasterization || '?'}`, 'out');
  termLine(`VPN в браузере: ${state.vpn.status === 'connected' ? 'включён (' + state.vpn.profile + ')' : state.vpn.status === 'error' ? 'ошибка: ' + state.vpn.message : 'выключен'}`, 'out');
  if (tab.error) termLine(`страница не загрузилась: ${tab.error.desc} (${tab.error.code})`, 'err');
  const errs = tab.console || [];
  if (!errs.length) termLine('ошибок JavaScript нет', 'out');
  else { termLine(`ошибки JavaScript (${errs.length}, последние внизу):`, 'info'); errs.slice(-12).forEach(l => termLine(l, 'err')); }
  termLine('Для подробностей — F12 (инструменты разработчика): консоль, сеть, элементы.', 'info');
}

const HELP = `Команды PulsNET:
  open <адрес>     открыть сайт в новой вкладке;  crm — админка CRM;  claude — Claude
  tabs             список вкладок
  vpn [on|off|log] VPN браузера;  ip — внешний IP браузера
  diag             диагностика открытой страницы (а F12 — инструменты разработчика)
  ssh [-p порт] user@host   SSH прямо здесь (ssh — подробнее)
  scp -P порт файл user@host:/путь   отправить/скачать файлы (scp — подробнее)
  upload -P порт user@host:/путь     выбрать файлы в окне и отправить
  ssh-keygen, ssh-copy-id, ssh-forget   ключи SSH
  clear / cls      очистить;  exit — закрыть терминал
${MAC ? `Всё остальное выполняет оболочка macOS (zsh): ls, cd, cp, ping, ifconfig,
  nslookup, traceroute, curl, tar, open . и т. д.` : `Всё остальное выполняет командная строка Windows (cmd): dir, cd, copy, ping, ipconfig,
  nslookup, tracert, curl, tar, powershell -c "…" и т. д.`}`;

function toggleTerminal(force) {
  const t = $('#terminal');
  const show = force === undefined ? t.hidden : force;
  t.hidden = !show;
  if (show) { termPrompt(); $('#term-in').focus(); if (!term.lines) { termLine('PulsNET Terminal · ' + OS, 'info'); termLine('Введите help — список команд.', 'info'); } }
}

$('#term-in').addEventListener('keydown', e => {
  const input = $('#term-in');
  if (e.key === 'Enter') { const v = input.value; input.value = ''; runTerm(v); }
  else if (e.key === 'ArrowUp' && !term.asking && !term.ssh) {
    if (!term.history.length) return;
    e.preventDefault();
    term.hIndex = term.hIndex < 0 ? term.history.length - 1 : Math.max(0, term.hIndex - 1);
    input.value = term.history[term.hIndex];
  } else if (e.key === 'ArrowDown' && !term.asking && !term.ssh) {
    if (term.hIndex < 0) return;
    e.preventDefault();
    term.hIndex++;
    if (term.hIndex >= term.history.length) { term.hIndex = -1; input.value = ''; } else input.value = term.history[term.hIndex];
  } else if (e.key === 'c' && e.ctrlKey && !input.selectionStart !== input.selectionEnd && input.selectionStart === input.selectionEnd) {
    e.preventDefault(); interruptTerm();
  } else if (e.key === 'd' && e.ctrlKey && term.ssh) { e.preventDefault(); sail.term.key('\x04'); }
  else if (e.key === 'Tab' && term.ssh) { e.preventDefault(); sail.term.run(''); }
});
function interruptTerm() {
  if (term.asking) { termLine('^C', 'info'); term.asking = null; termPrompt(); }
  sail.term.interrupt();
}
document.querySelectorAll('.term-keys [data-key]').forEach(b => b.addEventListener('click', () => {
  const k = b.dataset.key;
  if (k === '\x03') interruptTerm(); else sail.term.key(k);
  $('#term-in').focus();
}));
$('#term-stop').onclick = () => { if (term.ssh) sail.term.disconnect(); else interruptTerm(); };
$('#term-clear').onclick = () => { $('#term-out').innerHTML = ''; term.lines = 0; term.partial = null; };
$('#term-close').onclick = () => toggleTerminal(false);
$('#term-out').addEventListener('mouseup', () => { if (!getSelection().toString()) $('#term-in').focus(); });
(function resizable() {
  let startY = 0, startH = 0;
  const move = e => { $('#terminal').style.height = Math.max(140, Math.min(window.innerHeight - 160, startH + startY - e.clientY)) + 'px'; };
  $('#term-resize').addEventListener('mousedown', e => {
    startY = e.clientY; startH = $('#terminal').offsetHeight;
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', () => document.removeEventListener('mousemove', move), { once: true });
  });
}());

// ---------------- клавиатура ----------------
function zoom(delta) {
  const t = state.current;
  if (!t.webview) return;
  t.zoom = delta === 0 ? 1 : Math.max(0.3, Math.min(3, Math.round((t.zoom + delta) * 10) / 10));
  t.webview.setZoomFactor(t.zoom);
  toast(`Масштаб ${Math.round(t.zoom * 100)}%`);
}

function handleKey(combo) {
  if (appLockedUi) return;
  if (combo === 'ctrl+shift+l') { sail.lock.lock(); return; }
  const t = state.current;
  const idx = state.tabs.indexOf(t);
  switch (combo) {
    case 'ctrl+t': newTab(); break;
    case 'ctrl+shift+n': newTab(null, { priv: true }); break;
    case 'ctrl+w': closeTab(t); break;
    case 'ctrl+shift+t': { const u = state.closed.pop(); if (u) newTab(u); break; }
    case 'ctrl+l': case 'ctrl+e': $('#address').focus(); break;
    case 'ctrl+tab': select(state.tabs[(idx + 1) % state.tabs.length]); break;
    case 'ctrl+shift+tab': select(state.tabs[(idx - 1 + state.tabs.length) % state.tabs.length]); break;
    case 'f5': case 'ctrl+r': if (t.webview) { t.error = null; t.webview.reload(); } break;
    case 'ctrl+f': openFind(); break;
    case 'ctrl+d': toggleBookmark(); break;
    case 'ctrl+h': openPanel('history'); break;
    case 'ctrl+b': openPanel('bookmarks'); break;
    case 'ctrl+j': openPanel('downloads'); break;
    case 'ctrl+`': toggleTerminal(); break;
    case 'f12': if (t.webview) t.webview.isDevToolsOpened() ? t.webview.closeDevTools() : t.webview.openDevTools(); break;
    case 'ctrl+=': case 'ctrl++': zoom(0.1); break;
    case 'ctrl+-': zoom(-0.1); break;
    case 'ctrl+0': zoom(0); break;
    case 'alt+arrowleft': case 'ctrl+[': $('#back').click(); break;
    case 'alt+arrowright': case 'ctrl+]': $('#forward').click(); break;
    case 'escape': if (!$('#findbar').hidden) closeFind(); else if (!$('#modal').hidden) closeModal(); else if (state.panel) closePanel(); break;
    default:
      if (/^ctrl\+[1-9]$/.test(combo)) { const n = Number(combo.slice(-1)); select(n === 9 ? state.tabs[state.tabs.length - 1] : state.tabs[n - 1] || t); }
  }
}
sail.on.key(handleKey);
document.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  const combo = (e.ctrlKey || e.metaKey ? 'ctrl+' : '') + (e.shiftKey ? 'shift+' : '') + (e.altKey ? 'alt+' : '') + k;
  const inTerm = e.target.id === 'term-in';
  if (inTerm && ['ctrl+c', 'ctrl+d'].includes(combo)) return;
  if (['ctrl+t', 'ctrl+w', 'ctrl+l', 'ctrl+tab', 'ctrl+shift+tab', 'ctrl+shift+n', 'ctrl+`', 'ctrl+f', 'ctrl+d', 'ctrl+h', 'ctrl+b', 'ctrl+j',
    'ctrl+shift+t', 'f5', 'ctrl+r', 'f12', 'ctrl+=', 'ctrl++', 'ctrl+-', 'ctrl+0', 'alt+arrowleft', 'alt+arrowright', 'ctrl+[', 'ctrl+]', 'escape', 'ctrl+e', 'ctrl+shift+l'].includes(combo) || /^ctrl\+[1-9]$/.test(combo)) {
    if (combo === 'escape' && (e.target.id === 'address' || e.target.id === 'find-input')) return;
    e.preventDefault();
    handleKey(combo);
  }
});
document.addEventListener('wheel', e => { if (e.ctrlKey) zoom(e.deltaY < 0 ? 0.1 : -0.1); }, { passive: true });

// ---------------- события из main ----------------
sail.on.openTab((url, background, priv) => newTab(url, { background: !!background, priv: !!priv }));
sail.on.search(text => newTab(toUrl(text)));
sail.on.toast(text => toast(text));
sail.on.privateLock(lockPrivate);
sail.on.permissionAsk(p => { permQueue.push(p); nextPermission(); });
// тема: признак «тёмная» приходит из главного процесса (nativeTheme), стиль — из настроек
let isDark = true;
function applyTheme(dark = isDark) {
  isDark = dark;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.style = (state.settings && state.settings.style) || 'nothing';
  const g = state.settings && Number.isFinite(state.settings.glass) ? state.settings.glass : 65;
  document.documentElement.style.setProperty('--glass', String(Math.min(100, Math.max(0, g)) / 100));
  if (LiquidGlass) LiquidGlass.refresh();
}

// ---------- Liquid Glass: преломление у краёв ----------
// Для каждого размера стеклянного элемента рисуем карту смещений (та же формула, что в шейдере Android:
// скруглённый прямоугольник, edge 18px, power 20px, ненормализованная нормаль) и подключаем её
// в backdrop-filter через SVG feDisplacementMap. Если браузер не умеет url() в backdrop-filter — остаётся размытие.
var LiquidGlass = (() => {
  const SEL = '.menu, #suggest, #findbar, #toast, .modal-card';
  const EDGE = 18, POWER = 20, SCALE = 4 * POWER; // смещение до |n|·power ≈ 40px; feDisplacementMap: S·(C−0.5)
  const NS = 'http://www.w3.org/2000/svg';
  let svg = null, ok = null, raf = 0;
  const made = new Map();
  function supported() {
    if (ok !== null) return ok;
    ok = !!(window.CSS && CSS.supports('backdrop-filter', 'url(#x) blur(2px)'));
    return ok;
  }
  function map(w, h, r) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d'), img = ctx.createImageData(w, h), d = img.data;
    const sd = (x, y) => {
      const qx = Math.abs(x - w / 2) - w / 2 + r, qy = Math.abs(y - h / 2) - h / 2 + r;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const px = x + .5, py = y + .5, t = Math.min(1, Math.max(0, 1 + sd(px, py) / EDGE));
      const nx = sd(px + 1, py) - sd(px - 1, py), ny = sd(px, py + 1) - sd(px, py - 1);
      // выборка из точки c − n·t²·power ⇒ смещение −n·t²·power
      const dx = -nx * t * t * POWER, dy = -ny * t * t * POWER, i = (y * w + x) * 4;
      d[i] = 128 + dx / SCALE * 255; d[i + 1] = 128 + dy / SCALE * 255; d[i + 2] = 128; d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }
  function filterFor(w, h, r) {
    const key = w + 'x' + h + 'r' + r;
    if (made.has(key)) return made.get(key);
    if (!svg) {
      svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
      svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      svg.appendChild(document.createElementNS(NS, 'defs'));
      document.body.appendChild(svg);
    }
    if (made.size > 40) { svg.firstChild.replaceChildren(); made.clear(); }
    const id = 'lg-' + key.replace(/\./g, '_');
    const f = document.createElementNS(NS, 'filter');
    f.setAttribute('id', id); f.setAttribute('x', '0'); f.setAttribute('y', '0');
    f.setAttribute('width', w); f.setAttribute('height', h);
    f.setAttribute('filterUnits', 'userSpaceOnUse'); f.setAttribute('color-interpolation-filters', 'sRGB');
    const im = document.createElementNS(NS, 'feImage');
    im.setAttribute('href', map(w, h, r)); im.setAttribute('x', '0'); im.setAttribute('y', '0');
    im.setAttribute('width', w); im.setAttribute('height', h); im.setAttribute('result', 'm');
    im.setAttribute('preserveAspectRatio', 'none');
    const dm = document.createElementNS(NS, 'feDisplacementMap');
    dm.setAttribute('in', 'SourceGraphic'); dm.setAttribute('in2', 'm'); dm.setAttribute('scale', SCALE);
    dm.setAttribute('xChannelSelector', 'R'); dm.setAttribute('yChannelSelector', 'G');
    f.append(im, dm); svg.firstChild.appendChild(f);
    made.set(key, id);
    return id;
  }
  function apply() {
    raf = 0;
    const on = document.documentElement.dataset.style === 'safari' && supported();
    for (const el of document.querySelectorAll(SEL)) {
      if (!on || el.hidden || !el.offsetWidth) { el.style.removeProperty('backdrop-filter'); continue; }
      const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
      const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
      if (w * h > 1600 * 1200) continue; // огромное окно — без преломления
      const id = filterFor(w, h, Math.round(r));
      el.style.setProperty('backdrop-filter', `url(#${id}) blur(var(--lg-blur)) saturate(1.35)`);
    }
  }
  const refresh = () => { if (!raf) raf = requestAnimationFrame(apply); };
  new MutationObserver(refresh).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  return { refresh };
})();
sail.on.theme(dark => applyTheme(dark));
sail.on.accent(c => document.documentElement.style.setProperty('--seed', c));
sail.on.blocked((wcId, count) => {
  const t = state.tabs.find(x => x.wcId === wcId);
  if (t) { t.blocked = count; if (t === state.current) renderShield(); }
});
sail.on.download(d => {
  const i = state.downloads.findIndex(x => x.id === d.id);
  if (i >= 0) state.downloads[i] = Object.assign(state.downloads[i], d); else { state.downloads.unshift(d); toast(`Загрузка: ${d.name}`); }
  if (d.state === 'completed') toast(`Скачано: ${d.name}`, { label: 'Открыть', run: () => sail.openPath(d.path) });
  if (state.panel === 'downloads') renderPanel();
});
sail.on.vpnState(v => {
  state.vpn = v;
  renderVpnPill();
  // VPN подключился — то, что не загрузилось без сети, пробуем сразу
  if (v.status === 'connected') Object.keys(wdata).forEach(k => { if (wdata[k].error) delete wdata[k]; });
  renderWidgets();
  if (state.panel === 'vpn') renderPanel();
  if (v.status === 'connected') { const t = state.current; if (t && t.webview && t.error) { t.error = null; t.webview.reload(); } }
  if (v.status === 'error') toast('VPN: ' + v.message);
});

function renderVpnPill() {
  const v = state.vpn;
  const p = $('#vpnpill');
  p.className = 'pill ' + v.status;
  p.innerHTML = `<span class="led"></span>VPN`;
  p.title = v.status === 'connected' ? `VPN включён: ${v.profile}` : v.status === 'error' ? `VPN: ${v.message}` : v.status === 'connecting' ? 'VPN подключается…' : 'VPN выключен';
}

function refreshAll() {
  renderCrmButton();
  renderVpnPill();
  if (state.current) updateChrome(state.current);
  renderPanel();
}

// ---------------- обновления ----------------
// Сервер отдаёт подписанный version.json; подпись и SHA-256 проверяет основной процесс.
async function checkUpdate(manual) {
  const btn = $('#set-update');
  if (manual && btn) { btn.disabled = true; btn.textContent = 'Проверяю…'; }
  const r = await sail.update.check();
  if (btn) { btn.disabled = false; btn.textContent = 'Проверить обновления'; }
  if (r.update) {
    if (!manual && state.settings.skipUpdate === r.update.version) return;
    if (manual) showUpdate(r.update);
    else toast(`Вышел PulsNET ${r.update.version}`, { label: 'Подробнее', run: () => showUpdate(r.update) });
  } else if (manual) toast(r.error ? 'Не удалось проверить: ' + r.error : `У вас последняя версия — ${state.info.version}`);
}

function showUpdate(u) {
  const mb = (u.file.size / 1048576).toFixed(1).replace('.', ',');
  modal(`<h3>PulsNET ${esc(u.version)}</h3>
    <div class="hint" style="margin:-4px 0 12px">Сейчас у вас ${esc(state.info.version)} · файл ${mb} МБ</div>
    ${u.notes ? `<div class="wrap" style="white-space:pre-line;line-height:1.5;max-height:40vh;overflow:auto">${esc(u.notes)}</div>` : ''}
    <div id="upd-bar" hidden style="height:6px;border-radius:3px;background:var(--line);margin:16px 0 4px;overflow:hidden"><div style="height:100%;width:0;background:var(--seed);transition:width .2s"></div></div>
    <div class="hint" id="upd-msg" style="min-height:1.4em"></div>
    <div class="modal-actions"><button class="btn ghost" id="upd-skip">Пропустить версию</button><button class="btn" id="m-no">Позже</button><button class="btn red" id="m-yes">Скачать и установить</button></div>`, card => {
    const bar = card.querySelector('#upd-bar'), msg = card.querySelector('#upd-msg'), yes = card.querySelector('#m-yes');
    let busy = false, path = null;
    const off = sail.on.updateProgress(f => { bar.firstElementChild.style.width = Math.round(f * 100) + '%'; msg.textContent = `Скачано ${Math.round(f * 100)}%`; });
    const close = () => { if (busy) sail.update.cancel(); off && off(); closeModal(); };
    card.querySelector('#m-no').onclick = close;
    card.querySelector('#upd-skip').onclick = async () => { state.settings.skipUpdate = u.version; await sail.set('settings', state.settings); close(); };
    yes.onclick = async () => {
      if (path) { const r = await sail.update.install(path); if (r.error) msg.textContent = r.error; return; }
      busy = true; yes.disabled = true; bar.hidden = false; msg.textContent = 'Скачиваю…';
      const r = await sail.update.download(u.file);
      busy = false; yes.disabled = false;
      if (r.error) { msg.textContent = 'Ошибка: ' + r.error; return; }
      path = r.path;
      msg.textContent = MAC ? 'Файл проверен. Распакуйте архив и перетащите PulsNET в «Программы» с заменой.' : 'Файл проверен. Браузер закроется, откроется установщик.';
      yes.textContent = MAC ? 'Показать файл' : 'Установить';
    };
  });
}
// при запуске — не чаще раза в сутки
setTimeout(async () => {
  const last = Number(localStorage.getItem('updateChecked') || 0);
  if (Date.now() - last < 864e5) return;
  localStorage.setItem('updateChecked', String(Date.now()));
  checkUpdate(false).catch(() => {});
}, 8000);

// ---------------- запуск ----------------
(async function init() {
  setIcons();
  // с паролем: сначала только настройки (для темы) и экран входа, данные — после верного пароля
  const [s0, i0, lock] = await Promise.all([sail.get('settings'), sail.info(), sail.lock.state()]);
  state.settings = s0; state.info = i0; state.lock = lock;
  applyTheme(i0.dark !== false);
  if (i0.accent) document.documentElement.style.setProperty('--seed', i0.accent);
  if (lock.locked) await showAppLock();
  state.lock = await sail.lock.state();
  loadWallpaper();
  const [settings, bookmarks, history, session, info, vpnState, favicons] = await Promise.all([
    sail.get('settings'), sail.get('bookmarks'), sail.get('history'), sail.get('session'), sail.info(), sail.vpn.state(), sail.get('favicons')]);
  Object.assign(state, { settings, bookmarks, history, info, vpn: vpnState, favicons: favicons || {} });
  privLocked = !!settings.privatePin;
  applyTheme(info.dark !== false);
  if (info.accent) document.documentElement.style.setProperty('--seed', info.accent);
  renderCrmButton();
  renderVpnPill();
  CatPlay.setCoat(settings.catCoat || 'smoke');
  // секрет: правый клик по снежинке — следующий окрас котика
  $('#catbtn').addEventListener('contextmenu', async e => {
    e.preventDefault();
    const ids = Object.keys(CatPlay.COATS);
    state.settings.catCoat = ids[(ids.indexOf(state.settings.catCoat || 'smoke') + 1) % ids.length];
    CatPlay.setCoat(state.settings.catCoat);
    await sail.set('settings', state.settings);
  });
  const restore = (session || []).filter(t => t.url);
  if (restore.length) {
    let active = null;
    restore.forEach(t => {
      const tab = newTab(null, { background: true });
      tab.title = t.title || t.url;
      tab.pinned = !!t.pinned;
      navigate(tab, t.url);
      if (t.active) active = tab;
    });
    // закреплённые — первыми (порядок внутри групп сохраняется)
    state.tabs.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
    renderTabs();
    select(active || state.tabs[0]);
  } else if (!info.startUrl) newTab();
  // PulsNET выбран браузером по умолчанию: ссылка из другой программы
  if (info.startUrl) newTab(info.startUrl);
}());
