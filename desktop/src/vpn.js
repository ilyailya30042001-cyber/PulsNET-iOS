'use strict';
// VPN через ядро Xray (xray.exe рядом с программой): локальный SOCKS-вход, браузер ходит через него.
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const https = require('https');
const http = require('http');
const XrayConfig = require('./xrayconfig');
const KeyParser = require('./keyparser');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

function portOpen(port) {
  return new Promise(resolve => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
    s.setTimeout(500, () => { s.destroy(); resolve(false); });
  });
}

/** Время TCP-подключения к серверу профиля, мс (или ошибка). */
function tcpPing(host, port, timeout = 4000) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const s = net.connect({ host, port });
    const done = r => { s.destroy(); resolve(r); };
    s.on('connect', () => done(Date.now() - t0));
    s.on('error', () => done(-1));
    s.setTimeout(timeout, () => done(-1));
  });
}

class Vpn {
  constructor(store, dataDir, resourcesDir, onState) {
    this.store = store;
    this.dataDir = dataDir;
    this.resourcesDir = resourcesDir;
    this.onState = onState;
    this.proc = null;
    this.state = { status: 'off' };
    this.log = [];
  }

  xrayPath() {
    const exe = process.platform === 'win32' ? 'xray.exe' : 'xray';
    const candidates = [
      path.join(this.resourcesDir, 'xray', exe),
      path.join(__dirname, '..', 'xray-dist', process.platform, exe),
    ];
    return candidates.find(p => fs.existsSync(p)) || null;
  }

  setState(s) { this.state = s; this.onState(s); }

  async connect() {
    const s = this.store.get('settings');
    const p = this.store.get('profiles').find(x => x.id === s.activeProfileId) || this.store.get('profiles')[0];
    if (!p) { this.setState({ status: 'error', message: 'Добавьте ключ или подписку' }); return; }
    await this.disconnect(true);
    this.setState({ status: 'connecting', profile: p.name });
    try {
      // HTTP/SOCKS без шифрования — напрямую, без ядра
      if ((p.type === 'HTTP' || p.type === 'SOCKS') && !p.username) {
        this.setState({ status: 'connected', profile: p.name, direct: true,
          rules: p.type === 'SOCKS' ? `socks5://${p.host}:${p.port}` : `http://${p.host}:${p.port}` });
        return;
      }
      const xray = this.xrayPath();
      if (!xray) throw new Error('Не найден xray.exe — переустановите PulsNET');
      const [httpPort, socksPort] = [await freePort(), await freePort()];
      const cfg = XrayConfig.build(p, httpPort, socksPort);
      const cfgFile = path.join(this.dataDir, 'xray-config.json');
      fs.writeFileSync(cfgFile, JSON.stringify(cfg));
      this.log = [];
      const proc = spawn(xray, ['run', '-c', cfgFile], { windowsHide: true, cwd: path.dirname(xray), env: Object.assign({}, process.env, { XRAY_LOCATION_ASSET: path.dirname(xray) }) });
      this.proc = proc;
      const keep = d => { this.log.push(...String(d).split(/\r?\n/).filter(Boolean)); this.log = this.log.slice(-60); };
      proc.stdout.on('data', keep); proc.stderr.on('data', keep);
      proc.on('exit', code => {
        if (this.proc !== proc) return;
        this.proc = null;
        const last = this.log.filter(l => /error|failed|invalid/i.test(l)).slice(-1)[0] || this.log.slice(-1)[0] || '';
        this.setState({ status: 'error', message: `Ядро Xray остановилось (код ${code}). ${last}`.trim() });
      });
      for (let i = 0; i < 40 && this.proc === proc; i++) {
        if (await portOpen(socksPort)) {
          this.setState({ status: 'connected', profile: p.name, httpPort, socksPort, rules: `socks5://127.0.0.1:${socksPort}` });
          return;
        }
        await new Promise(r => setTimeout(r, 150));
      }
      if (this.proc === proc) throw new Error('Ядро Xray не запустилось');
    } catch (e) {
      this.setState({ status: 'error', message: e.message });
    }
  }

  async disconnect(silent) {
    const p = this.proc;
    this.proc = null;
    if (p) { try { p.kill(); } catch { /* уже нет */ } }
    if (!silent) this.setState({ status: 'off' });
  }

  /** Загрузка подписки с заголовками как у популярных клиентов (панели Remnawave, Marzban, 3x-ui). */
  fetchSubscription(url, hwid) {
    return new Promise((resolve, reject) => {
      const go = (u, left) => {
        const lib = u.startsWith('https:') ? https : http;
        const req = lib.get(u, {
          headers: {
            'User-Agent': 'v2rayN/7.10', Accept: '*/*', 'x-hwid': hwid,
            'x-device-os': 'Windows', 'x-ver-os': os.release(), 'x-device-model': 'PC',
          },
          timeout: 25000,
        }, res => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && left > 0) {
            res.resume(); return go(new URL(res.headers.location, u).toString(), left - 1);
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', d => { body += d; });
          res.on('end', () => {
            const code = res.statusCode;
            if (code < 200 || code > 299) {
              return reject(new Error(code === 404 ? 'Подписка не найдена (404). Проверьте ссылку или лимит устройств'
                : code === 403 ? 'Доступ запрещён (403): подписка истекла или превышен лимит устройств' : `Сервер ответил HTTP ${code}`));
            }
            let profiles;
            try { profiles = KeyParser.parseAll(body); } catch (e) { return reject(e); }
            if (!profiles.length) {
              return reject(new Error(body.trimStart().startsWith('<') ? 'Вместо ключей пришла веб-страница. Скопируйте ссылку подписки (для приложений), а не страницу кабинета'
                : body.includes('proxies:') ? 'Формат Clash не поддерживается — нужна ссылка для v2rayN / Xray' : 'В подписке нет поддерживаемых ключей'));
            }
            let title = res.headers['profile-title'] || '';
            if (title.startsWith('base64:')) title = KeyParser.b64(title.slice(7)) || '';
            resolve({ profiles, title, userInfo: res.headers['subscription-userinfo'] || '' });
          });
        });
        req.on('timeout', () => req.destroy(new Error('Сервер подписки не отвечает')));
        req.on('error', reject);
      };
      go(url.trim(), 5);
    });
  }
}

module.exports = { Vpn, tcpPing, freePort };
