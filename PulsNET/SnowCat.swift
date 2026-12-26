import SwiftUI
import UIKit

/*
 Зимняя пасхалка: с 1 декабря до 1 марта в углу стартовой страницы
 появляется кнопка-снежинка. По нажатию идёт снег, а котик бегает по низу
 экрана и в прыжке ловит снежинки. Долгое нажатие на кнопку меняет окрас.
 Настроек нет — это секрет.
 */

enum CatSheet {
    // snowcat.png: 16 кадров по 179×200, котик смотрит вправо.
    // 0–7 — прыжок (присел, толчок, полёт, приземление, встал), 8–15 — бег.
    static let cw = 179, ch = 200
    static let ground: CGFloat = 0.972
    static let idle = 7
    static let headMid: CGFloat = 0.73
    static let head: [[CGFloat]] = [
        [0.542, 0.535, 0.877, 0.835], [0.536, 0.235, 0.883, 0.535], [0.564, 0.075, 0.927, 0.375], [0.531, 0, 0.888, 0.3],
        [0.587, 0.28, 0.95, 0.58], [0.581, 0.485, 0.916, 0.785], [0.564, 0.575, 0.883, 0.875], [0.553, 0.395, 0.883, 0.695],
        [0.57, 0.49, 0.916, 0.79], [0.559, 0.485, 0.894, 0.785], [0.559, 0.47, 0.916, 0.77], [0.531, 0.445, 0.899, 0.745],
        [0.542, 0.445, 0.911, 0.745], [0.581, 0.425, 0.966, 0.725], [0.592, 0.53, 0.983, 0.83], [0.564, 0.47, 0.916, 0.77],
    ]
    /// окрасы: серую шерсть перекрашиваем по яркости (тёмный, средний, светлый);
    /// цветное — зелёные глаза, розовый нос и уши — не трогаем
    static let coats: [[Double]?] = [
        nil,
        [84, 40, 14, 226, 136, 58, 255, 244, 228],
        [12, 12, 16, 58, 58, 68, 176, 176, 190],
        [92, 96, 110, 232, 234, 240, 255, 255, 255],
        [104, 40, 62, 240, 160, 188, 255, 240, 246],
    ]

    /// Кадры для окраса: 16 картинок.
    static func frames(coat: Int) -> [CGImage] {
        guard let src = UIImage(named: "snowcat")?.cgImage else { return [] }
        let w = src.width, h = src.height
        var px = [UInt8](repeating: 0, count: w * h * 4)
        let space = CGColorSpaceCreateDeviceRGB()
        let made: CGImage? = px.withUnsafeMutableBytes { buf -> CGImage? in
            guard let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                      space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            ctx.draw(src, in: CGRect(x: 0, y: 0, width: w, height: h))
            if coat > 0, coat < coats.count, let c = coats[coat] {
                let p = buf.bindMemory(to: UInt8.self)
                recolor(p, count: w * h, c: c)
            }
            return ctx.makeImage()
        }
        guard let img = made else { return [] }
        let fw = w / 16
        return (0..<16).compactMap { img.cropping(to: CGRect(x: $0 * fw, y: 0, width: fw, height: h)) }
    }

    private static func recolor(_ p: UnsafeMutableBufferPointer<UInt8>, count: Int, c: [Double]) {
        let t0 = 0.25, t1 = 0.62, t2 = 0.93
        for i in 0..<count {
            let o = i * 4
            let a = Double(p[o + 3])
            if a < 1 { continue }
            // альфа у спрайта 0 или 255, но на всякий случай снимаем premultiply
            let r = Double(p[o]) * 255 / a, g = Double(p[o + 1]) * 255 / a, b = Double(p[o + 2]) * 255 / a
            let mx = max(r, g, b), mn = min(r, g, b)
            if mx > 0, (mx - mn) / mx > 0.22 { continue }
            let l = (0.3 * r + 0.59 * g + 0.11 * b) / 255
            for j in 0..<3 {
                var v: Double
                if l <= t0 { v = c[j] * l / t0 }
                else if l <= t1 { v = c[j] + (c[3 + j] - c[j]) * (l - t0) / (t1 - t0) }
                else if l <= t2 { v = c[3 + j] + (c[6 + j] - c[3 + j]) * (l - t1) / (t2 - t1) }
                else { v = c[6 + j] }
                p[o + j] = UInt8(max(0, min(255, (v * a / 255).rounded())))
            }
        }
    }

    /// Кнопка видна с 1 декабря по последний день февраля.
    static var isWinter: Bool {
        let m = Calendar.current.component(.month, from: Date())
        return m == 12 || m <= 2
    }
}

final class SnowGame {
    struct Flake { var x, y, vy, r, ph, sw: CGFloat; var melt: CGFloat = 0; var dead = false }
    struct Fx { var x, y, vx, vy: CGFloat; var spark: Bool; var life: CGFloat = 0 }

    var w: CGFloat = 0, h: CGFloat = 0
    var dw: CGFloat = 78, dh: CGFloat = 87
    var flakes: [Flake] = []
    var fx: [Fx] = []
    var spawn: CGFloat = 0
    var x: CGFloat = -9999, y: CGFloat = 0, vx: CGFloat = 0, face: CGFloat = 1, anim: CGFloat = 0
    var jumpT: CGFloat = -1, jumpLen: CGFloat = 0.78, jumpH: CGFloat = 0
    var wander: CGFloat = 0, wanderX: CGFloat = 0
    var leaving = false
    var last: Date?
    var caught = UserDefaults.standard.integer(forKey: "pulsnet.catCaught")

    private func rnd(_ a: CGFloat, _ b: CGFloat) -> CGFloat { CGFloat.random(in: a...b) }
    var ground: CGFloat { h - dh * CatSheet.ground }

    var frame: Int {
        if jumpT >= 0 { return min(7, Int(jumpT / jumpLen * 8)) }
        if abs(vx) > 25 { return 8 + Int(anim) % 8 }
        return CatSheet.idle
    }

    var lift: CGFloat {
        guard jumpT >= 0 else { return 0 }
        let u = (jumpT / jumpLen - 0.12) / 0.74
        return u > 0 && u < 1 ? jumpH * 4 * u * (1 - u) : 0
    }

    var head: CGRect {
        let hb = CatSheet.head[frame]
        let x0 = face > 0 ? hb[0] : 1 - hb[2], x1 = face > 0 ? hb[2] : 1 - hb[0]
        let pad: CGFloat = 4, top = y - lift
        return CGRect(x: x + x0 * dw - pad, y: top + hb[1] * dh - pad * 2, width: (x1 - x0) * dw + pad * 2, height: (hb[3] - hb[1]) * dh + pad * 2)
    }

    func enter() {
        leaving = false
        guard w > 0 else { return }
        if x < -dw || x > w {
            face = Bool.random() ? 1 : -1
            x = face > 0 ? -dw : w; vx = 0; jumpT = -1
        }
    }

    var gone: Bool { leaving && (x < -dw * 1.5 || x > w + dw * 0.5) && flakes.isEmpty && fx.isEmpty }

    private func target(_ hx: CGFloat, _ catchY: CGFloat) -> Int? {
        var best: Int?, bestT = CGFloat.greatestFiniteMagnitude
        for (i, f) in flakes.enumerated() where f.melt == 0 {
            let t = (catchY - f.y) / f.vy
            if t < -0.05 { continue }
            if abs(f.x - hx) <= 330 * max(t, 0) + 30, t < bestT { best = i; bestT = t }
        }
        if best == nil {
            for (i, f) in flakes.enumerated() where f.melt == 0 { if best == nil || f.y > flakes[best!].y { best = i } }
        }
        return best
    }

    func step(_ dt: CGFloat, _ t: CGFloat) {
        y = ground
        let hr = head
        let hx = hr.midX, catchY = hr.midY
        let ti = leaving ? nil : target(hx, catchY)
        let tx: CGFloat
        if leaving { tx = x + dw / 2 < w / 2 ? -dw * 3 : w + dw * 3 }
        else if let i = ti { tx = flakes[i].x }
        else {
            wander -= dt
            if wander <= 0 { wanderX = rnd(w * 0.15, w * 0.85); wander = rnd(2, 4) }
            tx = wanderX
        }
        let maxV: CGFloat = leaving ? 380 : ti != nil ? 330 : 120
        let want = max(-maxV, min(maxV, (tx - hx) * 5))
        let jumping = jumpT >= 0
        if !jumping { vx += (want - vx) * min(1, dt * 8) }
        if !jumping && abs(vx) > 15 {
            let f: CGFloat = vx > 0 ? 1 : -1
            if f != face { x += face * (2 * CatSheet.headMid - 1) * dw; face = f }
        }
        x += vx * (jumping && jumpT < jumpLen * 0.12 ? 0.3 : 1) * dt
        if !jumping, let i = ti, abs(flakes[i].x - hx) < 70, CGFloat.random(in: 0...1) < dt * 6 {
            let apex = y + 0.15 * dh + 10
            let fy = flakes[i].y + flakes[i].vy * jumpLen * 0.45
            let need = apex - fy
            if fy < catchY - 30 && need < 190 { jumpT = 0; jumpH = max(0, need) }
        }
        if jumpT >= 0 { jumpT += dt; if jumpT >= jumpLen { jumpT = -1 } }
        anim += dt * abs(vx) / dw * 7

        if !leaving {
            spawn -= dt
            if spawn <= 0 {
                flakes.append(Flake(x: rnd(w * 0.04, w * 0.96), y: -20, vy: rnd(45, 85), r: rnd(1.3, 2.1), ph: rnd(0, 6.28), sw: rnd(10, 26)))
                spawn = rnd(0.25, 0.6)
            }
        }
        let h2 = head
        var got = 0
        for i in flakes.indices {
            if flakes[i].melt > 0 { flakes[i].melt += dt; continue }
            flakes[i].y += flakes[i].vy * dt
            flakes[i].x += sin(t * 1.4 + flakes[i].ph) * flakes[i].sw * dt
            let f = flakes[i]
            if h2.contains(CGPoint(x: f.x, y: f.y)) {
                flakes[i].dead = true; got += 1
                fx.append(Fx(x: f.x, y: h2.minY - 6, vx: 0, vy: 0, spark: false))
                for _ in 0..<6 { fx.append(Fx(x: f.x, y: f.y, vx: rnd(-90, 90), vy: rnd(-160, -40), spark: true)) }
            } else if SnowDrift.shared.catchFlake(f.x, f.y) {
                flakes[i].dead = true; SnowDrift.shared.land(f.x) // легла на поисковую строку
            } else if (f.y >= h + 4 && !SnowDrift.shared.overBar(f.x)) || f.y >= h + 200 { flakes[i].melt = 0.001 }
        }
        flakes.removeAll { $0.dead || $0.melt >= 0.5 }
        for i in fx.indices {
            fx[i].life += dt
            if fx[i].spark { fx[i].vy += 400 * dt; fx[i].x += fx[i].vx * dt; fx[i].y += fx[i].vy * dt } else { fx[i].y -= 40 * dt }
        }
        fx.removeAll { $0.life >= ($0.spark ? 0.5 : 0.9) }
        if got > 0 {
            caught += got
            UserDefaults.standard.set(caught, forKey: "pulsnet.catCaught")
        }
    }
}

private let flakeDots: [(CGFloat, CGFloat)] = [(0, -2), (0, -1), (0, 0), (0, 1), (0, 2), (-2, 0), (-1, 0), (1, 0), (2, 0), (-1, -1), (1, 1), (-1, 1), (1, -1)]

/// Общее состояние: кнопка — вверху стартовой страницы, снег и котик — поверх неё.
final class SnowCatState: ObservableObject {
    static let shared = SnowCatState()
    @Published var on = false
    @Published var running = false
    let game = SnowGame()
}

/// Кнопка-снежинка (с декабря по февраль). Нажатие — снегопад, долгое — другой окрас котика.
struct SnowCatButton: View {
    var dark: Bool
    @ObservedObject private var st = SnowCatState.shared
    @AppStorage("pulsnet.catCoat") private var coat = 0

    var body: some View {
        if CatSheet.isWinter {
            HStack(spacing: 8) {
                Image(systemName: "snowflake")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(st.on || dark ? Color(red: 0.75, green: 0.89, blue: 1) : Color(red: 0.36, green: 0.61, blue: 0.84))
                    .frame(width: 34, height: 34)
                    .background(Circle().fill(st.on ? Color(red: 0.17, green: 0.42, blue: 0.69).opacity(0.85)
                                              : dark ? Color.black.opacity(0.3) : Color.primary.opacity(0.08)))
                    .contentShape(Circle())
                    .onTapGesture {
                        st.on.toggle()
                        if st.on { st.game.enter(); st.running = true } else { st.game.leaving = true }
                    }
                    .onLongPressGesture(minimumDuration: 0.5) {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        coat = (coat + 1) % CatSheet.coats.count
                    }
                    .accessibilityLabel("Снегопад")
                if st.on {
                    // счётчик обновляется вместе с анимацией
                    TimelineView(.periodic(from: .now, by: 0.25)) { _ in
                        Text("❄ \(st.game.caught)")
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(dark ? .white : .secondary)
                    }
                }
            }
        }
    }
}

/// Снег и котик. «Земля» — над нижней панелью (низ безопасной области).
struct SnowCatLayer: View {
    @ObservedObject private var st = SnowCatState.shared
    @AppStorage("pulsnet.catCoat") private var coat = 0
    @State private var frames: [CGImage] = []

    var body: some View {
        if st.running {
            GeometryReader { geo in
                let bottom = geo.safeAreaInsets.bottom
                TimelineView(.animation) { tl in
                    Canvas { ctx, size in
                        draw(&ctx, size: size, bottom: bottom, date: tl.date)
                    }
                }
                .ignoresSafeArea()
                .background(GeometryReader { lg in
                    // начало слоя на экране — чтобы сравнивать снежинки с поисковой строкой
                    Color.clear
                        .onAppear { SnowDrift.shared.layerOrigin = lg.frame(in: .global).origin }
                        .onChange(of: lg.frame(in: .global).origin) { _, o in SnowDrift.shared.layerOrigin = o }
                })
            }
            .allowsHitTesting(false)
            .onAppear { if frames.isEmpty { frames = CatSheet.frames(coat: coat) } }
            .onChange(of: coat) { _, c in frames = CatSheet.frames(coat: c) }
            .onDisappear { st.game.last = nil }
        }
    }

    private func draw(_ ctx: inout GraphicsContext, size: CGSize, bottom: CGFloat, date: Date) {
        let g = st.game
        let first = g.w == 0
        g.w = size.width; g.h = size.height - bottom - 8
        g.dw = 78; g.dh = g.dw * CGFloat(CatSheet.ch) / CGFloat(CatSheet.cw)
        if first { g.enter() }
        let dt = g.last.map { min(0.05, max(0, CGFloat(date.timeIntervalSince($0)))) } ?? 0.016
        g.last = date
        g.step(dt, CGFloat(date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 10000)))
        if g.gone {
            DispatchQueue.main.async { st.running = false; st.game.last = nil }
        }

        for f in g.flakes {
            let a = f.melt > 0 ? max(0, 1 - f.melt * 2) : 1
            var path = Path()
            for (dx, dy) in flakeDots { path.addRect(CGRect(x: (f.x + dx * f.r).rounded(), y: (f.y + dy * f.r).rounded(), width: f.r, height: f.r)) }
            ctx.fill(path, with: .color(.white.opacity(a)))
        }
        let fi = g.frame
        if fi < frames.count {
            let rect = CGRect(x: g.x.rounded(), y: (g.y - g.lift).rounded(), width: g.dw, height: g.dh)
            var c = ctx
            if g.face < 0 {
                c.translateBy(x: rect.midX, y: 0); c.scaleBy(x: -1, y: 1); c.translateBy(x: -rect.midX, y: 0)
            }
            c.draw(Image(decorative: frames[fi], scale: 1), in: rect)
        }
        for p in g.fx {
            if p.spark {
                ctx.fill(Path(CGRect(x: p.x, y: p.y, width: 2, height: 2)), with: .color(.white.opacity(max(0, 1 - p.life * 2))))
            } else {
                let t = Text("+1").font(.system(size: 15, weight: .bold, design: .monospaced)).foregroundColor(.white)
                var c = ctx
                c.opacity = max(0, 1 - p.life / 0.9)
                c.addFilter(.shadow(color: .black.opacity(0.55), radius: 1.5))
                c.draw(t, at: CGPoint(x: p.x, y: p.y))
            }
        }
    }
}
