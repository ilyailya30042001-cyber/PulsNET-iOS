import WebKit

/// Блокировка рекламы и трекеров через встроенный в WebKit механизм правил (как блокировщики Safari).
/// Правила (adblock.json) собраны из того же списка доменов, что в Android и ПК-версии.
/// В первый раз iOS компилирует их несколько секунд, потом берёт готовые из кэша.
@MainActor
final class AdBlock {
    static let shared = AdBlock()

    private(set) var list: WKContentRuleList?
    private(set) var enabled = true
    private let controllers = NSHashTable<WKUserContentController>.weakObjects()
    /// меняйте при обновлении adblock.json, иначе останется старая скомпилированная версия
    private let identifier = "pulsnet-ads-1"

    func attach(_ controller: WKUserContentController) {
        controllers.add(controller)
        if enabled, let l = list { controller.add(l) }
    }

    func setEnabled(_ on: Bool) {
        enabled = on
        refreshControllers()
    }

    func load() async {
        if list != nil { return }
        let store: WKContentRuleListStore = WKContentRuleListStore.default()
        if let cached = await lookUp(store) {
            list = cached
            refreshControllers()
            return
        }
        guard let url = Bundle.main.url(forResource: "adblock", withExtension: "json"),
              let json = try? String(contentsOf: url, encoding: .utf8) else { return }
        do {
            if let compiled = try await store.compileContentRuleList(forIdentifier: identifier, encodedContentRuleList: json) as WKContentRuleList? {
                list = compiled
                refreshControllers()
            }
        } catch {
            print("PulsNET: правила блокировки не скомпилированы: \(error)")
        }
    }

    /// готовые (уже скомпилированные) правила из кэша WebKit
    private func lookUp(_ store: WKContentRuleListStore) async -> WKContentRuleList? {
        let id = identifier
        return await withCheckedContinuation { (cont: CheckedContinuation<WKContentRuleList?, Never>) in
            store.lookUpContentRuleList(forIdentifier: id) { list, _ in
                cont.resume(returning: list)
            }
        }
    }

    private func refreshControllers() {
        for c in controllers.allObjects {
            c.removeAllContentRuleLists()
            if enabled, let l = list { c.add(l) }
        }
    }
}
