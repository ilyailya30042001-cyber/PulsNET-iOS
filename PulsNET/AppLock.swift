import SwiftUI
import LocalAuthentication
import WebKit

/// Замок PulsNET: Face ID / Touch ID, свой пароль или оба сразу.
/// - только Face ID: при неудаче можно ввести код телефона (как раньше);
/// - только пароль: пароль PulsNET;
/// - оба: подходит любой способ, а с «Требовать оба» — сначала Face ID, затем пароль.
@MainActor
final class AppLock: ObservableObject {
    @Published var locked: Bool
    /// в режиме «оба» Face ID уже пройден, остаётся пароль
    @Published var faceOK = false
    /// сообщение после неверного пароля (сколько попыток осталось)
    @Published var wrongText: String?
    private var inProgress = false
    private let store: Store
    /// удаление всех данных (пароль-ловушка или исчерпаны попытки); задаёт PulsNETApp
    var onWipe: (() async -> Void)?

    /// Неверные пароли подряд. Отдельно от настроек и пишется сразу: перезапуском приложения не сбросить.
    private static let failsKey = "pulsnet.lockFails"
    var fails: Int {
        get { UserDefaults.standard.integer(forKey: Self.failsKey) }
        set { UserDefaults.standard.set(newValue, forKey: Self.failsKey); UserDefaults.standard.synchronize() }
    }

    init(store: Store) {
        self.store = store
        locked = store.prefs.appLockActive
    }

    static var biometryName: String {
        let ctx = LAContext()
        _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch ctx.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        default: return "код телефона"
        }
    }

    static var biometryIcon: String {
        let ctx = LAContext()
        _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        return ctx.biometryType == .touchID ? "touchid" : "faceid"
    }

    /// Можно ли вообще защитить вход: на телефоне должен быть код-пароль.
    static var available: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    }

    var usesFaceID: Bool { store.prefs.lockEnabled }
    var usesPassword: Bool { store.prefs.hasLockPassword }
    var requireBoth: Bool { usesFaceID && usesPassword && store.prefs.lockBoth }

    /// показывать поле пароля
    var showsPassword: Bool { usesPassword && (!requireBoth || faceOK) }
    /// показывать кнопку Face ID
    var showsFaceID: Bool { usesFaceID && !(requireBoth && faceOK) }

    func lockNow() {
        guard store.prefs.appLockActive else { return }
        faceOK = false
        locked = true
    }

    /// Face ID (запускается сам при открытии приложения).
    func unlock() {
        guard locked, !inProgress else { return }
        guard store.prefs.appLockActive else { locked = false; return }
        guard showsFaceID else { return }
        if !usesPassword && !Self.available {
            locked = false
            return
        }
        inProgress = true
        Task { @MainActor in
            // с паролем PulsNET — только биометрия: код телефона не должен открывать браузер
            let ok = usesPassword
                ? await Biometry.authenticate(reason: "Вход в PulsNET")
                : await Self.authenticate(reason: "Вход в PulsNET")
            inProgress = false
            guard ok else { return }
            if !requireBoth { fails = 0 }
            if requireBoth { faceOK = true } else { open() }
        }
    }

    /// Проверка пароля. Ловушка или последняя неверная попытка — удаление всех данных,
    /// после него PulsNET открывается пустым, как после установки.
    func check(password: String) -> Bool {
        let p = store.prefs
        if p.checkDuressPassword(password) {
            wipe()
            return true
        }
        if p.checkLockPassword(password) {
            if requireBoth && !faceOK { return false }
            fails = 0
            wrongText = nil
            open()
            return true
        }
        let n = fails + 1
        fails = n
        let limit = p.wipeAfter
        if limit > 0 && n >= limit {
            wipe()
            return true
        }
        let word = p.lockKind.digits != nil ? "Неверный код" : "Неверный пароль"
        if limit > 0 {
            let left = limit - n
            wrongText = left == 1
                ? "\(word). Ещё одна ошибка — и все данные PulsNET будут удалены"
                : "\(word). Осталось попыток: \(left)"
        } else {
            wrongText = word
        }
        return false
    }

    private func wipe() {
        inProgress = true
        Task { @MainActor in
            await onWipe?()
            fails = 0
            wrongText = nil
            inProgress = false
            open()
        }
    }

    private func open() {
        faceOK = false
        withAnimation { locked = false }
    }

    static func authenticate(reason: String) async -> Bool {
        let ctx = LAContext()
        ctx.localizedCancelTitle = "Отмена"
        do {
            return try await ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)
        } catch {
            return false
        }
    }
}

struct LockView: View {
    @EnvironmentObject var lock: AppLock
    @EnvironmentObject var store: Store

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 14) {
                Spacer(minLength: 12)
                Image(systemName: "lock.fill")
                    .font(.system(size: 30, weight: .semibold))
                Text("PulsNET")
                    .font(.system(size: 30, weight: .bold))
                if lock.locked {
                    Text(subtitle)
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.6))
                    Text(lock.wrongText ?? " ")
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .multilineTextAlignment(.center)
                        .padding(.bottom, 4)
                    if lock.showsPassword {
                        PasscodeEntry(
                            kind: store.prefs.lockKind,
                            biometricIcon: lock.showsFaceID ? AppLock.biometryIcon : nil,
                            onBiometric: lock.showsFaceID ? { lock.unlock() } : nil,
                            showsError: false
                        ) { code in lock.check(password: code) }
                        .id(lock.faceOK)
                    } else if lock.showsFaceID {
                        Button {
                            lock.unlock()
                        } label: {
                            Label("Войти: \(AppLock.biometryName)", systemImage: AppLock.biometryIcon)
                                .font(.headline)
                                .padding(.horizontal, 22)
                                .padding(.vertical, 12)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.white.opacity(0.18))
                    }
                }
                Spacer(minLength: 12)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 28)
        }
        .environment(\.colorScheme, .dark)
    }

    private var subtitle: String {
        if lock.requireBoth {
            return lock.faceOK ? "Шаг 2 из 2: введите код" : "Шаг 1 из 2: \(AppLock.biometryName)"
        }
        if lock.showsPassword {
            return store.prefs.lockKind.digits != nil ? "Введите код" : "Введите пароль"
        }
        return "Вход по \(AppLock.biometryName)"
    }
}

/// Удаление всех данных PulsNET: вкладки, закладки, история, настройки, пароли, фон, серверы и подписки VPN,
/// cookie и данные сайтов. Приложение остаётся открытым — пустым, как после установки.
/// Файлы, сохранённые в «Файлы» телефона, и выбранный значок не трогаются.
@MainActor
enum DataWipe {
    static func run(store: Store, browser: Browser) async {
        browser.wipeAll()
        await VpnManager.shared.wipe()
        await WKWebsiteDataStore.default().removeData(
            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
        HTTPCookieStorage.shared.removeCookies(since: .distantPast)
        URLCache.shared.removeAllCachedResponses()
        let fm = FileManager.default
        var dirs = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)
        dirs += fm.urls(for: .documentDirectory, in: .userDomainMask)
        dirs.append(fm.temporaryDirectory)
        for dir in dirs {
            for item in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] {
                try? fm.removeItem(at: item)
            }
        }
        if let id = Bundle.main.bundleIdentifier {
            UserDefaults.standard.removePersistentDomain(forName: id)
            UserDefaults.standard.synchronize()
        }
        store.resetAll()
        WebRTCShield.setEnabled(store.prefs.blockWebRTC)
        AdBlock.shared.setEnabled(store.prefs.adBlock)
        await AdBlock.shared.setAllowlist(store.prefs.adAllowlist)
    }
}
