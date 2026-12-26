'use strict';
// Значок сайта для вкладки: варианты, которые передал сайт, а если их нет — /favicon.ico.
// Загружается в main через сессию вкладки (через VPN и с cookie сайта), в окно уходит data: URL.

const MAX_BYTES = 300 * 1024;

/** Адреса, которые стоит попробовать, по порядку: от сайта (до 6), затем /favicon.ico страницы. */
function candidates(list, pageUrl) {
  const out = [];
  for (const u of Array.isArray(list) ? list : []) {
    const s = String(u || '');
    if (/^https?:\/\//i.test(s) || /^data:image\//i.test(s)) out.push(s);
    if (out.length >= 6) break;
  }
  try {
    const p = new URL(pageUrl);
    if (/^https?:$/.test(p.protocol)) out.push(new URL('/favicon.ico', p).toString());
  } catch { /* не адрес */ }
  return [...new Set(out)];
}

/** Тип картинки по первым байтам (сервер часто присылает неверный Content-Type или страницу 404). */
function sniff(buf) {
  if (!buf || buf.length < 4) return null;
  const b = buf;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x00 && b[1] === 0x00 && (b[2] === 0x01 || b[2] === 0x02) && b[3] === 0x00) return 'image/x-icon';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  const head = b.toString('utf8', 0, Math.min(b.length, 512)).replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return null;
}

/** data: URL картинки или null, если это не картинка или она слишком большая. */
function toDataUrl(buf) {
  if (!buf || !buf.length || buf.length > MAX_BYTES) return null;
  const mime = sniff(buf);
  return mime ? `data:${mime};base64,${buf.toString('base64')}` : null;
}

module.exports = { candidates, sniff, toDataUrl, MAX_BYTES };
