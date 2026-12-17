import SwiftUI

// MARK: - данные виджетов

struct WeatherNow {
    var temp: Double
    var feels: Double
    var code: Int
    var wind: Double
    var days: [WeatherDay]
}

struct WeatherDay: Identifiable {
    let id = UUID()
    var date: Date
    var code: Int
    var max: Double
    var min: Double
}

struct Rate: Identifiable {
    var id: String { code }
    var code: String
    var value: Double
    var delta: Double
}

/// Погода (Open‑Meteo) и курсы ЦБ РФ (cbr-xml-daily.ru). Обновляются не чаще раза в 15 минут и раза в час.
@MainActor
final class WidgetData: ObservableObject {
    static let shared = WidgetData()

    @Published var weather: WeatherNow?
    @Published var rates: [Rate] = []
    @Published var ratesDate: Date?

    private var weatherKey = ""
    private var weatherTime = Date.distantPast
    private var ratesTime = Date.distantPast

    func refresh(lat: Double, lon: Double) async {
        let key = "\(lat),\(lon)"
        if key != weatherKey || Date().timeIntervalSince(weatherTime) > 900 {
            await loadWeather(lat: lat, lon: lon, key: key)
        }
        if Date().timeIntervalSince(ratesTime) > 3600 {
            await loadRates()
        }
    }

    private struct OpenMeteo: Decodable {
        struct Current: Decodable {
            let temperature_2m: Double
            let apparent_temperature: Double
            let weather_code: Int
            let wind_speed_10m: Double
        }
        struct Daily: Decodable {
            let time: [String]
            let weather_code: [Int]
            let temperature_2m_max: [Double]
            let temperature_2m_min: [Double]
        }
        let current: Current
        let daily: Daily
    }

    private func loadWeather(lat: Double, lon: Double, key: String) async {
        let s = "https://api.open-meteo.com/v1/forecast?latitude=\(lat)&longitude=\(lon)"
            + "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m"
            + "&daily=weather_code,temperature_2m_max,temperature_2m_min"
            + "&timezone=auto&forecast_days=4&wind_speed_unit=ms"
        guard let url = URL(string: s),
              let (data, _) = try? await URLSession.shared.data(from: url),
              let r = try? JSONDecoder().decode(OpenMeteo.self, from: data) else { return }
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.locale = Locale(identifier: "en_US_POSIX")
        var days: [WeatherDay] = []
        let n = min(r.daily.time.count, r.daily.weather_code.count, r.daily.temperature_2m_max.count, r.daily.temperature_2m_min.count)
        if n > 1 {
            for i in 1..<n {
                guard let d = f.date(from: r.daily.time[i]) else { continue }
                days.append(WeatherDay(date: d, code: r.daily.weather_code[i],
                                       max: r.daily.temperature_2m_max[i], min: r.daily.temperature_2m_min[i]))
            }
        }
        weather = WeatherNow(temp: r.current.temperature_2m, feels: r.current.apparent_temperature,
                             code: r.current.weather_code, wind: r.current.wind_speed_10m, days: days)
        weatherKey = key
        weatherTime = Date()
    }

    private struct CBR: Decodable {
        struct Valute: Decodable {
            let nominal: Double
            let value: Double
            let previous: Double
            enum CodingKeys: String, CodingKey {
                case nominal = "Nominal", value = "Value", previous = "Previous"
            }
        }
        let date: String
        let valute: [String: Valute]
        enum CodingKeys: String, CodingKey {
            case date = "Date", valute = "Valute"
        }
    }

    private func loadRates() async {
        guard let url = URL(string: "https://www.cbr-xml-daily.ru/daily_json.js"),
              let (data, _) = try? await URLSession.shared.data(from: url),
              let r = try? JSONDecoder().decode(CBR.self, from: data) else { return }
        rates = ["USD", "EUR", "CNY"].compactMap { code in
            guard let v = r.valute[code], v.nominal > 0 else { return nil }
            return Rate(code: code, value: v.value / v.nominal, delta: (v.value - v.previous) / v.nominal)
        }
        ratesDate = ISO8601DateFormatter().date(from: r.date)
        ratesTime = Date()
    }

    private struct GeoResponse: Decodable {
        struct Place: Decodable {
            let name: String
            let latitude: Double
            let longitude: Double
        }
        let results: [Place]?
    }

    /// Поиск города для погоды.
    static func geocode(_ name: String) async -> (name: String, lat: Double, lon: Double)? {
        var c = URLComponents(string: "https://geocoding-api.open-meteo.com/v1/search")
        c?.queryItems = [
            URLQueryItem(name: "name", value: name.trimmingCharacters(in: .whitespaces)),
            URLQueryItem(name: "count", value: "1"),
            URLQueryItem(name: "language", value: "ru"),
            URLQueryItem(name: "format", value: "json"),
        ]
        guard let url = c?.url,
              let (data, _) = try? await URLSession.shared.data(from: url),
              let r = try? JSONDecoder().decode(GeoResponse.self, from: data),
              let p = r.results?.first else { return nil }
        return (p.name, p.latitude, p.longitude)
    }

    static func describe(_ code: Int) -> (text: String, symbol: String) {
        switch code {
        case 0: return ("Ясно", "sun.max.fill")
        case 1, 2: return ("Переменная облачность", "cloud.sun.fill")
        case 3: return ("Пасмурно", "cloud.fill")
        case 45, 48: return ("Туман", "cloud.fog.fill")
        case 51...57: return ("Морось", "cloud.drizzle.fill")
        case 61...67: return ("Дождь", "cloud.rain.fill")
        case 71...77: return ("Снег", "cloud.snow.fill")
        case 80...82: return ("Ливень", "cloud.heavyrain.fill")
        case 85, 86: return ("Снегопад", "cloud.snow.fill")
        case 95...99: return ("Гроза", "cloud.bolt.rain.fill")
        default: return ("—", "cloud.fill")
        }
    }
}

private func degrees(_ v: Double) -> String {
    "\(Int(v.rounded()))°"
}

// MARK: - виджеты

struct ClockWidget: View {
    var body: some View {
        TimelineView(.everyMinute) { ctx in
            VStack(alignment: .leading, spacing: 4) {
                Spacer(minLength: 0)
                Text(ctx.date, format: .dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits))
                    .font(.system(size: 44, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                Text(ctx.date, format: .dateTime.weekday(.wide).day().month(.wide))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        }
    }
}

struct NoteWidget: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label("Заметка", systemImage: "note.text")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            Text(text.isEmpty ? "Текст заметки задаётся в настройках" : text)
                .font(.body)
                .foregroundStyle(text.isEmpty ? .secondary : .primary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

struct WeatherWidget: View {
    let city: String
    let weather: WeatherNow?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(city.uppercased())
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            if let w = weather {
                let d = WidgetData.describe(w.code)
                HStack(alignment: .center, spacing: 10) {
                    Text(degrees(w.temp))
                        .font(.system(size: 44, weight: .semibold, design: .rounded))
                    Image(systemName: d.symbol)
                        .symbolRenderingMode(.multicolor)
                        .font(.system(size: 30))
                    Spacer(minLength: 0)
                }
                Text("\(d.text) · ощущается \(degrees(w.feels)) · ветер \(Int(w.wind.rounded())) м/с")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                if !w.days.isEmpty {
                    HStack {
                        ForEach(w.days) { day in
                            VStack(spacing: 4) {
                                Text(day.date, format: .dateTime.weekday(.abbreviated))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                Image(systemName: WidgetData.describe(day.code).symbol)
                                    .symbolRenderingMode(.multicolor)
                                Text("\(degrees(day.max)) / \(degrees(day.min))")
                                    .font(.caption)
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                    .padding(.top, 2)
                }
            } else {
                Text("Загрузка погоды…")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
    }
}

struct CurrencyWidget: View {
    let rates: [Rate]
    let date: Date?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 4) {
                Text("КУРСЫ ЦБ")
                if let date {
                    Text("· \(date.formatted(.dateTime.day(.twoDigits).month(.twoDigits).year()))")
                }
            }
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
            if rates.isEmpty {
                Text("Загрузка курсов…")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            } else {
                HStack(alignment: .top) {
                    ForEach(rates) { r in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(r.code)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Text("\(r.value.formatted(.number.precision(.fractionLength(2)))) ₽")
                                .font(.headline)
                                .monospacedDigit()
                            HStack(spacing: 2) {
                                Image(systemName: r.delta >= 0 ? "arrowtriangle.up.fill" : "arrowtriangle.down.fill")
                                    .font(.system(size: 8))
                                Text(abs(r.delta).formatted(.number.precision(.fractionLength(2))))
                                    .font(.caption)
                                    .monospacedDigit()
                            }
                            .foregroundStyle(r.delta >= 0 ? Color.green : Color.red)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
            }
        }
    }
}
