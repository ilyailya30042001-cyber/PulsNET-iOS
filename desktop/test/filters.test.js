'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Filters, T } = require('../src/filters');
const { Blocker } = require('../src/blocker');

const f = (...rules) => { const x = new Filters(); x.add(rules.join('\n')); return x; };

test('host rules', () => {
  const x = f('||ads.example^', '||tracker.ru^$third-party');
  assert.ok(x.match('https://cdn.ads.example/a.js', 'site.ru', T.SCRIPT));
  assert.ok(!x.match('https://myads.example/a.js', 'site.ru', T.SCRIPT));
  assert.ok(x.match('https://tracker.ru/p', 'news.com', T.IMAGE));
  assert.ok(!x.match('https://tracker.ru/p', 'www.tracker.ru', T.IMAGE));
});

test('patterns, exceptions, types, regex', () => {
  const x = f('/banner/*/img^', '-ad-300x250.', '@@||site.ru/banner/ok/', '|https://bad.com/pop|', '/ads?id=$script',
    '||cdn.com/promo$domain=a.ru|~b.a.ru', '/\\/[0-9a-f]{32}\\.js$/$script');
  assert.ok(x.match('https://cdn.com/banner/42/img?x', 'a.ru', T.IMAGE));
  assert.ok(!x.match('https://cdn.com/banner/42/imgs', 'a.ru', T.IMAGE));
  assert.ok(x.match('https://x.com/i/top-ad-300x250.png', 'a.ru', T.IMAGE));
  assert.ok(!x.match('https://site.ru/banner/ok/img', 'site.ru', T.IMAGE));
  assert.ok(x.match('https://bad.com/pop', 'a.ru', T.SCRIPT));
  assert.ok(!x.match('https://bad.com/pop2', 'a.ru', T.SCRIPT));
  assert.ok(!x.match('https://q.com/ads?id=1', 'a.ru', T.IMAGE));
  assert.ok(x.match('https://q.com/ads?id=1', 'a.ru', T.SCRIPT));
  assert.ok(x.match('https://cdn.com/promo/1', 'www.a.ru', T.IMAGE));
  assert.ok(!x.match('https://cdn.com/promo/1', 'b.a.ru', T.IMAGE));
  assert.ok(x.match('https://z.com/0123456789abcdef0123456789abcdef.js', 'c.ru', T.SCRIPT));
});

test('popups and page exceptions', () => {
  const x = f('||popads.net^$popup', '||ads.com^', '@@||trusted.ru^$document', '@@||nohide.ru^$elemhide', '##.ad-box',
    '||a.com^$redirect=noopjs');
  assert.ok(x.isPopupBlocked('https://popads.net/x', 'film.ru'));
  assert.ok(!x.isPopupBlocked('https://ads.com/x', 'film.ru'));
  assert.ok(!x.match('https://ads.com/x.js', 'trusted.ru', T.SCRIPT));
  assert.strictEqual(x.cosmeticCss('nohide.ru', 'nohide.ru', true), '');
  assert.ok(!x.match('https://a.com/x.js', 's.ru', T.SCRIPT));
});

test('cosmetic', () => {
  const x = f('##.banner', 'site.ru##.sidebar-promo', '~site.ru##.promo', 'site.ru#@#.banner', 'lenta.*##.ad-top', '##div:has-text(Реклама)');
  const other = x.cosmeticCss('example.com', 'example.com', true);
  assert.ok(other.includes('.banner{display:none!important}') && other.includes('.promo{') && !other.includes('sidebar'));
  const s = x.cosmeticCss('www.site.ru', 'www.site.ru', true);
  assert.ok(s.includes('.sidebar-promo{') && !s.includes('.banner{') && !s.includes('.promo{display'));
  assert.ok(x.cosmeticCss('lenta.ru', 'lenta.ru', true).includes('.ad-top{'));
  assert.ok(!other.includes('has-text'));
});

test('real lists', () => {
  const b = new Blocker(path.join(__dirname, '..', 'assets', 'blocklist.txt'), path.join(__dirname, '..', 'assets', 'filters'));
  assert.ok(b.filters.networkCount > 50000 && b.filters.cosmeticCount > 20000, `${b.filters.networkCount}/${b.filters.cosmeticCount}`);
  assert.ok(b.shouldBlock('https://an.yandex.ru/system/context.js', 'news.ru', T.SCRIPT));
  assert.ok(b.shouldBlock('https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'news.ru', T.SCRIPT));
  assert.ok(b.shouldBlock('https://cdn.site.com/adfox/loader.js', 'lenta.ru', T.SCRIPT));
  assert.ok(!b.shouldBlock('https://www.youtube.com/s/player/base.js', 'www.youtube.com', T.SCRIPT));
  assert.ok(!b.shouldBlock('https://sun9-1.userapi.com/photo.jpg', 'vk.com', T.IMAGE));
  assert.ok(b.cosmeticCss('www.example.com', 'www.example.com', true).length > 100000);
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 20000; i++) b.shouldBlock('https://static.news.ru/js/app.123abc.js?v=' + (i % 7), 'news.ru', T.SCRIPT);
  const us = Number(process.hrtime.bigint() - t0) / 1000 / 20000;
  assert.ok(us < 200, `${us} µs`);
});
