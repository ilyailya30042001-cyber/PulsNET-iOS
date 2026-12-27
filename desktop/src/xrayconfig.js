'use strict';
// Конфиг Xray: локальные HTTP/SOCKS входы → выбранный профиль. Перенос XrayConfig.kt.

function server(p) { return { address: p.host, port: p.port }; }

function tls(p) {
  const t = { serverName: p.sni || p.hostHeader || p.host };
  if (p.allowInsecure) t.allowInsecure = true;
  if (p.fingerprint) t.fingerprint = p.fingerprint;
  if (p.alpn) t.alpn = p.alpn.split(',').map(s => s.trim());
  return t;
}

function stream(p) {
  const n = (p.network || '').toLowerCase();
  const net = (n === '' || n === 'raw') ? 'tcp' : n === 'splithttp' ? 'xhttp' : n;
  const s = { network: net };
  if (p.security === 'tls') { s.security = 'tls'; s.tlsSettings = tls(p); }
  else if (p.security === 'reality') {
    s.security = 'reality';
    s.realitySettings = { serverName: p.sni, fingerprint: p.fingerprint || 'chrome', publicKey: p.publicKey, shortId: p.shortId, spiderX: p.spiderX };
  } else s.security = 'none';
  switch (net) {
    case 'ws': s.wsSettings = Object.assign({ path: p.path || '/' }, p.hostHeader ? { host: p.hostHeader } : {}); break;
    case 'grpc': s.grpcSettings = { serviceName: p.serviceName, multiMode: p.mode === 'multi' }; break;
    case 'httpupgrade': s.httpupgradeSettings = { path: p.path || '/', host: p.hostHeader }; break;
    case 'xhttp': s.xhttpSettings = { path: p.path || '/', host: p.hostHeader, mode: p.mode || 'auto' }; break;
    case 'kcp': s.kcpSettings = Object.assign({ header: { type: p.headerType || 'none' } }, p.path ? { seed: p.path } : {}); break;
    case 'tcp':
      if (p.headerType === 'http') s.tcpSettings = { header: { type: 'http', request: { path: [p.path || '/'], headers: { Host: p.hostHeader.split(',').map(x => x.trim()).filter(Boolean) } } } };
      break;
  }
  return s;
}

/**
 * Xray 26.12 убрал старый вид настроек (settings.vnext / settings.servers / users[]):
 * адрес, порт и учётные данные пишутся прямо в settings. Новый вид понимают и прежние ядра,
 * поэтому пишем только его, а старый (из подписок с готовым JSON) переводим.
 */
function flatten(o) {
  if (!o || !o.settings) return o;
  const st = o.settings;
  const list = Array.isArray(st.vnext) ? st.vnext : Array.isArray(st.servers) ? st.servers : null;
  if (!list || !list.length) return o;
  const srv = Object.assign({}, list[0]);
  const user = Array.isArray(srv.users) && srv.users.length ? srv.users[0] : null;
  delete srv.users;
  const rest = Object.assign({}, st); delete rest.vnext; delete rest.servers;
  o.settings = Object.assign(rest, srv, user || {});
  return o;
}

function outbound(p) {
  return flatten(rawOutbound(p));
}

function rawOutbound(p) {
  const auth = p.username ? { user: p.username, pass: p.password } : {};
  switch (p.type) {
    case 'XRAY': return JSON.parse(p.outboundJson);
    case 'HTTP': case 'HTTPS': {
      const o = { protocol: 'http', settings: Object.assign(server(p), auth) };
      if (p.type === 'HTTPS') o.streamSettings = { network: 'tcp', security: 'tls', tlsSettings: tls(p) };
      return o;
    }
    case 'SOCKS': return { protocol: 'socks', settings: Object.assign(server(p), auth) };
    case 'VLESS': return { protocol: 'vless', settings: Object.assign(server(p), { id: p.uuid, encryption: p.method || 'none' }, p.flow ? { flow: p.flow } : {}), streamSettings: stream(p) };
    case 'VMESS': return { protocol: 'vmess', settings: Object.assign(server(p), { id: p.uuid, security: p.method || 'auto' }), streamSettings: stream(p) };
    case 'TROJAN': return { protocol: 'trojan', settings: Object.assign(server(p), { password: p.password }), streamSettings: stream(p) };
    case 'SHADOWSOCKS': return { protocol: 'shadowsocks', settings: Object.assign(server(p), { method: p.method, password: p.password }) };
    case 'WIREGUARD': {
      const endpoint = p.host.includes(':') ? `[${p.host}]:${p.port}` : `${p.host}:${p.port}`;
      const st = {
        secretKey: p.wgPrivateKey,
        address: (p.wgAddress || '172.16.0.2/32').split(',').map(s => s.trim()).filter(Boolean),
        peers: [Object.assign({ publicKey: p.wgPeerPublicKey, endpoint }, p.wgPreSharedKey ? { preSharedKey: p.wgPreSharedKey } : {})],
        mtu: p.wgMtu || 1420, noKernelTun: true,
      };
      const reserved = (p.wgReserved || '').split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
      if (reserved.length === 3) st.reserved = reserved;
      return { protocol: 'wireguard', settings: st };
    }
    default: throw new Error('неизвестный тип профиля ' + p.type);
  }
}

function build(p, httpPort, socksPort) {
  const inbounds = [];
  if (httpPort) inbounds.push({ tag: 'http-in', listen: '127.0.0.1', port: httpPort, protocol: 'http', settings: {} });
  if (socksPort) inbounds.push({ tag: 'socks-in', listen: '127.0.0.1', port: socksPort, protocol: 'socks', settings: { auth: 'noauth', udp: true } });
  return {
    log: { loglevel: 'warning' },
    inbounds,
    outbounds: [Object.assign(outbound(p), { tag: 'proxy' }), { tag: 'direct', protocol: 'freedom' }, { tag: 'block', protocol: 'blackhole' }],
    dns: { servers: ['1.1.1.1', '8.8.8.8'] },
    routing: { domainStrategy: 'AsIs', rules: [] },
  };
}

module.exports = { build, outbound, flatten };
