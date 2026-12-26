'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const T = require('../src/terminal');
const { Blocker, parse, matches } = require('../src/blocker');

test('ssh args', () => {
  assert.deepEqual(T.parseSsh(['-p', '2222', 'user@203.0.113.10']), { user: 'user', host: '203.0.113.10', port: 2222, identity: null, command: null });
  assert.equal(T.parseSsh(['u@h', '-p', '2200']).port, 2200);
  assert.equal(T.parseSsh(['u@h', 'uptime', '-p']).command, 'uptime -p');
});

test('scp args, windows paths', () => {
  const c = T.parseScp(['-P', '2222', 'C:\\Users\\me\\Downloads\\repair.tgz', 'user@203.0.113.10:/tmp/']);
  assert.ok(c.upload); assert.deepEqual(c.locals, ['C:\\Users\\me\\Downloads\\repair.tgz']); assert.equal(c.remote, '/tmp/'); assert.equal(c.target.port, 2222);
  const d = T.parseScp(['u@h:/var/log/syslog', 'D:\\logs']);
  assert.ok(!d.upload); assert.equal(d.remote, '/var/log/syslog');
  assert.throws(() => T.parseScp(['-p', '2222', 'f', 'u@h:/tmp']), /-P/);
  assert.ok(!T.isRemote('C:\\x')); assert.ok(!T.isRemote('C:')); assert.ok(T.isRemote('host:/x'));
});

test('argv quotes', () => { assert.deepEqual(T.argv('scp "my file.txt" u@h:/tmp/'), ['scp', 'my file.txt', 'u@h:/tmp/']); });

test('blocker', () => {
  const s = parse('# c\n0.0.0.0 ads.example.com\ntracker.net\n');
  assert.ok(matches(s, 'ads.example.com')); assert.ok(matches(s, 'x.tracker.net')); assert.ok(!matches(s, 'example.com'));
  const b = new Blocker(path.join(__dirname, '..', 'assets', 'blocklist.txt'));
  assert.ok(b.size > 50000);
});

// Живой тест против локального sshd (SSH_TEST_PORT, пользователь tester / Secr3t-pass)
const PORT = Number(process.env.SSH_TEST_PORT || 0);
test('live ssh command + scp upload/download', { skip: !PORT, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-term-'));
  const events = [];
  const term = new T.Terminal({
    dataDir: dir, downloadsDir: dir,
    emit: m => events.push(m),
    ask: async (prompt, secret) => (secret ? 'Secr3t-pass' : 'yes'),
    pickFiles: async () => [],
    proxy: () => null,
  });
  term.cwd = dir;
  const waitFor = async (what, cond, ms = 20000) => {
    const t0 = Date.now();
    while (!cond()) { if (Date.now() - t0 > ms) throw new Error('не дождались: ' + what + '\n' + events.map(e => e.text).join('\n')); await new Promise(r => setTimeout(r, 50)); }
  };
  term.run(`ssh -p ${PORT} tester@127.0.0.1 echo SAIL-OK`);
  await waitFor('вывод команды', () => events.some(e => e.kind === 'remote' && e.text.includes('SAIL-OK')));
  await waitFor('закрытие', () => events.some(e => /закрыто/.test(e.text || '')));

  const data = crypto.randomBytes(2 * 1024 * 1024 + 77);
  const name = `sail-desk-${Date.now()}.bin`;
  fs.writeFileSync(path.join(dir, name), data);
  term.run(`scp -P ${PORT} ${name} tester@127.0.0.1:/tmp/`);
  await waitFor('отправка', () => events.some(e => /^Готово за/.test(e.text || '')));
  assert.deepEqual(fs.readFileSync(`/tmp/${name}`), data);

  fs.rmSync(path.join(dir, name));
  term.run(`scp -P ${PORT} tester@127.0.0.1:/tmp/${name} ${dir}`);
  await waitFor('скачивание', () => events.some(e => /Сохранено/.test(e.text || '')) && !term.transfer);
  assert.deepEqual(fs.readFileSync(path.join(dir, name)), data);
  fs.rmSync(`/tmp/${name}`);

  // интерактивный shell: команда доходит и выполняется
  term.run(`ssh -p ${PORT} tester@127.0.0.1`);
  await waitFor('приглашение', () => !!term.ssh && events.some(e => e.kind === 'remote' && /\$ ?$/.test(e.text)));
  term.run('echo INTERACTIVE-$((40+2))');
  await waitFor('ответ', () => events.some(e => e.kind === 'remote' && e.text.includes('INTERACTIVE-42')));
  term.run('exit');
  await waitFor('выход', () => !term.ssh);
});
