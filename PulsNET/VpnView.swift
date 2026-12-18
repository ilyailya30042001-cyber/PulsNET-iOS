import SwiftUI

/// Экран VPN: включение, серверы, ключи и подписки.
struct VpnView: View {
    @ObservedObject private var vpn = VpnManager.shared
    @EnvironmentObject var browser: Browser
    @Environment(\.dismiss) private var dismiss
    @State private var input = ""
    @State private var message = ""
    @State private var adding = false

    var body: some View {
        Form {
            Section {
                HStack(spacing: 14) {
                    Image(systemName: vpn.isOn ? "shield.lefthalf.filled" : "shield.slash")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 46, height: 46)
                        .background(Circle().fill(vpn.isOn ? Color.accentColor : Color.gray))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(vpn.state.title)
                            .font(.headline)
                            .lineLimit(3)
                        Text(vpn.selected?.name ?? "Сервер не выбран")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer(minLength: 0)
                    if vpn.state == .connecting {
                        ProgressView()
                    } else {
                        Toggle("", isOn: Binding(
                            get: { vpn.isOn },
                            set: { on in
                                Task {
                                    if on { await vpn.connect() } else { await vpn.disconnect() }
                                    browser.current?.reload()
                                }
                            }
                        ))
                        .labelsHidden()
                        .disabled(vpn.servers.isEmpty)
                    }
                }
                .padding(.vertical, 4)
                if vpn.isOn, let c = vpn.checkText {
                    Text(c).font(.footnote).foregroundStyle(c.hasPrefix("Соединение работает") ? Color.green : .secondary)
                }
                Toggle("Включать при запуске", isOn: $vpn.autoConnect)
            } footer: {
                Text("Через VPN идут все сайты в PulsNET, в том числе частные вкладки. Другие приложения телефона работают напрямую.")
            }

            Section {
                TextField("vless://…, vmess://…, trojan://…, ss://…, hy2://… или ссылка на подписку", text: $input, axis: .vertical)
                    .lineLimit(1...4)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.callout.monospaced())
                HStack {
                    Button {
                        if let s = UIPasteboard.general.string { input = s }
                    } label: {
                        Label("Вставить", systemImage: "doc.on.clipboard")
                    }
                    .buttonStyle(.borderless)
                    Spacer()
                    if adding {
                        ProgressView()
                    } else {
                        Button("Добавить") {
                            Task {
                                adding = true
                                message = await vpn.add(input)
                                adding = false
                                if !message.hasPrefix("Не ") { input = "" }
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                if !message.isEmpty {
                    Text(message).font(.footnote).foregroundStyle(.secondary)
                }
            } header: {
                Text("Добавить ключ или подписку")
            }

            if !vpn.subscriptions.isEmpty {
                Section("Подписки") {
                    ForEach(vpn.subscriptions) { sub in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(sub.name).lineLimit(1)
                                Text(sub.updated.map { "Обновлена " + $0.formatted(date: .abbreviated, time: .shortened) } ?? "Не обновлялась")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            if vpn.updating.contains(sub.id) {
                                ProgressView()
                            } else {
                                Button {
                                    Task { message = await vpn.update(sub) }
                                } label: {
                                    Image(systemName: "arrow.clockwise")
                                }
                                .buttonStyle(.borderless)
                            }
                        }
                        .swipeActions {
                            Button("Удалить", role: .destructive) { vpn.remove(sub) }
                        }
                    }
                }
            }

            if !vpn.servers.isEmpty {
                Section {
                    ForEach(vpn.servers) { s in
                        Button {
                            vpn.selectedID = s.id
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: vpn.selected?.id == s.id ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(vpn.selected?.id == s.id ? Color.accentColor : .secondary)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(s.name).lineLimit(1).foregroundStyle(.primary)
                                    Text(s.proto.uppercased())
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                ping(s)
                            }
                        }
                        .swipeActions {
                            Button("Удалить", role: .destructive) { vpn.remove(s) }
                        }
                    }
                } header: {
                    HStack {
                        Text("Серверы")
                        Spacer()
                        if vpn.pinging {
                            ProgressView().controlSize(.mini)
                        } else {
                            Button("Проверить пинг") { Task { await vpn.pingAll() } }
                                .font(.caption.weight(.semibold))
                                .textCase(nil)
                        }
                    }
                } footer: {
                    Text("Смахните влево, чтобы удалить. WireGuard и старый формат vmess пока не поддерживаются.")
                }
            }
        }
        .navigationTitle("VPN")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Готово") { dismiss() }
            }
        }
    }

    @ViewBuilder
    private func ping(_ s: VpnServer) -> some View {
        if let p = vpn.pings[s.id] {
            Text(p < 0 ? "нет ответа" : "\(p) мс")
                .font(.caption.monospacedDigit())
                .foregroundStyle(p < 0 ? Color.red : (p < 300 ? Color.green : Color.orange))
        }
    }
}
