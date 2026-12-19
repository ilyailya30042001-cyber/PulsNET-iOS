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
    @Published var currentID: UUID? {
        // другая вкладка — строка-кнопка сворачивается
        didSet { if oldValue != nil && oldValue != currentID { collapseBarButton(force: true) } }
    }
    @Published var showTabs = false { didSet { if oldValue && !showTabs { scheduleBarHide() } } }
    /// режим «кнопка слева внизу»: строка развёрнута
    @Published var barShown = false
    /// открыто меню строки — не прятать, пока пользователь что-то выбирает
    var barPinned = false
    private var hideTask: Task<Void, Never>?
    /// обзор вкладок проявлен (во время анимации — прозрачный)
    @Published var overviewShown = false
    /// картинка вкладки, которая сжимается в карточку или разворачивается из неё (как в Safari)
    @Published var zoom: TabZoom?
    /// где на экране лежат карточки обзора
    var cardFrames: [UUID: CGRect] = [:]
    /// направление смены вкладки свайпом по адресной строке
    @Published var slideForward = true
    /// где физический низ телефона: 0 — внизу (вертикально), 1 — справа, -1 — слева (горизонтально)
    @Published var barSide = 0 {
        didSet {
            if barSide != oldValue {
                sideBarOpen = false
                for t in tabs { t.applyInsets() }
            }
        }
    }
    /// горизонтальная ориентация: панель развёрнута из точки
    @Published var sideBarOpen = false
    @Published var editing = false { didSet { if oldValue && !editing { scheduleBarHide() } } }
    @Published var sheet: SheetKind? { didSet { if oldValue != nil && sheet == nil { scheduleBarHide() } } }
    /// частные вкладки разблокированы до ухода приложения в фон
    @Published var privateUnlocked = false

    /// частные вкладки закрыты паролем / Face ID
    var privateLocked: Bool {
        store.prefs.privateLock && !store.prefs.privateHash.isEmpty && !privateUnlocked
    }

    // MARK: строка-кнопка

    var barMode: BarPosition { store.prefs.barPosition }

    /// нажали на кнопку: строка открывается на 3 секунды
    func showBarTemporarily() {
        barPinned = false
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { barShown = true }
        scheduleBarHide()
    }

    /// касание строки: отсчёт 3 секунд заново
    func barTouched() {
        if barMode == .button && barShown { scheduleBarHide() }
    }

    func scheduleBarHide() {
        guard barMode == .button else { return }
        hideTask?.cancel()
        hideTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, !Task.isCancelled else { return }
            // что-то выбрано (ввод адреса, меню, настройки, вкладки) — ждём, пока закроют
            if self.editing || self.sheet != nil || self.showTabs || self.barPinned { return }
            withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { self.barShown = false }
        }
    }

    /// Страницу прокрутили — строка-кнопка сворачивается (если в ней ничего не открыто).
    /// При открытии сайта (force) — сворачивается всегда.
    func collapseBarButton(force: Bool = false) {
        guard barMode == .button, barShown else { return }
        if !force && (editing || sheet != nil || showTabs) { return }
        barPinned = false
        hideTask?.cancel()
        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { barShown = false }
    }

    func applyBarMode() {
        for t in tabs { t.applyInsets() }
        barShown = false
    }

    // MARK: конфиденциальность

    func isAdAllowed(_ host: String) -> Bool {
        store.prefs.adAllowlist.contains(Self.siteHost(host))
    }

    /// реклама на этом сайте: разрешить / снова блокировать
    func toggleAdAllow(_ host: String) {
        let h = Self.siteHost(host)
        guard !h.isEmpty else { return }
        if let i = store.prefs.adAllowlist.firstIndex(of: h) {
            store.prefs.adAllowlist.remove(at: i)
        } else {
            store.prefs.adAllowlist.append(h)
        }
        applyAdAllowlist()
    }

    func applyAdAllowlist() {
        let list = store.prefs.adAllowlist
        Task {
            await AdBlock.shared.setAllowlist(list)
            current?.reload()
        }
    }

    static func siteHost(_ host: String) -> String {
        var h = host.lowercased().trimmingCharacters(in: .whitespaces)
        if let u = URL(string: h.contains("://") ? h : "https://" + h), let uh = u.host { h = uh.lowercased() }
        if h.hasPrefix("www.") { h.removeFirst(4) }
        return h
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
        // сайт восстановленной вкладки не грузим здесь: окна ещё нет, вход и VPN не готовы —
        // WKWebView, созданный так рано, падал при первом касании. Загрузку делает TabContent (loadRestored).
    }

    /// Загрузить сайт восстановленной вкладки, когда приложение готово: окно на экране, вход пройден,
    /// VPN (если включается сам) успел подключиться — но не дольше 8 секунд ожидания.
    func loadRestored(_ tab: BrowserTab, lock: AppLock) async {
        guard tab.pendingURL != nil else { return }
        let vpn = VpnManager.shared
        let started = Date()
        while Date().timeIntervalSince(started) < 8 {
            let waitingVPN = vpn.state == .connecting || (vpn.autoConnect && vpn.selected != nil && vpn.state == .off && Date().timeIntervalSince(started) < 2)
            if !lock.locked && !waitingVPN && UIApplication.shared.applicationState == .active { break }
            try? await Task.sleep(for: .milliseconds(150))
            if Task.isCancelled { return }
        }
        try? await Task.sleep(for: .milliseconds(100))
        guard !Task.isCancelled, tab.id == currentID else { return }
        tab.loadPendingIfNeeded()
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

    /// Удаление всех данных: закрыть все вкладки (и частные) и начать с одной пустой.
    func wipeAll() {
        editing = false
        sheet = nil
        showTabs = false
        overviewShown = false
        zoom = nil
        for t in tabs { t.tearDown() }
        BrowserTab.resetPrivateStore()
        privateUnlocked = false
        let t = BrowserTab(isPrivate: false, browser: self)
        tabs = [t]
        currentID = t.id
    }

    // MARK: обзор вкладок с анимацией как в Safari

    func openTabsOverview() {
        editing = false
        guard !showTabs else { return }
        guard let tab = current else {
            showTabs = true
            overviewShown = true
            return
        }
        Task { @MainActor in
            tab.snapshot = await tab.snapshotNow()
            zoom = TabZoom(tabID: tab.id, image: tab.snapshot, card: .zero, full: true)
            overviewShown = false
            showTabs = true
            // дать сетке разложиться и прокрутиться к текущей вкладке
            try? await Task.sleep(for: .milliseconds(70))
            guard let card = cardFrames[tab.id], card.width > 1 else {
                zoom = nil
                withAnimation(.easeOut(duration: 0.2)) { overviewShown = true }
                return
            }
            withAnimation(.spring(response: 0.42, dampingFraction: 0.88)) {
                zoom?.card = card
                zoom?.full = false
                overviewShown = true
            } completion: {
                self.zoom = nil
            }
        }
    }

    /// Закрыть обзор: выбранная карточка разворачивается на весь экран.
    func closeTabsOverview(select target: BrowserTab? = nil) {
        guard showTabs else { return }
        if let target, target.id != currentID {
            currentID = target.id
            editing = false
            target.loadPendingIfNeeded()
        }
        guard let tab = current, let card = cardFrames[tab.id], card.width > 1 else {
            withAnimation(.easeOut(duration: 0.2)) {
                overviewShown = false
            } completion: {
                self.showTabs = false
            }
            return
        }
        zoom = TabZoom(tabID: tab.id, image: tab.snapshot, card: card, full: false)
        withAnimation(.spring(response: 0.4, dampingFraction: 0.9)) {
            zoom?.full = true
            overviewShown = false
        } completion: {
            self.showTabs = false
            self.zoom = nil
        }
    }

    /// убрать обзор сразу, без анимации (уход в фон, замок)
    func hideOverviewNow() {
        showTabs = false
        overviewShown = false
        zoom = nil
    }

    /// Свайп по адресной строке: соседняя вкладка; за последней — новая.
    func switchRelative(_ step: Int) {
        guard let cur = current else { return }
        let list = tabList(isPrivate: cur.isPrivate)
        guard let i = list.firstIndex(where: { $0.id == cur.id }) else { return }
        let j = i + step
        if j < 0 {
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            return
        }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        slideForward = step > 0
        cur.takeSnapshot()
        withAnimation(.spring(response: 0.36, dampingFraction: 0.9)) {
            if j >= list.count {
                newTab(isPrivate: cur.isPrivate)
            } else {
                currentID = list[j].id
                editing = false
                list[j].loadPendingIfNeeded()
            }
        }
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

/// Картинка вкладки во время перехода «страница ⇄ карточка».
struct TabZoom: Equatable {
    var tabID: UUID
    var image: UIImage?
    var card: CGRect
    var full: Bool
}
