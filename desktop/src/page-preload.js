'use strict';
// Предзагрузка для страниц сайтов (все фреймы сессии PulsNET).
// 1) Фрейм чужого сайта внутри страницы (счётчик, реклама, кнопка «лайк») не получает document.cookie,
//    если сторонние cookie запрещены: так его не узнают на других сайтах. Заголовки Cookie режет main.js.
// 2) Вход в Google — ниже.
// На страницах входа Google браузер представляется Firefox: Google не пускает в аккаунт
// «встроенные» браузеры на Chromium (Electron), а Firefox пускает. Заголовки меняет main.js,
// здесь — то, что видно из JavaScript страницы.
const { contextBridge, ipcRenderer } = require('electron');

const SIGNIN = /^accounts\.(google|youtube)\.[a-z.]+$/;

if (SIGNIN.test(location.hostname)) {
  // та же формула, что в main.js: Firefox выходит раз в 4 недели, 140-я — 24.06.2025
  const v = Math.max(140, 140 + Math.floor((Date.now() - Date.UTC(2025, 5, 24)) / (28 * 864e5)));
  const ua = `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
  try {
    contextBridge.executeInMainWorld({
      func: (ua) => {
        const def = (o, k, val) => { try { Object.defineProperty(o, k, { get: () => val, configurable: true }); } catch (e) {} };
        def(Navigator.prototype, 'userAgent', ua);
        def(Navigator.prototype, 'appVersion', '5.0 (Windows)');
        def(Navigator.prototype, 'vendor', '');
        def(Navigator.prototype, 'platform', 'Win32');
        def(Navigator.prototype, 'oscpu', 'Windows NT 10.0; Win64; x64');
        try { delete Navigator.prototype.userAgentData; } catch (e) {}
        try { delete window.chrome; } catch (e) {}
      },
      args: [ua],
    });
  } catch (e) { /* старый Electron без executeInMainWorld */ }
}

if (window !== window.top && location.hostname) {
  let top = '';
  try { const a = location.ancestorOrigins; if (a && a.length) top = new URL(a[a.length - 1]).hostname; } catch (e) { /* нет */ }
  let block = false;
  try { block = !!ipcRenderer.sendSync('privacy:frameCookies', location.hostname, top); } catch (e) { /* main не ответил */ }
  if (block) {
    try {
      contextBridge.executeInMainWorld({
        func: () => {
          try { Object.defineProperty(Document.prototype, 'cookie', { get: () => '', set: () => {}, configurable: true }); } catch (e) {}
          try { delete window.cookieStore; delete Window.prototype.cookieStore; } catch (e) {}
        },
      });
    } catch (e) { /* старый Electron */ }
  }
}
