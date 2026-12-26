// Сборка PulsNET для Windows x64 и 32-бит (ia32): папка out/PulsNET-win32-<arch> и zip в ../dist.
// Запуск: npm run fetch-xray && npm run pack-win
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { packager } = require('@electron/packager');

/** Иконка, версия и название в ресурсах exe (resedit — чистый JS, wine не нужен). */
function setExeMeta(exe, ico, version) {
  const ResEdit = require('resedit');
  const PE = require('pe-library');
  const bin = PE.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true });
  const res = PE.NtExecutableResource.from(bin);
  const icon = ResEdit.Data.IconFile.from(fs.readFileSync(ico));
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const id = groups.length ? groups[0].id : 1;
  const lang = groups.length ? groups[0].lang : 1033;
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, id, lang, icon.icons.map(i => i.data));
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0] || ResEdit.Resource.VersionInfo.createEmpty();
  const [a, b, c] = version.split('.').map(Number);
  vi.setFileVersion(a, b, c, 0, 1033);
  vi.setProductVersion(a, b, c, 0, 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    ProductName: 'PulsNET', FileDescription: 'PulsNET', CompanyName: 'PulsNET', InternalName: 'PulsNET',
    OriginalFilename: 'PulsNET.exe', LegalCopyright: 'PulsNET', FileVersion: version, ProductVersion: version,
  });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(bin);
  fs.writeFileSync(exe, Buffer.from(bin.generate()));
}

const root = path.join(__dirname, '..');
// node scripts/pack-win.js [ia32] — 32-битная сборка. Electron 44+ не поддерживает 32-битную Windows,
// поэтому для неё берём последнюю ветку с поддержкой (43.x, ещё получает исправления безопасности).
const ia32 = process.argv[2] === 'ia32';
const ARCH = ia32 ? 'ia32' : 'x64';
const ELECTRON_IA32 = '43.10.0';
const SUFFIX = ia32 ? '-32bit' : '';
const pkg = require(path.join(root, 'package.json'));

(async () => {
  const xraySrc = path.join(root, 'xray-dist', ia32 ? 'win32-ia32' : 'win32');
  if (!fs.existsSync(path.join(xraySrc, 'xray.exe'))) {
    console.error(`Нет ${xraySrc}/xray.exe — сначала npm run fetch-xray${ia32 ? ' -- win32-ia32' : ''}`);
    process.exit(1);
  }
  const hasWine = (() => { try { execFileSync('wine', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
  const [dir] = await packager({
    dir: root,
    out: path.join(root, 'out'),
    overwrite: true,
    platform: 'win32',
    arch: ARCH,
    ...(ia32 ? { electronVersion: ELECTRON_IA32 } : {}),
    name: 'PulsNET',
    executableName: 'PulsNET',
    appVersion: pkg.version,
    asar: true,
    prune: true,
    // Иконку exe можно вшить только через rcedit (нужен wine на Linux/macOS)
    icon: (process.platform === 'win32' || hasWine) ? path.join(root, 'assets', 'icon.ico') : undefined,
    ignore: [/^\/out($|\/)/, /^\/xray-dist($|\/)/, /^\/test($|\/)/, /^\/scripts($|\/)/, /^\/dist($|\/)/, /\/build\/Release($|\/)/, /^\/\.gitignore$/, /^\/assets\/icon\.icns$/, /^\/assets\/icon-mac\.png$/],
    win32metadata: { CompanyName: 'PulsNET', ProductName: 'PulsNET', FileDescription: 'PulsNET Browser' },
  });
  const xrayDst = path.join(dir, 'resources', 'xray');
  fs.mkdirSync(xrayDst, { recursive: true });
  // geoip/geosite и wintun не нужны: в конфиге нет geo-правил и TUN
  for (const f of ['xray.exe', 'LICENSE']) {
    const s = path.join(xraySrc, f);
    if (fs.existsSync(s)) fs.copyFileSync(s, path.join(xrayDst, f));
  }
  // переводы Chromium: оставляем только русский и английский (минус ~40 МБ)
  const loc = path.join(dir, 'locales');
  for (const f of fs.readdirSync(loc)) if (!['ru.pak', 'en-US.pak'].includes(f)) fs.unlinkSync(path.join(loc, f));
  const dist = path.join(root, '..', 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const zip = path.join(dist, `PulsNET-Desktop-${pkg.version}-win-${ia32 ? 'x86' : 'x64'}.zip`);
  if (fs.existsSync(zip)) fs.unlinkSync(zip);
  // Внутри архива — папка PulsNET
  const staged = path.join(path.dirname(dir), 'PulsNET');
  fs.rmSync(staged, { recursive: true, force: true });
  fs.renameSync(dir, staged);
  // иконка и сведения о программе прямо в PulsNET.exe (без wine)
  setExeMeta(path.join(staged, 'PulsNET.exe'), path.join(root, 'assets', 'icon.ico'), pkg.version);
  execFileSync('zip', ['-qr9', zip, 'PulsNET'], { cwd: path.dirname(staged), stdio: 'inherit' });
  console.log('Готово:', zip, (fs.statSync(zip).size / 1048576).toFixed(1) + ' МБ');
  // установщик (NSIS): makensis есть и для Linux — apt install nsis
  const setup = path.join(dist, `PulsNET-Setup-${pkg.version}${SUFFIX}.exe`);
  try {
    execFileSync('makensis', ['-V2', `-DVERSION=${pkg.version}`, `-DSRC=${staged}`, `-DOUTFILE=${setup}`,
      `-DICON=${path.join(root, 'assets', 'icon.ico')}`, path.join(__dirname, 'installer.nsi')], { stdio: 'inherit' });
    console.log('Установщик:', setup, (fs.statSync(setup).size / 1048576).toFixed(1) + ' МБ');
  } catch (e) {
    console.error('Установщик не собран (нужен makensis):', e.message);
  }
})().catch(e => { console.error(e); process.exit(1); });
