'use strict';
// Виджеты стартовой страницы (как на Android): погода и города — Open-Meteo, курсы — ЦБ РФ,
// пробки — картинка Яндекс.Карт. Запросы идут из главного процесса через сессию браузера, то есть через VPN.

const RATES_URL = 'https://www.cbr-xml-daily.ru/daily_json.js';
const f4 = n => Number(n).toFixed(4);
const f5 = n => Number(n).toFixed(5);

function weatherUrl(lat, lon) {
  return `https://api.open-meteo.com/v1/forecast?latitude=${f4(lat)}&longitude=${f4(lon)}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min&wind_speed_unit=ms&timezone=auto&forecast_days=4';
}
const cityUrl = q => 'https://geocoding-api.open-meteo.com/v1/search?count=8&language=ru&format=json&name=' + encodeURIComponent(String(q).trim());
const trafficImageUrl = (lat, lon) => `https://static-maps.yandex.ru/1.x/?ll=${f5(lon)},${f5(lat)}&z=11&l=map,trf&size=600,360&lang=ru_RU`;
const trafficPageUrl = (lat, lon) => `https://yandex.ru/maps/?ll=${f5(lon)}%2C${f5(lat)}&z=12&l=trf`;
const weatherPageUrl = (lat, lon) => `https://yandex.ru/pogoda/?lat=${f4(lat)}&lon=${f4(lon)}`;

function parseWeather(body) {
  const o = JSON.parse(body);
  const c = o.current, d = o.daily;
  if (!c || !d) throw new Error('Нет данных');
  return {
    temp: c.temperature_2m,
    feels: c.apparent_temperature ?? c.temperature_2m,
    code: c.weather_code ?? 0,
    wind: c.wind_speed_10m ?? 0,
    humidity: c.relative_humidity_2m ?? 0,
    isDay: (c.is_day ?? 1) === 1,
    days: (d.time || []).map((date, i) => ({ date, code: d.weather_code[i], min: d.temperature_2m_min[i], max: d.temperature_2m_max[i] })),
  };
}

function parseRates(body) {
  const o = JSON.parse(body);
  const list = ['USD', 'EUR', 'CNY'].map(code => {
    const v = o.Valute && o.Valute[code];
    if (!v) return null;
    const n = Math.max(1, v.Nominal || 1);
    return { code, value: v.Value / n, prev: (v.Previous ?? v.Value) / n };
  }).filter(Boolean);
  if (!list.length) throw new Error('Нет курсов');
  return { list, date: String(o.Date || '').slice(0, 10) };
}

function parseCities(body) {
  return (JSON.parse(body).results || []).map(r => ({
    name: r.name,
    region: [r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude, lon: r.longitude,
  }));
}

/** Код погоды WMO → описание по-русски. */
function describe(code) {
  const m = {
    0: 'Ясно', 1: 'Преимущественно ясно', 2: 'Переменная облачность', 3: 'Пасмурно', 45: 'Туман', 48: 'Туман',
    51: 'Морось', 53: 'Морось', 55: 'Морось', 56: 'Ледяная морось', 57: 'Ледяная морось',
    61: 'Небольшой дождь', 63: 'Дождь', 65: 'Сильный дождь', 66: 'Ледяной дождь', 67: 'Ледяной дождь',
    71: 'Небольшой снег', 73: 'Снег', 75: 'Сильный снег', 77: 'Снежная крупа',
    80: 'Ливень', 81: 'Ливень', 82: 'Ливень', 85: 'Снегопад', 86: 'Снегопад', 95: 'Гроза', 96: 'Гроза с градом', 99: 'Гроза с градом',
  };
  return m[code] || '—';
}

const TYPES = {
  clock: { title: 'Часы', sub: 'Время и дата' },
  weather: { title: 'Погода', sub: 'Температура и прогноз', city: true },
  traffic: { title: 'Пробки', sub: 'Карта пробок города', city: true },
  currency: { title: 'Курсы валют', sub: 'USD, EUR, CNY по ЦБ РФ' },
  vpn: { title: 'VPN', sub: 'Статус, включить одним нажатием' },
  note: { title: 'Заметка', sub: 'Короткий текст под рукой' },
};

const MOSCOW = { city: 'Москва', lat: 55.7558, lon: 37.6173 };
let n = 0;
const newId = () => Date.now().toString(36) + (n++).toString(36);
function defaults() {
  return [
    { id: 'w1', type: 'clock', wide: false },
    { id: 'w2', type: 'weather', wide: true, ...MOSCOW },
    { id: 'w3', type: 'vpn', wide: false },
    { id: 'w4', type: 'currency', wide: true },
    { id: 'w5', type: 'traffic', wide: true, ...MOSCOW },
  ];
}

/** Проверка того, что пришло из окна, перед записью в настройки. */
function sanitize(list) {
  if (!Array.isArray(list)) return defaults();
  return list.filter(w => w && TYPES[w.type]).slice(0, 24).map(w => {
    const r = { id: String(w.id || newId()).slice(0, 40), type: w.type, wide: !!w.wide };
    if (TYPES[w.type].city) {
      const lat = Number(w.lat), lon = Number(w.lon);
      Object.assign(r, Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
        ? { city: String(w.city || '').slice(0, 80), lat, lon } : MOSCOW);
    }
    if (w.type === 'note') r.text = String(w.text || '').slice(0, 500);
    return r;
  });
}

module.exports = {
  RATES_URL, weatherUrl, cityUrl, trafficImageUrl, trafficPageUrl, weatherPageUrl,
  parseWeather, parseRates, parseCities, describe, TYPES, defaults, sanitize, newId,
};
