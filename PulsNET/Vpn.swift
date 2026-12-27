import SwiftUI
import WebKit
import Network
import LibXray

/// Сервер VPN: одна ссылка (vless://, vmess://, trojan://, ss://, hy2://…), разобранная ядром Xray в outbound.
struct VpnServer: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var proto: String
    /// outbound Xray в JSON (без тега, тег ставится при подключении)
    var outbound: String
    var subscriptionID: UUID?
}

/// Подписка: адрес, по которому лежит список серверов.
struct VpnSubscription: Codable, Identifiable, Hashable {
    var id = UUID()
    var name: String
    var url: String
    var updated: Date?
}

private struct VpnFile: Codable {
    var servers: [VpnServer] = []
    var subscriptions: [VpnSubscription] = []
    var selected: UUID?
    var autoConnect = false
}

/// VPN браузера. Ядро Xray работает внутри приложения и поднимает локальный SOCKS-прокси на 127.0.0.1;
/// через него WebKit пускает трафик всех вкладок (обычных и частных). Остальные приложения телефона идут напрямую.
@MainActor
final class VpnManager: ObservableObject {
    static let shared = VpnManager()

    enum State: Equatable {
        case off, connecting, on, failed(String)
    }

    @Published private(set) var servers: [VpnServer] = []
    @Published private(set) var subscriptions: [VpnSubscription] = []
    @Published var selectedID: UUID? { didSet { if oldValue != selectedID { save(); if isOn { Task { await reconnect() } } } } }
    @Published var autoConnect = false { didSet { save() } }
    @Published private(set) var state: State = .off
    /// задержка в мс; -1 — сервер не ответил
    @Published private(set) var pings: [UUID: Int] = [:]
    @Published private(set) var pinging = false
    @Published private(set) var updating: Set<UUID> = []
    /// проверка после подключения: открывается ли сайт через VPN
    @Published private(set) var checkText: String?

    private var port: Int = 0
    private var loaded = false

    var isOn: Bool { state == .on }
    var selected: VpnServer? { servers.first { $0.id == selectedID } ?? servers.first }

    private init() {
        load()
    }

    // MARK: подключение

    func toggle() {
        Task {
            if state == .off || state.isFailed { await connect() } else { await disconnect() }
        }
    }

    func connect() async {
        guard let server = selected else {
            state = .failed("Добавьте сервер: ключ или подписку")
            return
        }
        if selectedID == nil { selectedID = server.id }
        state = .connecting
        _ = await Self.call("stopXray", [:])
        if port == 0 {
            let r = await Self.call("getFreePorts", ["count": 1])
            port = ((r.data as? [String: Any])?["ports"] as? [Int])?.first ?? 10808
        }
        guard let json = Self.config(for: server, port: port) else {
            state = .failed("Не удалось прочитать настройки сервера")
            return
        }
        let r = await Self.call("runXray", ["xrayJson": json])
        if r.success {
            state = .on
            applyProxy()
            Task { await check() }
        } else {
            state = .failed(r.error.isEmpty ? "Ядро Xray не запустилось" : r.error)
            applyProxy()
        }
    }

    /// Запрос через локальный прокси ядра: работает ли VPN на самом деле.
    func check() async {
        checkText = "Проверка соединения…"
        let cfg = URLSessionConfiguration.ephemeral
        cfg.proxyConfigurations = proxies()
        cfg.timeoutIntervalForRequest = 10
        let session = URLSession(configuration: cfg)
        defer { session.finishTasksAndInvalidate() }
        let start = Date()
        do {
            let (_, resp) = try await session.data(from: URL(string: "https://www.gstatic.com/generate_204")!)
            let ms = Int(Date().timeIntervalSince(start) * 1000)
            if let code = (resp as? HTTPURLResponse)?.statusCode, code < 400 {
                checkText = "Соединение работает · \(ms) мс"
            } else {
                checkText = "Сервер ответил с ошибкой"
            }
        } catch {
            checkText = "Сайты через VPN не открываются: \(error.localizedDescription). Попробуйте другой сервер."
        }
    }

    func disconnect() async {
        _ = await Self.call("stopXray", [:])
        checkText = nil
        state = .off
        applyProxy()
    }

    func reconnect() async {
        guard isOn || state == .connecting else { return }
        await connect()
    }

    /// После возврата из фона iOS могла закрыть сокеты ядра: перезапускаем его.
    func appBecameActive() {
        if isOn { Task { await connect() } }
    }

    func startIfNeeded() {
        if autoConnect && selected != nil && state == .off { Task { await connect() } }
    }

    // MARK: прокси для WebKit

    /// Настройки прокси для хранилища сайтов: SOCKS5 на локальное ядро, когда VPN включён.
    func proxies() -> [ProxyConfiguration] {
        guard isOn, port > 0, let p = NWEndpoint.Port(rawValue: UInt16(port)) else { return [] }
        return [ProxyConfiguration(socksv5Proxy: .hostPort(host: "127.0.0.1", port: p))]
    }

    func apply(to store: WKWebsiteDataStore) {
        store.proxyConfigurations = proxies()
    }

    private func applyProxy() {
        apply(to: WKWebsiteDataStore.default())
        BrowserTab.applyProxyToPrivateStore()
        NotificationCenter.default.post(name: .vpnChanged, object: nil)
    }

    // MARK: серверы

    /// Добавляет ключи (одна или несколько ссылок, base64-список, JSON) или подписку (адрес https://…).
    /// Возвращает текст для пользователя.
    func add(_ input: String) async -> String {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return "Вставьте ключ или ссылку на подписку" }
        if let url = URL(string: text), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), !text.contains("\n") {
            var sub = VpnSubscription(name: url.host ?? "Подписка", url: text)
            if let existing = subscriptions.first(where: { $0.url == text }) { sub = existing } else { subscriptions.append(sub) }
            return await update(sub)
        }
        do {
            let list = try await Self.parse(text, subscription: nil)
            servers.append(contentsOf: list)
            if selectedID == nil { selectedID = list.first?.id }
            save()
            return list.count == 1 ? "Добавлен сервер «\(list[0].name)»" : "Добавлено серверов: \(list.count)"
        } catch {
            return error.localizedDescription
        }
    }

    @discardableResult
    func update(_ sub: VpnSubscription) async -> String {
        guard let url = URL(string: sub.url) else { return "Неверный адрес подписки" }
        updating.insert(sub.id)
        defer { updating.remove(sub.id) }
        do {
            // заголовки как у v2rayN (так же, как в ПК-версии): панели Remnawave, Marzban, 3x-ui
            // без них могут отдать пустой список или страницу кабинета
            var req = URLRequest(url: url, timeoutInterval: 25)
            req.setValue("v2rayN/7.10", forHTTPHeaderField: "User-Agent")
            req.setValue("*/*", forHTTPHeaderField: "Accept")
            req.setValue(Self.hwid, forHTTPHeaderField: "x-hwid")
            req.setValue("iOS", forHTTPHeaderField: "x-device-os")
            req.setValue(UIDevice.current.systemVersion, forHTTPHeaderField: "x-ver-os")
            req.setValue(UIDevice.current.model, forHTTPHeaderField: "x-device-model")
            let (data, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
                switch http.statusCode {
                case 404: return "Подписка не найдена (404). Проверьте ссылку или лимит устройств"
                case 403: return "Доступ запрещён (403): подписка истекла или превышен лимит устройств"
                default: return "Сервер подписки ответил: \(http.statusCode)"
                }
            }
            let body = String(decoding: data, as: UTF8.self)
            let list = try await Self.parse(body, subscription: sub.id)
            let wasSelected = selected
            servers.removeAll { $0.subscriptionID == sub.id }
            servers.append(contentsOf: list)
            if let i = subscriptions.firstIndex(where: { $0.id == sub.id }) {
                subscriptions[i].updated = Date()
                if let name = (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "profile-title"), !name.isEmpty {
                    subscriptions[i].name = Self.decodeTitle(name)
                }
            }
            // выбранный сервер из этой подписки сохраняем по имени
            if let w = wasSelected, w.subscriptionID == sub.id {
                selectedID = list.first { $0.name == w.name }?.id ?? list.first?.id
            } else if selectedID == nil || !servers.contains(where: { $0.id == selectedID }) {
                selectedID = servers.first?.id
            }
            save()
            return "Подписка обновлена: серверов \(list.count)"
        } catch {
            save()
            return "Подписка: \(error.localizedDescription)"
        }
    }

    func updateAllSubscriptions() async {
        for s in subscriptions { await update(s) }
    }

    func remove(_ server: VpnServer) {
        servers.removeAll { $0.id == server.id }
        if selectedID == server.id { selectedID = servers.first?.id }
        save()
    }

    func remove(_ sub: VpnSubscription) {
        subscriptions.removeAll { $0.id == sub.id }
        servers.removeAll { $0.subscriptionID == sub.id }
        if !servers.contains(where: { $0.id == selectedID }) { selectedID = servers.first?.id }
        save()
    }

    func rename(_ server: VpnServer, to name: String) {
        guard let i = servers.firstIndex(where: { $0.id == server.id }) else { return }
        servers[i].name = name
        save()
    }

    // MARK: проверка задержки

    func pingAll() async {
        guard !servers.isEmpty, !pinging else { return }
        pinging = true
        defer { pinging = false }
        // Как в ПК-версии: время соединения с сервером напрямую. Ядро Xray (pingBatch) не работает,
        // пока VPN включён, и на части серверов не отвечает и без него.
        await tcpPingAll()
    }

    /// задержка через ядро Xray (сейчас не используется, оставлено для проверки)
    private func xrayPingAll() async {
        let list = servers
        var configs: [[String: Any]] = []
        var ids: [UUID] = []
        for s in list {
            if let json = Self.config(for: s, port: 0) {
                configs.append(["xrayJson": json, "outboundTag": "proxy"])
                ids.append(s.id)
            }
        }
        let r = await Self.call("pingBatch", ["configs": configs, "timeout": 6, "url": "https://www.gstatic.com/generate_204"])
        guard r.success else {
            await tcpPingAll()
            return
        }
        let results = (r.data as? [String: Any])?["results"] as? [[String: Any]] ?? []
        for (i, id) in ids.enumerated() {
            let item = i < results.count ? results[i] : [:]
            let ok = item["success"] as? Bool ?? false
            pings[id] = ok ? (item["delay"] as? Int ?? -1) : -1
        }
    }

    private func tcpPingAll() async {
        let targets: [(UUID, String, Int)] = servers.compactMap { s in
            guard let (h, p) = Self.endpoint(s) else { return nil }
            return (s.id, h, p)
        }
        await withTaskGroup(of: (UUID, Int).self) { group in
            for (id, host, port) in targets {
                group.addTask { (id, await Self.tcpPing(host: host, port: port)) }
            }
            for await (id, ms) in group { pings[id] = ms }
        }
        for s in servers where pings[s.id] == nil { pings[s.id] = -1 }
    }

    /// адрес и порт сервера из outbound (vnext / servers / плоский формат / WireGuard peers)
    nonisolated static func endpoint(_ s: VpnServer) -> (String, Int)? {
        guard let out = (try? JSONSerialization.jsonObject(with: Data(s.outbound.utf8))) as? [String: Any],
              let st = out["settings"] as? [String: Any] else { return nil }
        let candidates: [[String: Any]] = [
            (st["vnext"] as? [[String: Any]])?.first,
            (st["servers"] as? [[String: Any]])?.first,
            st,
        ].compactMap { $0 }
        for c in candidates {
            if let a = c["address"] as? String, !a.isEmpty {
                let p = (c["port"] as? Int) ?? Int(c["port"] as? String ?? "") ?? 443
                return (a, p)
            }
        }
        if let peer = (st["peers"] as? [[String: Any]])?.first, let ep = peer["endpoint"] as? String,
           let i = ep.lastIndex(of: ":"), let p = Int(ep[ep.index(after: i)...]) {
            return (String(ep[..<i]).trimmingCharacters(in: CharacterSet(charactersIn: "[]")), p)
        }
        return nil
    }

    /// время установки TCP-соединения, мс; -1 — не ответил за 5 секунд
    nonisolated static func tcpPing(host: String, port: Int) async -> Int {
        guard let p = NWEndpoint.Port(rawValue: UInt16(clamping: port)) else { return -1 }
        let conn = NWConnection(host: NWEndpoint.Host(host), port: p, using: .tcp)
        let start = Date()
        let queue = DispatchQueue(label: "pulsnet.ping")
        return await withCheckedContinuation { (cont: CheckedContinuation<Int, Never>) in
            let done = OnceFlag()
            conn.stateUpdateHandler = { st in
                switch st {
                case .ready:
                    if done.take() { cont.resume(returning: max(1, Int(Date().timeIntervalSince(start) * 1000))) }
                    conn.cancel()
                case .failed, .waiting:
                    if done.take() { cont.resume(returning: -1) }
                    conn.cancel()
                default:
                    break
                }
            }
            conn.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 5) {
                if done.take() { cont.resume(returning: -1) }
                conn.cancel()
            }
        }
    }

    // MARK: настройки ядра

    /// Xray 26.12 убрал старый вид настроек (settings.vnext / settings.servers / users[]):
    /// адрес, порт и учётные данные пишутся прямо в settings. Новый вид понимают и прежние ядра,
    /// поэтому перед запуском переводим в него всё — и разобранные ключи, и JSON из подписок.
    static func flatten(_ out: [String: Any]) -> [String: Any] {
        guard var st = out["settings"] as? [String: Any],
              let list = (st["vnext"] as? [[String: Any]]) ?? (st["servers"] as? [[String: Any]]),
              var srv = list.first else { return out }
        st.removeValue(forKey: "vnext"); st.removeValue(forKey: "servers")
        let user = (srv["users"] as? [[String: Any]])?.first
        srv.removeValue(forKey: "users")
        for (k, v) in srv { st[k] = v }
        for (k, v) in user ?? [:] { st[k] = v }
        var o = out
        o["settings"] = st
        return o
    }

    private static func config(for server: VpnServer, port: Int) -> String? {
        guard let raw = (try? JSONSerialization.jsonObject(with: Data(server.outbound.utf8))) as? [String: Any] else { return nil }
        var out = flatten(raw)
        out["tag"] = "proxy"
        var cfg: [String: Any] = [
            "log": ["loglevel": "warning"],
            "outbounds": [out, ["protocol": "freedom", "tag": "direct"]],
            "dns": ["servers": ["1.1.1.1", "8.8.8.8"]],
            "routing": ["domainStrategy": "AsIs", "rules": [] as [Any]],
        ]
        if port > 0 {
            cfg["inbounds"] = [[
                "tag": "socks-in", "listen": "127.0.0.1", "port": port, "protocol": "socks",
                "settings": ["auth": "noauth", "udp": true],
                "sniffing": ["enabled": true, "destOverride": ["http", "tls", "quic"], "routeOnly": true],
            ]]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: cfg) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private struct ParseError: LocalizedError {
        let errorDescription: String?
    }

    /// постоянный идентификатор устройства для панелей с лимитом устройств
    private static var hwid: String {
        let key = "pulsnet.hwid"
        if let h = UserDefaults.standard.string(forKey: key) { return h }
        let h = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        UserDefaults.standard.set(h, forKey: key)
        return h
    }

    private static func base64Decode(_ s: String) -> String? {
        var t = s.filter { !$0.isWhitespace }.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while t.count % 4 != 0 { t += "=" }
        guard let d = Data(base64Encoded: t), let str = String(data: d, encoding: .utf8) else { return nil }
        return str
    }

    private static let proxyProtocols: Set<String> = ["vless", "vmess", "trojan", "shadowsocks", "socks", "http", "hysteria", "hysteria2", "wireguard"]

    /// Полный конфиг Xray (один или массив, как отдают Remnawave и другие панели): берём из каждого исходящий прокси.
    private static func parseXrayJSON(_ text: String, subscription: UUID?) -> [VpnServer] {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) else { return [] }
        let configs: [[String: Any]] = (obj as? [[String: Any]]) ?? ((obj as? [String: Any]).map { [$0] } ?? [])
        var list: [VpnServer] = []
        for (i, cfg) in configs.enumerated() {
            guard let outs = cfg["outbounds"] as? [[String: Any]],
                  var out = outs.first(where: { proxyProtocols.contains(($0["protocol"] as? String ?? "").lowercased()) }) else { continue }
            let proto = out["protocol"] as? String ?? "?"
            let tag = out["tag"] as? String ?? ""
            var name = (cfg["remarks"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            if name.isEmpty { name = (!tag.isEmpty && tag != "proxy") ? tag : "\(proto.uppercased()) \(i + 1)" }
            out.removeValue(forKey: "tag")
            // цепочки через другие исходящие (dialerProxy) в одиночном конфиге не нужны
            if var ss = out["streamSettings"] as? [String: Any], var so = ss["sockopt"] as? [String: Any] {
                so.removeValue(forKey: "dialerProxy")
                ss["sockopt"] = so
                out["streamSettings"] = ss
            }
            guard let data = try? JSONSerialization.data(withJSONObject: out) else { continue }
            list.append(VpnServer(name: name, proto: proto, outbound: String(decoding: data, as: UTF8.self), subscriptionID: subscription))
        }
        return list
    }

    private static func parse(_ raw: String, subscription: UUID?) async throws -> [VpnServer] {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        if !text.contains("://"), let decoded = base64Decode(text) {
            let d = decoded.trimmingCharacters(in: .whitespacesAndNewlines)
            if d.hasPrefix("{") || d.hasPrefix("[") || d.contains("://") { text = d }
        }
        if text.hasPrefix("[") || text.hasPrefix("{") {
            let list = parseXrayJSON(text, subscription: subscription)
            if !list.isEmpty { return list }
        }
        if text.hasPrefix("<") {
            throw ParseError(errorDescription: "Вместо ключей пришла веб-страница. Скопируйте ссылку подписки для приложений, а не страницу кабинета.")
        }
        if text.contains("proxies:") {
            throw ParseError(errorDescription: "Формат Clash не поддерживается — нужна ссылка для v2rayN / Xray.")
        }
        let r = await call("convertShareLinksToXrayJson", ["text": text])
        guard r.success, let outs = (r.data as? [String: Any])?["outbounds"] as? [[String: Any]], !outs.isEmpty else {
            throw ParseError(errorDescription: "Не удалось распознать ключ. Поддерживаются vless, vmess, trojan, shadowsocks, hysteria2, socks и подписки.")
        }
        var list: [VpnServer] = []
        for (i, o) in outs.enumerated() {
            var o = o
            let proto = o["protocol"] as? String ?? "?"
            var name = (o["tag"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            if name.isEmpty { name = "\(proto.uppercased()) \(i + 1)" }
            o.removeValue(forKey: "tag")
            guard let data = try? JSONSerialization.data(withJSONObject: o) else { continue }
            list.append(VpnServer(name: name, proto: proto, outbound: String(decoding: data, as: UTF8.self), subscriptionID: subscription))
        }
        if list.isEmpty { throw ParseError(errorDescription: "Список серверов пуст") }
        return list
    }

    private static func decodeTitle(_ s: String) -> String {
        if s.hasPrefix("base64:"), let d = Data(base64Encoded: String(s.dropFirst(7))) {
            return String(decoding: d, as: UTF8.self)
        }
        return s
    }

    // MARK: вызов ядра

    struct Reply {
        var success: Bool
        var data: Any?
        var error: String
    }

    /// Вызов libXray в фоне: ядро работает синхронно и может думать несколько секунд (ping, запуск).
    static func call(_ method: String, _ payload: [String: Any]) async -> Reply {
        let request: [String: Any] = ["apiVersion": 3, "method": method, "payload": payload]
        guard let data = try? JSONSerialization.data(withJSONObject: request) else {
            return Reply(success: false, data: nil, error: "bad request")
        }
        let json = String(decoding: data, as: UTF8.self)
        let out: String = await Task.detached(priority: .userInitiated) {
            LibXrayInvoke(json)
        }.value
        guard let obj = (try? JSONSerialization.jsonObject(with: Data(out.utf8))) as? [String: Any] else {
            return Reply(success: false, data: nil, error: "Нет ответа от ядра")
        }
        return Reply(success: obj["success"] as? Bool ?? false, data: obj["data"], error: obj["error"] as? String ?? "")
    }

    /// Удаление всех данных: отключиться и забыть серверы и подписки.
    func wipe() async {
        await disconnect()
        servers = []
        subscriptions = []
        pings = [:]
        checkText = nil
        selectedID = nil
        autoConnect = false
        try? FileManager.default.removeItem(at: Self.fileURL)
    }

    // MARK: файл

    private static var fileURL: URL { Store.fileURL("vpn.json") }

    private func load() {
        guard let data = try? Data(contentsOf: Self.fileURL),
              let f = try? JSONDecoder().decode(VpnFile.self, from: data) else { loaded = true; return }
        servers = f.servers
        subscriptions = f.subscriptions
        selectedID = f.selected
        autoConnect = f.autoConnect
        loaded = true
    }

    private func save() {
        guard loaded else { return }
        let f = VpnFile(servers: servers, subscriptions: subscriptions, selected: selectedID, autoConnect: autoConnect)
        if let data = try? JSONEncoder().encode(f) {
            try? data.write(to: Self.fileURL, options: [.atomic, .completeFileProtection])
        }
    }
}

extension VpnManager.State {
    var isFailed: Bool { if case .failed = self { return true } else { return false } }

    var title: String {
        switch self {
        case .off: return "Выключен"
        case .connecting: return "Подключение…"
        case .on: return "Включён"
        case .failed(let e): return "Ошибка: \(e)"
        }
    }
}

extension Notification.Name {
    static let vpnChanged = Notification.Name("pulsnet.vpnChanged")
}

/// Однократный флаг: продолжение resume вызывается ровно один раз.
final class OnceFlag: @unchecked Sendable {
    private var used = false
    private let lock = NSLock()
    func take() -> Bool {
        lock.lock(); defer { lock.unlock() }
        if used { return false }
        used = true
        return true
    }
}
