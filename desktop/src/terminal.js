'use strict';
// Терминал PulsNET (Windows: команды cmd.exe, macOS: zsh), встроенные ssh / scp / upload / ssh-keygen / ssh-copy-id.
// Встроенный SSH нужен потому, что ssh.exe из Windows не умеет спрашивать пароль без настоящей консоли.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client, utils } = require('ssh2');

const IS_WIN = process.platform === 'win32';

// ---------------- разбор аргументов ----------------

/** Разбить строку на аргументы с учётом кавычек. */
function argv(line) {
  const out = [];
  let cur = '', q = null, has = false;
  for (const ch of line) {
    if (q) { if (ch === q) q = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { q = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ''; has = false; continue; }
    cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

/** ssh [-p порт] [-i ключ] [-l user] [user@]host [команда…] */
function parseSsh(args, defaultUser = 'root') {
  let port = 22, identity = null, user = null, dest = null;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (dest !== null && (rest.length || !a.startsWith('-'))) rest.push(a);
    else if (a === '-p') { port = parseInt(args[++i], 10); if (!port) throw new Error('после -p нужен номер порта'); }
    else if (/^-p\d+$/.test(a)) port = parseInt(a.slice(2), 10);
    else if (a === '-i') { identity = args[++i]; if (!identity) throw new Error('после -i нужен путь к ключу'); }
    else if (a === '-l') user = args[++i];
    else if (a === '-o') i++;
    else if (a.startsWith('-')) { /* -v, -t … пропускаем */ }
    else dest = a;
  }
  if (!dest) throw new Error('укажите сервер: ssh [-p порт] user@host');
  let host = dest;
  if (dest.includes('@')) { user = dest.slice(0, dest.lastIndexOf('@')); host = dest.slice(dest.lastIndexOf('@') + 1); }
  if ((host.match(/:/g) || []).length === 1) { const p = parseInt(host.split(':')[1], 10); if (p) port = p; host = host.split(':')[0]; }
  host = host.replace(/^\[|\]$/g, '');
  if (!(port >= 1 && port <= 65535)) throw new Error('неверный порт: ' + port);
  return { user: user || defaultUser, host, port, identity, command: rest.join(' ') || null };
}

const REMOTE = /^(?:([^@/\\\s]+)@)?([^@/\\:\s]+|\[[0-9a-fA-F:.]+\]):(.*)$/;
/** Удалённый путь user@host:путь; C:\… и D:/… — локальные пути Windows. */
function isRemote(a) { return !/^[A-Za-z]:([\\/]|$)/.test(a) && REMOTE.test(a); }

function parseScp(args, defaultUser = 'root') {
  let port = 22, identity = null;
  const ops = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-P') { port = parseInt(args[++i], 10); if (!port) throw new Error('после -P нужен номер порта'); }
    else if (/^-P\d+$/.test(a)) port = parseInt(a.slice(2), 10);
    else if (a === '-p' && /^\d+$/.test(args[i + 1] || '')) throw new Error(`в scp порт задаётся большой буквой: -P ${args[i + 1]}`);
    else if (a === '-i') { identity = args[++i]; if (!identity) throw new Error('после -i нужен путь к ключу'); }
    else if (a === '-r') throw new Error('папки целиком не поддерживаются — заархивируйте (tar/zip) или укажите несколько файлов');
    else if (a.startsWith('-') && a.length > 1) { /* -p, -C, -q … */ }
    else ops.push(a);
  }
  if (!(port >= 1 && port <= 65535)) throw new Error('неверный порт: ' + port);
  if (!ops.length) throw new Error('использование: scp [-P порт] файл user@host:/папка/');
  const target = spec => {
    const m = REMOTE.exec(spec);
    return [{ user: m[1] || defaultUser, host: m[2].replace(/^\[|\]$/g, ''), port, identity }, m[3]];
  };
  const dest = ops[ops.length - 1], sources = ops.slice(0, -1);
  if (isRemote(dest)) {
    if (sources.some(isRemote)) throw new Error('копирование между двумя серверами не поддерживается');
    const [t, p] = target(dest);
    return { target: t, upload: true, locals: sources, remote: p };
  }
  if (sources.length === 1 && isRemote(sources[0])) {
    const [t, p] = target(sources[0]);
    if (!p.trim()) throw new Error('укажите файл на сервере: user@host:/путь/к/файлу');
    return { target: t, upload: false, locals: [dest], remote: p };
  }
  if (ops.length === 1 && isRemote(ops[0])) throw new Error(`укажите, что скачать и куда, или: scp файл ${ops[0]}`);
  throw new Error('одна из сторон должна быть сервером: user@host:/путь');
}

function remotePath(p) {
  if (p === '~' || p === '~/') return '.';
  if (p.startsWith('~/')) return p.slice(2);
  return p === '' ? '.' : p;
}
function join(dir, name) { return dir === '.' || dir === '' ? name : dir.replace(/\/+$/, '') + '/' + name; }

function size(n) {
  if (n < 0 || n == null) return '?';
  if (n < 1024) return `${n} Б`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} КБ`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} МБ`;
  return `${(n / 1073741824).toFixed(2)} ГБ`;
}

function sftpError(e) {
  switch (e && e.code) {
    case 2: return 'нет такого файла или папки';
    case 3: return 'нет прав (попробуйте /tmp/ или свою домашнюю папку)';
    case 4: return `ошибка на сервере (нет места или это папка?) ${e.message || ''}`.trim();
    default: return (e && e.message) || String(e);
  }
}

/** Ошибки подключения — по-русски. */
function friendly(e) {
  const m = (e && (e.message || e.code)) || String(e);
  if (/ECONNREFUSED/.test(m)) return 'Сервер отказал в подключении: на этом порту нет SSH (проверьте -p)';
  if (/ETIMEDOUT|Timed out/i.test(m)) return 'Сервер не отвечает (таймаут). Проверьте адрес, порт и интернет';
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return 'Не найден адрес сервера (DNS)';
  if (/EHOSTUNREACH|ENETUNREACH/.test(m)) return 'Сервер недоступен из этой сети';
  if (/All configured authentication methods failed/i.test(m)) return 'Не пустило: неверный пароль или ключ';
  if (/Host denied|Отменено/i.test(m)) return 'Подключение отменено';
  return m;
}

// ---------------- терминал ----------------

class Terminal {
  /**
   * emit({kind: 'out'|'info'|'err'|'remote'|'progress'|'state', text})
   * ask(prompt, secret) → Promise<string|null>
   */
  constructor({ dataDir, downloadsDir, emit, ask, pickFiles, proxy }) {
    this.dataDir = dataDir;
    this.downloadsDir = downloadsDir;
    this.emit = emit;
    this.ask = ask;
    this.pickFiles = pickFiles;
    this.proxy = proxy; // () => socks-порт VPN или null
    this.cwd = os.homedir();
    this.proc = null;
    this.ssh = null;      // {client, stream, host}
    this.transfer = null; // {client, cancel}
  }

  info(t) { String(t).split(/\r?\n/).forEach(l => this.emit({ kind: 'info', text: l })); }
  out(t) { String(t).split(/\r?\n/).forEach(l => this.emit({ kind: 'out', text: l })); }
  err(t) { String(t).split(/\r?\n/).forEach(l => this.emit({ kind: 'err', text: l })); }
  state() {
    this.emit({ kind: 'state', running: !!(this.proc || this.transfer || this.connecting), ssh: this.ssh ? this.ssh.host : null, cwd: this.cwd });
  }

  get sshDirs() { return [path.join(os.homedir(), '.ssh'), path.join(this.dataDir, '.ssh')]; }

  /** Строка от пользователя. */
  run(line) {
    if (this.ssh) { this.ssh.stream.write(line + '\r'); return; }
    if (this.proc) { try { this.proc.stdin.write(line + '\r\n'); } catch { /* закрыт */ } return; }
    if (this.transfer || this.connecting) return;
    const cmd = line.trim();
    if (!cmd) return;
    let args;
    try { args = argv(cmd); } catch { args = cmd.split(/\s+/); }
    const name = (args[0] || '').toLowerCase();
    try {
      switch (name) {
        case 'cd': case 'chdir': return this.cd(cmd.slice(args[0].length).trim());
        case 'ssh': return args.length < 2 ? this.info(HELP_SSH) : this.startSsh(parseSsh(args.slice(1)));
        case 'scp': return args.length < 2 ? this.info(HELP_SCP) : this.scp(parseScp(args.slice(1)));
        case 'upload': {
          if (args.length < 2) return this.info(HELP_SCP);
          const a = args.slice(1);
          const fixed = a.some(isRemote) ? a : a.slice(0, -1).concat(a[a.length - 1] + ':');
          return this.scp(parseScp(fixed), true);
        }
        case 'ssh-keygen': if (args.length === 1) return this.keygen(); break;
        case 'ssh-copy-id': return args.length < 2 ? this.err('использование: ssh-copy-id [-p порт] user@host') : this.copyId(args.slice(1));
        case 'ssh-forget': return this.forget(args[1], parseInt(args[2], 10) || 22);
      }
    } catch (e) { return this.err(`${name}: ${e.message}`); }
    if (/^[a-z]:$/i.test(cmd) && IS_WIN) return this.cd(cmd + '\\');
    this.exec(cmd);
  }

  cd(arg) {
    let a = arg.replace(/^\/d\s+/i, '').replace(/^"|"$/g, '').trim();
    if (!a) { this.out(this.cwd); return; }
    if (a === '~') a = os.homedir();
    else if (a.startsWith('~/') || a.startsWith('~\\')) a = path.join(os.homedir(), a.slice(2));
    const target = path.resolve(this.cwd, a);
    try {
      if (fs.statSync(target).isDirectory()) { this.cwd = target; this.state(); return; }
    } catch { /* нет */ }
    this.err(`cd: нет такой папки: ${arg}`);
  }

  exec(cmd) {
    const child = IS_WIN
      ? spawn('cmd.exe', ['/d', '/s', '/c', `"chcp 65001>nul & ${cmd}"`], { cwd: this.cwd, windowsHide: true, windowsVerbatimArguments: true })
      : process.platform === 'darwin'
        // macOS: zsh с профилем пользователя (там PATH к Homebrew и т. п.)
        ? spawn('/bin/zsh', ['-lc', cmd], { cwd: this.cwd, env: { ...process.env, LANG: process.env.LANG || 'ru_RU.UTF-8' } })
        : spawn('sh', ['-c', cmd], { cwd: this.cwd });
    this.proc = child;
    this.state();
    const pipe = (stream, kind) => {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', d => {
        buf += d;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        lines.forEach(l => this.emit({ kind, text: l }));
      });
      stream.on('end', () => { if (buf) this.emit({ kind, text: buf }); buf = ''; });
    };
    pipe(child.stdout, 'out');
    pipe(child.stderr, 'out');
    child.on('error', e => this.err(e.message));
    child.on('close', code => {
      if (this.proc === child) this.proc = null;
      if (code && code !== 0) this.err(`[код выхода ${code}]`);
      this.state();
    });
  }

  /** Ctrl+C / Стоп. */
  interrupt() {
    if (this.ssh) { this.ssh.stream.write('\x03'); return; }
    if (this.transfer) { this.transfer.cancel(); this.info('^C — передача прервана'); return; }
    if (this.connecting) { this.connecting.end(); return; }
    if (this.proc) {
      if (IS_WIN) spawn('taskkill', ['/pid', String(this.proc.pid), '/t', '/f'], { windowsHide: true });
      else this.proc.kill();
      this.info('^C');
    }
  }

  sendKey(k) { if (this.ssh) this.ssh.stream.write(k); }
  disconnect() { if (this.ssh) this.ssh.client.end(); }

  // ---------- SSH ----------

  keys(identity) {
    const files = [];
    if (identity) {
      const p = identity.startsWith('~') ? path.join(os.homedir(), identity.slice(2)) : path.resolve(this.cwd, identity);
      files.push(p);
    }
    for (const d of this.sshDirs) for (const n of ['id_ed25519', 'id_ecdsa', 'id_rsa']) files.push(path.join(d, n));
    return [...new Set(files)].filter(f => { try { return fs.statSync(f).isFile(); } catch { return false; } });
  }

  knownHostsFile() { return path.join(this.dataDir, 'known_hosts.json'); }
  knownHosts() { try { return JSON.parse(fs.readFileSync(this.knownHostsFile(), 'utf8')); } catch { return {}; } }

  forget(host, port) {
    if (!host) return this.err('использование: ssh-forget host [порт]');
    const kh = this.knownHosts();
    const key = `${host}:${port}`;
    if (kh[key]) { delete kh[key]; fs.writeFileSync(this.knownHostsFile(), JSON.stringify(kh, null, 1)); this.info(`Ключ сервера ${host} забыт`); }
    else this.info(`Для ${host} ничего не сохранено`);
  }

  /** Подключиться и войти. Возвращает Promise<Client>. */
  connect(t) {
    return new Promise((resolve, reject) => {
      const client = new Client();
      this.connecting = client;
      this.state();
      const socks = this.proxy();
      this.info(`Подключение к ${t.user}@${t.host}:${t.port}${socks ? ' через VPN' : ''}…`);
      const keyFiles = this.keys(t.identity);
      const queue = [];
      for (const f of keyFiles) queue.push({ type: 'key', file: f });
      queue.push({ type: 'keyboard-interactive' }, { type: 'password' });
      let passwordTries = 0, settled = false;
      const done = (err, c) => {
        if (settled) return; settled = true;
        this.connecting = null;
        if (err) { reject(err); } else resolve(c);
      };

      const nextAuth = async (methodsLeft, partial, cb) => {
        const allowed = m => !methodsLeft || methodsLeft.includes(m);
        while (queue.length) {
          const next = queue[0];
          if (next.type === 'key') {
            queue.shift();
            if (!allowed('publickey')) continue;
            let data;
            try { data = fs.readFileSync(next.file); } catch { continue; }
            let parsed = utils.parseKey(data);
            let passphrase;
            if (parsed instanceof Error && /encrypted|passphrase/i.test(parsed.message)) {
              passphrase = await this.ask(`Пароль от ключа ${path.basename(next.file)}:`, true);
              if (passphrase == null) continue;
              parsed = utils.parseKey(data, passphrase);
            }
            if (parsed instanceof Error) { this.err(`Ключ ${path.basename(next.file)} не загружен: ${parsed.message}`); continue; }
            return cb({ type: 'publickey', username: t.user, key: data, passphrase });
          }
          if (next.type === 'keyboard-interactive') {
            queue.shift();
            if (!allowed('keyboard-interactive')) continue;
            return cb({
              type: 'keyboard-interactive', username: t.user,
              prompt: async (name, instructions, lang, prompts, finish) => {
                if (instructions) this.info(instructions);
                const answers = [];
                for (const p of prompts) {
                  const q = /password/i.test(p.prompt) ? `Пароль для ${t.user}@${t.host}:` : p.prompt.trim();
                  const a = await this.ask(q, !p.echo);
                  if (a == null) { client.end(); return; }
                  answers.push(a);
                }
                finish(answers);
              },
            });
          }
          if (next.type === 'password') {
            if (!allowed('password')) { queue.shift(); continue; }
            if (++passwordTries > 3) { queue.shift(); this.err('Не пустило: неверный пароль (3 попытки)'); continue; }
            const pw = await this.ask(passwordTries === 1 ? `Пароль для ${t.user}@${t.host}:` : 'Неверный пароль, ещё раз:', true);
            if (pw == null) { queue.length = 0; break; }
            return cb({ type: 'password', username: t.user, password: pw });
          }
        }
        if (methodsLeft && !methodsLeft.includes('password') && !methodsLeft.includes('keyboard-interactive') && !keyFiles.length) {
          this.err(`Сервер пускает только по ключу (${methodsLeft.join(', ')}). Выполните ssh-keygen и добавьте ключ на сервер.`);
        }
        cb(false);
      };

      // ssh2 считает возвращённое значение следующим способом входа — поэтому обёртка ничего не возвращает
      const authHandler = (methodsLeft, partial, cb) => { nextAuth(methodsLeft, partial, cb).catch(() => cb(false)); };

      const hostVerifier = (key, verify) => {
        const fp = 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
        const kh = this.knownHosts();
        const id = `${t.host}:${t.port}`;
        if (kh[id] === fp) return verify(true);
        const msg = kh[id]
          ? `ВНИМАНИЕ: ключ сервера ${t.host} изменился! Это может быть атака или переустановка сервера.\nБыл: ${kh[id]}\nСейчас: ${fp}`
          : `Сервер ${t.host} ещё не знаком. Отпечаток ключа: ${fp}\nЕсли отпечаток совпадает с ключом вашего сервера, ответьте yes.`;
        this.info(msg);
        this.ask('Продолжить? (yes/no):', false).then(a => {
          const ok = ['yes', 'y', 'да', 'д'].includes(String(a || '').trim().toLowerCase());
          if (ok) { kh[id] = fp; fs.mkdirSync(this.dataDir, { recursive: true }); fs.writeFileSync(this.knownHostsFile(), JSON.stringify(kh, null, 1)); }
          verify(ok);
        });
      };

      client.on('ready', () => done(null, client));
      client.on('error', e => done(new Error(friendly(e))));
      client.on('close', () => done(new Error('Подключение отменено')));

      const opts = { host: t.host, port: t.port, username: t.user, authHandler, hostVerifier, hostHash: undefined, readyTimeout: 25000, keepaliveInterval: 30000 };
      const isLocal = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(t.host);
      if (socks && !isLocal) {
        socksConnect(socks, t.host, t.port).then(sock => client.connect(Object.assign(opts, { sock }))).catch(e => done(new Error('VPN: ' + e.message)));
      } else client.connect(opts);
    });
  }

  async startSsh(t) {
    let client;
    try { client = await this.connect(t); } catch (e) { this.err(e.message); this.state(); return; }
    const onClose = code => {
      this.ssh = null;
      this.info(`Соединение с ${t.host} закрыто${code > 0 ? ` (код ${code})` : ''}.`);
      this.state();
    };
    if (t.command) {
      client.exec(t.command, (err, stream) => {
        if (err) { this.err(err.message); client.end(); return; }
        this.ssh = { client, stream, host: t.host };
        this.state();
        let code = 0;
        stream.on('data', d => this.emit({ kind: 'remote', text: d.toString('utf8') }));
        stream.stderr.on('data', d => this.emit({ kind: 'remote', text: d.toString('utf8') }));
        stream.on('exit', c => { code = c; });
        stream.on('close', () => { client.end(); onClose(code); });
      });
      return;
    }
    client.shell({ term: 'xterm-256color', cols: 100, rows: 40 }, (err, stream) => {
      if (err) { this.err(err.message); client.end(); return; }
      this.ssh = { client, stream, host: t.host };
      this.info('Подключено. Выход — exit или Ctrl+D.');
      this.state();
      let code = 0;
      stream.on('data', d => this.emit({ kind: 'remote', text: d.toString('utf8') }));
      stream.stderr.on('data', d => this.emit({ kind: 'remote', text: d.toString('utf8') }));
      stream.on('exit', c => { code = c; });
      stream.on('close', () => { client.end(); onClose(code); });
    });
  }

  keygen() {
    const dir = path.join(os.homedir(), '.ssh');
    const file = path.join(dir, 'id_ed25519');
    let pub;
    if (fs.existsSync(file) && fs.existsSync(file + '.pub')) {
      pub = fs.readFileSync(file + '.pub', 'utf8').trim();
      this.info(`Ваш ключ (${file}.pub):`);
    } else {
      const kp = utils.generateKeyPairSync('ed25519', { comment: `pulsnet@${os.hostname()}` });
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, kp.private, { mode: 0o600 });
      fs.writeFileSync(file + '.pub', kp.public + '\n');
      pub = kp.public.trim();
      this.info(`Создан ключ ${file}. Публичная часть:`);
    }
    this.out(pub);
    this.emit({ kind: 'clipboard', text: pub });
    this.info('Ключ скопирован в буфер обмена.');
    this.info('Добавьте его на сервер: ssh-copy-id -p 2222 user@host (один раз спросит пароль).');
    return pub;
  }

  copyId(args) {
    const pubFile = path.join(os.homedir(), '.ssh', 'id_ed25519.pub');
    const pub = fs.existsSync(pubFile) ? fs.readFileSync(pubFile, 'utf8').trim() : this.keygen();
    const safe = pub.replace(/'/g, '');
    const script = 'umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && ' +
      `(grep -qxF '${safe}' ~/.ssh/authorized_keys || echo '${safe}' >> ~/.ssh/authorized_keys) && echo Ключ добавлен`;
    const t = parseSsh(args);
    t.command = script;
    this.startSsh(t);
  }

  // ---------- SCP / SFTP ----------

  progress(name, done, total) {
    const pct = total > 0 ? `  ${Math.min(100, Math.floor(done * 100 / total))}%` : '';
    this.emit({ kind: 'progress', text: `${name}  ${size(done)}${total > 0 ? ` из ${size(total)}` : ''}${pct}` });
  }

  localPath(p) {
    if (p === '~') return os.homedir();
    if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
    return path.resolve(this.cwd, p);
  }

  async scp(cmd, forcePick = false) {
    let files = [];
    if (cmd.upload) {
      const missing = [];
      if (!forcePick) for (const l of cmd.locals) {
        const f = this.localPath(l);
        try { const st = fs.statSync(f); if (st.isFile()) files.push({ name: path.basename(f), size: st.size, path: f }); else missing.push(l); }
        catch { missing.push(l); }
      }
      if (forcePick || !cmd.locals.length || missing.length) {
        if (missing.length) this.err(`Не найден: ${missing.join(', ')} — выберите файл в окне.`);
        else this.info(`Выберите файлы для отправки на ${cmd.target.host}…`);
        const picked = await this.pickFiles();
        if (!picked || !picked.length) { this.err('scp: файл не выбран'); return; }
        files = picked.map(f => ({ name: path.basename(f), size: fs.statSync(f).size, path: f }));
      }
    }
    let client;
    try { client = await this.connect(cmd.target); } catch (e) { this.err('scp: ' + e.message); this.state(); return; }
    let cancelled = false;
    this.transfer = { client, cancel: () => { cancelled = true; client.end(); } };
    this.state();
    const finish = () => { this.transfer = null; try { client.end(); } catch { /* закрыт */ } this.state(); };
    client.sftp(async (err, sftp) => {
      if (err) { this.err(`scp: сервер не принимает файлы по SFTP (${err.message}). Проверьте Subsystem sftp в sshd_config.`); return finish(); }
      const stat = p => new Promise(r => sftp.stat(p, (e, s) => r(e ? null : s)));
      const realpath = p => new Promise(r => sftp.realpath(p, (e, s) => r(e ? p : s)));
      try {
        if (cmd.upload) {
          const total = files.reduce((a, f) => a + f.size, 0);
          this.info(`Отправка ${files.length} ${files.length === 1 ? 'файла' : 'файлов'} (${size(total)}) на ${cmd.target.user}@${cmd.target.host}:${cmd.remote || '~'}`);
          const base = remotePath(cmd.remote);
          const st = await stat(base);
          const isDir = base === '.' || base.endsWith('/') || files.length > 1 || (st && st.isDirectory());
          const t0 = Date.now();
          for (const f of files) {
            const dst = isDir ? join(base, f.name) : base;
            await new Promise((resolve, reject) => {
              sftp.fastPut(f.path, dst, { step: (done, _c, tot) => this.progress(f.name, done, tot) }, e => e ? reject(e) : resolve());
            }).catch(e => { throw new Error(cancelled ? 'Отменено' : `Не удалось записать ${dst}: ${sftpError(e)}`); });
            this.progress(f.name, f.size, f.size);
            this.emit({ kind: 'progressEnd' });
            this.info(`✓ ${await realpath(dst)}`);
          }
          const sec = Math.max(0.1, (Date.now() - t0) / 1000);
          this.info(`Готово за ${sec.toFixed(1)} с${total ? ` (${size(Math.round(total / sec))}/с)` : ''}`);
        } else {
          const src = remotePath(cmd.remote);
          const st = await stat(src);
          if (!st) throw new Error(`${cmd.remote}: нет такого файла или папки`);
          if (st.isDirectory()) throw new Error(`${cmd.remote} — это папка; скачать можно только файл (заархивируйте: tar czf x.tgz папка)`);
          const name = src.replace(/\/+$/, '').split('/').pop();
          const dest = cmd.locals[0];
          let target;
          if (dest === '.' && this.cwd === os.homedir()) target = uniq(path.join(this.downloadsDir, name));
          else {
            target = this.localPath(dest);
            try { if (fs.statSync(target).isDirectory()) target = path.join(target, name); } catch { /* новый файл */ }
          }
          this.info(`Скачивание ${cmd.target.host}:${cmd.remote} (${size(st.size)})…`);
          await new Promise((resolve, reject) => {
            sftp.fastGet(src, target, { step: (done, _c, tot) => this.progress(name, done, tot) }, e => e ? reject(e) : resolve());
          }).catch(e => { throw new Error(cancelled ? 'Отменено' : `${cmd.remote}: ${sftpError(e)}`); });
          this.progress(name, st.size, st.size);
          this.emit({ kind: 'progressEnd' });
          this.info(`✓ Сохранено: ${target}`);
          this.emit({ kind: 'downloaded', text: target });
        }
      } catch (e) {
        this.emit({ kind: 'progressEnd' });
        this.err('scp: ' + e.message);
      }
      finish();
    });
  }
}

function uniq(f) {
  if (!fs.existsSync(f)) return f;
  const ext = path.extname(f), base = f.slice(0, f.length - ext.length);
  for (let i = 1; ; i++) { const n = `${base} (${i})${ext}`; if (!fs.existsSync(n)) return n; }
}

/** TCP-соединение через локальный SOCKS5 (VPN). */
function socksConnect(port, host, dstPort) {
  const net = require('net');
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1');
    let stage = 0, buf = Buffer.alloc(0);
    s.setTimeout(20000, () => { s.destroy(); reject(new Error('таймаут')); });
    s.on('error', reject);
    s.on('connect', () => s.write(Buffer.from([5, 1, 0])));
    s.on('data', d => {
      buf = Buffer.concat([buf, d]);
      if (stage === 0 && buf.length >= 2) {
        if (buf[1] !== 0) return reject(new Error('SOCKS: нет метода'));
        buf = buf.slice(2); stage = 1;
        const h = Buffer.from(host);
        s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([dstPort >> 8, dstPort & 255])]));
      }
      if (stage === 1 && buf.length >= 10) {
        if (buf[1] !== 0) return reject(new Error('SOCKS: сервер недоступен через VPN'));
        stage = 2; s.removeAllListeners('data'); s.setTimeout(0);
        resolve(s);
      }
    });
  });
}

const HELP_SSH = `SSH-клиент встроен в PulsNET:
  ssh user@host                 подключиться (порт 22)
  ssh -p 2222 user@host         другой порт
  ssh user@host uptime          выполнить одну команду
  ssh -i ~/.ssh/ключ user@host  войти по своему ключу
  ssh-keygen                    создать/показать ключ (%USERPROFILE%\\.ssh\\id_ed25519)
  ssh-copy-id -p 2222 user@host отправить ключ на сервер
  ssh-forget host [порт]        забыть ключ сервера
Ключи из %USERPROFILE%\\.ssh (те же, что у Windows OpenSSH) подхватываются сами.
Если VPN включён, соединение идёт через него.`;

const HELP_SCP = `Файлы между ПК и сервером (SFTP через то же SSH-подключение):
  scp -P 2222 C:\\Users\\me\\Downloads\\файл.tgz user@host:/tmp/   отправить
  scp -P 2222 user@host:/var/log/syslog .                         скачать (в «Загрузки»)
  upload -P 2222 user@host:/tmp/   выбрать файлы в окне и отправить
Порт в scp — большой буквой: -P. Несколько файлов: scp a b user@host:/папка/`;

module.exports = { Terminal, parseSsh, parseScp, isRemote, remotePath, join, size, argv, HELP_SSH, HELP_SCP };
