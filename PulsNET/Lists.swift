import SwiftUI

private struct LinkRow: View {
    let title: String
    let url: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title.isEmpty ? url : title)
                .lineLimit(1)
                .foregroundStyle(.primary)
            Text(URL(string: url)?.host ?? url)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .contentShape(Rectangle())
    }
}

struct BookmarksView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var browser: Browser
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if store.bookmarks.isEmpty {
                    Text("Закладок пока нет. Добавить сайт: меню «•••» → «В закладки».")
                        .foregroundStyle(.secondary)
                }
                ForEach(store.bookmarks) { b in
                    Button {
                        open(b.url)
                    } label: {
                        LinkRow(title: b.title, url: b.url)
                    }
                }
                .onDelete { store.bookmarks.remove(atOffsets: $0) }
                .onMove { store.bookmarks.move(fromOffsets: $0, toOffset: $1) }
            }
            .navigationTitle("Закладки")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { EditButton() }
                ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } }
            }
        }
    }

    private func open(_ s: String) {
        if let u = URL(string: s) { browser.open(u) }
        dismiss()
    }
}

struct HistoryView: View {
    @EnvironmentObject var store: Store
    @EnvironmentObject var browser: Browser
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var confirmClear = false

    private var groups: [(day: Date, items: [HistoryItem])] {
        let q = query.lowercased()
        let list = q.isEmpty ? store.history : store.history.filter {
            $0.title.lowercased().contains(q) || $0.url.lowercased().contains(q)
        }
        let cal = Calendar.current
        let dict = Dictionary(grouping: list) { cal.startOfDay(for: $0.date) }
        return dict.keys.sorted(by: >).map { ($0, dict[$0] ?? []) }
    }

    var body: some View {
        NavigationStack {
            List {
                if store.history.isEmpty {
                    Text("История пуста").foregroundStyle(.secondary)
                }
                ForEach(groups, id: \.day) { g in
                    Section(dayTitle(g.day)) {
                        ForEach(g.items) { item in
                            Button {
                                if let u = URL(string: item.url) { browser.open(u) }
                                dismiss()
                            } label: {
                                LinkRow(title: item.title, url: item.url)
                            }
                            .swipeActions {
                                Button(role: .destructive) {
                                    store.history.removeAll { $0.id == item.id }
                                } label: {
                                    Label("Удалить", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .searchable(text: $query, prompt: "Поиск в истории")
            .navigationTitle("История")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Очистить", role: .destructive) { confirmClear = true }
                        .disabled(store.history.isEmpty)
                }
                ToolbarItem(placement: .confirmationAction) { Button("Готово") { dismiss() } }
            }
            .confirmationDialog("Очистить всю историю?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Очистить", role: .destructive) { store.history.removeAll() }
            }
        }
    }

    private func dayTitle(_ d: Date) -> String {
        let cal = Calendar.current
        if cal.isDateInToday(d) { return "Сегодня" }
        if cal.isDateInYesterday(d) { return "Вчера" }
        return d.formatted(.dateTime.weekday(.wide).day().month(.wide))
    }
}
