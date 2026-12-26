'use strict';
// Разбор ключей и подписок — перенос KeyParser.kt из Android-версии.
// vless://, vmess://, trojan://, ss://, socks(5)://, http(s)://, wireguard:// (wg://),
// конфиг WireGuard ([Interface]/[Peer]), host:port[:user:pass], JSON-конфиги Xray, подписки (в т.ч. base64).

const crypto = require('crypto');

function newId() { return crypto.randomBytes(8).toString('hex'); }

function profile(fields) {
  return Object.assign({
    id: newId(), name: '', type: 'HTTP', host: '', port: 0,
    username: '', password: '', uuid: '', method: '', flow: '',
    network: 'tcp', security: 'none', sni: '', fingerprint: '', alpn: '', allowInsecure: false,
    publicKey: '', shortId: '', spiderX: '', path: '', hostHeader: '', serviceName: '', headerType: '', mode: '',
    wgPrivateKey: '', wgPeerPublicKey: '', wgPreSharedKey: '', wgAddress: '', wgMtu: 1420, wgReserved: '',
    outboundJson: '', subId: null, raw: '',
  }, fields);
}

function isSubscriptionUrl(text) {
  const t = text.trim();
  if (/[\n ]/.test(t)) return false;
  if (!/^https?:\/\//i.test(t)) return false;
  const after = t.replace(/^https?:\/\//i, '');
  const authority = after.split('/')[0].split('?')[0].split('#')[0];
  const path = after.slice(authority.length);
  return path.replace(/^\/+|\/+$/g, '') !== '' || (!authority.includes('@') && !/:\d+$/.test(authority));
}

function b64(s) {
  const c = String(s).trim().replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  if (!c) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(c)) return null;
  try {
    const out = Buffer.from(c + '='.repeat((4 - c.length % 4) % 4), 'base64').toString('utf8');
    return out.includes('�') ? null : out;
  } catch { return null; }
}

function pct(s) {
  try { return decodeURIComponent(s.replace(/\+/g, '%2B')); } catch { return s; }
}

function query(q) {
  const m = {};
  q.split('&').filter(Boolean).forEach(kv => {
    const i = kv.indexOf('=');
    m[i < 0 ? kv : kv.slice(0, i)] = i < 0 ? '' : pct(kv.slice(i + 1));
  });
  return m;
}

function v(p, ...keys) {
  for (const k of keys) if (p[k]) return p[k];
  return '';
}

function hostPort(s) {
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    return [s.slice(1, end), parseInt(s.slice(end + 2), 10)];
  }
  const i = s.lastIndexOf(':');
  if (i <= 0) throw new Error('нет порта');
  const port = parseInt(s.slice(i + 1), 10);
  if (!(port > 0)) throw new Error('неверный порт');
  return [s.slice(0, i), port];
}

function split(link) {
  let rest = link.slice(link.indexOf('://') + 3);
  let name = '';
  let i = rest.indexOf('#');
  if (i >= 0) { name = pct(rest.slice(i + 1)); rest = rest.slice(0, i); }
  let params = {};
  i = rest.indexOf('?');
  if (i >= 0) { params = query(rest.slice(i + 1)); rest = rest.slice(0, i); }
  rest = rest.replace(/\/+$/, '');
  const at = rest.lastIndexOf('@');
  const user = at >= 0 ? rest.slice(0, at) : '';
  const [host, port] = hostPort(at >= 0 ? rest.slice(at + 1) : rest);
  return { user, host, port, params, name };
}

function withTransport(pr, p, defaultSecurity = 'none') {
  const net = v(p, 'type', 'net') || 'tcp';
  return Object.assign(pr, {
    network: net,
    security: v(p, 'security') || defaultSecurity,
    sni: v(p, 'sni', 'peer', 'serverName'),
    fingerprint: v(p, 'fp'),
    alpn: v(p, 'alpn'),
    allowInsecure: ['1', 'true'].includes(v(p, 'allowInsecure', 'insecure')),
    publicKey: v(p, 'pbk', 'publicKey'),
    shortId: v(p, 'sid', 'shortId'),
    spiderX: v(p, 'spx', 'spiderX'),
    path: v(p, 'path', 'seed'),
    hostHeader: v(p, 'host'),
    serviceName: v(p, 'serviceName', 'service_name') || (net === 'grpc' ? v(p, 'path') : ''),
    headerType: v(p, 'headerType'),
    mode: v(p, 'mode'),
    flow: v(p, 'flow'),
  });
}

function parseVless(link) {
  const u = split(link);
  return withTransport(profile({ name: u.name || `VLESS ${u.host}`, type: 'VLESS', host: u.host, port: u.port,
    uuid: pct(u.user), method: v(u.params, 'encryption') || 'none', raw: link }), u.params);
}

function parseTrojan(link) {
  const u = split(link);
  return withTransport(profile({ name: u.name || `Trojan ${u.host}`, type: 'TROJAN', host: u.host, port: u.port,
    password: pct(u.user), raw: link }), u.params, 'tls');
}

function parseVmess(link) {
  const body = link.slice(link.indexOf('://') + 3).split('#')[0];
  const decoded = b64(body);
  if (!decoded || !decoded.trim().startsWith('{')) {
    const u = split(link);
    return withTransport(profile({ name: u.name || `VMess ${u.host}`, type: 'VMESS', host: u.host, port: u.port,
      uuid: pct(u.user), method: v(u.params, 'encryption', 'security') || 'auto', raw: link }), u.params);
  }
  const j = JSON.parse(decoded);
  const s = k => (j[k] == null ? '' : String(j[k]));
  const net = s('net') || 'tcp';
  const tls = s('tls');
  return profile({
    name: s('ps') || `VMess ${s('add')}`, type: 'VMESS', host: s('add'), port: parseInt(s('port'), 10),
    uuid: s('id'), method: s('scy') || 'auto', network: net,
    security: (tls === 'tls' || tls === 'reality') ? tls : 'none',
    sni: s('sni'), fingerprint: s('fp'), alpn: s('alpn'), path: s('path'), hostHeader: s('host'),
    serviceName: net === 'grpc' ? s('path') : '', headerType: s('type') !== 'none' ? s('type') : '', raw: link,
  });
}

function parseShadowsocks(link) {
  let rest = link.slice(link.indexOf('://') + 3);
  let name = '';
  const h = rest.indexOf('#');
  if (h >= 0) { name = pct(rest.slice(h + 1)); rest = rest.slice(0, h); }
  rest = rest.split('?')[0].replace(/\/+$/, '');
  let method, password, hp;
  if (!rest.includes('@')) {
    const dec = b64(rest);
    if (!dec) throw new Error('bad ss');
    const at = dec.lastIndexOf('@');
    const mp = dec.slice(0, at);
    method = mp.slice(0, mp.indexOf(':')); password = mp.slice(mp.indexOf(':') + 1); hp = dec.slice(at + 1);
  } else {
    const at = rest.lastIndexOf('@');
    const userRaw = pct(rest.slice(0, at));
    const user = userRaw.includes(':') ? userRaw : b64(userRaw);
    if (!user) throw new Error('bad ss user');
    method = user.slice(0, user.indexOf(':')); password = user.slice(user.indexOf(':') + 1); hp = rest.slice(at + 1);
  }
  const [host, port] = hostPort(hp);
  return profile({ name: name || `SS ${host}`, type: 'SHADOWSOCKS', host, port, method, password, raw: link });
}

function parseSocks(link) {
  const u = split(link);
  let user = pct(u.user);
  if (user && !user.includes(':')) user = b64(user) || user;
  const i = user.indexOf(':');
  return profile({ name: u.name || `SOCKS5 ${u.host}`, type: 'SOCKS', host: u.host, port: u.port,
    username: i >= 0 ? user.slice(0, i) : '', password: i >= 0 ? user.slice(i + 1) : '' });
}

function parseHttp(link, tls) {
  const u = split(link);
  const user = pct(u.user);
  const i = user.indexOf(':');
  return profile({ name: u.name || `${tls ? 'HTTPS' : 'HTTP'} ${u.host}`, type: tls ? 'HTTPS' : 'HTTP', host: u.host, port: u.port,
    username: i >= 0 ? user.slice(0, i) : user, password: i >= 0 ? user.slice(i + 1) : '' });
}

function parsePlain(s) {
  const parts = s.split(':');
  if (parts.length !== 2 && parts.length !== 4) return null;
  const port = parseInt(parts[1], 10);
  if (!(port > 0) || String(port) !== parts[1]) return null;
  return profile({ name: `HTTP ${parts[0]}`, type: 'HTTP', host: parts[0], port, username: parts[2] || '', password: parts[3] || '' });
}

function parseWireGuardLink(link) {
  const u = split(link);
  return profile({ name: u.name || `WireGuard ${u.host}`, type: 'WIREGUARD', host: u.host, port: u.port,
    wgPrivateKey: pct(u.user),
    wgPeerPublicKey: v(u.params, 'publickey', 'publicKey', 'public_key', 'peer'),
    wgPreSharedKey: v(u.params, 'presharedkey', 'preSharedKey', 'psk'),
    wgAddress: v(u.params, 'address', 'ip'),
    wgMtu: parseInt(v(u.params, 'mtu'), 10) || 1420,
    wgReserved: v(u.params, 'reserved'), raw: link });
}

function parseWireGuardConf(text) {
  const values = {};
  let section = '';
  text.split(/\r?\n/).forEach(line => {
    const l = line.split('#')[0].trim();
    if (l.startsWith('[')) section = l.replace(/[[\]]/g, '').toLowerCase();
    else if (l.includes('=')) {
      const i = l.indexOf('=');
      values[`${section}.${l.slice(0, i).trim().toLowerCase()}`] = l.slice(i + 1).trim();
    }
  });
  if (!values['peer.endpoint']) throw new Error('нет Endpoint');
  const [host, port] = hostPort(values['peer.endpoint']);
  if (!values['interface.privatekey']) throw new Error('нет PrivateKey');
  if (!values['peer.publickey']) throw new Error('нет PublicKey');
  return profile({ name: `WireGuard ${host}`, type: 'WIREGUARD', host, port,
    wgPrivateKey: values['interface.privatekey'], wgPeerPublicKey: values['peer.publickey'],
    wgPreSharedKey: values['peer.presharedkey'] || '', wgAddress: values['interface.address'] || '',
    wgMtu: parseInt(values['interface.mtu'], 10) || 1420, wgReserved: values['peer.reserved'] || '', raw: text.trim() });
}

class MtProtoError extends Error {
  constructor() {
    super('Это MTProto-прокси Telegram: он работает только внутри Telegram и не умеет передавать трафик сайтов. ' +
      'Нужен SOCKS5-прокси (ссылка t.me/socks?…) или VPN-ключ.');
  }
}

function isTelegramLink(link) { return /^https?:\/\/(t\.me|telegram\.me)\/(socks|proxy)\?/i.test(link); }

function parseTelegram(link) {
  const rest = link.slice(link.indexOf('://') + 3);
  const kind = (/^tg:\/\//i.test(link) ? rest : rest.slice(rest.indexOf('/') + 1)).split('?')[0].toLowerCase();
  const q = query(link.includes('?') ? link.slice(link.indexOf('?') + 1) : '');
  if (kind === 'proxy' || 'secret' in q) throw new MtProtoError();
  const port = parseInt(v(q, 'port'), 10);
  if (!port) throw new Error('нет порта');
  return profile({ name: `Telegram SOCKS5 ${v(q, 'server')}`, type: 'SOCKS', host: v(q, 'server'), port,
    username: v(q, 'user'), password: v(q, 'pass') });
}

const SUPPORTED_OUTBOUNDS = new Set(['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http', 'wireguard', 'hysteria', 'hysteria2']);

function parseXrayJson(text) {
  const parsed = JSON.parse(text);
  const configs = Array.isArray(parsed) ? parsed : [parsed];
  return configs.map((cfg, i) => {
    const outs = cfg && cfg.outbounds;
    if (!Array.isArray(outs)) return null;
    const out = outs.find(o => SUPPORTED_OUTBOUNDS.has(o.protocol));
    if (!out) return null;
    const st = out.settings || {};
    const server = (st.vnext && st.vnext[0]) || (st.servers && st.servers[0]) || (st.peers && st.peers[0]) || st;
    const endpoint = server.endpoint || '';
    const host = server.address || (endpoint ? endpoint.slice(0, endpoint.lastIndexOf(':')) : '');
    const port = server.port > 0 ? server.port : (parseInt(endpoint.slice(endpoint.lastIndexOf(':') + 1), 10) || 0);
    const security = (out.streamSettings && out.streamSettings.security) || '';
    const copy = Object.assign({}, out); delete copy.tag;
    return profile({
      name: cfg.remarks || ((out.tag && out.tag !== 'proxy') ? out.tag : `${out.protocol} ${host || '#' + (i + 1)}`),
      type: 'XRAY', host, port, method: out.protocol, security, outboundJson: JSON.stringify(copy),
    });
  }).filter(Boolean);
}

function parse(link) {
  const scheme = link.includes('://') ? link.slice(0, link.indexOf('://')).toLowerCase() : '';
  switch (scheme) {
    case 'vless': return parseVless(link);
    case 'vmess': return parseVmess(link);
    case 'trojan': return parseTrojan(link);
    case 'ss': return parseShadowsocks(link);
    case 'socks': case 'socks5': case 'socks5h': return parseSocks(link);
    case 'http': case 'https': return isTelegramLink(link) ? parseTelegram(link) : parseHttp(link, scheme === 'https');
    case 'wireguard': case 'wg': return parseWireGuardLink(link);
    case 'tg': return parseTelegram(link);
    case '': return parsePlain(link);
    default: return null;
  }
}

function parseAll(text) {
  const t = String(text).trim().replace(/^﻿/, '');
  if (!t) return [];
  if (/\[Interface\]/i.test(t)) { try { return [parseWireGuardConf(t)]; } catch { return []; } }
  if (t.startsWith('{') || t.startsWith('[')) { try { return parseXrayJson(t); } catch { return []; } }
  let lines = t.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.some(l => l.includes('://'))) {
    const decoded = b64(t.replace(/\s/g, ''));
    if (decoded && /^[{[]/.test(decoded.trim())) { try { return parseXrayJson(decoded.trim()); } catch { return []; } }
    if (decoded && decoded.includes('://')) lines = decoded.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    else if (decoded && /\[Interface\]/i.test(decoded)) { try { return [parseWireGuardConf(decoded)]; } catch { return []; } }
  }
  const out = [];
  for (const l of lines) {
    try { const p = parse(l); if (p) out.push(p); } catch (e) { if (e instanceof MtProtoError && lines.length === 1) throw e; }
  }
  return out;
}

module.exports = { parse, parseAll, parseXrayJson, parseWireGuardConf, isSubscriptionUrl, b64, profile, newId, MtProtoError };
