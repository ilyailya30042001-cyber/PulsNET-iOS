// Сборка PulsNET для macOS: PulsNET.app для Apple Silicon (arm64) и Intel (x64), zip в ../dist.
// Запуск: node scripts/fetch-xray.js darwin-arm64 && node scripts/fetch-xray.js darwin-x64 && node scripts/pack-mac.js [arm64|x64]
// Подпись ad-hoc (без сертификата Apple) через rcodesign: путь в переменной RCODESIGN.
// Без подписи Mac с Apple Silicon вообще не запустит программу.
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { packager } = require('@electron/packager');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const arches = process.argv[2] ? [process.argv[2]] : ['arm64', 'x64'];
const rcodesign = process.env.RCODESIGN || 'rcodesign';

(async () => {
  for (const arch of arches) {
    const xraySrc = path.join(root, 'xray-dist', `darwin-${arch}`);
    if (!fs.existsSync(path.join(xraySrc, 'xray'))) {
      console.error(`Нет ${xraySrc}/xray — сначала node scripts/fetch-xray.js darwin-${arch}`);
      process.exit(1);
    }
    const [dir] = await packager({
      dir: root,
      out: path.join(root, 'out'),
      overwrite: true,
      platform: 'darwin',
      arch,
      name: 'PulsNET',
      executableName: 'PulsNET',
      appVersion: pkg.version,
      buildVersion: pkg.version,
      appBundleId: 'ru.pulsnet.browser',
      appCategoryType: 'public.app-category.productivity',
      appCopyright: 'PulsNET',
      darwinDarkModeSupport: true,
      icon: path.join(root, 'assets', 'icon.icns'),
      asar: true,
      prune: true,
      extendInfo: {
        CFBundleDevelopmentRegion: 'ru',
        LSMinimumSystemVersion: '12.0',
        NSHumanReadableCopyright: 'PulsNET — браузер мастерской',
        // PulsNET открывает ссылки http/https (можно сделать браузером по умолчанию)
        CFBundleURLTypes: [{ CFBundleURLName: 'Web', CFBundleURLSchemes: ['http', 'https'] }],
      },
      ignore: [/^\/out($|\/)/, /^\/xray-dist($|\/)/, /^\/test($|\/)/, /^\/scripts($|\/)/, /^\/dist($|\/)/, /\/build\/Release($|\/)/, /^\/\.gitignore$/,
        /^\/assets\/icon\.(ico|icns)$/, /^\/assets\/icon-mac\.png$/],
    });
    const appDir = path.join(dir, 'PulsNET.app');
    const res = path.join(appDir, 'Contents', 'Resources');
    const xrayDst = path.join(res, 'xray');
    fs.mkdirSync(xrayDst, { recursive: true });
    fs.copyFileSync(path.join(xraySrc, 'xray'), path.join(xrayDst, 'xray'));
    fs.chmodSync(path.join(xrayDst, 'xray'), 0o755);
    fs.copyFileSync(path.join(xraySrc, 'LICENSE'), path.join(xrayDst, 'LICENSE'));
    // переводы Chromium: оставляем только русский и английский
    const keep = new Set(['ru.lproj', 'en.lproj', 'Base.lproj']);
    const fwRes = path.join(appDir, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Resources');
    for (const d of [res, fwRes]) {
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) if (f.endsWith('.lproj') && !keep.has(f)) fs.rmSync(path.join(d, f), { recursive: true, force: true });
    }
    // подпись ad-hoc всего пакета (вложенные помощники, фреймворки и xray тоже)
    execFileSync(rcodesign, ['sign', appDir], { stdio: ['ignore', 'ignore', 'inherit'] });
    const dist = path.join(root, '..', 'dist');
    fs.mkdirSync(dist, { recursive: true });
    const zip = path.join(dist, `PulsNET-Desktop-${pkg.version}-mac-${arch === 'arm64' ? 'apple-silicon' : 'intel'}.zip`);
    if (fs.existsSync(zip)) fs.unlinkSync(zip);
    // -y: сохранить символические ссылки внутри фреймворков (без них программа «повреждена»)
    execFileSync('zip', ['-qry', '-X', zip, 'PulsNET.app'], { cwd: dir });
    console.log('Готово:', zip, (fs.statSync(zip).size / 1048576).toFixed(1), 'МБ');
  }
})().catch(e => { console.error(e); process.exit(1); });
