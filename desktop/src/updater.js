'use strict';
// Проверка обновлений PulsNET.
// На сервере лежат только статичные файлы: version.json, его подпись version.json.sig и установщики.
// Подпись (ECDSA P-256 / SHA-256) проверяется открытым ключом, вшитым ниже; закрытый ключ есть только
// у владельца и на сервер не кладётся. Скачанный установщик проверяется по SHA-256 из подписанного
// version.json. Поэтому даже со взломанного сервера подсунуть чужую программу нельзя.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BASE = 'https://pulsremont.ru/pulsnet/';
const PUBLIC_KEY = crypto.createPublicKey({
  key: Buffer.from('MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEAvc4RUUbED9IzH1uRcFEFOw17BZc/djBe2n8bB6QXR/Xkbb4YHFvwIU9AUd/Wm9GtXokc2SFGWxEnV/bJfuJxg==', 'base64'),
  format: 'der', type: 'spki',
});
const MAX_MANIFEST = 64 * 1024;
const MAX_FILE = 600 * 1024 * 1024;
const NAME = /^[A-Za-z0-9._-]{1,120}$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** 1.10.2 < 1.11.0; нечисловые части считаются нулём. */
function compareVersions(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Подпись version.json верна? body — Buffer, sig — текст base64. */
function verifyManifest(body, sig, key = PUBLIC_KEY) {
  try { return crypto.verify('sha256', body, key, Buffer.from(String(sig).trim(), 'base64')); } catch { return false; }
}

/**
 * Что предложить этой программе: { version, notes, file } или null, если обновления нет.
 * platform — 'win32' | 'darwin', arch — 'x64' | 'ia32' | 'arm64'.
 */
function pickUpdate(manifest, platform, arch, current) {
  const entry = platform === 'win32' ? manifest.windows : platform === 'darwin' ? manifest.macos : null;
  if (!entry || typeof entry.version !== 'string' || !entry.files) return null;
  if (compareVersions(entry.version, current) <= 0) return null;
  const f = entry.files[arch] || (platform === 'darwin' ? entry.files.x64 : null); // Intel-сборка идёт и на Apple Silicon (Rosetta)
  if (!f || !NAME.test(f.name) || !HEX64.test(f.sha256) || !(f.size > 0 && f.size <= MAX_FILE)) return null;
  return { version: entry.version, notes: String(entry.notes || '').slice(0, 2000), file: { name: f.name, size: f.size, sha256: f.sha256 } };
}

/** Ответ пришёл именно с нашего адреса (после перенаправлений тоже). */
function sameOrigin(url) {
  try { const u = new URL(url); const b = new URL(BASE); return u.protocol === 'https:' && u.host === b.host && u.pathname.startsWith(b.pathname); } catch { return false; }
}

async function readLimited(res, limit) {
  const len = Number(res.headers.get('content-length') || 0);
  if (len > limit) throw new Error('слишком большой ответ');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > limit) throw new Error('слишком большой ответ');
  return buf;
}

/** fetch — функция как у session.fetch. Возвращает { update } или { upToDate } или бросает ошибку. */
async function check(fetch, { platform, arch, current, key = PUBLIC_KEY }) {
  const opts = { cache: 'no-store', signal: AbortSignal.timeout(15000) };
  const [r1, r2] = await Promise.all([fetch(BASE + 'version.json', opts), fetch(BASE + 'version.json.sig', opts)]);
  for (const r of [r1, r2]) {
    if (!r.ok) throw new Error('сервер ответил ' + r.status);
    if (!sameOrigin(r.url || BASE)) throw new Error('ответ пришёл с чужого адреса');
  }
  const body = await readLimited(r1, MAX_MANIFEST);
  const sig = (await readLimited(r2, 4096)).toString('utf8');
  if (!verifyManifest(body, sig, key)) throw new Error('подпись не сходится — файл обновления подменён или повреждён');
  const manifest = JSON.parse(body.toString('utf8'));
  if (manifest.schema !== 1) throw new Error('неизвестный формат');
  const update = pickUpdate(manifest, platform, arch, current);
  return update ? { update } : { upToDate: true };
}

/**
 * Скачивает установщик в dir, по пути считает SHA-256; onProgress(доля 0..1).
 * Файл с неверной суммой или размером удаляется. Возвращает путь к проверенному файлу.
 */
async function download(fetch, file, dir, onProgress = () => {}, signal) {
  if (!NAME.test(file.name)) throw new Error('недопустимое имя файла');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file.name);
  const part = dest + '.part';
  const r = await fetch(BASE + encodeURIComponent(file.name), { cache: 'no-store', signal });
  if (!r.ok) throw new Error('сервер ответил ' + r.status);
  if (!sameOrigin(r.url || BASE)) throw new Error('файл пришёл с чужого адреса');
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  let got = 0;
  try {
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (got > file.size) throw new Error('файл больше, чем указано');
      hash.update(value);
      if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
      onProgress(got / file.size);
    }
    await new Promise((res, rej) => out.end(err => (err ? rej(err) : res())));
    if (got !== file.size) throw new Error('файл скачался не полностью');
    if (hash.digest('hex') !== file.sha256) throw new Error('контрольная сумма не сходится — файл повреждён или подменён');
    fs.renameSync(part, dest);
    return dest;
  } catch (e) {
    out.destroy();
    fs.rmSync(part, { force: true });
    throw e;
  }
}

module.exports = { BASE, compareVersions, verifyManifest, pickUpdate, sameOrigin, check, download };
