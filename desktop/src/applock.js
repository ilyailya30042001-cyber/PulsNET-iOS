'use strict';
// Вход в PulsNET по своему паролю (не PIN Windows). Пароль-ловушка и несколько неверных паролей подряд
// удаляют все данные. Хранится отдельно от sail.json и пишется на диск сразу: счётчик ошибок
// не сбросить, убив процесс.
const fs = require('fs');
const path = require('path');
const { hashPin, checkPin } = require('./privacy');

const DEFAULTS = { pw: null, duress: null, wipeAfter: 3, delay: 0, fails: 0 };

class AppLock {
  constructor(dir) {
    this.file = path.join(dir, 'lock.json');
    this.d = { ...DEFAULTS };
    try { Object.assign(this.d, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* нет пароля */ }
  }

  get enabled() { return !!this.d.pw; }
  get hasDuress() { return !!this.d.duress; }
  get wipeAfter() { return this.d.wipeAfter; }
  get delay() { return this.d.delay; }
  get fails() { return this.d.fails; }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (!this.d.pw) { try { fs.unlinkSync(this.file); } catch { /* нет файла */ } return; }
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.d));
    fs.renameSync(tmp, this.file);
  }

  isMain(pw) { return !!this.d.pw && checkPin(pw, this.d.pw); }
  isDuress(pw) { return !!this.d.duress && checkPin(pw, this.d.duress); }

  setPassword(pw) { this.d.pw = hashPin(pw); this.d.fails = 0; this.save(); }
  setDuress(pw) { this.d.duress = pw ? hashPin(pw) : null; this.save(); }
  setWipeAfter(n) { this.d.wipeAfter = n; this.save(); }
  setDelay(sec) { this.d.delay = sec; this.save(); }
  disable() { this.d = { ...DEFAULTS }; this.save(); }

  /** 'ok' | 'wipe' | {left} (left: null — удаление выключено). */
  check(pw) {
    if (!this.enabled) return 'ok';
    if (this.isDuress(pw)) return 'wipe';
    if (this.isMain(pw)) { this.d.fails = 0; this.save(); return 'ok'; }
    this.d.fails++;
    this.save();
    const limit = this.d.wipeAfter;
    if (limit > 0 && this.d.fails >= limit) return 'wipe';
    return { left: limit > 0 ? limit - this.d.fails : null };
  }
}

/** Что удалять при сбросе: всё в папке данных PulsNET, кроме метки самого сброса. */
const WIPE_MARK = 'wipe.pending';
function wipeDir(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (n === WIPE_MARK || n.startsWith('Singleton')) continue; // Singleton* — признак уже запущенного PulsNET
    try { fs.rmSync(path.join(dir, n), { recursive: true, force: true, maxRetries: 3 }); } catch { /* занят — удалим в следующий раз */ }
  }
}

module.exports = { AppLock, wipeDir, WIPE_MARK };
