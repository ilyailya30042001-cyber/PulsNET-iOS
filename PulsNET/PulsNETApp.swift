import SwiftUI

@main
struct PulsNETApp: App {
    @StateObject private var store: Store
    @StateObject private var browser: Browser
    @StateObject private var lock: AppLock

    init() {
        let s = Store()
        _store = StateObject(wrappedValue: s)
        _browser = StateObject(wrappedValue: Browser(store: s))
        _lock = StateObject(wrappedValue: AppLock(enabled: s.prefs.lockEnabled))
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(store)
                .environmentObject(browser)
                .environmentObject(lock)
                .environment(\.locale, Locale(identifier: "ru_RU"))
                .task {
                    AdBlock.shared.setEnabled(store.prefs.adBlock)
                    await AdBlock.shared.load()
                }
        }
    }
}
