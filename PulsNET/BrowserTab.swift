import SwiftUI
import WebKit
import Combine

/// Одна вкладка. WKWebView создаётся при первой загрузке страницы: вкладка со стартовой страницей памяти почти не занимает.
@MainActor
final class BrowserTab: NSObject, ObservableObject, Identifiable {
    let id = UUID()
    let isPrivate: Bool
    weak var browser: Browser?

    @Published var title: String = ""
    @Published var url: URL?
    @Published var progress: Double = 0
    @Published var isLoading = false
    @Published var canGoBack = false
    @Published var canGoForward = false
    @Published var showsStart = true
    @Published var errorText: String?
    /// адрес, который не открылся: «Повторить» загружает его, а не прошлую страницу
    var failedURL: URL?
    /// http-адрес, который мы подняли до https («Только HTTPS»); если https не открылся — можно открыть его
    private var upgradedFrom: URL?
    @Published var insecureURL: URL?
    /// сайты, которые пользователь разрешил открывать без шифрования (до перезапуска)
    static var allowedHTTP = Set<String>()
    @Published var snapshot: UIImage?
    @Published private(set) var hasWebView = false

    /// у сайта своя нижняя панель (док): тогда страница кончается над нашей панелью, а полоса под ней — цвета дока
    @Published private(set) var siteDock = false
    @Published private(set) var dockColor: Color?
    /// панель свёрнута в маленькую капсулу с адресом (при прокрутке вниз)
    @Published var collapsed = false { didSet { if collapsed != oldValue { applyInsets() } } }
    private var lastOffset: CGFloat = 0
    /// где началась прокрутка в текущую сторону
    private var anchorOffset: CGFloat = 0
    private var scrollDir = 0

    /// адрес вкладки, восстановленной после перезапуска: загружается, когда вкладку откроют
    var pendingURL: URL?

    private var web: WKWebView?
    private var bag = Set<AnyCancellable>()

    /// общее хранилище частных вкладок: cookie живут, пока открыта хотя бы одна частная вкладка
    private static var privateStore: WKWebsiteDataStore = {
        let s = WKWebsiteDataStore.nonPersistent()
        VpnManager.shared.apply(to: s)
        return s
    }()

    static func resetPrivateStore() {
        privateStore = WKWebsiteDataStore.nonPersistent()
        VpnManager.shared.apply(to: privateStore)
    }

    static func applyProxyToPrivateStore() {
        VpnManager.shared.apply(to: privateStore)
    }

    init(isPrivate: Bool, browser: Browser?) {
        self.isPrivate = isPrivate
        self.browser = browser
        super.init()
    }

    var webView: WKWebView {
        if let w = web { return w }
        let w = makeWebView()
        web = w
        hasWebView = true
        return w
    }

    var displayTitle: String {
        if showsStart && pendingURL == nil { return "Новая вкладка" }
        if !title.isEmpty { return title }
        return (url ?? pendingURL)?.host ?? "Новая вкладка"
    }

    var displayHost: String {
        guard let u = url ?? pendingURL else { return "" }
        var h = u.host ?? u.absoluteString
        if h.hasPrefix("www.") { h.removeFirst(4) }
        return h
    }

    // MARK: действия

    func load(_ url: URL) {
        collapsed = false
        pendingURL = nil
        errorText = nil
        showsStart = false
        webView.load(URLRequest(url: url))
    }

    func loadPendingIfNeeded() {
        if let u = pendingURL { load(u) }
    }

    /// «Назад»: со стартовой страницы — к последнему сайту вкладки, с первой страницы сайта — на стартовую
    func goBack() {
        if showsStart {
            if web?.url != nil { showsStart = false }
            return
        }
        if let w = web, w.canGoBack { w.goBack() } else { showsStart = true }
    }

    var canGoBackOrHome: Bool {
        showsStart ? (hasWebView && url != nil) : true
    }

    func goForward() { web?.goForward() }

    func reload() {
        errorText = nil
        web?.reload()
    }

    func retry() {
        if let u = failedURL { load(u) } else { reload() }
    }

    func stop() { web?.stopLoading() }

    func goHome() {
        showsStart = true
        errorText = nil
    }

    func findOnPage() {
        guard let w = web, !showsStart else { return }
        w.findInteraction?.presentFindNavigator(showingReplace: false)
    }

    func takeSnapshot() {
        guard let w = web, !showsStart, w.bounds.width > 0 else {
            snapshot = nil
            return
        }
        let config = WKSnapshotConfiguration()
        config.snapshotWidth = 360
        Task { @MainActor in
            if let img = try? await w.takeSnapshot(configuration: config) {
                self.snapshot = img
            }
        }
    }

    /// Снимок страницы во всю ширину — для анимации перехода к обзору вкладок.
    func snapshotNow() async -> UIImage? {
        guard let w = web, !showsStart, w.bounds.width > 0 else { return nil }
        let config = WKSnapshotConfiguration()
        config.snapshotWidth = NSNumber(value: Double(w.bounds.width))
        return try? await w.takeSnapshot(configuration: config)
    }

    func tearDown() {
        bag.removeAll()
        web?.stopLoading()
        web?.navigationDelegate = nil
        web?.uiDelegate = nil
        web?.removeFromSuperview()
        web = nil
    }

    // MARK: создание WKWebView

    private func makeWebView() -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = isPrivate ? Self.privateStore : WKWebsiteDataStore.default()
        config.allowsInlineMediaPlayback = true
        config.preferences.isElementFullscreenEnabled = true
        // как у Safari: иначе часть сайтов (в том числе вход в Google) считает браузер «встроенным»
        let major = UIDevice.current.systemVersion.split(separator: ".").first.map(String.init) ?? "17"
        config.applicationNameForUserAgent = "Version/\(major).0 Mobile/15E148 Safari/604.1"
        AdBlock.shared.attach(config.userContentController)
        WebRTCShield.attach(config.userContentController)
        config.userContentController.add(WeakScriptHandler(self), name: "pulsScroll")

        let w = WKWebView(frame: .zero, configuration: config)
        w.allowsBackForwardNavigationGestures = true
        w.allowsLinkPreview = true
        w.isFindInteractionEnabled = true
        w.navigationDelegate = self
        w.uiDelegate = self
        w.scrollView.contentInsetAdjustmentBehavior = .automatic
        // страница уходит под стеклянную панель: прозрачный фон за краем страницы
        w.isOpaque = false
        w.backgroundColor = .clear
        w.scrollView.backgroundColor = .clear
        if #available(iOS 16.4, *) { w.isInspectable = true }

        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(pullToRefresh(_:)), for: .valueChanged)
        w.scrollView.refreshControl = refresh

        w.publisher(for: \.title).receive(on: DispatchQueue.main).map { $0 ?? "" }.assign(to: &$title)
        w.publisher(for: \.url).receive(on: DispatchQueue.main).assign(to: &$url)
        w.publisher(for: \.estimatedProgress).receive(on: DispatchQueue.main).assign(to: &$progress)
        w.publisher(for: \.isLoading).receive(on: DispatchQueue.main).assign(to: &$isLoading)
        w.publisher(for: \.canGoBack).receive(on: DispatchQueue.main).assign(to: &$canGoBack)
        w.publisher(for: \.canGoForward).receive(on: DispatchQueue.main).assign(to: &$canGoForward)
        // без receive(on:): RunLoop.main во время прокрутки молчит (режим отслеживания касания),
        // и события доходили только после того, как палец отпущен
        w.scrollView.publisher(for: \.contentOffset)
            .sink { [weak self] p in MainActor.assumeIsolated { self?.scrolled(p.y) } }
            .store(in: &bag)
        applyInsets(w)
        return w
    }

    // MARK: нижняя панель: отступ страницы, док сайта, сворачивание

    /// Отступ снизу, чтобы конец страницы не прятался под нашей панелью.
    func applyInsets(_ given: WKWebView? = nil) {
        guard let w = given ?? web else { return }
        // в горизонтальной ориентации панель — точка сбоку, отступ снизу не нужен
        let side = browser?.barSide ?? 0
        let mode = browser?.barMode ?? .bottom
        let barH = collapsed ? Chrome.collapsedHeight : Chrome.barHeight
        var top: CGFloat = 0
        var bottom: CGFloat = 0
        switch mode {
        case .bottom: bottom = (siteDock || side != 0) ? 0 : barH
        case .top: top = barH
        case .button: bottom = 0
        }
        if w.scrollView.contentInset.bottom != bottom {
            w.scrollView.contentInset.bottom = bottom
            w.scrollView.verticalScrollIndicatorInsets.bottom = bottom
        }
        if w.scrollView.contentInset.top != top {
            let atTop = w.scrollView.contentOffset.y <= -w.scrollView.adjustedContentInset.top + 1
            w.scrollView.contentInset.top = top
            w.scrollView.verticalScrollIndicatorInsets.top = top
            // страница в самом верху остаётся в самом верху, под строкой
            if atTop { w.scrollView.contentOffset.y = -w.scrollView.adjustedContentInset.top }
        }
    }

    /// Прокрутка: iOS сообщает о ней мелкими шагами (по несколько точек), поэтому считаем путь
    /// в одну сторону: вниз на 30 точек — панель сворачивается, вверх на 30 — разворачивается.
    private func scrolled(_ y: CGFloat) {
        guard let w = web else { return }
        let prev = lastOffset
        lastOffset = y
        let sv = w.scrollView
        guard !(siteDock && browser?.barMode == .bottom), !showsStart, sv.isTracking || sv.isDragging || sv.isDecelerating else {
            anchorOffset = y
            scrollDir = 0
            return
        }
        let top = -sv.adjustedContentInset.top
        let maxY = sv.contentSize.height - sv.bounds.height + sv.adjustedContentInset.bottom
        if y <= top + 1 {
            if collapsed { collapsed = false }
            anchorOffset = y
            return
        }
        // пружина у нижнего края — не прокрутка
        if y > maxY { return }
        let dy = y - prev
        if dy == 0 { return }
        let dir = dy > 0 ? 1 : -1
        if dir != scrollDir {
            scrollDir = dir
            anchorOffset = prev
        }
        let moved = y - anchorOffset
        if moved > 30 && y > top + 40 {
            if !collapsed && canCollapse { collapsed = true }
            browser?.collapseBarButton()
        } else if moved < -30 {
            if collapsed { collapsed = false }
        }
    }

    /// «Сворачивать при прокрутке» включено
    private var canCollapse: Bool { browser?.store.prefs.collapseOnScroll ?? true }

    /// прокрутка внутри блока страницы (сообщает скрипт)
    func innerScroll(_ kind: String) {
        guard !(siteDock && browser?.barMode == .bottom), !showsStart else { return }
        switch kind {
        case "down":
            if !collapsed && canCollapse { collapsed = true }
            browser?.collapseBarButton()
        case "up", "top": if collapsed { collapsed = false }
        default: break
        }
    }

    /// Ищет у сайта прикреплённую нижнюю панель (как в Android-версии) и её цвет.
    func detectDock() {
        guard let w = web, !showsStart else { return }
        let zone = Int(Chrome.barHeight + w.safeAreaInsets.bottom + 12)
        let js = Chrome.dockJS(zone: zone, known: siteDock)
        w.evaluateJavaScript(js) { [weak self] result, _ in
            Task { @MainActor in
                guard let self, let s = result as? String else { return }
                let parts = s.split(separator: "|", maxSplits: 1).map(String.init)
                let dock = parts.first == "1"
                let color = parts.count > 1 ? Chrome.parseCSSColor(parts[1]) : nil
                if dock != self.siteDock {
                    withAnimation(.easeOut(duration: 0.2)) { self.siteDock = dock }
                    if dock { self.collapsed = false }
                    self.applyInsets()
                }
                self.dockColor = dock ? (color ?? Color(uiColor: w.underPageBackgroundColor)) : nil
            }
        }
    }

    private func resetDock() {
        if siteDock { siteDock = false; dockColor = nil; applyInsets() }
    }

    @objc private func pullToRefresh(_ sender: UIRefreshControl) {
        reload()
        sender.endRefreshing()
    }
}

// MARK: - навигация

extension BrowserTab: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 preferences: WKWebpagePreferences) async -> (WKNavigationActionPolicy, WKWebpagePreferences) {
        let prefs = browser?.store.prefs
        preferences.allowsContentJavaScript = prefs?.javascript ?? true
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else { return (.allow, preferences) }
        // «Только HTTPS»: страницу по http открываем по https; локальные адреса (роутер, CRM) не трогаем
        if scheme == "http", prefs?.httpsOnly == true, navigationAction.targetFrame?.isMainFrame ?? true,
           let host = url.host?.lowercased(), !Self.isLocal(host), !Self.allowedHTTP.contains(host),
           var c = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            c.scheme = "https"
            if c.port == 80 { c.port = nil }
            if let secure = c.url {
                upgradedFrom = url
                Task { @MainActor in webView.load(URLRequest(url: secure)) }
                return (.cancel, preferences)
            }
        }
        if ["http", "https", "about", "data", "blob", "file", "javascript"].contains(scheme) { return (.allow, preferences) }
        // tel:, mailto:, ссылки на App Store и другие приложения — открывает система
        _ = await UIApplication.shared.open(url)
        return (.cancel, preferences)
    }

    static func isLocal(_ host: String) -> Bool {
        if host == "localhost" || host.hasSuffix(".local") || host.hasSuffix(".lan") || !host.contains(".") { return true }
        // IP-адреса почти никогда не имеют сертификата
        return host.allSatisfy { $0.isNumber || $0 == "." || $0 == ":" }
    }

    /// открыть без шифрования сайт, у которого нет HTTPS
    func openInsecure() {
        guard let u = insecureURL, let h = u.host?.lowercased() else { return }
        Self.allowedHTTP.insert(h)
        insecureURL = nil
        load(u)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        errorText = nil
        failedURL = nil
        collapsed = false
        if browser?.current === self { browser?.collapseBarButton(force: true) }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        upgradedFrom = nil
        insecureURL = nil
        resetDock()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        detectDock()
        // панели многих сайтов появляются после загрузки скриптов
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(1.5))
            self?.detectDock()
            try? await Task.sleep(for: .seconds(3))
            self?.detectDock()
        }
        if !isPrivate, let u = webView.url, let s = u.scheme, s.hasPrefix("http") {
            browser?.store.addHistory(title: webView.title ?? "", url: u)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showError(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showError(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    private func showError(_ error: Error) {
        let e = error as NSError
        // отмена (переход на другую страницу) и «загрузка прервана» (видео, скачивание) — не ошибки
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return }
        if e.domain == "WebKitErrorDomain" && (e.code == 102 || e.code == 204) { return }
        failedURL = e.userInfo[NSURLErrorFailingURLErrorKey] as? URL
        errorText = e.localizedDescription
        if let up = upgradedFrom, failedURL == nil || failedURL?.host?.lowercased() == up.host?.lowercased() {
            insecureURL = up
            failedURL = up
            errorText = "У сайта \(up.host ?? "") нет защищённого соединения (HTTPS), а в настройках включено «Только HTTPS»."
            upgradedFrom = nil
        }
    }
}

// MARK: - новые окна (target=_blank, window.open)

extension BrowserTab: WKUIDelegate {
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            browser?.openInNewTab(url, isPrivate: isPrivate)
        }
        return nil
    }

    func webViewDidClose(_ webView: WKWebView) {
        browser?.close(self)
    }

    // MARK: нажатие и удержание ссылки

    func webView(_ webView: WKWebView, contextMenuConfigurationForElement elementInfo: WKContextMenuElementInfo,
                 completionHandler: @escaping (UIContextMenuConfiguration?) -> Void) {
        guard let url = elementInfo.linkURL else { completionHandler(nil); return }
        let priv = isPrivate
        let config = UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            var items: [UIMenuElement] = [
                UIAction(title: "Открыть в новой вкладке", image: UIImage(systemName: "plus.square.on.square")) { _ in
                    self?.browser?.newTab(isPrivate: priv, url: url, select: true)
                },
                UIAction(title: "Открыть в фоновой вкладке", image: UIImage(systemName: "square.on.square.dashed")) { _ in
                    self?.browser?.newTab(isPrivate: priv, url: url, select: false)
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                },
            ]
            if !priv {
                items.append(UIAction(title: "Открыть в частной вкладке", image: UIImage(systemName: "eye.slash")) { _ in
                    self?.browser?.newTab(isPrivate: true, url: url, select: true)
                })
            }
            let copy = UIAction(title: "Скопировать ссылку", image: UIImage(systemName: "doc.on.doc")) { _ in
                UIPasteboard.general.url = url
            }
            let share = UIAction(title: "Поделиться…", image: UIImage(systemName: "square.and.arrow.up")) { _ in
                Self.share(url)
            }
            return UIMenu(children: [UIMenu(options: .displayInline, children: items),
                                     UIMenu(options: .displayInline, children: [copy, share])])
        }
        completionHandler(config)
    }

    /// Нажатие на превью ссылки — открыть её в этой же вкладке.
    func webView(_ webView: WKWebView, contextMenuForElement elementInfo: WKContextMenuElementInfo,
                 willCommitWithAnimator animator: UIContextMenuInteractionCommitAnimating) {
        guard let url = elementInfo.linkURL else { return }
        animator.addCompletion { [weak self] in self?.load(url) }
    }

    private static func share(_ url: URL) {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first,
              var top = scene.keyWindow?.rootViewController else { return }
        while let p = top.presentedViewController { top = p }
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = top.view
        vc.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
        top.present(vc, animated: true)
    }
}

/// Сообщения со страницы без цикла ссылок (WKUserContentController держит обработчик сильно).
final class WeakScriptHandler: NSObject, WKScriptMessageHandler {
    weak var tab: BrowserTab?

    init(_ tab: BrowserTab) {
        self.tab = tab
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let s = message.body as? String else { return }
        MainActor.assumeIsolated { tab?.innerScroll(s) }
    }
}
