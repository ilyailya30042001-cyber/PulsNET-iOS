'use strict';
const test = require('node:test');
const assert = require('node:assert');
const p = require('../src/privacy');

const S = { blockThirdPartyCookies: true, cookieAllowlist: p.SSO_SITES };

test('сторонний / свой сайт', () => {
  assert.equal(p.isThirdParty('cdn.example.com', 'www.example.com'), false);
  assert.equal(p.isThirdParty('mc.yandex.ru', 'shop.example.com'), true);
  assert.equal(p.isThirdParty('shop.co.uk', 'other.co.uk'), true);
  // один владелец — не сторонний (вход в YouTube через google.com)
  assert.equal(p.isThirdParty('accounts.google.com', 'www.youtube.com'), false);
  assert.equal(p.isThirdParty('login.vk.ru', 'vk.com'), false);
  assert.equal(p.isThirdParty('doubleclick.net', 'www.youtube.com'), true);
  assert.equal(p.isThirdParty('', 'a.com'), false);
});

test('когда резать cookie', () => {
  assert.equal(p.blockCookies('mc.yandex.ru', 'shop.example.com', S, false), true);
  assert.equal(p.blockCookies('static.example.com', 'example.com', S, false), false);
  // сайт в исключениях (вход через второй домен)
  assert.equal(p.blockCookies('id.vk.ru', 'gosuslugi.ru', S, false), false);
  assert.equal(p.blockCookies('esia.gosuslugi.ru', 'www.gosuslugi.ru', S, false), false);
  // выключено — не режем, но в частной вкладке режем всегда
  const off = { blockThirdPartyCookies: false, cookieAllowlist: [] };
  assert.equal(p.blockCookies('mc.yandex.ru', 'shop.example.com', off, false), false);
  assert.equal(p.blockCookies('mc.yandex.ru', 'gosuslugi.ru', S, true), true);
});

test('заголовки без cookie', () => {
  const r = p.stripHeader({ Cookie: 'a=1', Accept: '*/*' }, 'cookie');
  assert.deepEqual(r.headers, { Accept: '*/*' });
  assert.equal(r.removed, true);
  assert.deepEqual(p.stripHeader({ 'set-cookie': ['x=1'], 'content-type': ['text/html'] }, 'set-cookie').headers, { 'content-type': ['text/html'] });
});

test('PIN', () => {
  const rec = p.hashPin('4815');
  assert.ok(rec.salt && rec.hash && !JSON.stringify(rec).includes('4815'));
  assert.equal(p.checkPin('4815', rec), true);
  assert.equal(p.checkPin('4816', rec), false);
  assert.equal(p.checkPin('4815', null), false);
});

test('разрешения', () => {
  assert.equal(p.permissionName('media', { mediaTypes: ['video'] }), 'камеру');
  assert.equal(p.permissionName('media', { mediaTypes: ['audio'] }), 'микрофон');
  assert.equal(p.permissionName('geolocation'), 'местоположение');
  assert.equal(p.permissionName('notifications'), undefined);
  assert.ok(p.HARMLESS.has('fullscreen') && !p.HARMLESS.has('notifications'));
});
