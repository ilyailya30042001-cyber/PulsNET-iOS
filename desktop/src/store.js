'use strict';
// Простое хранилище в JSON-файле папки пользователя (%APPDATA%\PulsNET\sail.json).
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  settings: {
    searchEngine: 'google',
    blockAds: true,
    adAllowlist: [],
    crmUrl: '',
    crmName: 'CRM',
    vpnEnabled: false,
    activeProfileId: null,
    bypass: 'localhost, 127.0.0.1, *.local',
    homeTabsRestore: true,
    zoom: 1,
    theme: 'dark', // dark | light | system
    style: 'nothing', // nothing | safari | android
    androidColor: 'system', // цвет стиля «Android 17»: system — акцент Windows, или #rrggbb
    // приватность (как на Android)
    blockThirdPartyCookies: true,
    cookieAllowlist: ['vk.com', 'vk.ru', 'vkontakte.ru', 'mail.ru', 'ok.ru', 'yandex.ru', 'ya.ru', 'gosuslugi.ru', 'sberbank.ru'],
    blockWebRtc: true,
    hidePrivate: true,   // частные вкладки не видны на снимках и в записи экрана
    privatePin: null,    // {salt, hash} — PIN для частных вкладок
    clearOnExit: false,
    // стартовая страница
    showWidgets: true,
    widgets: require('./widgets').defaults(),
    wallpaper: 0,        // время выбора картинки (0 — без фона); сама картинка — wallpaper.jpg
    wallpaperDim: true,  // затемнять фон, чтобы текст читался
    hardwareAcceleration: true, // видео и анимации на видеокарте (выключается после перезапуска)
  },
  bookmarks: [],   // {id, title, url, favorite}
  history: [],     // {title, url, time}
  profiles: [],
  subscriptions: [], // {id, url, name, userInfo, updated}
  session: [],     // открытые вкладки: [{url}]
  favicons: {},    // хост → адрес значка
};

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'sail.json');
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const k of Object.keys(DEFAULTS)) {
        if (saved[k] === undefined) continue;
        this.data[k] = (k === 'settings') ? Object.assign({}, DEFAULTS.settings, saved.settings) : saved[k];
      }
    } catch { /* первый запуск */ }
    this.timer = null;
  }

  get(key) { return this.data[key]; }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  update(key, fn) { this.set(key, fn(this.data[key])); return this.data[key]; }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('store', e); }
  }
}

module.exports = { Store, DEFAULTS };
