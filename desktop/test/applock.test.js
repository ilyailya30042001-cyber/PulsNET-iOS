'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { AppLock, wipeDir, WIPE_MARK } = require('../src/applock');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sail-lock-'));

test('пароль, ошибки и удаление', () => {
  const d = dir();
  const l = new AppLock(d);
  assert.equal(l.enabled, false);
  assert.equal(l.check('x'), 'ok');
  l.setPassword('master');
  assert.ok(!fs.readFileSync(path.join(d, 'lock.json'), 'utf8').includes('master'));
  assert.deepEqual(l.check('a'), { left: 2 });
  // счётчик переживает перезапуск
  const again = new AppLock(d);
  assert.equal(again.fails, 1);
  assert.equal(again.check('master'), 'ok');
  assert.equal(again.fails, 0);
  again.check('a'); again.check('b');
  assert.equal(again.check('c'), 'wipe');
});

test('ловушка и «не удалять»', () => {
  const l = new AppLock(dir());
  l.setPassword('master'); l.setDuress('trap');
  assert.ok(l.isDuress('trap') && !l.isMain('trap'));
  assert.equal(l.check('trap'), 'wipe');
  l.setWipeAfter(0);
  for (let i = 0; i < 15; i++) assert.deepEqual(l.check('x' + i), { left: null });
  l.disable();
  assert.equal(l.enabled, false);
  assert.equal(l.hasDuress, false);
});

test('очистка папки данных', () => {
  const d = dir();
  fs.writeFileSync(path.join(d, 'sail.json'), '{}');
  fs.mkdirSync(path.join(d, 'Partitions', 'sail'), { recursive: true });
  fs.writeFileSync(path.join(d, WIPE_MARK), '1');
  fs.writeFileSync(path.join(d, 'SingletonLock'), '');
  wipeDir(d);
  assert.deepEqual(fs.readdirSync(d).sort(), ['SingletonLock', WIPE_MARK]);
});
