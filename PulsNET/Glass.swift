import SwiftUI

/// Оформление, как в Android-версии: «Стекло» (iOS), «Точки» (Nothing OS), Material (Android).
enum Design: String, Codable, CaseIterable, Identifiable {
    case glass, dots, material

    var id: String { rawValue }

    var title: String {
        switch self {
        case .glass: return "Синий"
        case .dots: return "Красный"
        case .material: return "Фиолетовый"
        }
    }

    var subtitle: String {
        switch self {
        case .glass: return "в стиле iOS"
        case .dots: return "в стиле Nothing OS"
        case .material: return "в стиле Android"
        }
    }

    func accent(_ scheme: ColorScheme) -> Color {
        switch self {
        case .glass: return Color(red: 0.04, green: 0.52, blue: 1.0)
        case .dots: return Color(red: 0.843, green: 0.098, blue: 0.129)
        case .material:
            return scheme == .dark ? Color(red: 0.816, green: 0.737, blue: 1.0) : Color(red: 0.404, green: 0.314, blue: 0.643)
        }
    }

    /// фон стартовой страницы и экранов без сайта
    func background(_ scheme: ColorScheme) -> Color {
        let dark = scheme == .dark
        switch self {
        case .glass: return Color(.systemGroupedBackground)
        case .dots: return dark ? .black : Color(white: 0.937)
        case .material: return dark ? Color(red: 0.078, green: 0.071, blue: 0.094) : Color(red: 0.953, green: 0.929, blue: 0.969)
        }
    }

    /// шрифт подписей: у «Точек» моноширинный, как в Nothing OS
    var fontDesign: Font.Design {
        switch self {
        case .glass: return .rounded
        case .dots: return .monospaced
        case .material: return .default
        }
    }

    var cardRadius: CGFloat {
        switch self {
        case .glass: return 24
        case .dots: return 22
        case .material: return 28
        }
    }
}

private struct DesignKey: EnvironmentKey {
    static let defaultValue: Design = .glass
}

extension EnvironmentValues {
    var design: Design {
        get { self[DesignKey.self] }
        set { self[DesignKey.self] = newValue }
    }
}

/// Фон панелей и кнопок в выбранном оформлении.
private struct PanelBackground<S: Shape>: ViewModifier {
    let shape: S
    let interactive: Bool
    @Environment(\.design) private var design
    @Environment(\.colorScheme) private var scheme

    @ViewBuilder
    func body(content: Content) -> some View {
        let dark = scheme == .dark
        switch design {
        case .glass:
            liquid(content)
        case .dots:
            // плоская монохромная плашка с тонкой обводкой
            content
                .background(dark ? Color(white: 0.067) : .white, in: shape)
                .overlay(shape.stroke(dark ? Color(white: 0.2) : Color(white: 0.82), lineWidth: 1))
        case .material:
            // матовая тональная плашка, мягкая тень
            content
                .background((dark ? Color(red: 0.169, green: 0.161, blue: 0.188) : Color(red: 0.925, green: 0.902, blue: 0.941)).opacity(0.96), in: shape)
                .shadow(color: .black.opacity(0.14), radius: 6, y: 2)
        }
    }

    @ViewBuilder
    private func liquid(_ content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            if interactive {
                content.glassEffect(.regular.interactive(), in: shape)
            } else {
                content.glassEffect(.regular, in: shape)
            }
        } else {
            content.legacyGlass(shape)
        }
        #else
        content.legacyGlass(shape)
        #endif
    }
}

/// Карточка стартовой страницы (виджеты, CRM).
private struct CardBackground: ViewModifier {
    let dark: Bool
    @Environment(\.design) private var design
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: design.cardRadius, style: .continuous)
        let isDark = dark || scheme == .dark
        content
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shape.fill(fill(isDark)))
            .overlay(shape.stroke(stroke(isDark), lineWidth: design == .dots ? 1 : 0.5))
    }

    private func fill(_ isDark: Bool) -> AnyShapeStyle {
        switch design {
        case .glass:
            return dark ? AnyShapeStyle(Color.black.opacity(0.35)) : AnyShapeStyle(Material.regularMaterial)
        case .dots:
            return AnyShapeStyle(isDark ? Color(white: 0.08).opacity(dark ? 0.8 : 1) : Color.white)
        case .material:
            return AnyShapeStyle(isDark ? Color(red: 0.169, green: 0.161, blue: 0.188).opacity(dark ? 0.85 : 1) : Color.white)
        }
    }

    private func stroke(_ isDark: Bool) -> Color {
        switch design {
        case .glass: return Color.white.opacity(dark ? 0.12 : 0)
        case .dots: return isDark ? Color(white: 0.2) : Color(white: 0.85)
        case .material: return .clear
        }
    }
}

extension View {
    func glass<S: Shape>(_ shape: S, interactive: Bool = true) -> some View {
        modifier(PanelBackground(shape: shape, interactive: interactive))
    }

    func legacyGlass<S: Shape>(_ shape: S) -> some View {
        self
            .background(.ultraThinMaterial, in: shape)
            .overlay(shape.stroke(Color.primary.opacity(0.10), lineWidth: 0.5))
            .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
    }

    func card(dark: Bool) -> some View {
        modifier(CardBackground(dark: dark))
    }
}
