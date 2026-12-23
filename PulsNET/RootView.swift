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
                        .id(tab.id)
                        .transition(.asymmetric(
                            insertion: .move(edge: browser.slideForward ? .trailing : .leading),
                            removal: .move(edge: browser.slideForward ? .leading : .trailing)))
                    // панель плавает поверх страницы; при клавиатуре сайта (поле на странице) прячется.
                    // В горизонтальной ориентации — точка у края, где физический низ телефона.
                    let mode = store.prefs.barPosition
                    if mode == .top {
                        // строка вверху: при прокрутке вниз сворачивается в полоску сверху
                        VStack {
                            BottomBar(tab: tab, top: true)
                            Spacer(minLength: 0)
                        }
                    } else {
                        Group {
                            if browser.barSide != 0 && !browser.editing {
                                SideBar(tab: tab, side: browser.barSide)
                            } else if mode == .button && !browser.barShown && !browser.editing && !tab.showsStart {
                                CornerButton(tab: tab)
                                    .transition(.scale(scale: 0.6, anchor: store.prefs.floatRight ? .bottomTrailing : .bottomLeading).combined(with: .opacity))
                            } else {
                                BottomBar(tab: tab)
                                    .transition(.scale(scale: 0.9, anchor: .bottomLeading).combined(with: .opacity))
                            }
                        }
                        .opacity(keyboard.visible && !browser.editing ? 0 : 1)
                        .allowsHitTesting(!(keyboard.visible && !browser.editing))
                    }
                }
            }
            // обзор вкладок поверх браузера (не отдельным экраном — ради анимации как в Safari)
            if browser.showTabs {
                TabsOverview()
                    .opacity(browser.overviewShown ? 1 : 0)
                    .allowsHitTesting(browser.overviewShown && browser.zoom == nil)
            }
            TabZoomLayer()
        }
        .environment(\.design, store.prefs.design)
        .tint(store.prefs.design.accent(scheme))
        .background(GeometryReader { g in
            Color.clear
                .onAppear { updateSide(g.size) }
                .onChange(of: g.size) { _, s in updateSide(s) }
                .onReceive(NotificationCenter.default.publisher(for: UIDevice.orientationDidChangeNotification)) { _ in
                    // переворот 90° ↔ 270° размер не меняет — смотрим ориентацию отдельно
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { updateSide(g.size) }
                }
        })
        .modifier(UpdatePrompt(locked: lock.locked))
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
            } else if phase != .active && store.prefs.hidePrivate && browser.current?.isPrivate == true {
                PrivateCover()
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
                    browser.hideOverviewNow()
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

    /// где физический низ телефона: в горизонтальной ориентации — справа (1) или слева (-1)
    private func updateSide(_ size: CGSize) {
        guard UIDevice.current.userInterfaceIdiom == .phone, size.width > size.height else {
            if browser.barSide != 0 { browser.barSide = 0 }
            return
        }
        let o = (UIApplication.shared.connectedScenes.first as? UIWindowScene)?.effectiveGeometry.interfaceOrientation
        let side = o == .landscapeLeft ? -1 : 1
        if browser.barSide != side { browser.barSide = side }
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
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var lock: AppLock

    private var portrait: Bool { browser.barSide == 0 }
    private var mode: BarPosition { browser.barMode }
    private var docked: Bool { tab.siteDock && portrait && mode == .bottom }
    /// отступ стартовой страницы под строку
    private var startTop: CGFloat { mode == .top ? Chrome.barHeight : 0 }
    private var startBottom: CGFloat { mode == .top || !portrait ? 0 : Chrome.barHeight }

    var body: some View {
        ZStack(alignment: .bottom) {
            Color(.systemBackground).ignoresSafeArea()
            if docked, !tab.showsStart {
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
                    .safeAreaPadding(.top, startTop)
                    .safeAreaPadding(.bottom, startBottom)
            } else if let err = tab.errorText {
                ErrorPage(text: err, insecure: tab.insecureURL == nil ? nil : { tab.openInsecure() }) { tab.retry() }
                    .safeAreaPadding(.top, startTop)
                    .safeAreaPadding(.bottom, startBottom)
            } else if tab.pendingURL != nil {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: tab.id) { await browser.loadRestored(tab, lock: lock) }
    }

    @ViewBuilder
    private var web: some View {
        if docked {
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
    var insecure: (() -> Void)? = nil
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
            if let insecure {
                Button("Всё равно открыть (без шифрования)", action: insecure)
                    .font(.subheadline)
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }
}

/// Страница, которая сжимается в карточку обзора или разворачивается из неё.
struct TabZoomLayer: View {
    @EnvironmentObject var browser: Browser
    @Environment(\.design) private var design
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        GeometryReader { g in
            if let z = browser.zoom {
                let screen = g.frame(in: .global)
                let r = z.full ? screen : z.card
                content(z)
                    .frame(width: max(r.width, 1), height: max(r.height, 1), alignment: .top)
                    .clipShape(RoundedRectangle(cornerRadius: z.full ? 0 : 18, style: .continuous))
                    .shadow(color: .black.opacity(z.full ? 0 : 0.18), radius: 10, y: 4)
                    .position(x: r.midX - screen.minX, y: r.midY - screen.minY)
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
    }

    @ViewBuilder
    private func content(_ z: TabZoom) -> some View {
        if let img = z.image {
            Color(.secondarySystemBackground)
                .overlay(alignment: .top) {
                    Image(uiImage: img).resizable().scaledToFill()
                }
                .clipped()
        } else {
            design.background(scheme)
                .overlay {
                    Text(design == .dots ? "PULSNET" : "PulsNET")
                        .font(.system(size: 28, weight: .bold, design: design.fontDesign))
                        .foregroundStyle(.secondary)
                }
        }
    }
}

/// Шторка частного режима в переключателе приложений: сайты частных вкладок не видны.
struct PrivateCover: View {
    var body: some View {
        ZStack {
            Color(red: 0.08, green: 0.08, blue: 0.09).ignoresSafeArea()
            VStack(spacing: 12) {
                Image(systemName: "eye.slash.fill").font(.system(size: 36, weight: .semibold))
                Text("Частный доступ").font(.title3.bold())
            }
            .foregroundStyle(.white.opacity(0.85))
        }
    }
}
