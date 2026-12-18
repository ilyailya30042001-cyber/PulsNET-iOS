import SwiftUI
import LocalAuthentication

/// Только биометрия (без кода телефона): иначе частные вкладки откроет любой, кто знает код.
enum Biometry {
    static var available: Bool {
        LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    }

    static func authenticate(reason: String) async -> Bool {
        let ctx = LAContext()
        ctx.localizedCancelTitle = "Отмена"
        ctx.localizedFallbackTitle = "Ввести пароль"
        do {
            return try await ctx.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason)
        } catch {
            return false
        }
    }
}

/// Экран «Частные вкладки заблокированы»: код, пароль, Face ID.
struct PrivateLockView: View {
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @Environment(\.design) private var design

    private var useFaceID: Bool { store.prefs.privateFaceID && Biometry.available }
    private var kind: PassKind { store.prefs.privateKind }

    var body: some View {
        VStack(spacing: 16) {
            Spacer(minLength: 12)
            Image(systemName: "lock.fill")
                .font(.system(size: 30, weight: .semibold))
                .frame(width: 64, height: 64)
                .background(Circle().fill(Color.white.opacity(0.10)))
            Text("Частные вкладки заблокированы")
                .font(.title3.bold())
                .fontDesign(design.fontDesign)
                .multilineTextAlignment(.center)
            Text(kind.digits != nil ? "Введите код" : "Введите пароль частных вкладок")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .padding(.bottom, 10)
            PasscodeEntry(
                kind: kind,
                biometricIcon: useFaceID ? AppLock.biometryIcon : nil,
                onBiometric: useFaceID ? { Task { await biometric() } } : nil
            ) { code in
                guard store.prefs.checkPrivatePassword(code) else { return false }
                withAnimation { browser.privateUnlocked = true }
                return true
            }
            Spacer(minLength: 12)
            Button("К обычным вкладкам") {
                browser.hideOverviewNow()
                browser.leavePrivate()
            }
            .font(.body.weight(.medium))
            .padding(.bottom, 20)
        }
        .padding(.horizontal, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(.white)
        .background(Color(red: 0.08, green: 0.08, blue: 0.09).ignoresSafeArea())
        .environment(\.colorScheme, .dark)
        .task {
            if useFaceID { await biometric() }
        }
    }

    private func biometric() async {
        if await Biometry.authenticate(reason: "Открыть частные вкладки") {
            withAnimation { browser.privateUnlocked = true }
        }
    }
}
