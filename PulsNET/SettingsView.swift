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
                    Picker("Стиль", selection: $store.prefs.design) {
                        ForEach(Design.allCases) { d in
                            Text("\(d.title) — \(d.subtitle)").tag(d)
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
                    TextField("адрес админки, например crm.example.ru", text: $store.prefs.crmURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("CRM")
                } footer: {
                    Text("Открывается карточкой на стартовой странице, пунктом меню и командами crm, срм или админка в адресной строке.")
                }

                Section {
                    Toggle("Блокировать рекламу и трекеры", isOn: $store.prefs.adBlock)
                    Button("Очистить историю") { store.history.removeAll() }
                    Button("Удалить cookie и данные сайтов", role: .destructive) { confirmClear = true }
                } header: {
                    Text("Конфиденциальность")
                } footer: {
                    Text("Блокировка работает по списку из 48 тысяч рекламных и следящих доменов, как в Android-версии.")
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

                Section("О программе") {
                    LabeledContent("Версия", value: version)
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
