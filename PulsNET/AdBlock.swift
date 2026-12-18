import WebKit
import CryptoKit

/// Блокировка рекламы и трекеров через встроенный в WebKit механизм правил (как блокировщики Safari).
/// Правила (adblock.json) собраны из того же списка доменов, что в Android и ПК-версии.
/// В первый раз iOS компилирует их несколько секунд, потом берёт готовые из кэша.
/// Сайты-исключения добавляются в конец списка правилом ignore-previous-rules, поэтому
/// при их изменении правила компилируются заново (пара секунд).
@MainActor
final class AdBlock {
    static let shared = AdBlock()

    private(set) var list: WKContentRuleList?
    private(set) var enabled = true
    private(set) var allowlist: [String] = []
    private let controllers = NSHashTable<WKUserContentController>.weakObjects()
    /// меняйте при обновлении adblock.json, иначе останется старая скомпилированная версия
    private let base = "pulsnet-ads-1"
    private var generation = 0

    func attach(_ controller: WKUserContentController) {
        controllers.add(controller)
        if enabled, let l = list { controller.add(l) }
    }

    func setEnabled(_ on: Bool) {
        enabled = on
        refreshControllers()
    }

    /// Задать сайты-исключения и пересобрать правила.
    func setAllowlist(_ hosts: [String]) async {
        let clean = Array(Set(hosts.map { $0.lowercased() }.filter { !$0.isEmpty })).sorted()
        if clean == allowlist && list != nil { return }
        allowlist = clean
        await compile()
    }

    func load() async {
        if list != nil { return }
        await compile()
    }

    private var identifier: String {
        if allowlist.isEmpty { return base }
        let h = SHA256.hash(data: Data(allowlist.joined(separator: ",").utf8)).prefix(6).map { String(format: "%02x", $0) }.joined()
        return "\(base)-allow-\(h)"
    }

    private func compile() async {
        generation += 1
        let gen = generation
        let id = identifier
        let store: WKContentRuleListStore = WKContentRuleListStore.default()
        if let cached = await lookUp(store, id) {
            guard gen == generation else { return }
            list = cached
            refreshControllers()
            await cleanup(store, keep: id)
            return
        }
        guard let url = Bundle.main.url(forResource: "adblock", withExtension: "json"),
              var json = try? String(contentsOf: url, encoding: .utf8) else { return }
        if !allowlist.isEmpty, let end = json.lastIndex(of: "]") {
            let domains = allowlist.map { "\"*\($0)\"" }.joined(separator: ",")
            json.replaceSubrange(end...end, with: ",{\"trigger\":{\"url-filter\":\".*\",\"if-domain\":[\(domains)]},\"action\":{\"type\":\"ignore-previous-rules\"}}]")
        }
        do {
            if let compiled = try await store.compileContentRuleList(forIdentifier: id, encodedContentRuleList: json) as WKContentRuleList? {
                guard gen == generation else { return }
                list = compiled
                refreshControllers()
                await cleanup(store, keep: id)
            }
        } catch {
            print("PulsNET: правила блокировки не скомпилированы: \(error)")
        }
    }

    /// старые варианты правил с другими исключениями больше не нужны
    private func cleanup(_ store: WKContentRuleListStore, keep: String) async {
        let ids: [String] = await withCheckedContinuation { (cont: CheckedContinuation<[String], Never>) in
            store.getAvailableContentRuleListIdentifiers { cont.resume(returning: $0 ?? []) }
        }
        for old in ids where old != keep && old != base && old.hasPrefix(base) {
            store.removeContentRuleList(forIdentifier: old) { _ in }
        }
    }

    /// готовые (уже скомпилированные) правила из кэша WebKit
    private func lookUp(_ store: WKContentRuleListStore, _ id: String) async -> WKContentRuleList? {
        await withCheckedContinuation { (cont: CheckedContinuation<WKContentRuleList?, Never>) in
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

/// Защита от утечки настоящего IP через WebRTC (важно с VPN): сайты не получают RTCPeerConnection.
@MainActor
enum WebRTCShield {
    private static let controllers = NSHashTable<WKUserContentController>.weakObjects()
    private(set) static var enabled = true

    private static let script = WKUserScript(source: """
        (function(){
          var n=['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCSessionDescription','RTCIceCandidate','RTCRtpSender','RTCRtpReceiver'];
          for(var i=0;i<n.length;i++){try{Object.defineProperty(window,n[i],{value:undefined,writable:false,configurable:false});}catch(e){}}
          try{if(navigator.mediaDevices){Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:function(){return Promise.reject(new DOMException('Blocked','NotAllowedError'));}});}}catch(e){}
        })();
        """, injectionTime: .atDocumentStart, forMainFrameOnly: false)

    /// Прокрутка внутри блоков страницы (чаты Telegram, таблицы CRM): сама страница при этом стоит,
    /// и браузер её не видит. Скрипт ловит прокрутку любого блока и сообщает направление.
    private static let scrollScript = WKUserScript(source: """
        (function(){
          var acc=0,dir=0,last=new WeakMap();
          document.addEventListener('scroll',function(e){
            var t=e.target;
            if(!t||t===document||t===document.documentElement||t===document.body||!t.scrollHeight)return;
            if(t.scrollHeight-t.clientHeight<120)return;
            var y=t.scrollTop,p=last.has(t)?last.get(t):y;last.set(t,y);
            var dy=y-p;if(!dy)return;
            var d=dy>0?1:-1;if(d!==dir){dir=d;acc=0;}
            acc+=dy;
            try{
              if(y<=0){window.webkit.messageHandlers.pulsScroll.postMessage('top');acc=0;}
              else if(acc>30){window.webkit.messageHandlers.pulsScroll.postMessage('down');acc=0;}
              else if(acc<-30){window.webkit.messageHandlers.pulsScroll.postMessage('up');acc=0;}
            }catch(_){}
          },true);
        })();
        """, injectionTime: .atDocumentStart, forMainFrameOnly: true)

    static func attach(_ c: WKUserContentController) {
        controllers.add(c)
        install(c)
    }

    static func setEnabled(_ on: Bool) {
        guard on != enabled else { return }
        enabled = on
        for c in controllers.allObjects { install(c) }
    }

    private static func install(_ c: WKUserContentController) {
        c.removeAllUserScripts()
        c.addUserScript(scrollScript)
        if enabled { c.addUserScript(script) }
    }
}
