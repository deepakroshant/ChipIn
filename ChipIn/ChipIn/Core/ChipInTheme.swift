import SwiftUI
import UIKit

/// Central palette — Spotify Dark / "Liquid Dark" redesign.
enum ChipInTheme {
    /// User-chosen accent from Profile (`accentColor` in UserDefaults). Defaults to electric green.
    private static var accentHex: String {
        UserDefaults.standard.string(forKey: "accentColor") ?? "#1ED760"
    }

    static let background = Color(hex: "#0C0C0C")
    static let surfaceHeader = Color(hex: "#141414")
    static let card = Color(hex: "#1C1C1C")
    static let elevated = Color(hex: "#272727")
    static let pressed = Color(hex: "#313131")
    static let surfaceContainerHighest = Color(hex: "#353437")
    static let surfaceTabBar = Color(hex: "#0A0A0A")
    static var accent: Color { Color(hex: accentHex) }
    static let tertiary = Color(hex: "#FBBF24")
    /// Electric green — positive balances & "you're owed"
    static let success = Color(hex: "#1ED760")
    static let danger = Color(hex: "#FF453A")
    /// On-primary for text on accent CTAs
    static let onPrimary = Color(hex: "#000000")
    static let onSurfaceVariant = Color(hex: "#B3B3B3")
    /// Primary text
    static let label = Color(hex: "#FFFFFF")
    static let secondaryLabel = Color(hex: "#B3B3B3")
    static let tertiaryLabel = Color(hex: "#535353")

    // Gradients (follow user accent)
    static var accentGradient: LinearGradient {
        let a = accent
        return LinearGradient(
            colors: [a, a.opacity(0.72)],
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
    }
    static var ctaGradient: LinearGradient {
        let a = accent
        return LinearGradient(
            colors: [a, a.opacity(0.82)],
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
    }
    static let heroGradient = LinearGradient(
        colors: [Color(hex: "#1A1A1A"), Color(hex: "#0C0C0C")],
        startPoint: .top, endPoint: .bottom
    )

    // Spacing / layout (squircle ≈ 32pt in mocks)
    static let padding: CGFloat = 16
    static let cardPadding: CGFloat = 20
    static let cornerRadius: CGFloat = 14
    static let cardCornerRadius: CGFloat = 24
    static let squircleRadius: CGFloat = 28

    // Animations
    static let spring: Animation = .spring(response: 0.35, dampingFraction: 0.72)
    static let easeDefault: Animation = .easeInOut(duration: 0.2)

    // Avatar colors (deterministic by index) — matches design palette
    static let avatarColors: [Color] = [
        Color(hex: "#1ED760"), Color(hex: "#A855F7"), Color(hex: "#F472B6"),
        Color(hex: "#22D3EE"), Color(hex: "#FBBF24"), Color(hex: "#FF5F1F")
    ]
    static func avatarColor(for name: String) -> Color {
        let index = abs(name.unicodeScalars.reduce(0) { $0 + Int($1.value) }) % avatarColors.count
        return avatarColors[index]
    }
}

extension View {
    func chipInCard() -> some View {
        self
            .background(ChipInTheme.card)
            .clipShape(RoundedRectangle(cornerRadius: ChipInTheme.cardCornerRadius, style: .continuous))
    }

    func chipInSection() -> some View {
        self.padding(ChipInTheme.padding)
    }
}

enum ChipInNavigationAppearance {
    static func apply() {
        let header = UIColor(red: 20 / 255, green: 20 / 255, blue: 20 / 255, alpha: 1)
        let tabBg = UIColor(red: 10 / 255, green: 10 / 255, blue: 10 / 255, alpha: 0.96)
        let muted = UIColor(red: 0.33, green: 0.33, blue: 0.33, alpha: 1)
        let hex = UserDefaults.standard.string(forKey: "accentColor") ?? "#1ED760"
        let accent = UIColor(chipInHex: hex) ?? UIColor(red: 30 / 255, green: 215 / 255, blue: 96 / 255, alpha: 1)

        let nav = UINavigationBarAppearance()
        nav.configureWithOpaqueBackground()
        nav.backgroundColor = header
        nav.largeTitleTextAttributes = [.foregroundColor: UIColor.white]
        nav.titleTextAttributes = [.foregroundColor: UIColor.white]
        nav.shadowColor = .clear
        UINavigationBar.appearance().standardAppearance = nav
        UINavigationBar.appearance().scrollEdgeAppearance = nav
        UINavigationBar.appearance().compactAppearance = nav
        UINavigationBar.appearance().tintColor = .white

        let tab = UITabBarAppearance()
        tab.configureWithOpaqueBackground()
        tab.backgroundColor = tabBg
        tab.shadowColor = .clear
        tab.stackedLayoutAppearance.normal.iconColor = muted
        tab.stackedLayoutAppearance.normal.titleTextAttributes = [.foregroundColor: muted]
        tab.stackedLayoutAppearance.selected.iconColor = accent
        tab.stackedLayoutAppearance.selected.titleTextAttributes = [.foregroundColor: accent]
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab
        UITabBar.appearance().unselectedItemTintColor = muted
        UITabBar.appearance().tintColor = accent
    }
}

private extension UIColor {
    /// Parses `#RRGGBB` from Profile accent.
    convenience init?(chipInHex: String) {
        let hex = chipInHex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var int: UInt64 = 0
        guard Scanner(string: hex).scanHexInt64(&int), hex.count == 6 else { return nil }
        let r = CGFloat((int >> 16) & 0xFF) / 255
        let g = CGFloat((int >> 8) & 0xFF) / 255
        let b = CGFloat(int & 0xFF) / 255
        self.init(red: r, green: g, blue: b, alpha: 1)
    }
}
