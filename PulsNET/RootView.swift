import SwiftUI

struct RootView: View {
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @EnvironmentObject var lock: AppLock
    @Environment(\.scenePhase) private var phase

    var body: some View {
        ZStack {
            if let tab = browser.current {
                TabContent(tab: tab)
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        BottomBar(tab: tab)
                    }
            }
        }
        .fullScreenCover(isPresented: $browser.showTabs) {
            TabsOverview()
                .environmentObject(browser)
                .environmentObject(store)
        }
        .sheet(item: $browser.sheet) { kind in
            sheetView(kind)
                .environmentObject(store)
                .environmentObject(browser)
                .environmentObject(lock)
        }
        .overlay {
            // замок и «шторка» в переключателе приложений, чтобы не было видно открытых сайтов
            if lock.locked || (store.prefs.lockEnabled && phase != .active) {
                LockView().transition(.opacity)
            }
        }
        .preferredColorScheme(store.prefs.theme.scheme)
        .onChange(of: phase) { _, newPhase in
            switch newPhase {
            case .background:
                browser.saveSession()
                if store.prefs.lockEnabled {
                    browser.sheet = nil
                    browser.showTabs = false
                    lock.locked = true
                }
            case .active:
                if lock.locked { lock.unlock() }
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
        }
    }
}

/// Содержимое вкладки: сайт, стартовая страница или сообщение об ошибке.
struct TabContent: View {
    @ObservedObject var tab: BrowserTab

    var body: some View {
        ZStack {
            Color(.systemBackground).ignoresSafeArea()
            if tab.hasWebView {
                WebContainer(webView: tab.webView)
                    .opacity(tab.showsStart ? 0 : 1)
                    .allowsHitTesting(!tab.showsStart)
            }
            if tab.showsStart {
                StartPage(tab: tab)
            } else if let err = tab.errorText {
                ErrorPage(text: err) { tab.retry() }
            } else if tab.pendingURL != nil {
                ProgressView()
            }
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
