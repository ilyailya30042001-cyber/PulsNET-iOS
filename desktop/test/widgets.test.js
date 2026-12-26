'use strict';
const test = require('node:test');
const assert = require('node:assert');
const w = require('../src/widgets');

test('погода и курсы', () => {
  const p = w.parseWeather(JSON.stringify({ current: { temperature_2m: -6.4, apparent_temperature: -11.2, weather_code: 73, wind_speed_10m: 4.1, relative_humidity_2m: 87, is_day: 1 },
    daily: { time: ['2026-12-16', '2026-12-17'], weather_code: [73, 0], temperature_2m_max: [-4.9, -3], temperature_2m_min: [-8.1, -6] } }));
  assert.equal(p.temp, -6.4); assert.equal(p.days.length, 2); assert.equal(p.days[1].min, -6);
  assert.equal(w.describe(73), 'Снег');
  const r = w.parseRates(JSON.stringify({ Date: '2026-12-16T11:30:00+03:00', Valute: { USD: { Nominal: 1, Value: 92.5, Previous: 92.1 }, CNY: { Nominal: 10, Value: 127, Previous: 126 } } }));
  assert.deepEqual(r.list.map(x => x.code), ['USD', 'CNY']);
  assert.equal(r.list[1].value, 12.7); assert.equal(r.date, '2026-12-16');
  assert.throws(() => w.parseRates('{"Valute":{}}'));
  assert.equal(w.parseCities('{"results":[{"name":"Казань","admin1":"Татарстан","country":"Россия","latitude":55.8,"longitude":49.1}]}')[0].region, 'Татарстан, Россия');
  assert.deepEqual(w.parseCities('{}'), []);
});

test('адреса', () => {
  assert.match(w.weatherUrl(55.7558, 37.6173), /latitude=55\.7558&longitude=37\.6173/);
  assert.match(w.trafficImageUrl(55.7558, 37.6173), /ll=37\.61730,55\.75580/); // у Яндекса сначала долгота
  assert.match(w.cityUrl('Нижний Новгород'), /name=%D0%9D/);
});

test('проверка списка из окна', () => {
  const s = w.sanitize([{ type: 'weather', lat: 999, lon: 0 }, { type: 'hack' }, { type: 'note', text: 'x'.repeat(900), wide: 1 }, { type: 'clock', evil: 1 }]);
  assert.equal(s.length, 3);
  assert.equal(s[0].city, 'Москва'); // неверные координаты — город по умолчанию
  assert.equal(s[1].text.length, 500); assert.equal(s[1].wide, true);
  assert.equal(s[2].evil, undefined);
  assert.equal(w.sanitize(null).length, w.defaults().length);
});
