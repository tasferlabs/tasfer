import SwiftUI
import UIKit

/// The app's own colours, so a widget reads as a piece of the app: the card
/// surface, the muted text and the brand green of `apps/web`'s theme.
enum Palette {
    static let surface = dynamic(light: 0xFFFFFF, dark: 0x18181B)
    static let ink = dynamic(light: 0x09090B, dark: 0xFAFAFA)
    static let dim = dynamic(light: 0x71717A, dark: 0xA1A1AA)
    /// The brand green, darkened on white so small text stays readable.
    static let tint = dynamic(light: 0x327335, dark: 0x66BB6A)
    /// A row with no colour of its own.
    static let plain = dynamic(light: 0xA1A1AA, dark: 0x71717A)
    static let fill = Color(
        uiColor: UIColor { traits in
            (traits.userInterfaceStyle == .dark ? UIColor.white : UIColor.black)
                .withAlphaComponent(0.07)
        })

    private static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(
            uiColor: UIColor { traits in
                rgb(traits.userInterfaceStyle == .dark ? dark : light)
            })
    }

    private static func rgb(_ hex: UInt32) -> UIColor {
        UIColor(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1)
    }

    /// A page colour as saved by the app (`#RRGGBB`), or the plain grey.
    static func page(_ hex: String?) -> Color {
        guard let hex, let value = parse(hex) else { return plain }
        return Color(uiColor: rgb(value))
    }

    /// The countdown's colour: the page colour pulled halfway to the text
    /// colour, as the agenda does, so it reads on the surface in both themes.
    static func countdown(_ hex: String?) -> Color {
        guard let hex, let value = parse(hex) else { return tint }
        return Color(
            uiColor: UIColor { traits in
                let dark = traits.userInterfaceStyle == .dark
                return mix(rgb(value), with: rgb(dark ? 0xFAFAFA : 0x09090B), by: 0.5)
            })
    }

    private static func parse(_ hex: String) -> UInt32? {
        var text = hex.trimmingCharacters(in: .whitespaces)
        if text.hasPrefix("#") { text.removeFirst() }
        guard text.count == 6 else { return nil }
        return UInt32(text, radix: 16)
    }

    private static func mix(_ a: UIColor, with b: UIColor, by t: CGFloat) -> UIColor {
        var ar: CGFloat = 0, ag: CGFloat = 0, ab: CGFloat = 0, aa: CGFloat = 0
        var br: CGFloat = 0, bg: CGFloat = 0, bb: CGFloat = 0, ba: CGFloat = 0
        a.getRed(&ar, green: &ag, blue: &ab, alpha: &aa)
        b.getRed(&br, green: &bg, blue: &bb, alpha: &ba)
        return UIColor(
            red: ar + (br - ar) * t, green: ag + (bg - ag) * t, blue: ab + (bb - ab) * t,
            alpha: 1)
    }
}
