import SwiftUI

/// Вид пароля: код из 4 или 6 цифр (кнопки на экране) или обычный пароль (клавиатура).
enum PassKind: String, Codable, CaseIterable, Identifiable {
    case pin4, pin6, text

    var id: String { rawValue }

    var title: String {
        switch self {
        case .pin4: return "4 цифры"
        case .pin6: return "6 цифр"
        case .text: return "Пароль"
        }
    }

    var digits: Int? {
        switch self {
        case .pin4: return 4
        case .pin6: return 6
        case .text: return nil
        }
    }
}

/// Цифровая клавиатура как на экране блокировки iPhone: точки и кнопки 0–9.
struct PinPad: View {
    let length: Int
    var biometricIcon: String? = nil
    var onBiometric: (() -> Void)? = nil
    /// вызывается, когда набраны все цифры; false — неверно (точки трясутся и сбрасываются)
    let onComplete: (String) -> Bool

    @State private var code = ""
    @State private var shake: CGFloat = 0
    @State private var busy = false

    private let keys: [[String]] = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"]]
    private let letters: [String: String] = [
        "2": "А Б В", "3": "Г Д Е", "4": "Ж З И", "5": "К Л М", "6": "Н О П",
        "7": "Р С Т", "8": "У Ф Х", "9": "Ц Ч Ш",
    ]

    var body: some View {
        VStack(spacing: 34) {
            HStack(spacing: 18) {
                ForEach(0..<length, id: \.self) { i in
                    Circle()
                        .fill(i < code.count ? Color.primary : Color.clear)
                        .overlay(Circle().stroke(Color.primary, lineWidth: 1.3))
                        .frame(width: 13, height: 13)
                }
            }
            .offset(x: shake)
            .animation(.easeOut(duration: 0.1), value: code)

            VStack(spacing: 16) {
                ForEach(keys, id: \.self) { row in
                    HStack(spacing: 24) {
                        ForEach(row, id: \.self) { k in key(k) }
                    }
                }
                HStack(spacing: 24) {
                    if let icon = biometricIcon, let onBiometric {
                        Button(action: onBiometric) {
                            Image(systemName: icon)
                                .font(.system(size: 30))
                                .frame(width: 76, height: 76)
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                    } else {
                        Color.clear.frame(width: 76, height: 76)
                    }
                    key("0")
                    Button {
                        if !code.isEmpty { code.removeLast() }
                    } label: {
                        Image(systemName: "delete.left")
                            .font(.system(size: 24))
                            .frame(width: 76, height: 76)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .opacity(code.isEmpty ? 0 : 1)
                    .disabled(code.isEmpty)
                }
            }
        }
    }

    private func key(_ k: String) -> some View {
        Button {
            press(k)
        } label: {
            VStack(spacing: 0) {
                Text(k).font(.system(size: 34, weight: .regular))
                if let l = letters[k] {
                    Text(l).font(.system(size: 9, weight: .semibold)).tracking(1.5)
                }
            }
            .frame(width: 76, height: 76)
            .background(Circle().fill(Color.primary.opacity(0.13)))
            .contentShape(Circle())
        }
        .buttonStyle(PinKeyStyle())
    }

    private func press(_ k: String) {
        guard !busy, code.count < length else { return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        code.append(k)
        guard code.count == length else { return }
        busy = true
        let entered = code
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
            if onComplete(entered) {
                code = ""
            } else {
                UINotificationFeedbackGenerator().notificationOccurred(.error)
                withAnimation(.linear(duration: 0.06).repeatCount(5, autoreverses: true)) { shake = 12 }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.32) {
                    shake = 0
                    code = ""
                }
            }
            busy = false
        }
    }
}

private struct PinKeyStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .brightness(configuration.isPressed ? 0.25 : 0)
            .scaleEffect(configuration.isPressed ? 0.96 : 1)
    }
}

/// Ввод на экране блокировки: кнопки с цифрами или поле пароля.
struct PasscodeEntry: View {
    let kind: PassKind
    var biometricIcon: String? = nil
    var onBiometric: (() -> Void)? = nil
    /// своя подпись «Неверный пароль» (экран входа пишет сообщение сам)
    var showsError = true
    let check: (String) -> Bool

    @State private var password = ""
    @State private var wrong = false
    @State private var shake: CGFloat = 0
    @FocusState private var focused: Bool

    var body: some View {
        if let n = kind.digits {
            PinPad(length: n, biometricIcon: biometricIcon, onBiometric: onBiometric, onComplete: check)
        } else {
            VStack(spacing: 14) {
                HStack(spacing: 10) {
                    SecureField("Пароль", text: $password)
                        .focused($focused)
                        .submitLabel(.go)
                        .onSubmit(submit)
                        .padding(.horizontal, 16)
                        .frame(height: 48)
                        .background(Capsule().fill(Color.primary.opacity(0.12)))
                        .overlay(Capsule().stroke(wrong ? Color.red : .clear, lineWidth: 1.5))
                    Button(action: submit) {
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
                if wrong && showsError {
                    Text("Неверный пароль").font(.footnote).foregroundStyle(.red)
                }
                if let icon = biometricIcon, let onBiometric {
                    Button(action: onBiometric) {
                        Label("Войти: \(AppLock.biometryName)", systemImage: icon)
                            .font(.body.weight(.semibold))
                            .padding(.horizontal, 18)
                            .frame(height: 46)
                            .background(Capsule().fill(Color.primary.opacity(0.12)))
                    }
                    .buttonStyle(.plain)
                }
            }
            .onAppear { if onBiometric == nil { focused = true } }
        }
    }

    private func submit() {
        if check(password) {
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

/// Установка, смена и снятие пароля: входа в PulsNET или частных вкладок.
/// Шаги: текущий пароль (при смене/снятии) → новый → ещё раз.
struct PasswordSheet: View {
    enum Mode: String, Identifiable {
        case set, change, disable, appSet, appChange, appDisable, duressSet, duressDisable
        var id: String { rawValue }
        var isApp: Bool { [.appSet, .appChange, .appDisable].contains(self) }
        var isDuress: Bool { self == .duressSet || self == .duressDisable }
        /// проверяется пароль входа (а не частных вкладок)
        var usesAppPassword: Bool { isApp || isDuress }
        var needsCurrent: Bool { ![.set, .appSet].contains(self) }
        var isDisable: Bool { [.disable, .appDisable, .duressDisable].contains(self) }
    }

    private enum Step { case current, new, confirm }

    let mode: Mode
    @EnvironmentObject var store: Store
    @EnvironmentObject var browser: Browser
    @Environment(\.dismiss) private var dismiss
    @State private var step: Step = .new
    @State private var kind: PassKind = .pin4
    @State private var first = ""
    @State private var text1 = ""
    @State private var text2 = ""
    @State private var current = ""
    @State private var error = ""
    @State private var padID = UUID()

    private var currentKind: PassKind { mode.usesAppPassword ? store.prefs.lockKind : store.prefs.privateKind }

    var body: some View {
        NavigationStack {
            VStack(spacing: 22) {
                Text(prompt)
                    .font(.title3.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .padding(.top, 24)
                if step == .new && !mode.isDuress {
                    Picker("Вид", selection: $kind) {
                        ForEach(PassKind.allCases) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: 320)
                    .onChange(of: kind) { _, _ in reset() }
                }
                Text(error.isEmpty ? " " : error)
                    .font(.footnote)
                    .foregroundStyle(.red)
                Spacer(minLength: 0)
                entry
                Spacer(minLength: 0)
                if step == .new {
                    Text(mode.isDuress
                         ? "Если ввести его на экране входа вместо пароля, PulsNET молча удалит все данные и откроется пустым."
                         : "Хранится только на этом телефоне в виде хеша. Если забыть, защиту можно снять только удалив приложение.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                        .padding(.bottom, 12)
                }
            }
            .padding(.horizontal, 16)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена") { dismiss() }
                }
            }
        }
        .onAppear {
            step = mode.needsCurrent ? .current : .new
            kind = mode.isDuress ? store.prefs.lockKind
                : mode.isApp ? (store.prefs.hasLockPassword ? store.prefs.lockKind : .pin4)
                : (store.prefs.privateHash.isEmpty ? .pin4 : store.prefs.privateKind)
        }
    }

    // MARK: ввод на текущем шаге

    @ViewBuilder
    private var entry: some View {
        let k = step == .current ? currentKind : kind
        if let n = k.digits {
            PinPad(length: n) { code in handle(code) }
                .id(padID)
        } else {
            VStack(spacing: 12) {
                if step == .current {
                    SecureField("Текущий пароль", text: $current)
                        .textFieldStyle(.roundedBorder)
                } else {
                    SecureField("Новый пароль", text: $text1)
                        .textFieldStyle(.roundedBorder)
                    SecureField("Повторите пароль", text: $text2)
                        .textFieldStyle(.roundedBorder)
                }
                Button(step == .current ? (mode.isDisable ? "Снять" : "Далее") : "Готово") {
                    if step == .current { _ = handle(current) } else { saveText() }
                }
                .buttonStyle(.borderedProminent)
            }
            .frame(maxWidth: 360)
        }
    }

    private var prompt: String {
        switch step {
        case .current: return mode.usesAppPassword ? "Введите текущий пароль входа" : "Введите текущий пароль частных вкладок"
        case .new:
            if mode.isDuress { return kind.digits != nil ? "Код-ловушка из \(kind.digits!) цифр" : "Придумайте пароль-ловушку" }
            return kind.digits != nil ? "Придумайте код из \(kind.digits!) цифр" : "Придумайте пароль"
        case .confirm: return "Повторите код"
        }
    }

    private var title: String {
        switch mode {
        case .set: return "Защита частных вкладок"
        case .appSet: return "Пароль входа"
        case .change, .appChange: return "Смена пароля"
        case .disable, .appDisable: return "Снять пароль"
        case .duressSet: return "Пароль-ловушка"
        case .duressDisable: return "Удалить ловушку"
        }
    }

    private func reset() {
        first = ""
        error = ""
        padID = UUID()
    }

    /// обработка набранного кода (или текущего текстового пароля)
    private func handle(_ code: String) -> Bool {
        switch step {
        case .current:
            let ok = mode.usesAppPassword ? store.prefs.checkLockPassword(code) : store.prefs.checkPrivatePassword(code)
            guard ok else {
                error = "Неверный пароль"
                current = ""
                return false
            }
            error = ""
            if mode.isDisable {
                disable()
            } else {
                step = .new
                padID = UUID()
            }
            return true
        case .new:
            first = code
            error = ""
            step = .confirm
            padID = UUID()
            return true
        case .confirm:
            guard code == first else {
                error = "Коды не совпадают, придумайте заново"
                first = ""
                step = .new
                padID = UUID()
                return false
            }
            save(code)
            return true
        }
    }

    private func saveText() {
        guard text1.count >= 4 else {
            error = "Пароль должен быть не короче 4 символов"
            return
        }
        guard text1 == text2 else {
            error = "Пароли не совпадают"
            return
        }
        save(text1)
    }

    /// придумать заново: ошибка и снова первый шаг
    private func retry(_ message: String) {
        error = message
        first = ""
        text1 = ""
        text2 = ""
        step = .new
        padID = UUID()
    }

    private func save(_ secret: String) {
        if mode.isDuress {
            guard !store.prefs.checkLockPassword(secret) else {
                retry("Ловушка должна отличаться от пароля входа")
                return
            }
            store.prefs.setDuressPassword(secret)
        } else if mode.isApp {
            guard !store.prefs.checkDuressPassword(secret) else {
                retry("Совпадает с паролем-ловушкой")
                return
            }
            // ловушка набирается тем же способом, что и пароль: при смене вида её придётся задать заново
            if kind != store.prefs.lockKind { store.prefs.setDuressPassword(nil) }
            store.prefs.setLockPassword(secret)
            store.prefs.lockKind = kind
        } else {
            store.prefs.setPrivatePassword(secret)
            store.prefs.privateKind = kind
            store.prefs.privateLock = true
            browser.privateUnlocked = true
        }
        dismiss()
    }

    private func disable() {
        if mode.isDuress {
            store.prefs.setDuressPassword(nil)
        } else if mode.isApp {
            store.prefs.clearLockPassword()
        } else {
            store.prefs.privateLock = false
            store.prefs.privateHash = ""
            store.prefs.privateSalt = ""
        }
        dismiss()
    }
}
