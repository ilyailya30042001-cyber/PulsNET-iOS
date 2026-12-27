'use strict';
// Скачивает официальное ядро Xray (github.com/XTLS/Xray-core) в xray/<платформа>/.
// node scripts/fetch-xray.js [win32|win32-ia32|linux|darwin-x64|darwin-arm64]   (по умолчанию — все)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// Версия ядра закреплена: новые выпуски Xray меняют формат настроек (так 26.12 убрал settings.vnext).
// Перед обновлением прогоните настройки всех протоколов: xray run -test -c <файл>.
const XRAY_VERSION = process.env.XRAY_VERSION || 'v26.12.22';

const ASSETS = {
  win32: 'Xray-windows-64.zip', 'win32-ia32': 'Xray-windows-32.zip', linux: 'Xray-linux-64.zip',
  'darwin-x64': 'Xray-macos-64.zip', 'darwin-arm64': 'Xray-macos-arm64-v8a.zip',
};

async function main() {
  const which = process.argv[2] ? [process.argv[2]] : Object.keys(ASSETS);
  for (const plat of which) {
    // прямая ссылка на закреплённый выпуск (без GitHub API)
    const url = `https://github.com/XTLS/Xray-core/releases/download/${XRAY_VERSION}/${ASSETS[plat]}`;
    const asset = { name: ASSETS[plat], browser_download_url: url };
    const dir = path.join(__dirname, '..', 'xray-dist', plat);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, asset.name);
    const res = await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'sail-build' } });
    if (!res.ok) throw new Error(`${asset.name}: HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(zip, buf);
    execFileSync('python3', ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, dir]);
    fs.rmSync(zip);
    if (!plat.startsWith('win32')) fs.chmodSync(path.join(dir, 'xray'), 0o755);
    console.log(plat, fs.readdirSync(dir).join(', '));
  }
}
main().catch(e => { console.error(e); process.exit(1); });
