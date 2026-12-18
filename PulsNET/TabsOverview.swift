import SwiftUI

/// Обзор вкладок: сетка карточек. Карточку можно закрыть крестиком или свайпом влево/вправо.
struct TabsOverview: View {
    @EnvironmentObject var browser: Browser
    @EnvironmentObject var store: Store
    @Environment(\.design) private var design
    @Environment(\.colorScheme) private var scheme
    @State private var showPrivate = false

    private var locked: Bool { showPrivate && browser.privateLocked }

    private let columns = [GridItem(.flexible(), spacing: 14), GridItem(.flexible(), spacing: 14)]

    var body: some View {
        let list = browser.tabList(isPrivate: showPrivate)
        VStack(spacing: 0) {
            if locked {
                PrivateLockView()
            } else {
            ScrollViewReader { proxy in
            ScrollView {
                if list.isEmpty {
                    Text(showPrivate ? "Частных вкладок нет" : "Вкладок нет")
                        .foregroundStyle(.secondary)
                        .padding(.top, 120)
                }
                LazyVGrid(columns: columns, spacing: 18) {
                    ForEach(list) { t in
                        TabCard(tab: t, selected: t.id == browser.currentID, hidden: browser.zoom?.tabID == t.id) {
                            browser.closeTabsOverview(select: t)
                        } onClose: {
                            withAnimation(.spring(response: 0.35, dampingFraction: 0.85)) {
                                browser.close(t)
                            }
                        }
                    }
                }
                .padding(16)
            }
            .onAppear {
                if let id = browser.currentID { proxy.scrollTo(id, anchor: .center) }
            }
            }
            }
            HStack(spacing: 14) {
                Picker("Вкладки", selection: $showPrivate) {
                    Text("Частные").tag(true)
                    Text("Вкладки: \(browser.tabList(isPrivate: false).count)").tag(false)
                }
                .pickerStyle(.segmented)
                .frame(maxWidth: 250)
                Spacer()
                if !locked {
                    Button {
                        let t = browser.newTab(isPrivate: showPrivate)
                        browser.closeTabsOverview(select: t)
                    } label: {
                        Image(systemName: "plus").font(.title2.weight(.medium))
                    }
                }
                Button("Готово") { browser.closeTabsOverview() }
                    .fontWeight(.semibold)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(.bar)
        }
        .background(design.background(scheme).ignoresSafeArea())
        .onAppear { showPrivate = browser.current?.isPrivate ?? false }
        .onPreferenceChange(CardFrameKey.self) { frames in
            MainActor.assumeIsolated { browser.cardFrames = frames }
        }
    }
}

struct TabCard: View {
    @ObservedObject var tab: BrowserTab
    let selected: Bool
    var hidden = false
    let onSelect: () -> Void
    let onClose: () -> Void

    @State private var dx: CGFloat = 0
    @State private var width: CGFloat = 170
    @State private var armed = false

    var body: some View {
        VStack(spacing: 6) {
            ZStack(alignment: .topTrailing) {
                preview
                    .frame(maxWidth: .infinity)
                    .frame(height: 220)
                    .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .stroke(selected ? Color.accentColor : Color.primary.opacity(0.08), lineWidth: selected ? 3 : 1)
                    )
                    .background(GeometryReader { g in
                        Color.clear.preference(key: CardFrameKey.self, value: [tab.id: g.frame(in: .global)])
                    })
                    .opacity(hidden ? 0 : 1)
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(.white)
                        .frame(width: 24, height: 24)
                        .background(Circle().fill(Color.black.opacity(0.55)))
                }
                .buttonStyle(.plain)
                .padding(8)
            }
            Text(tab.displayTitle)
                .font(.footnote)
                .lineLimit(1)
        }
        .background(GeometryReader { g in
            Color.clear.onAppear { width = max(g.size.width, 1) }
        })
        .offset(x: dx)
        .opacity(1 - min(0.85, abs(dx) / (width * 1.3)))
        .contentShape(Rectangle())
        .onTapGesture(perform: onSelect)
        .simultaneousGesture(swipe)
    }

    /// Свайп закрывает вкладку: дальше трети ширины или резкий бросок в ту же сторону.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 18)
            .onChanged { v in
                guard abs(v.translation.width) > abs(v.translation.height) else { return }
                dx = v.translation.width
                let over = abs(dx) > width * 0.35
                if over != armed {
                    armed = over
                    if over { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
                }
            }
            .onEnded { v in
                let predicted = v.predictedEndTranslation.width
                let fling = abs(predicted) > width * 1.2 && (predicted > 0) == (dx > 0) && abs(dx) > 30
                if abs(dx) > width * 0.35 || fling {
                    let dir: CGFloat = dx >= 0 ? 1 : -1
                    withAnimation(.easeOut(duration: 0.2)) { dx = dir * width * 1.4 }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { onClose() }
                } else {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.8)) { dx = 0 }
                }
                armed = false
            }
    }

    @ViewBuilder
    private var preview: some View {
        if let img = tab.snapshot {
            Color(.secondarySystemBackground)
                .overlay(alignment: .top) {
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFill()
                }
        } else {
            ZStack {
                Color(.secondarySystemBackground)
                VStack(spacing: 8) {
                    if tab.showsStart && tab.pendingURL == nil {
                        Text("PulsNET")
                            .font(.system(size: 22, weight: .bold, design: .rounded))
                            .foregroundStyle(.secondary)
                    } else {
                        Text(String(tab.displayHost.prefix(1)).uppercased())
                            .font(.system(size: 34, weight: .bold, design: .rounded))
                            .foregroundStyle(.secondary)
                        Text(tab.displayHost)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                    }
                }
            }
        }
    }
}

/// Положение карточек на экране — для анимации «страница ⇄ карточка».
struct CardFrameKey: PreferenceKey {
    static var defaultValue: [UUID: CGRect] = [:]
    static func reduce(value: inout [UUID: CGRect], nextValue: () -> [UUID: CGRect]) {
        value.merge(nextValue()) { $1 }
    }
}
