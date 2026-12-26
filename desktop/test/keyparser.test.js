'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const KP = require('../src/keyparser');
const XC = require('../src/xrayconfig');

const VLESS = 'vless://11111111-2222-3333-4444-555555555555@example.com:443?type=tcp&security=reality&pbk=Z84J2IelR9ch3k8VtlVhhs5ycBUlXA7wHBWcBrjqnAw&sid=6ba85179e30d4fc2&sni=www.microsoft.com&fp=chrome&flow=xtls-rprx-vision#%D0%93%D0%B5%D1%80%D0%BC%D0%B0%D0%BD%D0%B8%D1%8F';
const VMESS = 'vmess://' + Buffer.from(JSON.stringify({ v: '2', ps: 'VM ws', add: 'vm.example.com', port: '443', id: '11111111-2222-3333-4444-555555555555', net: 'ws', path: '/ws', host: 'cdn.example.com', tls: 'tls', sni: 'cdn.example.com' })).toString('base64');
const TROJAN = 'trojan://pass%40word@tr.example.com:443?sni=tr.example.com&type=grpc&serviceName=grpcsvc#Trojan';
const SS = 'ss://' + Buffer.from('chacha20-ietf-poly1305:secret').toString('base64') + '@ss.example.com:8388#SS';
const WG = `[Interface]
PrivateKey = yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=
Address = 10.0.0.2/32
[Peer]
PublicKey = xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=
Endpoint = wg.example.com:51820`;

test('vless reality', () => {
  const p = KP.parse(VLESS);
  assert.equal(p.type, 'VLESS'); assert.equal(p.name, 'Германия'); assert.equal(p.security, 'reality');
  assert.equal(p.flow, 'xtls-rprx-vision'); assert.equal(p.port, 443);
});
test('vmess json', () => { const p = KP.parse(VMESS); assert.equal(p.network, 'ws'); assert.equal(p.security, 'tls'); assert.equal(p.hostHeader, 'cdn.example.com'); });
test('trojan grpc', () => { const p = KP.parse(TROJAN); assert.equal(p.password, 'pass@word'); assert.equal(p.serviceName, 'grpcsvc'); assert.equal(p.security, 'tls'); });
test('shadowsocks', () => { const p = KP.parse(SS); assert.equal(p.method, 'chacha20-ietf-poly1305'); assert.equal(p.password, 'secret'); });
test('wireguard conf', () => { const [p] = KP.parseAll(WG); assert.equal(p.type, 'WIREGUARD'); assert.equal(p.port, 51820); });
test('plain and socks', () => {
  assert.equal(KP.parse('1.2.3.4:8080:u:p').username, 'u');
  const s = KP.parse('socks5://dXNlcjpwYXNz@5.6.7.8:1080#S'); assert.equal(s.username, 'user'); assert.equal(s.password, 'pass');
});
test('base64 subscription', () => {
  const list = KP.parseAll(Buffer.from([VLESS, TROJAN, SS].join('\n')).toString('base64'));
  assert.equal(list.length, 3);
});
test('subscription url detection', () => {
  assert.ok(KP.isSubscriptionUrl('https://play.example.online/abc123'));
  assert.ok(!KP.isSubscriptionUrl('https://user:pass@1.2.3.4:8080'));
});
test('mtproto error', () => { assert.throws(() => KP.parseAll('https://t.me/proxy?server=1.1.1.1&port=443&secret=abc'), /MTProto/); });
test('xray json subscription', () => {
  const j = JSON.stringify([{ remarks: 'NL', outbounds: [{ protocol: 'vless', tag: 'proxy', settings: { vnext: [{ address: 'nl.example.com', port: 443, users: [{ id: '11111111-2222-3333-4444-555555555555', encryption: 'none' }] }] } }, { protocol: 'freedom' }] }]);
  const [p] = KP.parseAll(j);
  assert.equal(p.type, 'XRAY'); assert.equal(p.name, 'NL'); assert.equal(p.host, 'nl.example.com');
});

// Конфиги проверяет само ядро Xray: xray run -test
const xray = path.join(__dirname, '..', 'xray-dist', 'linux', 'xray');
test('xray accepts generated configs', { skip: !fs.existsSync(xray) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-xray-'));
  for (const link of [VLESS, VMESS, TROJAN, SS, 'socks5://u:p@1.2.3.4:1080', 'https://u:p@1.2.3.4:443']) {
    const p = KP.parse(link);
    const f = path.join(dir, 'c.json');
    fs.writeFileSync(f, JSON.stringify(XC.build(p, 18080, 18081)));
    const out = execFileSync(xray, ['run', '-test', '-c', f], { encoding: 'utf8' });
    assert.match(out, /Configuration OK/, `${p.type}: ${out}`);
  }
  const wg = KP.parseAll(WG)[0];
  fs.writeFileSync(path.join(dir, 'w.json'), JSON.stringify(XC.build(wg, 18080, 18081)));
  assert.match(execFileSync(xray, ['run', '-test', '-c', path.join(dir, 'w.json')], { encoding: 'utf8' }), /Configuration OK/);
});
