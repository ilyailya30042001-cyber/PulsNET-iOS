import SwiftUI
import LocalAuthentication

/// Замок PulsNET: Face ID / Touch ID, свой пароль или оба сразу.
/// - только Face ID: при неудаче можно ввести код телефона (как раньше);
/// - только пароль: пароль PulsNET;
/// - оба: подходит любой способ, а с «Требовать оба» — сначала Face ID, затем пароль.
@MainActor
final class AppLock: ObservableObject {
    @Published var locked: Bool
    /// в режиме «оба» Face ID уже пройден, остаётся пароль
    @Published var faceOK = false
    private var inProgress = false
    private let store: Store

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
            if requireBoth { faceOK = true } else { open() }
        }
    }

    func check(password: String) -> Bool {
        guard store.prefs.checkLockPassword(password) else { return false }
        if requireBoth && !faceOK { return false }
        open()
        return true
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
    @State private var password = ""
    @State private var wrong = false
    @State private var shake: CGFloat = 0
    @FocusState private var focused: Bool

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "lock.fill")
                    .font(.system(size: 44, weight: .semibold))
                Text("PulsNET")
                    .font(.system(size: 34, weight: .bold))
                if lock.requireBoth {
                    Text(lock.faceOK ? "Шаг 2 из 2: пароль" : "Шаг 1 из 2: \(AppLock.biometryName)")
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.6))
                }
                if lock.locked && lock.showsPassword {
                    HStack(spacing: 10) {
                        SecureField("Пароль", text: $password)
                            .focused($focused)
                            .submitLabel(.go)
                            .onSubmit(check)
                            .padding(.horizontal, 16)
                            .frame(height: 48)
                            .background(Capsule().fill(Color.white.opacity(0.12)))
                            .overlay(Capsule().stroke(wrong ? Color.red : .clear, lineWidth: 1.5))
                        Button(action: check) {
                            Image(systemName: "arrow.right")
                                .font(.system(size: 18, weight: .bold))
                                .frame(width: 48, height: 48)
                                .background(Circle().fill(Color.white.opacity(0.22)))
                        }
                        .buttonStyle(.plain)
                        .disabled(password.isEmpty)
                    }
                    .offset(x: shake)
                    .frame(maxWidth: 340)
                    if wrong {
                        Text("Неверный пароль").font(.footnote).foregroundStyle(.red)
                    }
                }
                if lock.locked && lock.showsFaceID {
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
            .foregroundStyle(.white)
            .padding(.horizontal, 28)
        }
        .environment(\.colorScheme, .dark)
        .onChange(of: lock.faceOK) { _, ok in if ok { focused = true } }
        .onAppear { if lock.locked && !lock.usesFaceID { focused = true } }
    }

    private func check() {
        if lock.check(password: password) {
            password = ""
            wrong = false
            focused = false
        } else {
            wrong = true
            password = ""
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            withAnimation(.linear(duration: 0.06).repeatCount(5, autoreverses: true)) { shake = 10 }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { shake = 0 }
        }
    }
}
