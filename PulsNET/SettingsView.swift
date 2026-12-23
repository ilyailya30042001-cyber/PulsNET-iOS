import SwiftUI
import PhotosUI
import WebKit

struct SettingsView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var browser: Browser
    @Environment(\.dismiss) private var dismiss

    @State private var photo: PhotosPickerItem?
    @State private var cityInput = ""
    @State private var cityStatus = ""
    @State private var confirmClear = false
    @State private var checkingUpdate = false
    @State private var updateStatus = ""
    @State private var passwordSheet: PasswordSheet.Mode?
    @ObservedObject private var vpn = VpnManager.shared

    var body: some View {
        NavigationStack {
            Form {
                Section("Поиск") {
                    Picker("Поисковик", selection: $store.prefs.searchEngine) {
                        ForEach(SearchEngine.allCases) { e in
                            Text(e.title).tag(e)
                        }
                    }
                }

                Section {
                    NavigationLink {
                        VpnView()
                    } label: {
                        LabeledContent {
                            Text(vpn.isOn ? (vpn.selected?.name ?? "Включён") : "Выключен")
                        } label: {
                            Label("VPN", systemImage: vpn.isOn ? "shield.lefthalf.filled" : "shield")
                        }
                    }
                }

                Section("Оформление") {
                    Picker("Адресная строка", selection: $store.prefs.barPosition) {
                        ForEach(BarPosition.allCases) { Text($0.title).tag($0) }
                    }
                    if store.prefs.barPosition != .button {
                        Toggle("Сворачивать при прокрутке", isOn: $store.prefs.collapseOnScroll)
                    }
                    Picker("Цвет", selection: $store.prefs.design) {
                        ForEach(Design.allCases) { d in
                            Text(d.title).tag(d)
                        }
                    }
                    Picker("Тема", selection: $store.prefs.theme) {
                        ForEach(ThemeMode.allCases) { m in
                            Text(m.title).tag(m)
                        }
                    }
                }

                Section {
                    AppIconPicker()
                } header: {
                    Text("Значок приложения")
                } footer: {
                    Text("Как в Android-версии. iOS покажет сообщение, что значок изменён.")
                }

                Section {
                    Toggle("Стандартный фон: точки", isOn: $store.prefs.stockWallpaper)
                    PhotosPicker(selection: $photo, matching: .images) {
                        Label(store.wallpaper == nil ? "Выбрать картинку" : "Сменить картинку", systemImage: "photo")
                    }
                    if store.wallpaper != nil {
                        Toggle("Показывать фон", isOn: $store.prefs.wallpaperOn)
                        Toggle("Затемнять фон", isOn: $store.prefs.wallpaperDim)
                        Button("Убрать фон", role: .destructive) { store.clearWallpaper() }
                    }
                } header: {
                    Text("Фон стартовой страницы")
                }

                Section("Виджеты") {
                    Toggle("Часы", isOn: $store.prefs.showClock)
                    Toggle("Погода", isOn: $store.prefs.showWeather)
                    if store.prefs.showWeather {
                        HStack {
                            TextField("Город", text: $cityInput)
                                .submitLabel(.search)
                                .onSubmit(findCity)
                            Button("Найти", action: findCity)
                        }
                        if !cityStatus.isEmpty {
                            Text(cityStatus)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                        }
                    }
                    Toggle("Курсы валют", isOn: $store.prefs.showCurrency)
                    Toggle("Заметка", isOn: $store.prefs.showNote)
                    if store.prefs.showNote {
                        TextField("Текст заметки", text: $store.prefs.noteText, axis: .vertical)
                            .lineLimit(1...5)
                    }
                    Toggle("Избранное (закладки)", isOn: $store.prefs.showFavorites)
                }

                Section {
                    Toggle("Кнопка CRM", isOn: $store.prefs.showCRM)
                    TextField("адрес админки, например crm.example.ru", text: $store.prefs.crmURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("CRM")
                } footer: {
                    Text(store.prefs.showCRM
                         ? "Открывается карточкой на стартовой странице, пунктом меню и командами crm, срм или админка в адресной строке."
                         : "Кнопка скрыта: админка открывается командами crm, срм или админка в адресной строке.")
                }

                Section {
                    Toggle("Блокировать рекламу и трекеры", isOn: $store.prefs.adBlock)
                    if store.prefs.adBlock {
                        NavigationLink {
                            AdAllowlistView()
                        } label: {
                            LabeledContent("Сайты-исключения", value: store.prefs.adAllowlist.isEmpty ? "нет" : "\(store.prefs.adAllowlist.count)")
                        }
                    }
                    Toggle("Защита IP (WebRTC)", isOn: $store.prefs.blockWebRTC)
                    Toggle("Только HTTPS", isOn: $store.prefs.httpsOnly)
                    Toggle("JavaScript", isOn: $store.prefs.javascript)
                    Toggle("Прятать частные вкладки", isOn: $store.prefs.hidePrivate)
                    Toggle("Очищать после закрытия", isOn: $store.prefs.clearOnExit)
                } header: {
                    Text("Конфиденциальность")
                } footer: {
                    Text("""
                    Реклама и трекеры блокируются по списку из 48 тысяч доменов, как в Android-версии; исключение для сайта можно добавить и в меню «⋯».
                    Защита IP не даёт сайтам узнать ваш настоящий адрес в обход VPN через WebRTC (видеозвонки в браузере при этом не работают).
                    «Только HTTPS» открывает сайты по защищённому соединению; локальные адреса (роутер, CRM в мастерской) не трогает.
                    Без JavaScript большинство современных сайтов не работает — выключайте только при необходимости.
                    «Прятать частные вкладки» закрывает их шторкой в переключателе приложений.
                    «Очищать после закрытия» стирает историю, cookie и вкладки, когда PulsNET закрыт (смахнут из переключателя приложений).
                    Сторонние cookie и мошеннические сайты iOS блокирует сама.
                    """)
                }

                Section {
                    Button("Очистить историю") { store.history.removeAll() }
                    Button("Удалить cookie и данные сайтов", role: .destructive) { confirmClear = true }
                }

                Section {
                    Toggle("Вход по \(AppLock.biometryName)", isOn: lockBinding)
                        .disabled(!AppLock.available && !store.prefs.lockEnabled)
                    Toggle("Вход по паролю", isOn: Binding(
                        get: { store.prefs.hasLockPassword },
                        set: { on in passwordSheet = on ? .appSet : .appDisable }
                    ))
                    if store.prefs.hasLockPassword {
                        Button("Сменить пароль входа") { passwordSheet = .appChange }
                    }
                    if store.prefs.hasLockPassword && store.prefs.lockEnabled {
                        Toggle("Требовать и \(AppLock.biometryName), и пароль", isOn: $store.prefs.lockBoth)
                    }
                    if store.prefs.hasLockPassword {
                        Picker("Удалять данные", selection: $store.prefs.wipeAfter) {
                            Text("Не удалять").tag(0)
                            Text("После 1 ошибки").tag(1)
                            Text("После 3 ошибок").tag(3)
                            Text("После 5 ошибок").tag(5)
                            Text("После 10 ошибок").tag(10)
                        }
                        if store.prefs.hasDuress {
                            Button("Сменить пароль-ловушку") { passwordSheet = .duressSet }
                            Button("Удалить пароль-ловушку", role: .destructive) { passwordSheet = .duressDisable }
                        } else {
                            Button("Задать пароль-ловушку") { passwordSheet = .duressSet }
                        }
                    }
                } header: {
                    Text("Вход в PulsNET")
                } footer: {
                    Text(lockFooter)
                }

                Section {
                    Toggle("Пароль на частные вкладки", isOn: Binding(
                        get: { store.prefs.privateLock && !store.prefs.privateHash.isEmpty },
                        set: { on in passwordSheet = on ? .set : .disable }
                    ))
                    if store.prefs.privateLock && !store.prefs.privateHash.isEmpty {
                        if Biometry.available {
                            Toggle("Разблокировка по \(AppLock.biometryName)", isOn: $store.prefs.privateFaceID)
                        }
                        Button("Сменить пароль") { passwordSheet = .change }
                    }
                } header: {
                    Text("Частные вкладки")
                } footer: {
                    Text("Частные вкладки закрываются при каждом сворачивании PulsNET. Открыть их можно по паролю\(Biometry.available ? " или \(AppLock.biometryName)" : "").")
                }

                Section {
                    LabeledContent("Версия", value: version)
                    Button {
                        checkUpdate()
                    } label: {
                        HStack {
                            Text("Проверить обновления")
                            Spacer()
                            if checkingUpdate { ProgressView() }
                        }
                    }
                    .disabled(checkingUpdate)
                } header: {
                    Text("О программе")
                } footer: {
                    if !updateStatus.isEmpty { Text(updateStatus) }
                }
            }
            .navigationTitle("Настройки")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Готово") { dismiss() }
                }
            }
            .onChange(of: photo) { _, item in
                guard let item else { return }
                Task {
                    if let data = try? await item.loadTransferable(type: Data.self) {
                        store.setWallpaper(data)
                    }
                    photo = nil
                }
            }
            .onChange(of: store.prefs.adBlock) { _, on in
                AdBlock.shared.setEnabled(on)
            }
            .onChange(of: store.prefs.blockWebRTC) { _, on in
                WebRTCShield.setEnabled(on)
                browser.current?.reload()
            }
            .onChange(of: store.prefs.javascript) { _, _ in
                browser.current?.reload()
            }
            .onChange(of: store.prefs.barPosition) { _, _ in
                browser.applyBarMode()
            }
            .onChange(of: store.prefs.collapseOnScroll) { _, on in
                if !on { for t in browser.tabs { t.collapsed = false } }
            }
            .onChange(of: store.prefs.adAllowlist) { _, _ in
                browser.applyAdAllowlist()
            }
            .confirmationDialog("Удалить cookie и данные всех сайтов? Придётся заново войти в аккаунты.",
                                isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Удалить", role: .destructive) {
                    Task {
                        await WKWebsiteDataStore.default().removeData(
                            ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast)
                    }
                }
            }
            .onAppear { cityInput = store.prefs.weatherCity }
            .sheet(item: $passwordSheet) { mode in
                PasswordSheet(mode: mode)
                    .environmentObject(store)
                    .environmentObject(browser)
            }
        }
    }

    private func checkUpdate() {
        checkingUpdate = true
        updateStatus = ""
        Task {
            do {
                if let u = try await Updater.shared.check() {
                    dismiss() // окно обновления показывается поверх браузера
                    try? await Task.sleep(for: .milliseconds(400))
                    Updater.shared.available = u
                } else {
                    updateStatus = "У вас последняя версия."
                }
            } catch {
                updateStatus = "Не удалось проверить: \(error.localizedDescription)"
            }
            checkingUpdate = false
        }
    }

    private var version: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "\(v) (\(b))"
    }

    private var lockFooter: String {
        let p = store.prefs
        let bio = AppLock.biometryName
        var s: String
        switch (p.lockEnabled, p.hasLockPassword) {
        case (true, true):
            s = p.lockBoth ? "Вход в два шага: сначала \(bio), затем пароль." : "Войти можно по \(bio) или паролю."
        case (true, false): s = "Вход по \(bio); если не сработает — код телефона."
        case (false, true): s = "Вход по паролю PulsNET."
        case (false, false): s = "Можно включить \(bio), пароль или оба способа сразу."
        }
        if p.appLockActive {
            s += " PulsNET закрывается при сворачивании, а в переключателе приложений не видно открытых сайтов."
        }
        if p.hasLockPassword {
            if p.wipeAfter > 0 {
                s += " После \(p.wipeAfter) неверн\(p.wipeAfter == 1 ? "ого пароля" : "ых паролей") подряд все данные PulsNET удаляются."
            }
            s += p.hasDuress
                ? " Пароль-ловушка задан: если ввести его вместо пароля, PulsNET молча удалит всё и откроется пустым."
                : " Пароль-ловушка, введённый вместо пароля, молча удаляет все данные PulsNET."
        }
        if !AppLock.available { s += " Для \(bio) задайте код-пароль телефона в настройках iOS." }
        return s
    }

    private var lockBinding: Binding<Bool> {
        Binding(
            get: { store.prefs.lockEnabled },
            set: { on in
                Task {
                    let reason = on ? "Включить вход по \(AppLock.biometryName)" : "Выключить защиту входа"
                    if await AppLock.authenticate(reason: reason) {
                        store.prefs.lockEnabled = on
                    }
                }
            }
        )
    }

    private func findCity() {
        let name = cityInput.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty else { return }
        cityStatus = "Ищу…"
        Task {
            if let r = await WidgetData.geocode(name) {
                store.prefs.weatherCity = r.name
                store.prefs.weatherLat = r.lat
                store.prefs.weatherLon = r.lon
                cityInput = r.name
                cityStatus = ""
            } else {
                cityStatus = "Город не найден"
            }
        }
    }
}

/// Сайты, где реклама не блокируется (если без неё сайт ломается).
struct AdAllowlistView: View {
    @EnvironmentObject var store: Store
    @State private var input = ""

    var body: some View {
        Form {
            Section {
                HStack {
                    TextField("например, example.ru", text: $input)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onSubmit(add)
                    Button("Добавить", action: add)
                        .disabled(Browser.siteHost(input).isEmpty)
                }
            } footer: {
                Text("На этих сайтах (и их поддоменах) реклама не блокируется. Сайт можно добавить и из меню «⋯», когда он открыт.")
            }
            if !store.prefs.adAllowlist.isEmpty {
                Section("Исключения") {
                    ForEach(store.prefs.adAllowlist, id: \.self) { h in
                        Text(h)
                    }
                    .onDelete { store.prefs.adAllowlist.remove(atOffsets: $0) }
                }
            }
        }
        .navigationTitle("Сайты-исключения")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func add() {
        let h = Browser.siteHost(input)
        guard !h.isEmpty else { return }
        if !store.prefs.adAllowlist.contains(h) { store.prefs.adAllowlist.append(h) }
        input = ""
    }
}
