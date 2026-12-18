import SwiftUI

struct RootView: View {
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @EnvironmentObject var lock: AppLock
    @Environment(\.scenePhase) private var phase
    @Environment(\.colorScheme) private var scheme
    @StateObject private var keyboard = Keyboard()

    var body: some View {
        ZStack(alignment: .bottom) {
            if let tab = browser.current {
                if tab.isPrivate && browser.privateLocked {
                    PrivateLockView()
                } else {
                    TabContent(tab: tab)
                    // панель плавает поверх страницы; при клавиатуре сайта (поле на странице) прячется
                    BottomBar(tab: tab)
                        .opacity(keyboard.visible && !browser.editing ? 0 : 1)
                        .allowsHitTesting(!(keyboard.visible && !browser.editing))
                }
            }
        }
        .environment(\.design, store.prefs.design)
        .tint(store.prefs.design.accent(scheme))
        .fullScreenCover(isPresented: $browser.showTabs) {
            TabsOverview()
                .environmentObject(browser)
                .environmentObject(store)
                .environment(\.design, store.prefs.design)
                .tint(store.prefs.design.accent(scheme))
        }
        .sheet(item: $browser.sheet) { kind in
            sheetView(kind)
                .environmentObject(store)
                .environmentObject(browser)
                .environmentObject(lock)
                .environment(\.design, store.prefs.design)
                .tint(store.prefs.design.accent(scheme))
        }
        .overlay {
            // замок и «шторка» в переключателе приложений, чтобы не было видно открытых сайтов
            if lock.locked || (store.prefs.appLockActive && phase != .active) {
                LockView().transition(.opacity)
            }
        }
        .preferredColorScheme(store.prefs.theme.scheme)
        .onChange(of: phase) { _, newPhase in
            switch newPhase {
            case .background:
                browser.saveSession()
                browser.privateUnlocked = false
                if store.prefs.appLockActive {
                    browser.sheet = nil
                    browser.showTabs = false
                    lock.lockNow()
                }
            case .active:
                if lock.locked { lock.unlock() }
                VpnManager.shared.appBecameActive()
            default:
                break
            }
        }
        .onAppear {
            if lock.locked { lock.unlock() }
        }
    }

    @ViewBuilder
    private func sheetView(_ kind: SheetKind) -> some View {
        switch kind {
        case .settings: SettingsView()
        case .bookmarks: BookmarksView()
        case .history: HistoryView()
        case .vpn: NavigationStack { VpnView() }
        }
    }
}

/// Содержимое вкладки: сайт, стартовая страница или сообщение об ошибке.
/// Сайт без своей нижней панели идёт до самого низа экрана, под нашу стеклянную панель.
/// Если у сайта есть док — страница кончается над нашей панелью, а полоса под ней закрашена цветом дока.
struct TabContent: View {
    @ObservedObject var tab: BrowserTab

    var body: some View {
        ZStack(alignment: .bottom) {
            Color(.systemBackground).ignoresSafeArea()
            if tab.siteDock, !tab.showsStart {
                // полоса под нашей панелью — цветом дока сайта, до самого низа экрана
                Color.clear
                    .frame(maxWidth: .infinity)
                    .frame(height: Chrome.barHeight)
                    .background((tab.dockColor ?? Color(.systemBackground)).ignoresSafeArea(edges: .bottom))
                    .ignoresSafeArea(.keyboard)
            }
            if tab.hasWebView {
                web
                    .opacity(tab.showsStart ? 0 : 1)
                    .allowsHitTesting(!tab.showsStart)
            }
            if tab.showsStart {
                StartPage(tab: tab)
                    .safeAreaPadding(.bottom, Chrome.barHeight)
            } else if let err = tab.errorText {
                ErrorPage(text: err) { tab.retry() }
                    .safeAreaPadding(.bottom, Chrome.barHeight)
            } else if tab.pendingURL != nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    @ViewBuilder
    private var web: some View {
        if tab.siteDock {
            WebContainer(webView: tab.webView)
                .padding(.bottom, Chrome.barHeight)
                .ignoresSafeArea(.keyboard)
        } else {
            WebContainer(webView: tab.webView)
                .ignoresSafeArea(edges: .bottom)
        }
    }
}

/// Видна ли клавиатура (поле ввода на сайте): тогда нижняя панель не мешает.
@MainActor
final class Keyboard: ObservableObject {
    @Published var visible = false

    init() {
        let nc = NotificationCenter.default
        nc.addObserver(forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.visible = true }
        }
        nc.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.visible = false }
        }
    }
}

struct ErrorPage: View {
    let text: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "wifi.exclamationmark")
                .font(.system(size: 44))
                .foregroundStyle(.secondary)
            Text("Не удалось открыть страницу")
                .font(.title3.bold())
            Text(text)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Повторить", action: retry)
                .buttonStyle(.borderedProminent)
                .padding(.top, 6)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }
}
