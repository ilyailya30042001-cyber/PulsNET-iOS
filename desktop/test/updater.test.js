'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const u = require('../src/updater');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const sign = buf => crypto.sign('sha256', buf, privateKey).toString('base64');

function fakeFetch(files) {
  return async (url) => {
    const name = decodeURIComponent(url.slice(u.BASE.length));
    const body = files[name];
    if (body === undefined) return { ok: false, status: 404, url, headers: new Map() };
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    return {
      ok: true, status: 200, url, headers: { get: () => String(buf.length) },
      arrayBuffer: async () => buf,
      body: { getReader() { let done = false; return { read: async () => (done ? { done: true } : (done = true, { done: false, value: new Uint8Array(buf) })) }; } },
    };
  };
}

const exe = Buffer.from('fake installer');
const manifest = {
  schema: 1,
  windows: { version: '1.12.0', notes: 'новое', files: { x64: { name: 'PulsNET-Setup-1.12.0.exe', size: exe.length, sha256: crypto.createHash('sha256').update(exe).digest('hex') } } },
  macos: { version: '1.12.0', files: { x64: { name: 'mac.zip', size: 10, sha256: 'a'.repeat(64) } } },
};

test('сравнение версий', () => {
  assert.equal(u.compareVersions('1.10.2', '1.11.0'), -1);
  assert.equal(u.compareVersions('1.12.0', '1.12'), 0);
  assert.equal(u.compareVersions('2.0', '1.99.9'), 1);
});

test('выбор обновления под платформу', () => {
  assert.equal(u.pickUpdate(manifest, 'win32', 'x64', '1.11.0').version, '1.12.0');
  assert.equal(u.pickUpdate(manifest, 'win32', 'x64', '1.12.0'), null);
  assert.equal(u.pickUpdate(manifest, 'win32', 'ia32', '1.11.0'), null); // нет 32-битного файла
  assert.equal(u.pickUpdate(manifest, 'darwin', 'arm64', '1.11.0').file.name, 'mac.zip'); // Intel через Rosetta
  const bad = JSON.parse(JSON.stringify(manifest)); bad.windows.files.x64.name = '../evil.exe';
  assert.equal(u.pickUpdate(bad, 'win32', 'x64', '1.0.0'), null);
});

test('подписанный version.json принимается, подменённый — нет', async () => {
  const body = Buffer.from(JSON.stringify(manifest));
  const ok = await u.check(fakeFetch({ 'version.json': body, 'version.json.sig': sign(body) }), { platform: 'win32', arch: 'x64', current: '1.11.0', key: publicKey });
  assert.equal(ok.update.version, '1.12.0');
  const evil = Buffer.from(JSON.stringify({ ...manifest, windows: { ...manifest.windows, version: '9.9.9' } }));
  await assert.rejects(u.check(fakeFetch({ 'version.json': evil, 'version.json.sig': sign(body) }), { platform: 'win32', arch: 'x64', current: '1.11.0', key: publicKey }), /подпись/);
  // встроенный ключ не принимает подпись чужим ключом
  await assert.rejects(u.check(fakeFetch({ 'version.json': body, 'version.json.sig': sign(body) }), { platform: 'win32', arch: 'x64', current: '1.11.0' }), /подпись/);
});

test('ответ с чужого адреса отвергается', () => {
  assert.equal(u.sameOrigin('https://pulsremont.ru/pulsnet/version.json'), true);
  assert.equal(u.sameOrigin('https://evil.example/pulsnet/version.json'), false);
  assert.equal(u.sameOrigin('http://pulsremont.ru/pulsnet/version.json'), false);
  assert.equal(u.sameOrigin('https://pulsremont.ru/crm/x'), false);
});

test('скачивание проверяет SHA-256', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upd-'));
  const f = manifest.windows.files.x64;
  const p = await u.download(fakeFetch({ [f.name]: exe }), f, dir);
  assert.equal(fs.readFileSync(p, 'utf8'), 'fake installer');
  await assert.rejects(u.download(fakeFetch({ [f.name]: Buffer.from('fake installeR') }), f, dir), /контрольная сумма/);
  assert.equal(fs.existsSync(path.join(dir, f.name + '.part')), false);
});
