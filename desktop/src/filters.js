'use strict';
// Движок фильтров Adblock Plus / uBlock / AdGuard (EasyList, русский фильтр AdGuard).
// Копия Android-версии (net/Filters.kt): сетевые правила, всплывающие окна, скрытие элементов.

const T = {
  SCRIPT: 1, IMAGE: 2, STYLESHEET: 4, SUBDOCUMENT: 8, XHR: 16, MEDIA: 32, FONT: 64, OTHER: 128,
  PING: 256, WEBSOCKET: 512, OBJECT: 1024, RESOURCES: 2047, POPUP: 2048, DOCUMENT: 4096,
  ELEMHIDE: 8192, GENERICHIDE: 16384,
};
T.UNKNOWN = T.SCRIPT | T.XHR | T.OTHER | T.PING | T.OBJECT | T.MEDIA | T.FONT;

// тип запроса Electron (details.resourceType) → маска
const ELECTRON_TYPES = {
  mainFrame: T.DOCUMENT, subFrame: T.SUBDOCUMENT, stylesheet: T.STYLESHEET, script: T.SCRIPT, image: T.IMAGE,
  font: T.FONT, object: T.OBJECT, xhr: T.XHR, ping: T.PING, cspReport: T.OTHER, media: T.MEDIA,
  webSocket: T.WEBSOCKET, other: T.UNKNOWN,
};

const TYPE_NAMES = {
  script: T.SCRIPT, image: T.IMAGE, stylesheet: T.STYLESHEET, css: T.STYLESHEET, subdocument: T.SUBDOCUMENT,
  frame: T.SUBDOCUMENT, xmlhttprequest: T.XHR, xhr: T.XHR, media: T.MEDIA, font: T.FONT, other: T.OTHER,
  ping: T.PING, beacon: T.PING, websocket: T.WEBSOCKET, object: T.OBJECT, 'object-subrequest': T.OBJECT,
  popup: T.POPUP, popunder: T.POPUP, document: T.DOCUMENT, doc: T.DOCUMENT,
  elemhide: T.ELEMHIDE, ehide: T.ELEMHIDE, generichide: T.GENERICHIDE, ghide: T.GENERICHIDE,
};
const IGNORED = new Set(['match-case', 'genericblock']);
const OPTIONS = /^~?[a-z0-9_-]+(=[^,]*)?(,~?[a-z0-9_-]+(=[^,]*)?)*$/;
const HOST_ONLY = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/;
const BAD_TOKENS = new Set(['http', 'https', 'www', 'com', 'js', 'html', 'net', 'org', 'ru']);
const COSMETIC = /^([^/|^$#]*?)(#@?[$%?^]?\??#|\$@?\$|#@?\+js|##\+js)(.*)$/;
const PROCEDURAL = [':has-text(', ':contains(', ':-abp-', ':xpath(', ':upward(', ':remove(', ':style(', ':matches-css',
  ':min-text-length', ':watch-attr', ':if(', ':if-not(', ':matches-path(', ':others(', ':matches-attr(',
  ':matches-prop(', ':nth-ancestor(', ':remove-attr', ':remove-class', ':shadow', ':spath(', ':matches-media(',
  ':properties(', ':matches-property('];
const SECOND_LEVEL = new Set(['co.uk', 'org.uk', 'com.ru', 'net.ru', 'org.ru', 'pp.ru', 'msk.ru', 'spb.ru', 'com.ua',
  'org.ua', 'co.jp', 'com.au', 'com.br', 'com.tr', 'co.kr', 'com.cn', 'com.kz', 'org.kz', 'co.il', 'com.by',
  'github.io', 'blogspot.com']);

const isTokenChar = c => (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 37; // a-z 0-9 %

function hostOf(url) {
  const i = url.indexOf('://');
  if (i <= 0) return null;
  let e = i + 3;
  while (e < url.length && !'/?#'.includes(url[e])) e++;
  let h = url.slice(i + 3, e);
  h = h.slice(h.lastIndexOf('@') + 1);
  if (h.startsWith('[')) return h.split(']')[0] + ']';
  h = h.split(':')[0].replace(/\.+$/, '');
  return h || null;
}

function parents(host) {
  const out = [];
  let h = host;
  for (;;) {
    out.push(h);
    const i = h.indexOf('.');
    if (i < 0) return out;
    h = h.slice(i + 1);
  }
}

function site(host) {
  const p = host.split('.');
  if (p.length <= 2) return host;
  const two = p.slice(-2).join('.');
  return SECOND_LEVEL.has(two) ? p.slice(-3).join('.') : two;
}

const thirdParty = (host, page) => !!page && site(host.toLowerCase()) !== site(page.toLowerCase());

function domainMatch(host, d) {
  if (d.endsWith('.*')) {
    const base = d.slice(0, -2);
    for (const p of parents(host)) {
      if (p.startsWith(base + '.') && p.length > base.length + 1) {
        const rest = p.slice(base.length + 1);
        if ((rest.match(/\./g) || []).length <= 1) return true;
      }
    }
    return false;
  }
  return host === d || host.endsWith('.' + d);
}
const inDomains = (host, list) => list.length > 0 && list.some(d => domainMatch(host, d));

function safeSelector(s) {
  return !!s.trim() && s.length < 2000 && !s.includes('{') && !s.includes('}') && !s.startsWith('+js') &&
    !s.startsWith('^') && !PROCEDURAL.some(p => s.includes(p)) && !s.includes('/*');
}
function safeCss(s) {
  const l = s.toLowerCase();
  return s.includes('{') && s.trimEnd().endsWith('}') && !l.includes('remove:') && !l.includes('@import') &&
    !l.includes('url(') && !l.includes('expression(') && !l.includes('</') && s.split('{').length === 2;
}

function toRegex(body, hostAnchor, startAnchor, endAnchor) {
  let s = hostAnchor ? '^[a-z][a-z0-9+.-]*:(?:\\/\\/)?(?:[^\\/?#]*\\.)?' : startAnchor ? '^' : '';
  for (const c of body) {
    if (c === '*') s += '.*';
    else if (c === '^') s += '(?:[^a-z0-9_.%-]|$)';
    else s += /[\p{L}\p{N}]/u.test(c) ? c : '\\' + c;
  }
  return endAnchor ? s + '$' : s;
}

function pickToken(body, leftAnchored, rightAnchored) {
  let best = null;
  let i = 0;
  const n = body.length;
  while (i < n) {
    if (!isTokenChar(body.charCodeAt(i))) { i++; continue; }
    const s = i;
    while (i < n && isTokenChar(body.charCodeAt(i))) i++;
    const leftOk = s === 0 ? leftAnchored : body[s - 1] !== '*';
    const rightOk = i === n ? rightAnchored : body[i] !== '*';
    if (!leftOk || !rightOk) continue;
    const t = body.slice(s, i);
    if (t.length < 2) continue;
    if (best === null || (BAD_TOKENS.has(best) && !BAD_TOKENS.has(t)) ||
      (t.length > best.length && (!BAD_TOKENS.has(t) || BAD_TOKENS.has(best)))) best = t;
  }
  return best;
}

class NetRule {
  constructor(text, exception, important, host, token, source, ignoreCase, types, party, include, exclude) {
    Object.assign(this, { text, exception, important, host, token, source, ignoreCase, types, party, include, exclude });
    this.re = undefined;
  }

  regex() {
    if (this.re !== undefined) return this.re;
    try { this.re = this.source == null ? null : new RegExp(this.source, this.ignoreCase ? 'i' : ''); } catch { this.re = null; }
    return this.re;
  }

  matches(r) {
    if ((this.types & r.types) === 0) return false;
    if (this.party === 1 && !r.thirdParty) return false;
    if (this.party === 2 && r.thirdParty) return false;
    if (this.include.length && !inDomains(r.pageHost, this.include)) return false;
    if (this.exclude.length && inDomains(r.pageHost, this.exclude)) return false;
    if (this.host != null) return r.host === this.host || r.host.endsWith('.' + this.host);
    const re = this.regex();
    return re ? re.test(r.url) : false;
  }

  static parse(line) {
    let s = line;
    const exception = s.startsWith('@@');
    if (exception) s = s.slice(2);
    let opts = '';
    const d = s.lastIndexOf('$');
    if (d >= 0) {
      const tail = s.slice(d + 1);
      if (OPTIONS.test(tail)) { opts = tail; s = s.slice(0, d); }
    }
    let types = 0, negTypes = 0, party = 0, important = false, include = [], exclude = [];
    if (opts) for (const o of opts.split(',')) {
      const neg = o.startsWith('~');
      const name = o.replace(/^~/, '').split('=')[0];
      const value = o.includes('=') ? o.slice(o.indexOf('=') + 1) : '';
      if (name === 'third-party' || name === '3p') party = neg ? 2 : 1;
      else if (name === 'first-party' || name === '1p' || name === 'strict1p') party = neg ? 1 : 2;
      else if (name === 'strict3p') party = 1;
      else if (name === 'important') important = true;
      else if (name === 'all') types |= T.RESOURCES | T.POPUP | T.DOCUMENT;
      else if (name === 'domain' || name === 'from') {
        const list = value.toLowerCase().split('|').filter(Boolean);
        include = list.filter(x => !x.startsWith('~'));
        exclude = list.filter(x => x.startsWith('~')).map(x => x.slice(1));
      } else if (name in TYPE_NAMES) { if (neg) negTypes |= TYPE_NAMES[name]; else types |= TYPE_NAMES[name]; }
      else if (IGNORED.has(name)) { /* не важно */ }
      else return null; // redirect, removeparam, csp, replace…
    }
    if (types === 0) types = T.RESOURCES;
    types &= ~negTypes;
    if (types === 0) return null;
    if (!s || s === '*' || s === '|' || s === '||') {
      if (!include.length) return null;
      s = '*';
    }
    if (s.length > 2 && s.startsWith('/') && s.endsWith('/'))
      return new NetRule(line, exception, important, null, null, s.slice(1, -1), true, types, party, include, exclude);
    s = s.toLowerCase();
    const hostAnchor = s.startsWith('||');
    const startAnchor = !hostAnchor && s.startsWith('|');
    let body = hostAnchor ? s.slice(2) : startAnchor ? s.slice(1) : s;
    const endAnchor = body.endsWith('|');
    if (endAnchor) body = body.slice(0, -1);
    if (hostAnchor && !endAnchor) {
      const h = body.endsWith('^') ? body.slice(0, -1) : body;
      const plain = body.endsWith('^') || /^[a-z]+$/.test(h.slice(h.lastIndexOf('.') + 1));
      if (plain && HOST_ONLY.test(h)) return new NetRule(line, exception, important, h, null, null, false, types, party, include, exclude);
    }
    const token = pickToken(body, hostAnchor || startAnchor, endAnchor);
    return new NetRule(line, exception, important, null, token, toRegex(body, hostAnchor, startAnchor, endAnchor), false, types, party, include, exclude);
  }
}

class Filters {
  constructor() {
    this.block = { host: new Map(), token: new Map(), generic: [] };
    this.allow = { host: new Map(), token: new Map(), generic: [] };
    this.genericHide = new Set();
    this.genericHideExcluded = [];
    this.genericUnhide = new Set();
    this.specificHide = new Map();
    this.specificUnhide = new Map();
    this.specificCss = new Map();
    this.genericCss = [];
    this.networkCount = 0;
    this.cosmeticCount = 0;
    this.cssCache = null;
    this.flagsCache = new Map();
  }

  add(text) {
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line[0] === '!' || line[0] === '[') continue;
      try { this.addLine(line); } catch { /* пропускаем непонятное правило */ }
    }
    this.cssCache = null;
    this.flagsCache.clear();
  }

  addLine(line) {
    const cos = COSMETIC.exec(line);
    if (cos) return this.addCosmetic(cos[1], cos[2], cos[3]);
    const rule = NetRule.parse(line);
    if (!rule) return;
    this.networkCount++;
    const idx = rule.exception ? this.allow : this.block;
    const push = (map, key) => { const l = map.get(key); if (l) l.push(rule); else map.set(key, [rule]); };
    if (rule.host != null) push(idx.host, rule.host);
    else if (rule.token != null) push(idx.token, rule.token);
    else idx.generic.push(rule);
  }

  addCosmetic(domainsPart, sep, body) {
    if (domainsPart.startsWith('[')) return;
    const domains = domainsPart.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    const include = domains.filter(x => !x.startsWith('~'));
    const exclude = domains.filter(x => x.startsWith('~')).map(x => x.slice(1));
    const push = (map, key, v) => { const l = map.get(key); if (l) l.push(v); else map.set(key, [v]); };
    if (sep === '##') {
      if (!safeSelector(body)) return;
      this.cosmeticCount++;
      if (!include.length && !exclude.length) this.genericHide.add(body);
      else if (!include.length) this.genericHideExcluded.push([body, exclude]);
      else include.forEach(d => push(this.specificHide, d, [body, exclude]));
    } else if (sep === '#@#') {
      if (!include.length) this.genericUnhide.add(body);
      else include.forEach(d => { let s = this.specificUnhide.get(d); if (!s) this.specificUnhide.set(d, s = new Set()); s.add(body); });
    } else if (sep === '#$#') {
      if (!safeCss(body)) return;
      this.cosmeticCount++;
      if (!include.length) { if (!exclude.length) this.genericCss.push(body); }
      else include.forEach(d => push(this.specificCss, d, body));
    }
  }

  find(req, idx) {
    let h = req.host;
    for (;;) {
      const l = idx.host.get(h);
      if (l) for (const r of l) if (r.matches(req)) return r;
      const i = h.indexOf('.');
      if (i < 0) break;
      h = h.slice(i + 1);
    }
    const u = req.url;
    const n = u.length;
    let i = 0;
    while (i < n) {
      if (!isTokenChar(u.charCodeAt(i))) { i++; continue; }
      const s = i;
      while (i < n && isTokenChar(u.charCodeAt(i))) i++;
      const l = idx.token.get(u.slice(s, i));
      if (l) for (const r of l) if (r.matches(req)) return r;
    }
    for (const r of idx.generic) if (r.matches(req)) return r;
    return null;
  }

  /** Блокировать запрос? extraBlocked(host) — общий список доменов; исключения @@ действуют и на него. */
  check(url, pageHost, types, extraBlocked = () => false) {
    const u = url.toLowerCase();
    const host = hostOf(u);
    if (!host) return false;
    const page = (pageHost || '').toLowerCase();
    if (page && (this.pageFlags(page) & T.DOCUMENT)) return false;
    const req = { url: u, host, pageHost: page, types, thirdParty: thirdParty(host, page) };
    const block = this.find(req, this.block);
    if (!block && !extraBlocked(host)) return false;
    if (block && block.important) return true;
    return !this.find(req, this.allow);
  }

  match(url, pageHost, types) { return this.check(url, pageHost, types); }
  isPopupBlocked(url, pageHost) { return this.check(url, pageHost, T.POPUP); }

  pageFlags(pageHost) {
    const h = pageHost.toLowerCase();
    if (this.flagsCache.has(h)) return this.flagsCache.get(h);
    const url = `https://${h}/`;
    let flags = 0;
    for (const t of [T.DOCUMENT, T.ELEMHIDE, T.GENERICHIDE])
      if (this.find({ url, host: h, pageHost: h, types: t, thirdParty: false }, this.allow)) flags |= t;
    if (flags & T.DOCUMENT) flags |= T.ELEMHIDE;
    if (this.flagsCache.size > 200) this.flagsCache.clear();
    this.flagsCache.set(h, flags);
    return flags;
  }

  genericBlock() {
    if (this.cssCache == null) {
      const parts = [];
      for (const sel of this.genericHide) if (!this.genericUnhide.has(sel)) parts.push(sel + '{display:none!important}');
      this.cssCache = parts.join('\n') + '\n';
    }
    return this.cssCache;
  }

  /** CSS для документа host на вкладке topHost; main — главный документ (только туда общие правила). */
  cosmeticCss(host, topHost, main) {
    const h = host.toLowerCase();
    const top = (topHost || h).toLowerCase();
    const flags = this.pageFlags(top) | (h !== top ? this.pageFlags(h) : 0);
    if (flags & T.ELEMHIDE) return '';
    const chain = parents(h);
    const unhide = new Set();
    for (const d of chain) { const s = this.specificUnhide.get(d); if (s) s.forEach(x => unhide.add(x)); }
    let out = '';
    const hide = sel => { out += sel + '{display:none!important}\n'; };
    if (main && !(flags & T.GENERICHIDE)) {
      if (!unhide.size) out += this.genericBlock();
      else for (const sel of this.genericHide) if (!this.genericUnhide.has(sel) && !unhide.has(sel)) hide(sel);
      for (const [sel, ex] of this.genericHideExcluded)
        if (!this.genericUnhide.has(sel) && !unhide.has(sel) && !inDomains(h, ex)) hide(sel);
      for (const css of this.genericCss) out += css + '\n';
    }
    for (const d of chain) {
      (this.specificHide.get(d) || []).forEach(([sel, ex]) => { if (!unhide.has(sel) && !inDomains(h, ex)) hide(sel); });
      (this.specificCss.get(d) || []).forEach(css => { out += css + '\n'; });
      const dot = d.indexOf('.');
      if (dot > 0) (this.specificHide.get(d.slice(0, dot) + '.*') || []).forEach(([sel, ex]) => { if (!unhide.has(sel) && !inDomains(h, ex)) hide(sel); });
    }
    return out;
  }
}

module.exports = { Filters, NetRule, T, ELECTRON_TYPES, hostOf, site, thirdParty, parents };
