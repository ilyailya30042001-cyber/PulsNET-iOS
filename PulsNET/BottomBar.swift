import SwiftUI

/// Нижняя «стеклянная» панель: Назад · адресная капсула · вкладки · меню.
struct BottomBar: View {
    @ObservedObject var tab: BrowserTab
    /// строка стоит вверху экрана (настройка «Адресная строка: Вверху»)
    var top = false
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @ObservedObject private var vpn = VpnManager.shared
    @Environment(\.design) private var design
    /// панель стоит боком (горизонтальная ориентация) — значки поворачиваем обратно, чтобы смотрели прямо
    @Environment(\.iconTurn) private var iconTurn
    @FocusState private var focused: Bool
    @State private var text = ""
    /// сдвиг адресной строки во время свайпа
    @State private var dragX: CGFloat = 0
    @State private var lastDrag: CGSize = .zero
    @State private var sweptSnow = false

    private let side: CGFloat = 48

    /// свёрнута в капсулу: прокрутили страницу вниз, а у сайта нет своей нижней панели
    private var isCollapsed: Bool {
        tab.collapsed && store.prefs.collapseOnScroll && !browser.editing && !tab.showsStart
            && !(tab.siteDock && !top) && (browser.barSide == 0 || top) && browser.barMode != .button
    }

    var body: some View {
        ZStack(alignment: top ? .top : .bottom) {
            if isCollapsed {
                mini.transition(.scale(scale: 0.6, anchor: top ? .top : .bottom).combined(with: .opacity))
            } else {
                full.transition(.scale(scale: 0.9, anchor: top ? .top : .bottom).combined(with: .opacity))
            }
        }
        // режим «кнопка»: любое касание строки — ещё 3 секунды
        .simultaneousGesture(TapGesture().onEnded { browser.barTouched() })
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: isCollapsed)
    }

    // MARK: свёрнутая капсула

    private var mini: some View {
        Button {
            tab.collapsed = false
        } label: {
            HStack(spacing: 5) {
                if tab.isPrivate {
                    Image(systemName: "eye.slash").font(.caption2.weight(.semibold))
                }
                if vpn.isOn {
                    Image(systemName: "shield.lefthalf.filled").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.accentColor)
                } else if tab.url?.scheme == "https" {
                    Image(systemName: "lock.fill").font(.system(size: 9)).foregroundStyle(.secondary)
                }
                Text(tab.displayHost)
                    .font(.footnote.weight(.semibold))
                    .fontDesign(design == .dots ? .monospaced : .default)
                    .lineLimit(1)
            }
            .padding(.horizontal, 16)
            .frame(height: 28)
            .overlay(alignment: .bottom) {
                if tab.isLoading {
                    GeometryReader { g in
                        Capsule().fill(Color.accentColor)
                            .frame(width: max(6, g.size.width * tab.progress), height: 2)
                    }
                    .frame(height: 2)
                    .padding(.horizontal, 12)
                    .padding(.bottom, 2)
                }
            }
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .glass(Capsule(), interactive: false)
        .frame(maxWidth: 240)
        .padding(top ? .top : .bottom, 4)
    }

    // MARK: развёрнутая панель

    private var full: some View {
        VStack(spacing: 8) {
            if browser.editing && !suggestions.isEmpty && !top {
                suggestionList
            }
            HStack(spacing: 10) {
                if !browser.editing {
                    roundButton("chevron.backward") { tab.goBack() }
                        .disabled(!tab.canGoBackOrHome)
                        .opacity(tab.canGoBackOrHome ? 1 : 0.4)
                }
                address
                if browser.editing {
                    Button("Отмена") {
                        focused = false
                        browser.editing = false
                    }
                    .font(.body.weight(.medium))
                } else {
                    tabsButton
                    menu
                }
            }
            if browser.editing && !suggestions.isEmpty && top {
                suggestionList
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 6)
        .animation(.spring(response: 0.35, dampingFraction: 0.86), value: browser.editing)
        .onChange(of: focused) { _, isFocused in
            if !isFocused { browser.editing = false }
        }
    }

    // MARK: адресная строка

    private var address: some View {
        HStack(spacing: 8) {
            if browser.editing {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(.secondary)
                TextField("Поиск или адрес сайта", text: $text)
                    .focused($focused)
                    .keyboardType(.webSearch)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.go)
                    .onSubmit { browser.go(text) }
                    .onAppear {
                        // в горизонтальной ориентации ввод открывается в новой (обычной) панели
                        if text.isEmpty && !tab.showsStart { text = tab.url?.absoluteString ?? "" }
                        focused = true
                    }
                if !text.isEmpty {
                    Button {
                        text = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
            } else {
                Button(action: startEditing) {
                    HStack(spacing: 6) {
                        if tab.isPrivate {
                            Image(systemName: "eye.slash").font(.footnote.weight(.semibold))
                        }
                        if vpn.isOn {
                            Image(systemName: "shield.lefthalf.filled").font(.caption.weight(.semibold)).foregroundStyle(Color.accentColor)
                        } else if !tab.showsStart && tab.url?.scheme == "https" {
                            Image(systemName: "lock.fill").font(.caption2).foregroundStyle(.secondary)
                        }
                        Text(tab.showsStart ? "Поиск или адрес" : tab.displayHost)
                            .fontDesign(design == .dots ? .monospaced : .default)
                            .lineLimit(1)
                            .foregroundStyle(tab.showsStart ? .secondary : .primary)
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: side)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if !tab.showsStart {
                    Button {
                        if tab.isLoading { tab.stop() } else { tab.reload() }
                    } label: {
                        Image(systemName: tab.isLoading ? "xmark" : "arrow.clockwise")
                            .rotationEffect(.degrees(iconTurn))
                            .font(.system(size: 15, weight: .semibold))
                            .frame(width: 28, height: side)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, 16)
        .offset(x: dragX * 0.35)
        .frame(height: side)
        .frame(maxWidth: .infinity)
        .overlay(alignment: .bottom) { progressLine }
        .glass(Capsule(), interactive: false)
        .overlay { if !browser.editing { SnowDriftOverlay() } }
        .contentShape(Capsule())
        .highPriorityGesture(barSwipe, including: browser.editing ? .subviews : .all)
    }

    /// Свайп по адресной строке: влево/вправо — соседняя вкладка, вверх — обзор вкладок.
    private var barSwipe: some Gesture {
        DragGesture(minimumDistance: 14)
            .onChanged { v in
                let t = v.translation
                // снег на строке: палец его смахивает, а вкладки не листаются
                let dx = t.width - lastDrag.width, dy = t.height - lastDrag.height
                lastDrag = t
                if SnowDrift.shared.sweep(x: v.location.x, dx: dx, dy: dy) { sweptSnow = true }
                if sweptSnow { return }
                if abs(t.width) > abs(t.height) { dragX = t.width }
            }
            .onEnded { v in
                let t = v.translation
                let p = v.predictedEndTranslation
                withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { dragX = 0 }
                lastDrag = .zero
                if sweptSnow { sweptSnow = false; return }
                if abs(t.width) > abs(t.height) {
                    if t.width < -70 || p.width < -160 {
                        browser.switchRelative(1)
                    } else if t.width > 70 || p.width > 160 {
                        browser.switchRelative(-1)
                    }
                } else if t.height < -40 || p.height < -120 {
                    browser.openTabsOverview()
                }
            }
    }

    @ViewBuilder
    private var progressLine: some View {
        if tab.isLoading && !tab.showsStart {
            GeometryReader { g in
                Capsule()
                    .fill(Color.accentColor)
                    .frame(width: max(10, g.size.width * tab.progress), height: 2.5)
            }
            .frame(height: 2.5)
            .padding(.horizontal, 22)
            .padding(.bottom, 4)
            .allowsHitTesting(false)
        }
    }

    private func startEditing() {
        text = tab.showsStart ? "" : (tab.url?.absoluteString ?? "")
        browser.editing = true
    }

    // MARK: подсказки из закладок и истории

    private var suggestions: [(title: String, url: String)] {
        let q = text.trimmingCharacters(in: .whitespaces).lowercased()
        guard q.count >= 2 else { return [] }
        var seen = Set<String>()
        var out: [(title: String, url: String)] = []
        let all = store.bookmarks.map { ($0.title, $0.url) } + store.history.map { ($0.title, $0.url) }
        for (title, url) in all where !seen.contains(url) {
            if title.lowercased().contains(q) || url.lowercased().contains(q) {
                seen.insert(url)
                out.append((title, url))
                if out.count == 5 { break }
            }
        }
        return out
    }

    private var suggestionList: some View {
        VStack(spacing: 0) {
            ForEach(suggestions, id: \.url) { s in
                Button {
                    browser.go(s.url)
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "clock.arrow.circlepath").foregroundStyle(.secondary)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(s.title).lineLimit(1)
                            Text(URL(string: s.url)?.host ?? s.url)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .glass(RoundedRectangle(cornerRadius: 22, style: .continuous), interactive: false)
    }

    // MARK: кнопки

    private func roundButton(_ symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .rotationEffect(.degrees(iconTurn))
                .font(.system(size: 18, weight: .semibold))
                .frame(width: side, height: side)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glass(Circle())
    }

    private var tabsButton: some View {
        Button {
            browser.openTabsOverview()
        } label: {
            Text("\(browser.tabList(isPrivate: tab.isPrivate).count)")
                .rotationEffect(.degrees(iconTurn))
                .font(.system(size: 13, weight: .bold))
                .frame(width: 22, height: 22)
                .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(lineWidth: 2))
                .frame(width: side, height: side)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glass(Circle())
    }

    private var menu: some View {
        Menu {
            Button {
                browser.newTab()
            } label: {
                Label("Новая вкладка", systemImage: "plus.square.on.square")
            }
            Button {
                browser.newTab(isPrivate: true)
            } label: {
                Label("Частная вкладка", systemImage: "eye.slash")
            }
            Divider()
            if !tab.showsStart, let url = tab.url {
                Button {
                    store.toggleBookmark(title: tab.title, url: url)
                } label: {
                    if store.isBookmarked(url) {
                        Label("Убрать из закладок", systemImage: "bookmark.slash")
                    } else {
                        Label("В закладки", systemImage: "bookmark")
                    }
                }
                ShareLink(item: url) {
                    Label("Поделиться", systemImage: "square.and.arrow.up")
                }
                Button {
                    tab.findOnPage()
                } label: {
                    Label("Найти на странице", systemImage: "doc.text.magnifyingglass")
                }
                if store.prefs.adBlock, let host = url.host {
                    Button {
                        browser.toggleAdAllow(host)
                    } label: {
                        if browser.isAdAllowed(host) {
                            Label("Блокировать рекламу здесь", systemImage: "hand.raised")
                        } else {
                            Label("Не блокировать рекламу здесь", systemImage: "hand.raised.slash")
                        }
                    }
                }
                Divider()
            }
            Button {
                browser.sheet = .bookmarks
            } label: {
                Label("Закладки", systemImage: "book")
            }
            Button {
                browser.sheet = .history
            } label: {
                Label("История", systemImage: "clock")
            }
            if store.prefs.showCRM {
                Button {
                    browser.openCRM()
                } label: {
                    Label("CRM", systemImage: "wrench.and.screwdriver")
                }
            }
            Button {
                browser.sheet = .vpn
            } label: {
                Label(vpn.isOn ? "VPN: включён" : "VPN", systemImage: vpn.isOn ? "shield.lefthalf.filled" : "shield")
            }
            Divider()
            Button {
                browser.sheet = .settings
            } label: {
                Label("Настройки", systemImage: "gearshape")
            }
        } label: {
            Image(systemName: "ellipsis")
                .rotationEffect(.degrees(iconTurn))
                .font(.system(size: 18, weight: .semibold))
                .frame(width: side, height: side)
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glass(Circle())
        // открыли меню — строка-кнопка не прячется, пока не выберут пункт или не прокрутят страницу
        .simultaneousGesture(TapGesture().onEnded { browser.barPinned = true })
    }
}

private struct IconTurnKey: EnvironmentKey {
    static let defaultValue: Double = 0
}

extension EnvironmentValues {
    var iconTurn: Double {
        get { self[IconTurnKey.self] }
        set { self[IconTurnKey.self] = newValue }
    }
}

/// Горизонтальная ориентация (как в Android-версии): у края, где физический низ телефона, — круглая кнопка-точка.
/// Нажатие разворачивает панель вдоль этого края; прокрутка, касание страницы или переход сворачивают её.
struct SideBar: View {
    @ObservedObject var tab: BrowserTab
    @EnvironmentObject var browser: Browser
    @ObservedObject private var vpn = VpnManager.shared
    let side: Int

    private var edge: Alignment { side > 0 ? .trailing : .leading }

    var body: some View {
        GeometryReader { g in
            ZStack(alignment: edge) {
                if browser.sideBarOpen {
                    // касание страницы мимо панели сворачивает её
                    Color.black.opacity(0.001)
                        .contentShape(Rectangle())
                        .onTapGesture { close() }
                    let length = min(g.size.height - 12, 560)
                    BottomBar(tab: tab)
                        .environment(\.iconTurn, 90 * Double(side))
                        .frame(width: length, height: Chrome.barHeight)
                        .rotationEffect(.degrees(-90 * Double(side)))
                        .frame(width: Chrome.barHeight, height: length)
                        .transition(.scale(scale: 0.85).combined(with: .opacity))
                } else {
                    Button {
                        withAnimation(.spring(response: 0.32, dampingFraction: 0.86)) { browser.sideBarOpen = true }
                    } label: {
                        Image(systemName: glyph)
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(vpn.isOn ? Color.accentColor : .primary)
                            .frame(width: 48, height: 48)
                            .contentShape(Circle())
                    }
                    .buttonStyle(.plain)
                    .glass(Circle())
                    .padding(.horizontal, 6)
                    .transition(.scale(scale: 0.7).combined(with: .opacity))
                }
            }
            .frame(width: g.size.width, height: g.size.height, alignment: edge)
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.86), value: browser.sideBarOpen)
        .onChange(of: tab.collapsed) { _, c in if c { close() } }
        .onChange(of: tab.url) { _, _ in close() }
    }

    private var glyph: String {
        if vpn.isOn { return "shield.lefthalf.filled" }
        if tab.isPrivate && tab.showsStart { return "eye.slash" }
        if tab.showsStart { return "magnifyingglass" }
        return tab.url?.scheme == "https" ? "lock.fill" : "exclamationmark.triangle"
    }

    private func close() {
        if browser.sideBarOpen { browser.sideBarOpen = false }
    }
}

/// Режим «плавающая кнопка»: на сайте строка свёрнута в круглую кнопку; нажатие открывает её на 3 секунды.
/// Кнопку можно перетащить: она прилипает к ближайшему боковому краю, место запоминается (как AssistiveTouch).
struct CornerButton: View {
    @ObservedObject var tab: BrowserTab
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @ObservedObject private var vpn = VpnManager.shared
    @State private var drag: CGSize = .zero
    @State private var dragging = false

    private let size: CGFloat = 48
    private let margin: CGFloat = 14

    var body: some View {
        GeometryReader { g in
            let r = size / 2
            let travel = max(1, g.size.height - size - 8)
            let x = store.prefs.floatRight ? g.size.width - margin - r : margin + r
            let y = r + 4 + travel * CGFloat(min(max(store.prefs.floatY, 0), 1))
            button
                .scaleEffect(dragging ? 1.12 : 1)
                .shadow(color: .black.opacity(dragging ? 0.25 : 0), radius: 10, y: 4)
                .position(x: x + drag.width, y: y + drag.height)
                .highPriorityGesture(
                    DragGesture(minimumDistance: 6)
                        .onChanged { v in
                            if !dragging {
                                dragging = true
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            }
                            drag = v.translation
                        }
                        .onEnded { v in
                            let endX = x + v.predictedEndTranslation.width * 0.3 + v.translation.width * 0.7
                            let endY = y + v.translation.height
                            let right = endX > g.size.width / 2
                            let fy = Double(min(max((endY - r - 4) / travel, 0), 1))
                            withAnimation(.spring(response: 0.38, dampingFraction: 0.78)) {
                                store.prefs.floatRight = right
                                store.prefs.floatY = fy
                                drag = .zero
                                dragging = false
                            }
                            UIImpactFeedbackGenerator(style: .soft).impactOccurred()
                        }
                )
        }
    }

    private var button: some View {
        Button {
            browser.showBarTemporarily()
        } label: {
            ZStack {
                Image(systemName: glyph)
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(vpn.isOn ? Color.accentColor : .primary)
                if tab.isLoading {
                    Circle()
                        .trim(from: 0, to: max(0.05, tab.progress))
                        .stroke(Color.accentColor, style: StrokeStyle(lineWidth: 2.5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .padding(3)
                }
            }
            .frame(width: size, height: size)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .glass(Circle())
    }

    private var glyph: String {
        if vpn.isOn { return "shield.lefthalf.filled" }
        if tab.isPrivate { return "eye.slash" }
        return tab.url?.scheme == "https" ? "lock.fill" : "globe"
    }
}
