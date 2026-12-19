import SwiftUI

/// Стартовая страница: логотип, кнопка CRM, виджеты и «Избранное».
struct StartPage: View {
    @ObservedObject var tab: BrowserTab
    @EnvironmentObject var store: Store
    @EnvironmentObject var browser: Browser
    @ObservedObject private var data = WidgetData.shared
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.design) private var design

    private var wall: UIImage? {
        (store.prefs.wallpaperOn && !tab.isPrivate) ? store.wallpaper : nil
    }

    /// тёмное оформление поверх затемнённого фона и в частном режиме
    private var dark: Bool {
        (wall != nil && store.prefs.wallpaperDim) || tab.isPrivate
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 14) {
                header
                if store.prefs.showCRM { crmCard }
                widgets
                favorites
            }
            .padding(.horizontal, 16)
            .padding(.top, 36)
            // снежинка вверху слева, с декабря по февраль
            .overlay(alignment: .topLeading) {
                SnowCatButton(dark: dark || wall != nil)
                    .padding(.leading, 16)
                    .padding(.top, 2)
            }
            .padding(.bottom, 24)
            .frame(maxWidth: 640)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.immediately)
        // зимняя пасхалка: снег и котик поверх страницы
        .overlay { SnowCatLayer() }
        .background { background }
        .environment(\.colorScheme, dark ? .dark : systemScheme)
        .task(id: "\(store.prefs.weatherLat),\(store.prefs.weatherLon)") {
            await data.refresh(lat: store.prefs.weatherLat, lon: store.prefs.weatherLon)
        }
    }

    // MARK: части

    @ViewBuilder
    private var background: some View {
        if let w = wall {
            Color.black
                .overlay {
                    Image(uiImage: w)
                        .resizable()
                        .scaledToFill()
                }
                .overlay(store.prefs.wallpaperDim ? Color.black.opacity(0.42) : Color.clear)
                .clipped()
                .ignoresSafeArea()
        } else if tab.isPrivate {
            Color(red: 0.10, green: 0.10, blue: 0.12).ignoresSafeArea()
        } else if store.prefs.stockWallpaper {
            DotsWallpaper(dark: systemScheme == .dark).ignoresSafeArea()
        } else {
            design.background(systemScheme).ignoresSafeArea()
        }
    }

    private var header: some View {
        VStack(spacing: 4) {
            Text(design == .dots ? "PULSNET" : "PulsNET")
                .font(.system(size: design == .dots ? 40 : 44, weight: design == .material ? .semibold : .bold, design: design.fontDesign))
                .tracking(design == .dots ? 4 : 0)
            Text(tab.isPrivate ? "Частный доступ: история не сохраняется" : "браузер мастерской")
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .shadow(color: wall != nil ? .black.opacity(0.35) : .clear, radius: 8, y: 2)
        .padding(.bottom, 10)
    }

    private var crmSubtitle: String {
        let raw = store.prefs.crmURL.trimmingCharacters(in: .whitespaces)
        if raw.isEmpty { return "Нажмите, чтобы указать адрес" }
        let host = Browser.resolve(raw, engine: store.prefs.searchEngine)?.host ?? raw
        return "Админка · \(host)"
    }

    private var crmCard: some View {
        Button {
            browser.openCRM()
        } label: {
            HStack(spacing: 14) {
                Image(systemName: "wrench.and.screwdriver.fill")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundStyle(.white)
                    .frame(width: 48, height: 48)
                    .background(Circle().fill(design.accent(dark ? .dark : systemScheme)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("CRM").font(.headline)
                    Text(crmSubtitle)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").foregroundStyle(.secondary)
            }
            .card(dark: dark)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var widgets: some View {
        let p = store.prefs
        if p.showClock || p.showNote {
            HStack(alignment: .top, spacing: 12) {
                if p.showClock { ClockWidget().card(dark: dark) }
                if p.showNote { NoteWidget(text: p.noteText).card(dark: dark) }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        if p.showWeather {
            WeatherWidget(city: p.weatherCity, weather: data.weather).card(dark: dark)
        }
        if p.showCurrency {
            CurrencyWidget(rates: data.rates, date: data.ratesDate).card(dark: dark)
        }
    }

    @ViewBuilder
    private var favorites: some View {
        if store.prefs.showFavorites && !store.bookmarks.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                Text(design == .dots ? "ИЗБРАННОЕ" : "Избранное")
                    .font(design == .dots ? .footnote.weight(.semibold) : .title3.bold())
                    .fontDesign(design.fontDesign)
                    .tracking(design == .dots ? 1.5 : 0)
                    .foregroundStyle(design == .dots ? .secondary : .primary)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 16) {
                    ForEach(Array(store.bookmarks.prefix(12))) { b in
                        Button {
                            if let u = URL(string: b.url) { browser.open(u) }
                        } label: {
                            VStack(spacing: 6) {
                                tile(b)
                                Text(b.title)
                                    .font(.caption)
                                    .lineLimit(1)
                            }
                        }
                        .buttonStyle(.plain)
                        .contextMenu {
                            Button(role: .destructive) {
                                store.bookmarks.removeAll { $0.id == b.id }
                            } label: {
                                Label("Удалить", systemImage: "trash")
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 8)
        }
    }

    /// значок сайта: «Стекло» — цветной квадрат, «Точки» — монохромный круг, Material — тональный круг
    @ViewBuilder
    private func tile(_ b: Bookmark) -> some View {
        let isDark = dark || systemScheme == .dark
        switch design {
        case .glass:
            Text(Self.initial(b))
                .font(.title2.bold())
                .foregroundStyle(.white)
                .frame(width: 58, height: 58)
                .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(Self.color(for: b.url)))
        case .dots:
            Text(Self.initial(b))
                .font(.system(size: 24, weight: .bold, design: .monospaced))
                .foregroundStyle(isDark ? .white : .black)
                .frame(width: 58, height: 58)
                .background(Circle().fill(isDark ? Color(white: 0.11) : .white))
                .overlay(Circle().stroke(isDark ? Color(white: 0.21) : Color(white: 0.84), lineWidth: 1))
        case .material:
            let c = Self.color(for: b.url)
            Text(Self.initial(b))
                .font(.system(size: 24, weight: .medium))
                .foregroundStyle(isDark ? c.opacity(0.95) : c)
                .frame(width: 58, height: 58)
                .background(Circle().fill(c.opacity(isDark ? 0.28 : 0.16)))
        }
    }

    static func initial(_ b: Bookmark) -> String {
        var host = URL(string: b.url)?.host ?? b.title
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return String((host.first ?? "•")).uppercased()
    }

    static func color(for url: String) -> Color {
        let palette: [Color] = [.blue, .indigo, .purple, .pink, .orange, .teal, .green, .red, .cyan, .mint]
        let host = URL(string: url)?.host ?? url
        let sum = host.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) & 0x7fffffff }
        return palette[sum % palette.count]
    }
}

/// Стандартный фон стартовой страницы: сетка точек, как дот-матрица.
/// Светлая тема — светлый фон и серые точки, тёмная — чёрный фон и тёмно-серые точки.
/// Ближе к центру сверху точки чуть крупнее — мягкое «свечение».
struct DotsWallpaper: View {
    let dark: Bool

    var body: some View {
        Canvas { ctx, size in
            let bg = dark ? Color(white: 0.04) : Color(white: 0.955)
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(bg))
            let step: CGFloat = 16
            let center = CGPoint(x: size.width / 2, y: size.height * 0.28)
            let reach = max(size.width, size.height) * 0.75
            let dot = dark ? Color(white: 0.24) : Color(white: 0.78)
            var y = step / 2
            while y < size.height {
                var x = step / 2
                while x < size.width {
                    let d = hypot(x - center.x, y - center.y) / reach
                    let k = max(0, 1 - d)
                    let r = 0.9 + 1.1 * k
                    let rect = CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)
                    ctx.fill(Path(ellipseIn: rect), with: .color(dot.opacity(0.45 + 0.55 * k)))
                    x += step
                }
                y += step
            }
        }
        .drawingGroup()
    }
}
