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

/// Экран «Частные вкладки заблокированы»: Face ID и пароль.
struct PrivateLockView: View {
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @Environment(\.design) private var design
    @State private var password = ""
    @State private var wrong = false
    @State private var shake: CGFloat = 0
    @FocusState private var focused: Bool

    private var useFaceID: Bool { store.prefs.privateFaceID && Biometry.available }

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            Image(systemName: "lock.fill")
                .font(.system(size: 40, weight: .semibold))
                .frame(width: 88, height: 88)
                .background(Circle().fill(Color.white.opacity(0.10)))
            Text("Частные вкладки заблокированы")
                .font(.title3.bold())
                .fontDesign(design.fontDesign)
                .multilineTextAlignment(.center)
            Text("Введите пароль частных вкладок")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            HStack(spacing: 10) {
                SecureField("Пароль", text: $password)
                    .focused($focused)
                    .submitLabel(.go)
                    .onSubmit(check)
                    .padding(.horizontal, 16)
                    .frame(height: 48)
                    .background(Capsule().fill(Color.white.opacity(0.10)))
                    .overlay(Capsule().stroke(wrong ? Color.red : .clear, lineWidth: 1.5))
                Button(action: check) {
                    Image(systemName: "arrow.right")
                        .font(.system(size: 18, weight: .bold))
                        .frame(width: 48, height: 48)
                        .background(Circle().fill(Color.accentColor))
                        .foregroundStyle(.white)
                }
                .buttonStyle(.plain)
                .disabled(password.isEmpty)
            }
            .offset(x: shake)
            .frame(maxWidth: 360)
            if wrong {
                Text("Неверный пароль").font(.footnote).foregroundStyle(.red)
            }

            if useFaceID {
                Button {
                    Task { await biometric() }
                } label: {
                    Label("Разблокировать: \(AppLock.biometryName)", systemImage: "faceid")
                        .font(.body.weight(.semibold))
                        .padding(.horizontal, 18)
                        .frame(height: 46)
                        .background(Capsule().fill(Color.white.opacity(0.12)))
                }
                .buttonStyle(.plain)
            }
            Spacer()
            Button("К обычным вкладкам") {
                browser.showTabs = false
                browser.leavePrivate()
            }
            .font(.body.weight(.medium))
            .padding(.bottom, 24)
        }
        .padding(.horizontal, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(.white)
        .background(Color(red: 0.08, green: 0.08, blue: 0.09).ignoresSafeArea())
        .environment(\.colorScheme, .dark)
        .task {
            if useFaceID { await biometric() } else { focused = true }
        }
    }

    private func biometric() async {
        if await Biometry.authenticate(reason: "Открыть частные вкладки") {
            withAnimation { browser.privateUnlocked = true }
        } else {
            focused = true
        }
    }

    private func check() {
        if store.prefs.checkPrivatePassword(password) {
            password = ""
            wrong = false
            withAnimation { browser.privateUnlocked = true }
        } else {
            wrong = true
            password = ""
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            withAnimation(.linear(duration: 0.06).repeatCount(5, autoreverses: true)) { shake = 10 }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { shake = 0 }
        }
    }
}

/// Установка, смена и снятие пароля: входа в PulsNET или частных вкладок.
struct PasswordSheet: View {
    enum Mode: String, Identifiable {
        case set, change, disable, appSet, appChange, appDisable
        var id: String { rawValue }
        var isApp: Bool { [.appSet, .appChange, .appDisable].contains(self) }
        var needsCurrent: Bool { ![.set, .appSet].contains(self) }
        var isDisable: Bool { self == .disable || self == .appDisable }
    }

    let mode: Mode
    @EnvironmentObject var store: Store
    @EnvironmentObject var browser: Browser
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var first = ""
    @State private var second = ""
    @State private var error = ""

    var body: some View {
        NavigationStack {
            Form {
                if mode.needsCurrent {
                    Section("Текущий пароль") {
                        SecureField("Пароль", text: $current)
                    }
                }
                if !mode.isDisable {
                    Section {
                        SecureField("Новый пароль", text: $first)
                        SecureField("Повторите пароль", text: $second)
                    } header: {
                        Text(mode.isApp ? "Пароль входа в PulsNET" : "Пароль частных вкладок")
                    } footer: {
                        Text("Не короче 4 символов. Пароль хранится только на этом телефоне в виде хеша; если забыть его, защиту можно снять только удалив приложение.")
                    }
                }
                if !error.isEmpty {
                    Text(error).foregroundStyle(.red)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(mode.isDisable ? "Снять" : "Готово", action: save)
                }
            }
        }
    }

    private var title: String {
        switch mode {
        case .set: return "Защита частных вкладок"
        case .appSet: return "Пароль входа"
        case .change, .appChange: return "Смена пароля"
        case .disable, .appDisable: return "Снять пароль"
        }
    }

    private func save() {
        if mode.needsCurrent {
            let ok = mode.isApp ? store.prefs.checkLockPassword(current) : store.prefs.checkPrivatePassword(current)
            if !ok {
                error = "Неверный текущий пароль"
                return
            }
        }
        if mode == .disable {
            store.prefs.privateLock = false
            store.prefs.privateHash = ""
            store.prefs.privateSalt = ""
            dismiss()
            return
        }
        if mode == .appDisable {
            store.prefs.lockHash = ""
            store.prefs.lockSalt = ""
            store.prefs.lockBoth = false
            dismiss()
            return
        }
        guard first.count >= 4 else {
            error = "Пароль должен быть не короче 4 символов"
            return
        }
        guard first == second else {
            error = "Пароли не совпадают"
            return
        }
        if mode.isApp {
            store.prefs.setLockPassword(first)
        } else {
            store.prefs.setPrivatePassword(first)
            store.prefs.privateLock = true
            browser.privateUnlocked = true
        }
        dismiss()
    }
}
