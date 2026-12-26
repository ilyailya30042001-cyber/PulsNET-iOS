import SwiftUI

/// Зимняя пасхалка: снег оседает на поисковой строке и смахивается пальцем.
/// Сугроб хранится столбиками по ширине строки (в долях), поэтому переживает поворот экрана.
/// Снег падает, только когда включён снегопад; лежит, пока его не смахнут.
final class SnowDrift: ObservableObject {
    static let shared = SnowDrift()
    static let n = 44
    static let maxDepth: CGFloat = 10

    struct Puff { var x, y, vx, vy, s: CGFloat; var life: CGFloat = 0 }

    /// Высота снега в каждом столбике, pt.
    var depth = [CGFloat](repeating: 0, count: SnowDrift.n)
    var puffs: [Puff] = []
    /// Строка на экране (глобальные координаты) и начало слоя снегопада.
    var frame: CGRect = .zero
    var attached = false
    var layerOrigin: CGPoint = .zero
    @Published var animating = false
    private var lastStep: Date?

    var hasSnow: Bool { depth.contains { $0 > 0.3 } }

    /// Верх капсулы над точкой x (локально): на скруглениях ниже.
    func base(_ x: CGFloat) -> CGFloat {
        let w = frame.width, r = frame.height / 2
        let d = x < r ? r - x : (x > w - r ? x - (w - r) : 0)
        return d <= 0 ? 0 : r - sqrt(max(0, r * r - d * d))
    }

    private func cap(_ x: CGFloat) -> CGFloat {
        let r = frame.height / 2
        return Self.maxDepth * min(1, max(0, 1 - base(x) / (r * 0.45)))
    }
    private func colX(_ i: Int) -> CGFloat { (CGFloat(i) + 0.5) / CGFloat(Self.n) * frame.width }
    private func colOf(_ x: CGFloat) -> Int { min(Self.n - 1, max(0, Int(x / frame.width * CGFloat(Self.n)))) }

    /// Снежинка (в координатах слоя снегопада) долетела до строки?
    func catchFlake(_ lx: CGFloat, _ ly: CGFloat) -> Bool {
        guard attached, frame.width > 0 else { return false }
        let x = lx + layerOrigin.x - frame.minX
        guard x >= 0, x <= frame.width else { return false }
        return ly + layerOrigin.y - frame.minY >= base(x) - depth[colOf(x)]
    }

    /// Над строкой по горизонтали — тогда снежинка летит ниже «земли» котика.
    func overBar(_ lx: CGFloat) -> Bool {
        let x = lx + layerOrigin.x
        return attached && x >= frame.minX && x <= frame.maxX
    }

    func land(_ lx: CGFloat) {
        let c = colOf(lx + layerOrigin.x - frame.minX)
        for j in -2...2 {
            let i = c + j
            guard i >= 0, i < Self.n else { continue }
            let add: CGFloat = [1.5, 0.9, 0.35][abs(j)]
            let lumpy = 0.82 + 0.18 * CGFloat((i * 7919) % 13) / 12
            depth[i] = min(cap(colX(i)) * lumpy, depth[i] + add * CGFloat.random(in: 0.6...1.4))
        }
    }

    /// Палец провёл по строке в точке x (локально) со смещением dx, dy. true — смахнул снег.
    @discardableResult
    func sweep(x: CGFloat, dx: CGFloat, dy: CGFloat) -> Bool {
        guard frame.width > 0 else { return false }
        let reach: CGFloat = 22
        var any = false
        for i in 0..<Self.n {
            let cx = colX(i)
            let dist = abs(cx - x) - abs(dx)
            guard depth[i] > 0.2, dist <= reach * 1.5 else { continue }
            let keep = dist <= reach ? 0 : min(1, max(0, (dist - reach) / (reach * 0.5)))
            let removed = depth[i] * (1 - keep)
            guard removed > 0.2 else { continue }
            for _ in 0..<min(10, max(1, Int(removed * 1.2))) {
                puffs.append(Puff(
                    x: cx + .random(in: 0...frame.width / CGFloat(Self.n)), y: base(cx) - .random(in: 0...removed),
                    vx: dx * .random(in: 6...16) + .random(in: -30...30),
                    vy: min(dy * 8, 0) - .random(in: 60...200),
                    s: .random(in: 1.4...2.8)))
            }
            depth[i] -= removed
            any = true
        }
        if any {
            lastStep = nil
            if !animating { animating = true }
            UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.5)
        }
        return any
    }

    /// Шаг анимации разлетающегося снега; вызывается при отрисовке.
    func step(_ date: Date) {
        let dt = lastStep.map { min(0.05, max(0, CGFloat(date.timeIntervalSince($0)))) } ?? 0.016
        lastStep = date
        for i in puffs.indices {
            puffs[i].life += dt
            puffs[i].vy += 520 * dt
            puffs[i].vx *= 1 - min(1, dt * 2.5)
            puffs[i].x += puffs[i].vx * dt
            puffs[i].y += puffs[i].vy * dt
        }
        puffs.removeAll { $0.life > 0.7 }
        if puffs.isEmpty && animating { DispatchQueue.main.async { self.animating = false } }
    }

    func draw(_ ctx: inout GraphicsContext, width w: CGFloat, top: CGFloat) {
        func h(_ x: CGFloat) -> CGFloat {
            let f = min(CGFloat(Self.n - 1), max(0, x / w * CGFloat(Self.n) - 0.5))
            let i = Int(f), t = f - CGFloat(i)
            let a = depth[i], b = depth[min(Self.n - 1, i + 1)]
            return a + (b - a) * t * t * (3 - 2 * t)
        }
        let steps = 88
        func shape(_ lower: (CGFloat) -> CGFloat) -> Path {
            var p = Path()
            p.move(to: CGPoint(x: 0, y: top + base(0)))
            for k in 0...steps { let x = w * CGFloat(k) / CGFloat(steps); p.addLine(to: CGPoint(x: x, y: top + base(x) - h(x))) }
            for k in stride(from: steps, through: 0, by: -1) { let x = w * CGFloat(k) / CGFloat(steps); p.addLine(to: CGPoint(x: x, y: top + lower(x))) }
            p.closeSubpath()
            return p
        }
        if hasSnow {
            ctx.fill(shape { self.base($0) + min(1.5, h($0)) }, with: .color(Color(red: 0.86, green: 0.91, blue: 0.96)))
            ctx.fill(shape { self.base($0) - h($0) * 0.2 }, with: .color(.white))
        }
        for p in puffs {
            ctx.fill(Path(CGRect(x: p.x, y: top + p.y, width: p.s, height: p.s)), with: .color(.white.opacity(max(0, 1 - p.life / 0.7))))
        }
    }
}

/// Сугроб над поисковой строкой: запоминает её место на экране и рисует снег над верхним краем.
struct SnowDriftOverlay: View {
    @ObservedObject private var drift = SnowDrift.shared
    @ObservedObject private var st = SnowCatState.shared
    private let headroom: CGFloat = 40

    var body: some View {
        GeometryReader { g in
            let live = st.running || drift.animating
            TimelineView(.animation(minimumInterval: 1 / 30, paused: !live)) { tl in
                Canvas { ctx, size in
                    if drift.animating { drift.step(tl.date) }
                    drift.draw(&ctx, width: size.width, top: headroom)
                }
            }
            .frame(width: g.size.width, height: g.size.height + headroom * 2)
            .offset(y: -headroom)
            .onAppear { place(g) }
            .onChange(of: g.frame(in: .global)) { _, _ in place(g) }
            .onDisappear { drift.attached = false }
        }
        .allowsHitTesting(false)
    }

    private func place(_ g: GeometryProxy) {
        drift.frame = g.frame(in: .global)
        drift.attached = g.size.width > 0
    }
}
