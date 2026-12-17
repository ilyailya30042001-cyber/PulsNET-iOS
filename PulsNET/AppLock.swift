import SwiftUI
import LocalAuthentication

/// Вход в PulsNET по Face ID / Touch ID (или коду телефона, если биометрия не сработала).
@MainActor
final class AppLock: ObservableObject {
    @Published var locked: Bool
    private var inProgress = false

    init(enabled: Bool) {
        locked = enabled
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

    /// Можно ли вообще защитить вход: на телефоне должен быть код-пароль.
    static var available: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    }

    func unlock() {
        guard locked, !inProgress else { return }
        guard Self.available else {
            locked = false
            return
        }
        inProgress = true
        Task { @MainActor in
            let ok = await Self.authenticate(reason: "Вход в PulsNET")
            inProgress = false
            if ok { locked = false }
        }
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

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "lock.fill")
                    .font(.system(size: 44, weight: .semibold))
                    .foregroundStyle(.white)
                Text("PulsNET")
                    .font(.system(size: 34, weight: .bold))
                    .foregroundStyle(.white)
                Button {
                    lock.unlock()
                } label: {
                    Label("Войти: \(AppLock.biometryName)", systemImage: "faceid")
                        .font(.headline)
                        .padding(.horizontal, 22)
                        .padding(.vertical, 12)
                }
                .buttonStyle(.borderedProminent)
                .tint(.white.opacity(0.18))
            }
        }
    }
}
