import SwiftUI
import Foundation
import Security
import CryptoKit
import UIKit

/// Проверка обновлений. На сервере — только статичные файлы: version.json, его подпись
/// version.json.sig (ECDSA P-256, SHA-256) и .ipa. Подпись проверяем вшитым открытым ключом,
/// поэтому подменить version.json (а с ним и ссылку на файл) нельзя даже со взломанного сервера.
/// Сам себя PulsNET на iPhone поставить не может: .ipa скачивается, ставится через Sideloadly.
@MainActor
final class Updater: ObservableObject {
    static let shared = Updater()
    static let base = URL(string: "https://pulsremont.ru/pulsnet/")!
    /// Открытый ключ (SubjectPublicKeyInfo, base64), пара закрытому ключу выпуска.
    private static let publicKeyDER = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEAvc4RUUbED9IzH1uRcFEFOw17BZc/djBe2n8bB6QXR/Xkbb4YHFvwIU9AUd/Wm9GtXokc2SFGWxEnV/bJfuJxg=="

    struct Update: Identifiable, Equatable {
        let version: String
        let build: Int
        let notes: String
        let name: String
        let size: Int
        let sha256: String
        var id: String { version }
        var url: URL { Updater.base.appendingPathComponent(name) }
    }

    enum CheckError: LocalizedError {
        case http(Int), signature, format, foreign
        var errorDescription: String? {
            switch self {
            case .http(let c): return "сервер ответил \(c)"
            case .signature: return "подпись не сходится — файл обновления подменён или повреждён"
            case .format: return "неизвестный формат"
            case .foreign: return "ответ пришёл с чужого адреса"
            }
        }
    }

    @Published var available: Update?

    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        c.timeoutIntervalForRequest = 15
        return URLSession(configuration: c)
    }()

    static func verify(_ body: Data, signatureBase64: String) -> Bool {
        guard let spki = Data(base64Encoded: publicKeyDER), spki.count >= 65,
              let sig = Data(base64Encoded: signatureBase64.trimmingCharacters(in: .whitespacesAndNewlines)) else { return false }
        // из SubjectPublicKeyInfo берём саму точку (04‖X‖Y) — последние 65 байт
        guard let key = try? P256.Signing.PublicKey(x963Representation: spki.suffix(65)),
              let s = try? P256.Signing.ECDSASignature(derRepresentation: sig) else { return false }
        return key.isValidSignature(s, for: body)
    }

    static func pick(_ json: [String: Any], currentBuild: Int) -> Update? {
        guard json["schema"] as? Int == 1, let i = json["ios"] as? [String: Any],
              let build = i["build"] as? Int, build > currentBuild,
              let files = i["files"] as? [String: Any], let f = files["ipa"] as? [String: Any],
              let name = f["name"] as? String, let size = f["size"] as? Int, let sha = f["sha256"] as? String,
              name.range(of: "^[A-Za-z0-9._-]{1,120}\\.ipa$", options: .regularExpression) != nil,
              sha.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil, size > 0
        else { return nil }
        return Update(version: i["version"] as? String ?? "?", build: build,
                      notes: String((i["notes"] as? String ?? "").prefix(2000)), name: name, size: size, sha256: sha)
    }

    private func get(_ name: String, limit: Int) async throws -> Data {
        let url = Self.base.appendingPathComponent(name)
        let (data, resp) = try await session.data(from: url)
        guard let h = resp as? HTTPURLResponse else { throw CheckError.format }
        guard h.statusCode == 200 else { throw CheckError.http(h.statusCode) }
        guard let final = h.url, final.scheme == "https", final.host == Self.base.host,
              final.path.hasPrefix(Self.base.path) else { throw CheckError.foreign }
        guard data.count <= limit else { throw CheckError.format }
        return data
    }

    /// Обновление или nil, если версия последняя.
    func check() async throws -> Update? {
        async let b = get("version.json", limit: 64 * 1024)
        async let s = get("version.json.sig", limit: 4096)
        let (body, sig) = try await (b, s)
        guard Self.verify(body, signatureBase64: String(decoding: sig, as: UTF8.self)) else { throw CheckError.signature }
        guard let json = try JSONSerialization.jsonObject(with: body) as? [String: Any] else { throw CheckError.format }
        let current = Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0") ?? 0
        return Self.pick(json, currentBuild: current)
    }

    /// При запуске — не чаще раза в сутки; пропущенную версию не предлагаем.
    func checkDaily() async {
        let d = UserDefaults.standard
        let last = d.double(forKey: "pulsnet.updateChecked")
        guard Date().timeIntervalSince1970 - last > 86_400 else { return }
        d.set(Date().timeIntervalSince1970, forKey: "pulsnet.updateChecked")
        guard let u = try? await check(), d.string(forKey: "pulsnet.skipUpdate") != u.version else { return }
        available = u
    }

    func skip(_ u: Update) {
        UserDefaults.standard.set(u.version, forKey: "pulsnet.skipUpdate")
        available = nil
    }

    /// Скачать .ipa — в Safari (попадёт в «Файлы → Загрузки»).
    func download(_ u: Update) {
        UIApplication.shared.open(u.url)
        available = nil
    }
}

/// Окно «Вышла новая версия» и проверка при запуске.
struct UpdatePrompt: ViewModifier {
    @ObservedObject private var updater = Updater.shared
    let locked: Bool

    func body(content: Content) -> some View {
        content
            .task {
                try? await Task.sleep(for: .seconds(6))
                await updater.checkDaily()
            }
            .alert(
                updater.available.map { "PulsNET \($0.version)" } ?? "",
                isPresented: Binding(get: { updater.available != nil && !locked }, set: { if !$0 { updater.available = nil } }),
                presenting: updater.available
            ) { u in
                Button("Скачать .ipa") { updater.download(u) }
                Button("Пропустить версию", role: .destructive) { updater.skip(u) }
                Button("Позже", role: .cancel) { updater.available = nil }
            } message: { u in
                let mb = String(format: "%.1f", Double(u.size) / 1_048_576)
                Text((u.notes.isEmpty ? "" : u.notes + "\n\n") + "Файл \(mb) МБ. Установите его через Sideloadly поверх текущей версии — вкладки и настройки сохранятся.")
            }
    }
}
