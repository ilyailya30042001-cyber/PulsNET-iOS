'use strict';
// Блокировщик рекламы и трекеров — как в Android-версии:
// список доменов (StevenBlack/hosts, MIT) + фильтры EasyList и русский фильтр AdGuard (src/filters.js).
const fs = require('fs');
const path = require('path');
const { Filters, T } = require('./filters');

function parse(text) {
  const set = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const host = (parts.length > 1 ? parts[1] : parts[0]).toLowerCase();
    if (host && host.includes('.') && host !== 'localhost' && host !== '0.0.0.0') set.add(host);
  }
  return set;
}

function matches(set, host) {
  if (!host) return false;
  let h = host.toLowerCase();
  for (;;) {
    if (set.has(h)) return true;
    const i = h.indexOf('.');
    if (i < 0) return false;
    h = h.slice(i + 1);
    if (!h.includes('.')) return false;
  }
}

class Blocker {
  constructor(file, filterDir) {
    this.domains = new Set();
    try { this.domains = parse(fs.readFileSync(file, 'utf8')); } catch { /* без списка — ничего не блокируем */ }
    this.filters = new Filters();
    if (filterDir) {
      for (const name of ['easylist.txt', 'ru.txt']) {
        try { this.filters.add(fs.readFileSync(path.join(filterDir, name), 'utf8')); } catch { /* нет файла */ }
      }
    }
  }
  isBlocked(host) { return matches(this.domains, host); }
  get size() { return this.domains.size; }
  get rules() { return this.filters.networkCount + this.filters.cosmeticCount; }
  /** Подзапрос страницы — реклама или трекер? */
  shouldBlock(url, pageHost, types) { return this.filters.check(url, pageHost, types, h => this.isBlocked(h)); }
  /** Всплывающее окно — реклама? */
  isPopupAd(url, pageHost) { return this.filters.check(url, pageHost, T.POPUP, h => this.isBlocked(h)); }
  /** Переход вкладки на рекламу (правила $document и $popup). */
  isNavigationAd(url, pageHost) { return this.filters.check(url, pageHost, T.DOCUMENT | T.POPUP); }
  cosmeticCss(host, topHost, main) { try { return this.filters.cosmeticCss(host, topHost, main); } catch { return ''; } }
}

module.exports = { Blocker, parse, matches };
