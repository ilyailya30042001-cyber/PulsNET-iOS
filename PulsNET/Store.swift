import SwiftUI
import UIKit
import CryptoKit

enum SearchEngine: String, Codable, CaseIterable, Identifiable {
    case google, yandex, duckduckgo, bing

    var id: String { rawValue }

    var title: String {
        switch self {
        case .google: return "Google"
        case .yandex: return "Яндекс"
        case .duckduckgo: return "DuckDuckGo"
        case .bing: return "Bing"
        }
    }

    func url(for query: String) -> URL? {
        let base: String
        switch self {
        case .google: base = "https://www.google.com/search"
        case .yandex: base = "https://yandex.ru/search/"
        case .duckduckgo: base = "https://duckduckgo.com/"
        case .bing: base = "https://www.bing.com/search"
        }
        var c = URLComponents(string: base)
        c?.queryItems = [URLQueryItem(name: (self == .yandex ? "text" : "q"), value: query)]
        return c?.url
    }
}

enum ThemeMode: String, Codable, CaseIterable, Identifiable {
    case system, light, dark

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: return "Как в системе"
        case .light: return "Светлая"
        case .dark: return "Тёмная"
        }
    }

    var scheme: ColorScheme? {
        switch self {
        case .system: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}

/// Где адресная строка: внизу, вверху или кнопкой в левом нижнем углу.
enum BarPosition: String, Codable, CaseIterable, Identifiable {
    case bottom, top, button

    var id: String { rawValue }

    var title: String {
        switch self {
        case .bottom: return "Внизу"
        case .top: return "Вверху"
        case .button: return "Плавающая кнопка"
        }
    }
}

/// Настройки. Каждое поле читается через decodeIfPresent: новые поля в следующих версиях не ломают старые настройки.
struct Prefs: Codable, Equatable {
    var searchEngine: SearchEngine = .google
    var theme: ThemeMode = .system
    var crmURL: String = ""
    /// показывать кнопку CRM на стартовой и в меню
    var showCRM: Bool = true
    var wallpaperOn: Bool = false
    var wallpaperDim: Bool = true
    /// стандартный фон стартовой страницы — точки (светлые / тёмные по теме)
    var stockWallpaper: Bool = true
    var showClock: Bool = true
    var showWeather: Bool = true
    var showCurrency: Bool = true
    var showNote: Bool = false
    var noteText: String = ""
    var weatherCity: String = "Москва"
    var weatherLat: Double = 55.7558
    var weatherLon: Double = 37.6173
    var showFavorites: Bool = true
    var adBlock: Bool = true
    /// сайты, где реклама не блокируется
    var adAllowlist: [String] = []
    /// защита IP от утечки через WebRTC
    var blockWebRTC: Bool = true
    /// открывать сайты только по HTTPS (если есть)
    var httpsOnly: Bool = false
    var javascript: Bool = true
    /// прятать частные вкладки в переключателе приложений
    var hidePrivate: Bool = true
    /// стирать историю, cookie и вкладки после закрытия приложения
    var clearOnExit: Bool = false
    /// вход по Face ID (имя поля осталось с версии 1.0)
    var lockEnabled: Bool = false
    /// вход по паролю PulsNET (хеш с солью)
    var lockHash: String = ""
    var lockSalt: String = ""
    /// включены и Face ID, и пароль: требовать оба
    var lockBoth: Bool = false
    /// пароль-ловушка (того же вида, что и пароль входа): удаляет все данные PulsNET
    var duressHash: String = ""
    var duressSalt: String = ""
    /// после скольких неверных паролей подряд удалять данные; 0 — не удалять
    var wipeAfter: Int = 0
    /// вид пароля входа и частных вкладок (у паролей из 1.1 — обычный пароль)
    var lockKind: PassKind = .text
    var privateKind: PassKind = .text
    var design: Design = .glass
    var barPosition: BarPosition = .bottom
    /// сворачивать строку в полоску при прокрутке вниз
    var collapseOnScroll: Bool = true
    /// плавающая кнопка: у правого края (иначе у левого) и высота (0 — верх, 1 — низ)
    var floatRight: Bool = false
    var floatY: Double = 1
    /// защита частных вкладок: пароль (хеш с солью) и, по желанию, Face ID
    var privateLock: Bool = false
    var privateHash: String = ""
    var privateSalt: String = ""
    var privateFaceID: Bool = true
    var session: [String] = []

    init() {}

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = Prefs()
        searchEngine = (try? c.decodeIfPresent(SearchEngine.self, forKey: .searchEngine)) ?? d.searchEngine
        theme = (try? c.decodeIfPresent(ThemeMode.self, forKey: .theme)) ?? d.theme
        crmURL = (try? c.decodeIfPresent(String.self, forKey: .crmURL)) ?? d.crmURL
        showCRM = (try? c.decodeIfPresent(Bool.self, forKey: .showCRM)) ?? d.showCRM
        wallpaperOn = (try? c.decodeIfPresent(Bool.self, forKey: .wallpaperOn)) ?? d.wallpaperOn
        wallpaperDim = (try? c.decodeIfPresent(Bool.self, forKey: .wallpaperDim)) ?? d.wallpaperDim
        stockWallpaper = (try? c.decodeIfPresent(Bool.self, forKey: .stockWallpaper)) ?? d.stockWallpaper
        showClock = (try? c.decodeIfPresent(Bool.self, forKey: .showClock)) ?? d.showClock
        showWeather = (try? c.decodeIfPresent(Bool.self, forKey: .showWeather)) ?? d.showWeather
        showCurrency = (try? c.decodeIfPresent(Bool.self, forKey: .showCurrency)) ?? d.showCurrency
        showNote = (try? c.decodeIfPresent(Bool.self, forKey: .showNote)) ?? d.showNote
        noteText = (try? c.decodeIfPresent(String.self, forKey: .noteText)) ?? d.noteText
        weatherCity = (try? c.decodeIfPresent(String.self, forKey: .weatherCity)) ?? d.weatherCity
        weatherLat = (try? c.decodeIfPresent(Double.self, forKey: .weatherLat)) ?? d.weatherLat
        weatherLon = (try? c.decodeIfPresent(Double.self, forKey: .weatherLon)) ?? d.weatherLon
        showFavorites = (try? c.decodeIfPresent(Bool.self, forKey: .showFavorites)) ?? d.showFavorites
        adBlock = (try? c.decodeIfPresent(Bool.self, forKey: .adBlock)) ?? d.adBlock
        adAllowlist = (try? c.decodeIfPresent([String].self, forKey: .adAllowlist)) ?? d.adAllowlist
        blockWebRTC = (try? c.decodeIfPresent(Bool.self, forKey: .blockWebRTC)) ?? d.blockWebRTC
        httpsOnly = (try? c.decodeIfPresent(Bool.self, forKey: .httpsOnly)) ?? d.httpsOnly
        javascript = (try? c.decodeIfPresent(Bool.self, forKey: .javascript)) ?? d.javascript
        hidePrivate = (try? c.decodeIfPresent(Bool.self, forKey: .hidePrivate)) ?? d.hidePrivate
        clearOnExit = (try? c.decodeIfPresent(Bool.self, forKey: .clearOnExit)) ?? d.clearOnExit
        lockEnabled = (try? c.decodeIfPresent(Bool.self, forKey: .lockEnabled)) ?? d.lockEnabled
        lockHash = (try? c.decodeIfPresent(String.self, forKey: .lockHash)) ?? d.lockHash
        lockSalt = (try? c.decodeIfPresent(String.self, forKey: .lockSalt)) ?? d.lockSalt
        lockBoth = (try? c.decodeIfPresent(Bool.self, forKey: .lockBoth)) ?? d.lockBoth
        duressHash = (try? c.decodeIfPresent(String.self, forKey: .duressHash)) ?? d.duressHash
        duressSalt = (try? c.decodeIfPresent(String.self, forKey: .duressSalt)) ?? d.duressSalt
        wipeAfter = (try? c.decodeIfPresent(Int.self, forKey: .wipeAfter)) ?? d.wipeAfter
        lockKind = (try? c.decodeIfPresent(PassKind.self, forKey: .lockKind)) ?? d.lockKind
        privateKind = (try? c.decodeIfPresent(PassKind.self, forKey: .privateKind)) ?? d.privateKind
        design = (try? c.decodeIfPresent(Design.self, forKey: .design)) ?? d.design
        barPosition = (try? c.decodeIfPresent(BarPosition.self, forKey: .barPosition)) ?? d.barPosition
        collapseOnScroll = (try? c.decodeIfPresent(Bool.self, forKey: .collapseOnScroll)) ?? d.collapseOnScroll
        floatRight = (try? c.decodeIfPresent(Bool.self, forKey: .floatRight)) ?? d.floatRight
        floatY = (try? c.decodeIfPresent(Double.self, forKey: .floatY)) ?? d.floatY
        privateLock = (try? c.decodeIfPresent(Bool.self, forKey: .privateLock)) ?? d.privateLock
        privateHash = (try? c.decodeIfPresent(String.self, forKey: .privateHash)) ?? d.privateHash
        privateSalt = (try? c.decodeIfPresent(String.self, forKey: .privateSalt)) ?? d.privateSalt
        privateFaceID = (try? c.decodeIfPresent(Bool.self, forKey: .privateFaceID)) ?? d.privateFaceID
        session = (try? c.decodeIfPresent([String].self, forKey: .session)) ?? d.session
    }

    // MARK: пароль входа

    var hasLockPassword: Bool { !lockHash.isEmpty }
    /// замок входа включён хоть одним способом
    var appLockActive: Bool { lockEnabled || hasLockPassword }

    mutating func setLockPassword(_ password: String) {
        lockSalt = UUID().uuidString
        lockHash = Self.hash(password, salt: lockSalt)
    }

    func checkLockPassword(_ password: String) -> Bool {
        hasLockPassword && Self.hash(password, salt: lockSalt) == lockHash
    }

    var hasDuress: Bool { !duressHash.isEmpty }

    mutating func setDuressPassword(_ password: String?) {
        guard let password else { duressHash = ""; duressSalt = ""; return }
        duressSalt = UUID().uuidString
        duressHash = Self.hash(password, salt: duressSalt)
    }

    func checkDuressPassword(_ password: String) -> Bool {
        hasDuress && Self.hash(password, salt: duressSalt) == duressHash
    }

    /// снять пароль входа вместе с ловушкой и удалением данных
    mutating func clearLockPassword() {
        lockHash = ""
        lockSalt = ""
        lockBoth = false
        setDuressPassword(nil)
        wipeAfter = 0
    }

    // MARK: пароль частных вкладок

    static func hash(_ password: String, salt: String) -> String {
        SHA256.hash(data: Data((salt + password).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    mutating func setPrivatePassword(_ password: String) {
        privateSalt = UUID().uuidString
        privateHash = Self.hash(password, salt: privateSalt)
    }

    func checkPrivatePassword(_ password: String) -> Bool {
        !privateHash.isEmpty && Self.hash(password, salt: privateSalt) == privateHash
    }
}

struct Bookmark: Codable, Identifiable, Hashable {
    var id = UUID()
    var title: String
    var url: String
}

struct HistoryItem: Codable, Identifiable, Hashable {
    var id = UUID()
    var title: String
    var url: String
    var date: Date
}

/// Хранилище: настройки, закладки, история, фоновая картинка. Всё лежит в папке приложения на телефоне.
@MainActor
final class Store: ObservableObject {
    @Published var prefs: Prefs { didSet { if prefs != oldValue { savePrefs() } } }
    @Published var bookmarks: [Bookmark] { didSet { save(bookmarks, "bookmarks.json") } }
    @Published var history: [HistoryItem] { didSet { save(history, "history.json") } }
    @Published private(set) var wallpaper: UIImage?

    private static let prefsKey = "pulsnet.prefs"

    init() {
        if let data = UserDefaults.standard.data(forKey: Self.prefsKey),
           let p = try? JSONDecoder().decode(Prefs.self, from: data) {
            prefs = p
        } else {
            prefs = Prefs()
        }
        bookmarks = Self.load([Bookmark].self, "bookmarks.json") ?? []
        history = Self.load([HistoryItem].self, "history.json") ?? []
        if let data = try? Data(contentsOf: Self.fileURL("wallpaper.jpg")) {
            wallpaper = UIImage(data: data)
        }
    }

    // MARK: закладки и история

    func isBookmarked(_ url: URL?) -> Bool {
        guard let s = url?.absoluteString else { return false }
        return bookmarks.contains { $0.url == s }
    }

    func toggleBookmark(title: String, url: URL) {
        let s = url.absoluteString
        if let i = bookmarks.firstIndex(where: { $0.url == s }) {
            bookmarks.remove(at: i)
        } else {
            bookmarks.insert(Bookmark(title: title.isEmpty ? (url.host ?? s) : title, url: s), at: 0)
        }
    }

    func addHistory(title: String, url: URL) {
        let s = url.absoluteString
        if let first = history.first, first.url == s {
            history[0].title = title.isEmpty ? first.title : title
            history[0].date = Date()
            return
        }
        history.insert(HistoryItem(title: title.isEmpty ? (url.host ?? s) : title, url: s, date: Date()), at: 0)
        if history.count > 1000 { history.removeLast(history.count - 1000) }
    }

    /// Полное удаление: всё в памяти — как у только что установленного приложения.
    func resetAll() {
        prefs = Prefs()
        bookmarks = []
        history = []
        wallpaper = nil
    }

    // MARK: фон стартовой страницы

    func setWallpaper(_ data: Data) {
        guard let img = UIImage(data: data) else { return }
        let scaled = img.scaledDown(maxSide: 2200)
        if let jpeg = scaled.jpegData(compressionQuality: 0.85) {
            try? jpeg.write(to: Self.fileURL("wallpaper.jpg"), options: .atomic)
        }
        wallpaper = scaled
        prefs.wallpaperOn = true
    }

    func clearWallpaper() {
        try? FileManager.default.removeItem(at: Self.fileURL("wallpaper.jpg"))
        wallpaper = nil
        prefs.wallpaperOn = false
    }

    // MARK: файлы

    private func savePrefs() {
        if let data = try? JSONEncoder().encode(prefs) {
            UserDefaults.standard.set(data, forKey: Self.prefsKey)
        }
    }

    private func save<T: Encodable>(_ value: T, _ name: String) {
        if let data = try? JSONEncoder().encode(value) {
            try? data.write(to: Self.fileURL(name), options: .atomic)
        }
    }

    private static func load<T: Decodable>(_ type: T.Type, _ name: String) -> T? {
        guard let data = try? Data(contentsOf: fileURL(name)) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    static func fileURL(_ name: String) -> URL {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name)
    }
}

extension UIImage {
    func scaledDown(maxSide: CGFloat) -> UIImage {
        let longest = max(size.width, size.height)
        guard longest > maxSide else { return self }
        let k = maxSide / longest
        let newSize = CGSize(width: (size.width * k).rounded(), height: (size.height * k).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: newSize, format: format).image { _ in
            draw(in: CGRect(origin: .zero, size: newSize))
        }
    }
}
