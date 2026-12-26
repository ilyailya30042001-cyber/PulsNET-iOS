'use strict';
// Приватность: сторонние cookie, PIN частных вкладок, разрешения сайтов.
const crypto = require('crypto');
const { site } = require('./filters');

/** Сайты со входом через второй домен: без сторонних cookie их страница входа остаётся белой (как на Android). */
const SSO_SITES = ['vk.com', 'vk.ru', 'vkontakte.ru', 'mail.ru', 'ok.ru', 'yandex.ru', 'ya.ru', 'gosuslugi.ru', 'sberbank.ru'];

/** Домены одного владельца: друг для друга они не «сторонние» (вход в YouTube идёт через google.com и т. п.). */
const FAMILIES = [
  ['google.com', 'google.ru', 'youtube.com', 'youtube-nocookie.com', 'googlevideo.com', 'ytimg.com', 'gstatic.com', 'googleusercontent.com', 'googleapis.com', 'ggpht.com'],
  ['vk.com', 'vk.ru', 'vkontakte.ru', 'userapi.com', 'vkuser.net', 'vk-cdn.net', 'vk.me', 'vkvideo.ru', 'mail.ru', 'ok.ru', 'mycdn.me', 'imgsmail.ru'],
  ['yandex.ru', 'yandex.com', 'yandex.net', 'ya.ru', 'yastatic.net', 'yandex.by', 'yandex.kz'],
  ['microsoft.com', 'live.com', 'microsoftonline.com', 'office.com', 'msauth.net', 'msftauth.net', 'bing.com', 'outlook.com', 'skype.com'],
];
const familyOf = new Map();
FAMILIES.forEach((f, i) => f.forEach(d => familyOf.set(d, i)));

function hostOf(url) { try { return new URL(url).hostname; } catch { return ''; } }
function inSites(host, sites) { return !!host && sites.some(s => host === s || host.endsWith('.' + s)); }

/** Запрос к host со страницы top — сторонний? */
function isThirdParty(host, top) {
  if (!host || !top) return false;
  const a = site(host), b = site(top);
  if (a === b) return false;
  const fa = familyOf.get(a);
  return fa === undefined || fa !== familyOf.get(b);
}

/**
 * Нужно ли отрезать cookie у запроса.
 * @param {string} reqHost хост запроса
 * @param {string} topHost хост страницы вкладки
 * @param {{blockThirdPartyCookies:boolean, cookieAllowlist:string[]}} s настройки
 * @param {boolean} priv частная вкладка — там сторонние cookie запрещены всегда
 */
function blockCookies(reqHost, topHost, s, priv) {
  if (!isThirdParty(reqHost, topHost)) return false;
  if (priv) return true;
  if (!s.blockThirdPartyCookies) return false;
  return !inSites(topHost, s.cookieAllowlist || []);
}

/** Заголовки без cookie: Cookie в запросе или Set-Cookie в ответе (регистр имени любой). */
function stripHeader(headers, name) {
  const out = {};
  let removed = false;
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === name) removed = true; else out[k] = v;
  }
  return { headers: out, removed };
}

// ---------- PIN частных вкладок ----------
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return { salt, hash };
}
function checkPin(pin, rec) {
  if (!rec || !rec.salt || !rec.hash) return false;
  const h = crypto.scryptSync(String(pin), rec.salt, 32);
  const want = Buffer.from(rec.hash, 'hex');
  return want.length === h.length && crypto.timingSafeEqual(h, want);
}

// ---------- разрешения ----------
/** Разрешения, которые не раскрывают ничего о человеке — даются без вопросов. */
const HARMLESS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'window-management']);
/** Спрашиваем у человека. */
const ASK = { media: 'камеру и микрофон', geolocation: 'местоположение', 'clipboard-read': 'чтение буфера обмена', openExternal: 'открыть внешнюю программу' };

function permissionName(permission, details) {
  if (permission !== 'media') return ASK[permission];
  const t = (details && details.mediaTypes) || [];
  if (t.includes('video') && t.includes('audio')) return 'камеру и микрофон';
  if (t.includes('video')) return 'камеру';
  if (t.includes('audio')) return 'микрофон';
  return 'камеру и микрофон';
}

module.exports = { SSO_SITES, isThirdParty, blockCookies, stripHeader, hashPin, checkPin, HARMLESS, ASK, permissionName, inSites, hostOf };
