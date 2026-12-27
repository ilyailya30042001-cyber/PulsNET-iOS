'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { build, flatten } = require('../src/xrayconfig');

const base = { host: 'srv.example.com', port: 443, network: 'tcp', security: 'tls', sni: 'srv.example.com' };

test('новый плоский вид для всех протоколов (Xray 26.12+)', () => {
  const cases = [
    [{ ...base, type: 'VLESS', uuid: 'u', flow: 'xtls-rprx-vision' }, { address: 'srv.example.com', port: 443, id: 'u', encryption: 'none', flow: 'xtls-rprx-vision' }],
    [{ ...base, type: 'VMESS', uuid: 'u' }, { address: 'srv.example.com', port: 443, id: 'u', security: 'auto' }],
    [{ ...base, type: 'TROJAN', password: 'p' }, { address: 'srv.example.com', port: 443, password: 'p' }],
    [{ ...base, type: 'SHADOWSOCKS', method: 'aes-256-gcm', password: 'p' }, { address: 'srv.example.com', port: 443, method: 'aes-256-gcm', password: 'p' }],
    [{ ...base, type: 'SOCKS', username: 'a', password: 'b' }, { address: 'srv.example.com', port: 443, user: 'a', pass: 'b' }],
    [{ ...base, type: 'HTTP' }, { address: 'srv.example.com', port: 443 }],
  ];
  for (const [p, want] of cases) {
    const o = build(p, 10809, 10808).outbounds[0];
    assert.deepEqual(o.settings, want, p.type);
    assert.ok(!JSON.stringify(o).includes('vnext') && !JSON.stringify(o).includes('"servers"'), p.type);
  }
});

test('старый вид из подписок переводится в плоский', () => {
  const o = flatten({ protocol: 'vless', settings: { vnext: [{ address: 'a', port: 1, users: [{ id: 'u', encryption: 'none', flow: 'f' }] }] } });
  assert.deepEqual(o.settings, { address: 'a', port: 1, id: 'u', encryption: 'none', flow: 'f' });
  const t = flatten({ protocol: 'trojan', settings: { servers: [{ address: 'a', port: 1, password: 'p' }] } });
  assert.deepEqual(t.settings, { address: 'a', port: 1, password: 'p' });
  const s = flatten({ protocol: 'socks', settings: { servers: [{ address: 'a', port: 1, users: [{ user: 'x', pass: 'y' }] }] } });
  assert.deepEqual(s.settings, { address: 'a', port: 1, user: 'x', pass: 'y' });
  const raw = build({ type: 'XRAY', outboundJson: JSON.stringify({ protocol: 'vmess', settings: { vnext: [{ address: 'a', port: 1, users: [{ id: 'u' }] }] } }) }, 1, 2);
  assert.deepEqual(raw.outbounds[0].settings, { address: 'a', port: 1, id: 'u' });
});
