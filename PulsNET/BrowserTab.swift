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
    @Published var snapshot: UIImage?
    @Published private(set) var hasWebView = false

    /// адрес вкладки, восстановленной после перезапуска: загружается, когда вкладку откроют
    var pendingURL: URL?

    private var web: WKWebView?
    private var bag = Set<AnyCancellable>()

    /// общее хранилище частных вкладок: cookie живут, пока открыта хотя бы одна частная вкладка
    private static var privateStore = WKWebsiteDataStore.nonPersistent()

    static func resetPrivateStore() {
        privateStore = WKWebsiteDataStore.nonPersistent()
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

        let w = WKWebView(frame: .zero, configuration: config)
        w.allowsBackForwardNavigationGestures = true
        w.allowsLinkPreview = true
        w.isFindInteractionEnabled = true
        w.navigationDelegate = self
        w.uiDelegate = self
        w.scrollView.contentInsetAdjustmentBehavior = .automatic
        if #available(iOS 16.4, *) { w.isInspectable = true }

        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(pullToRefresh(_:)), for: .valueChanged)
        w.scrollView.refreshControl = refresh

        w.publisher(for: \.title).receive(on: RunLoop.main).map { $0 ?? "" }.assign(to: &$title)
        w.publisher(for: \.url).receive(on: RunLoop.main).assign(to: &$url)
        w.publisher(for: \.estimatedProgress).receive(on: RunLoop.main).assign(to: &$progress)
        w.publisher(for: \.isLoading).receive(on: RunLoop.main).assign(to: &$isLoading)
        w.publisher(for: \.canGoBack).receive(on: RunLoop.main).assign(to: &$canGoBack)
        w.publisher(for: \.canGoForward).receive(on: RunLoop.main).assign(to: &$canGoForward)
        return w
    }

    @objc private func pullToRefresh(_ sender: UIRefreshControl) {
        reload()
        sender.endRefreshing()
    }
}

// MARK: - навигация

extension BrowserTab: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else { return .allow }
        if ["http", "https", "about", "data", "blob", "file", "javascript"].contains(scheme) { return .allow }
        // tel:, mailto:, ссылки на App Store и другие приложения — открывает система
        _ = await UIApplication.shared.open(url)
        return .cancel
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        errorText = nil
        failedURL = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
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
}
