import SwiftUI
import WebKit

enum SheetKind: String, Identifiable {
    case settings, bookmarks, history, vpn
    var id: String { rawValue }
}

/// Все вкладки и общее состояние окна.
@MainActor
final class Browser: ObservableObject {
    let store: Store

    @Published var tabs: [BrowserTab] = []
    @Published var currentID: UUID?
    @Published var showTabs = false
    @Published var editing = false
    @Published var sheet: SheetKind?
    /// частные вкладки разблокированы до ухода приложения в фон
    @Published var privateUnlocked = false

    /// частные вкладки закрыты паролем / Face ID
    var privateLocked: Bool {
        store.prefs.privateLock && !store.prefs.privateHash.isEmpty && !privateUnlocked
    }

    /// уйти из заблокированных частных вкладок к обычным
    func leavePrivate() {
        if let t = tabList(isPrivate: false).last { select(t) } else { newTab() }
    }

    init(store: Store) {
        self.store = store
        // восстановить обычные вкладки прошлого запуска; сайт загружается, когда вкладку откроют
        for s in store.prefs.session {
            guard let u = URL(string: s) else { continue }
            let t = BrowserTab(isPrivate: false, browser: self)
            t.pendingURL = u
            t.showsStart = false
            tabs.append(t)
        }
        if tabs.isEmpty {
            tabs.append(BrowserTab(isPrivate: false, browser: self))
        }
        currentID = tabs.last?.id
        current?.loadPendingIfNeeded()
    }

    var current: BrowserTab? {
        tabs.first { $0.id == currentID }
    }

    func tabList(isPrivate: Bool) -> [BrowserTab] {
        tabs.filter { $0.isPrivate == isPrivate }
    }

    // MARK: вкладки

    @discardableResult
    func newTab(isPrivate: Bool = false, url: URL? = nil, select: Bool = true) -> BrowserTab {
        let t = BrowserTab(isPrivate: isPrivate, browser: self)
        if let i = tabs.firstIndex(where: { $0.id == currentID }) {
            tabs.insert(t, at: i + 1)
        } else {
            tabs.append(t)
        }
        if let url { t.load(url) }
        if select { self.select(t) }
        return t
    }

    func openInNewTab(_ url: URL, isPrivate: Bool) {
        newTab(isPrivate: isPrivate, url: url, select: true)
    }

    func select(_ tab: BrowserTab) {
        current?.takeSnapshot()
        currentID = tab.id
        editing = false
        tab.loadPendingIfNeeded()
    }

    func close(_ tab: BrowserTab) {
        guard let i = tabs.firstIndex(where: { $0.id == tab.id }) else { return }
        let wasCurrent = tab.id == currentID
        tab.tearDown()
        tabs.remove(at: i)
        if tab.isPrivate && tabList(isPrivate: true).isEmpty {
            BrowserTab.resetPrivateStore()
        }
        if tabs.isEmpty {
            let t = BrowserTab(isPrivate: false, browser: self)
            tabs.append(t)
            currentID = t.id
            return
        }
        if wasCurrent {
            let same = tabList(isPrivate: tab.isPrivate)
            let next = same.last ?? tabs[min(i, tabs.count - 1)]
            currentID = next.id
            next.loadPendingIfNeeded()
        }
    }

    func closeAll(isPrivate: Bool) {
        for t in tabList(isPrivate: isPrivate) { close(t) }
    }

    func openTabsOverview() {
        editing = false
        current?.takeSnapshot()
        showTabs = true
    }

    // MARK: адресная строка

    /// Текст из адресной строки: адрес сайта, команда CRM или поисковый запрос.
    func go(_ input: String) {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        editing = false
        guard !text.isEmpty else { return }
        if ["crm", "срм", "админка"].contains(text.lowercased()) {
            openCRM()
            return
        }
        guard let url = Self.resolve(text, engine: store.prefs.searchEngine) else { return }
        open(url)
    }

    func open(_ url: URL) {
        guard let tab = current else {
            newTab(url: url)
            return
        }
        tab.load(url)
    }

    func openCRM() {
        let raw = store.prefs.crmURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty, let url = Self.resolve(raw, engine: store.prefs.searchEngine) else {
            sheet = .settings
            return
        }
        open(url)
    }

    static func resolve(_ text: String, engine: SearchEngine) -> URL? {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if let u = URL(string: s), let scheme = u.scheme?.lowercased(),
           ["http", "https", "about", "file", "data"].contains(scheme) {
            return u
        }
        let looksLikeHost = !s.contains(" ") && (s.contains(".") || s.hasPrefix("localhost") || s.contains(":"))
        if looksLikeHost {
            // локальные адреса (роутер, CRM в мастерской) — по http, остальное — по https
            let local = s.hasPrefix("localhost") || s.hasPrefix("192.168.") || s.hasPrefix("10.") || s.hasPrefix("127.")
            if let u = URL(string: (local ? "http://" : "https://") + s), u.host != nil {
                return u
            }
        }
        return engine.url(for: s)
    }

    // MARK: сохранение

    func saveSession() {
        store.prefs.session = tabList(isPrivate: false).compactMap { t in
            if t.showsStart && t.pendingURL == nil { return nil }
            return (t.url ?? t.pendingURL)?.absoluteString
        }
    }
}
