'use strict';
// Скачивает официальное ядро Xray (github.com/XTLS/Xray-core) в xray/<платформа>/.
// node scripts/fetch-xray.js [win32|win32-ia32|linux|darwin-x64|darwin-arm64]   (по умолчанию — все)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ASSETS = {
  win32: 'Xray-windows-64.zip', 'win32-ia32': 'Xray-windows-32.zip', linux: 'Xray-linux-64.zip',
  'darwin-x64': 'Xray-macos-64.zip', 'darwin-arm64': 'Xray-macos-arm64-v8a.zip',
};

async function main() {
  const which = process.argv[2] ? [process.argv[2]] : Object.keys(ASSETS);
  for (const plat of which) {
    // прямая ссылка на последний релиз (без GitHub API)
    const url = `https://github.com/XTLS/Xray-core/releases/latest/download/${ASSETS[plat]}`;
    const asset = { name: ASSETS[plat], browser_download_url: url };
    const dir = path.join(__dirname, '..', 'xray-dist', plat);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const zip = path.join(dir, asset.name);
    const buf = Buffer.from(await (await fetch(asset.browser_download_url, { headers: { 'User-Agent': 'sail-build' } })).arrayBuffer());
    fs.writeFileSync(zip, buf);
    execFileSync('python3', ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, dir]);
    fs.rmSync(zip);
    if (!plat.startsWith('win32')) fs.chmodSync(path.join(dir, 'xray'), 0o755);
    console.log(plat, fs.readdirSync(dir).join(', '));
  }
}
main().catch(e => { console.error(e); process.exit(1); });
