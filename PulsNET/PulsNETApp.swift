import SwiftUI
import WebKit

@main
struct PulsNETApp: App {
    @StateObject private var store: Store
    @StateObject private var browser: Browser
    @StateObject private var lock: AppLock

    init() {
        let s = Store()
        // «Очищать после закрытия»: прошлый запуск не оставляет следов
        if s.prefs.clearOnExit {
            s.prefs.session = []
            s.history = []
        }
        let b = Browser(store: s)
        let l = AppLock(store: s)
        l.onWipe = { [weak s, weak b] in
            guard let s, let b else { return }
            await DataWipe.run(store: s, browser: b)
        }
        _store = StateObject(wrappedValue: s)
        _browser = StateObject(wrappedValue: b)
        _lock = StateObject(wrappedValue: l)
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .environmentObject(browser)
                .environmentObject(lock)
                .environment(\.locale, Locale(identifier: "ru_RU"))
                .task {
                    if store.prefs.clearOnExit {
                        await WKWebsiteDataStore.default().removeData(
                            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
                    }
                    VpnManager.shared.startIfNeeded()
                    WebRTCShield.setEnabled(store.prefs.blockWebRTC)
                    AdBlock.shared.setEnabled(store.prefs.adBlock)
                    await AdBlock.shared.setAllowlist(store.prefs.adAllowlist)
                }
        }
    }
}
