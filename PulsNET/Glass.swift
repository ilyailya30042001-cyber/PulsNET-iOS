import SwiftUI

// «Жидкое стекло»: на iOS 26 — системный эффект, на iOS 17–18 — размытие (материал).
// Системный эффект доступен только при сборке в Xcode 26 и новее, поэтому проверка компилятора.

#if compiler(>=6.2)
extension View {
    @ViewBuilder
    func glass<S: Shape>(_ shape: S, interactive: Bool = true) -> some View {
        if #available(iOS 26.0, *) {
            if interactive {
                self.glassEffect(.regular.interactive(), in: shape)
            } else {
                self.glassEffect(.regular, in: shape)
            }
        } else {
            self.legacyGlass(shape)
        }
    }
}
#else
extension View {
    func glass<S: Shape>(_ shape: S, interactive: Bool = true) -> some View {
        legacyGlass(shape)
    }
}
#endif

extension View {
    func legacyGlass<S: Shape>(_ shape: S) -> some View {
        self
            .background(.ultraThinMaterial, in: shape)
            .overlay(shape.stroke(Color.primary.opacity(0.10), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
    }

    /// Карточка стартовой страницы (виджеты, CRM).
    func card(dark: Bool) -> some View {
        self
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .fill(dark ? AnyShapeStyle(Color.black.opacity(0.35)) : AnyShapeStyle(Material.regularMaterial))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .stroke(Color.white.opacity(dark ? 0.12 : 0), lineWidth: 0.5)
            )
    }
}
