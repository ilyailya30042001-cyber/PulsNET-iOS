import SwiftUI

/// Размеры нижней панели и скрипт поиска «дока» сайта.
enum Chrome {
    /// высота развёрнутой панели над нижним краем безопасной зоны
    static let barHeight: CGFloat = 60
    /// высота свёрнутой капсулы
    static let collapsedHeight: CGFloat = 34

    /// Тот же поиск, что в Android-версии: прикреплённый (fixed/sticky) элемент у нижнего края,
    /// шириной от половины экрана. Возвращает "1|цвет" или "0".
    static func dockJS(zone: Int, known: Bool) -> String {
        """
        (function(zone,known){
          var h=innerHeight,w=innerWidth,dock=null,de=document.documentElement;
          function bg(e){
            for(var x=e;x&&x!==de;x=x.parentElement){
              var c=getComputedStyle(x).backgroundColor;
              if(c&&c!=='transparent'&&!/rgba\\([^)]*,\\s*0\\)$/.test(c))return c;
            }
            return getComputedStyle(document.body||de).backgroundColor||'';
          }
          if(document.elementsFromPoint){
            var z=Math.min(zone,h/4),ys=[h-3,h-z/2,h-z+4],xs=[.15,.5,.85];
            search: for(var i=0;i<ys.length;i++)for(var j=0;j<xs.length;j++){
              var st=document.elementsFromPoint(w*xs[j],ys[i]);
              for(var k=0;k<st.length&&k<6;k++)for(var e=st[k];e&&e!==document.body&&e!==de;e=e.parentElement){
                var cs=getComputedStyle(e);
                if(cs.position!=='fixed'&&cs.position!=='sticky')continue;
                var r=e.getBoundingClientRect();
                if(r.bottom>=h-zone&&r.top>h*.45&&r.width>=w*.5&&cs.visibility!=='hidden'&&+cs.opacity>.05){dock=e;break search;}
              }
            }
          }
          if(dock)return '1|'+bg(dock);
          return known?'1|':'0';
        })(\(zone),\(known))
        """
    }

    /// "rgb(1, 2, 3)" / "rgba(1, 2, 3, 0.5)" → Color
    static func parseCSSColor(_ s: String) -> Color? {
        guard let open = s.firstIndex(of: "("), let close = s.lastIndex(of: ")") else { return nil }
        let nums = s[s.index(after: open)..<close]
            .split(whereSeparator: { $0 == "," || $0 == " " || $0 == "/" })
            .compactMap { Double($0) }
        guard nums.count >= 3 else { return nil }
        let a = nums.count >= 4 ? nums[3] : 1
        guard a > 0.05 else { return nil }
        return Color(.sRGB, red: nums[0] / 255, green: nums[1] / 255, blue: nums[2] / 255, opacity: 1)
    }
}
