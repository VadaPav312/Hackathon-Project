import CoreText
import SwiftUI
import UIKit

/// The three typefaces the app is set in, bundled from `Seismic/Fonts`.
///
/// - Instrument Serif: titles and verdicts. A serif on an instrument is the
///   unexpected choice, and it is what stops a screen reading as a template.
/// - Schibsted Grotesk: everything you read.
/// - DM Mono: every figure that updates, and the small tracked labels.
///
/// Registered at launch rather than listed under `UIAppFonts`, so the list of
/// files lives in one place and a missing file degrades to the system font
/// instead of failing silently in a plist. All three are SIL Open Font
/// Licence, the same files the web build serves from `web/www/fonts`.
enum SeismicFonts {
    static let serif = "InstrumentSerif-Regular"
    static let serifItalic = "InstrumentSerif-Italic"
    static let sansRegular = "SchibstedGrotesk-Regular"
    static let sansMedium = "SchibstedGrotesk-Medium"
    static let sansSemibold = "SchibstedGrotesk-SemiBold"
    static let sansBold = "SchibstedGrotesk-Bold"
    static let mono = "DMMono-Regular"
    static let monoMedium = "DMMono-Medium"

    private static let files = [
        "instrument-serif-400-normal", "instrument-serif-400-italic",
        "schibsted-grotesk-400-normal", "schibsted-grotesk-500-normal",
        "schibsted-grotesk-600-normal", "schibsted-grotesk-700-normal",
        "dm-mono-400-normal", "dm-mono-500-normal",
    ]

    private static var didRegister = false

    static func register() {
        guard !didRegister else { return }
        didRegister = true
        for name in files {
            guard let url = Bundle.main.url(forResource: name, withExtension: "ttf") else {
                continue
            }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
        applyNavigationBarAppearance()
    }

    /// The system navigation bar draws its own titles, outside SwiftUI's font
    /// environment, so the serif has to be handed to it through UIKit.
    private static func applyNavigationBarAppearance() {
        let bone = UIColor(Theme.Palette.textPrimary)
        var large: [NSAttributedString.Key: Any] = [.foregroundColor: bone]
        var inline: [NSAttributedString.Key: Any] = [.foregroundColor: bone]
        if let serifFont = UIFont(name: Self.serif, size: 40) {
            large[.font] = UIFontMetrics(forTextStyle: .largeTitle).scaledFont(for: serifFont)
        }
        if let sansFont = UIFont(name: Self.sansSemibold, size: 17) {
            inline[.font] = UIFontMetrics(forTextStyle: .headline).scaledFont(for: sansFont)
        }
        let appearance = UINavigationBar.appearance()
        appearance.largeTitleTextAttributes = large
        appearance.titleTextAttributes = inline
    }
}

// MARK: - Arrival

/// One orchestrated moment when a section comes on screen: the content lifts
/// ten points and fades in, like a trace being drawn. It plays when the tab
/// becomes the selected one — not when a pushed screen is popped back to it,
/// and not at all under Reduce Motion. The web build does the same.
struct ArrivalReveal: ViewModifier {
    let isActive: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = true

    func body(content: Content) -> some View {
        content
            .opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : 10)
            .onChange(of: isActive) { _, active in
                guard active, !reduceMotion else { return }
                shown = false
                withAnimation(.easeOut(duration: 0.55).delay(0.04)) { shown = true }
            }
    }
}

extension View {
    func arrivalReveal(isActive: Bool) -> some View {
        modifier(ArrivalReveal(isActive: isActive))
    }
}
