'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { candidates, sniff, toDataUrl, MAX_BYTES } = require('../src/favicon');

test('варианты значка: от сайта, затем /favicon.ico', () => {
  assert.deepStrictEqual(candidates(['https://a.ru/i.png', 'javascript:alert(1)', 'https://a.ru/i.png'], 'https://a.ru/p/q?x=1'),
    ['https://a.ru/i.png', 'https://a.ru/favicon.ico']);
  assert.deepStrictEqual(candidates(undefined, 'http://b.ru/'), ['http://b.ru/favicon.ico']);
  assert.deepStrictEqual(candidates([], 'about:blank'), []);
  assert.strictEqual(candidates(Array(10).fill(0).map((_, i) => `https://c.ru/${i}.png`), 'https://c.ru/').length, 7);
});

test('тип картинки по байтам', () => {
  assert.strictEqual(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), 'image/png');
  assert.strictEqual(sniff(Buffer.from([0, 0, 1, 0, 1, 0])), 'image/x-icon');
  assert.strictEqual(sniff(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.strictEqual(sniff(Buffer.from('GIF89a')), 'image/gif');
  assert.strictEqual(sniff(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.strictEqual(sniff(Buffer.from('\uFEFF  <svg xmlns="http://www.w3.org/2000/svg"/>')), 'image/svg+xml');
  assert.strictEqual(sniff(Buffer.from('<?xml version="1.0"?><svg/>')), 'image/svg+xml');
  // страница 404 вместо картинки — не значок
  assert.strictEqual(sniff(Buffer.from('<!doctype html><title>404</title>')), null);
});

test('data: URL только для картинок разумного размера', () => {
  assert.match(toDataUrl(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2])), /^data:image\/png;base64,/);
  assert.strictEqual(toDataUrl(Buffer.from('<html>')), null);
  assert.strictEqual(toDataUrl(Buffer.alloc(MAX_BYTES + 1, 0x89)), null);
});
