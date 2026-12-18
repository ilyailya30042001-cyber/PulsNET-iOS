import SwiftUI

/// Значки приложения, как в Android-версии. Меняются системой через альтернативные иконки iOS.
enum AppIconChoice: String, CaseIterable, Identifiable {
    case blue, nothing, nothingLight, midnight, sunset

    var id: String { rawValue }

    var title: String {
        switch self {
        case .blue: return "Синий"
        case .nothing: return "Nothing"
        case .nothingLight: return "Nothing светлый"
        case .midnight: return "Полночь"
        case .sunset: return "Закат"
        }
    }

    /// имя набора в Assets.xcassets; nil — основной значок
    var iconName: String? {
        switch self {
        case .blue: return nil
        case .nothing: return "AppIcon-Nothing"
        case .nothingLight: return "AppIcon-NothingLight"
        case .midnight: return "AppIcon-Midnight"
        case .sunset: return "AppIcon-Sunset"
        }
    }

    var preview: String {
        switch self {
        case .blue: return "IconPreview-Default"
        case .nothing: return "IconPreview-Nothing"
        case .nothingLight: return "IconPreview-NothingLight"
        case .midnight: return "IconPreview-Midnight"
        case .sunset: return "IconPreview-Sunset"
        }
    }

    static var current: AppIconChoice {
        let name = UIApplication.shared.alternateIconName
        return allCases.first { $0.iconName == name } ?? .blue
    }
}

/// Ряд значков для выбора в настройках.
struct AppIconPicker: View {
    @State private var selected = AppIconChoice.current
    @State private var error = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 14) {
                    ForEach(AppIconChoice.allCases) { icon in
                        Button {
                            choose(icon)
                        } label: {
                            VStack(spacing: 6) {
                                Image(icon.preview)
                                    .resizable()
                                    .frame(width: 60, height: 60)
                                    .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                                            .stroke(icon == selected ? Color.accentColor : Color.gray.opacity(0.3),
                                                    lineWidth: icon == selected ? 3 : 0.5)
                                    )
                                Text(icon.title)
                                    .font(.caption2)
                                    .lineLimit(1)
                                    .foregroundStyle(icon == selected ? Color.accentColor : .primary)
                            }
                            .frame(width: 76)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, 6)
            }
            if !error.isEmpty {
                Text(error).font(.footnote).foregroundStyle(.red)
            }
        }
    }

    private func choose(_ icon: AppIconChoice) {
        guard icon != selected, UIApplication.shared.supportsAlternateIcons else { return }
        let previous = selected
        selected = icon
        UIApplication.shared.setAlternateIconName(icon.iconName) { err in
            if let err {
                DispatchQueue.main.async {
                    selected = previous
                    error = "Не удалось сменить значок: \(err.localizedDescription)"
                }
            }
        }
    }
}
