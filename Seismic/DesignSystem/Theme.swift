import SwiftUI
import SeismicCore

/// The design language: "Harbour".
///
/// Deep navy like the sea floor along a fault line, cream text like survey
/// paper, and coral as the one warm highlight — the only bright thing on
/// screen. A pale harbour blue carries anything secondary. The chrome is flat —
/// no glass, no glow, no specular rims — separated by hairlines the way a
/// printed survey sheet is, so the data is the only thing with energy in it.
///
/// The one rule that overrides everything: green, amber and red are reserved
/// exclusively for structural verdicts. Nothing else in the app is allowed to be
/// those colours, because a user glancing at their phone in the dark after an
/// earthquake must be able to trust that a red thing means a red building. The
/// verdict red leans raspberry so it is never mistaken for the coral accent,
/// and a verdict is always spelled out in words as well.
///
/// Matched to `web/www/styles/theme.css`, so the phone and the browser are the
/// same instrument.
enum Theme {

    // MARK: Colour

    enum Palette {
        /// Deep navy. Not black: thin instrument strokes shimmer on OLED black.
        static let background = Color(red: 0.039, green: 0.075, blue: 0.141)
        static let backgroundRaised = Color(red: 0.055, green: 0.102, blue: 0.188)
        static let backgroundDeep = Color(red: 0.071, green: 0.125, blue: 0.227)

        /// Washes of cream over navy, for the few places a translucent tint is
        /// still wanted (selection, wells inside a panel).
        static let glass = cream.opacity(0.04)
        static let glassStrong = cream.opacity(0.08)
        static let glassFaint = cream.opacity(0.025)

        static let hairline = cream.opacity(0.08)
        static let hairlineStrong = cream.opacity(0.15)
        /// Kept for callers that draw an edge highlight; now just a firm hairline.
        static let highlight = cream.opacity(0.22)

        /// Cream. Text is four alpha tiers of it rather than four greys, so the
        /// tiers recede consistently over any surface.
        static let cream = Color(red: 0.957, green: 0.925, blue: 0.863)
        static let textPrimary = cream
        static let textSecondary = cream.opacity(0.68)
        static let textTertiary = cream.opacity(0.44)
        static let textGhost = cream.opacity(0.24)

        /// Coral — the single accent. Harbour blue — everything secondary.
        static let accent = Color(red: 1.0, green: 0.435, blue: 0.380)
        static let accentSecondary = Color(red: 0.620, green: 0.765, blue: 0.902)
        static let accentDim = Color(red: 1.0, green: 0.435, blue: 0.380).opacity(0.14)
        /// Text set on a coral fill: navy, which is better than 6:1 on it.
        static let onAccent = Color(red: 0.039, green: 0.075, blue: 0.141)

        /// Still a gradient type so every existing caller compiles, but flat:
        /// one hue, no ramp, no sheen.
        static let accentGradient = LinearGradient(
            colors: [accent, accent],
            startPoint: .topLeading, endPoint: .bottomTrailing)

        /// The edge of a panel. Uniform, because the light in this interface
        /// does not come from anywhere — it is printed, not lit.
        static let rim = LinearGradient(
            colors: [hairlineStrong, hairlineStrong],
            startPoint: .topLeading, endPoint: .bottomTrailing)

        // Verdict colours. Used for nothing else, ever. Sea green, sulphur and
        // raspberry — each well clear of the coral accent.
        static let verdictGreen = Color(red: 0.435, green: 0.827, blue: 0.627)
        static let verdictAmber = Color(red: 0.965, green: 0.769, blue: 0.325)
        static let verdictRed = Color(red: 1.0, green: 0.310, blue: 0.545)
        static let verdictUnknown = cream.opacity(0.42)

        /// Trace colours for the three axes: coral, harbour blue and sand, so
        /// the vertical trace is never mistaken for a verdict amber.
        static let axisX = accent
        static let axisY = accentSecondary
        static let axisZ = Color(red: 0.914, green: 0.780, blue: 0.612)

        static let gridLine = cream.opacity(0.05)
        static let gridLineMajor = cream.opacity(0.11)

        /// Light mode: cream paper with navy ink.
        static func background(_ scheme: ColorScheme) -> Color {
            scheme == .dark ? background : cream
        }
        static func surface(_ scheme: ColorScheme) -> Color {
            scheme == .dark ? surface : Color(red: 0.988, green: 0.976, blue: 0.949)
        }
        static func textPrimary(_ scheme: ColorScheme) -> Color {
            scheme == .dark ? textPrimary : background
        }
        static func textSecondary(_ scheme: ColorScheme) -> Color {
            scheme == .dark ? textSecondary : Color(red: 0.25, green: 0.31, blue: 0.42)
        }

        /// Opaque surfaces. Every panel is one of these — solid, never a
        /// translucent wash.
        static let surface = Color(red: 0.067, green: 0.122, blue: 0.220)
        static let surfaceRaised = Color(red: 0.090, green: 0.161, blue: 0.275)
        static let surfaceHighest = Color(red: 0.129, green: 0.212, blue: 0.349)
    }

    // MARK: Typography

    /// Three faces, each with one job (see `SeismicFonts`). Every style scales
    /// with Dynamic Type through `relativeTo:`.
    enum Typography {
        /// The headline number: a countdown, a period change, a drift figure.
        /// Monospaced so a live counter does not jump as its digits change.
        static func display(_ size: CGFloat = 64) -> Font {
            .custom(SeismicFonts.mono, size: size, relativeTo: .largeTitle)
        }

        /// Titles are set in the serif. At this size it is the one flourish in
        /// an otherwise strictly technical interface.
        static let titleLarge = Font.custom(SeismicFonts.serif, size: 40, relativeTo: .largeTitle)
        static let title = Font.custom(SeismicFonts.serif, size: 29, relativeTo: .title2)
        static let headline = Font.custom(SeismicFonts.sansSemibold, size: 17, relativeTo: .headline)
        static let body = Font.custom(SeismicFonts.sansRegular, size: 17, relativeTo: .body)
        static let callout = Font.custom(SeismicFonts.sansRegular, size: 16, relativeTo: .callout)
        static let caption = Font.custom(SeismicFonts.sansRegular, size: 12, relativeTo: .caption)

        /// Any figure that updates.
        static let numeric = Font.custom(SeismicFonts.mono, size: 17, relativeTo: .body)
        static let numericSmall = Font.custom(SeismicFonts.mono, size: 12, relativeTo: .caption)
        static let numericLarge = Font.custom(SeismicFonts.monoMedium, size: 28, relativeTo: .title)

        /// Small, wide-tracked labels, as stamped on an instrument panel.
        static let label = Font.custom(SeismicFonts.mono, size: 11, relativeTo: .caption2)
    }

    // MARK: Layout

    enum Metrics {
        /// Tight radii. Soft enough not to read as a dialog box, sharp enough
        /// to look machined rather than inflated.
        static let cornerRadius: CGFloat = 12
        static let cornerRadiusLarge: CGFloat = 16
        static let cornerRadiusSmall: CGFloat = 8
        static let cornerRadiusPill: CGFloat = 999
        static let hairline: CGFloat = 1 / 3

        /// A named scale rather than hand-picked numbers. Every gap in the app
        /// is one of these, which is most of why it looks deliberate.
        static let s1: CGFloat = 4
        static let s2: CGFloat = 8
        static let s3: CGFloat = 12
        static let s4: CGFloat = 16
        static let s5: CGFloat = 22
        static let s6: CGFloat = 28
        static let s7: CGFloat = 36
        static let s8: CGFloat = 48

        static let spacingTight = s2
        static let spacing = s3
        static let spacingLoose = s5
        static let spacingSection = s6

        /// 22pt inside every card and 20 down the side of every screen. The
        /// single biggest difference between an interface that looks finished
        /// and one that does not is whether the padding is the same everywhere.
        static let cardPadding: CGFloat = 22
        static let screenPadding: CGFloat = 20

        /// The content column. Capped so the app does not sprawl on an iPad or
        /// a Max-sized phone, where full-width text is unreadably long.
        static let contentWidth: CGFloat = 680

        /// Minimum tap target. Non-negotiable during an emergency, when hands
        /// shake and the phone is being held badly.
        static let minimumTapTarget: CGFloat = 48
    }

    // MARK: Motion

    enum Motion {
        static let quick = Animation.easeOut(duration: 0.16)
        /// The house curve: settles fast, overshoots barely, never wobbles.
        static let standard = Animation.spring(response: 0.35, dampingFraction: 0.82)
        static let gentle = Animation.spring(response: 0.55, dampingFraction: 0.9)
        /// For a control being pressed. Anything slower feels disconnected from
        /// the finger.
        static let press = Animation.spring(response: 0.22, dampingFraction: 0.7)
        /// For values that stream in continuously; anything springy here looks
        /// like the instrument is lagging.
        static let dataUpdate = Animation.linear(duration: 0.12)

        /// Respects Reduce Motion by collapsing to a cross-fade.
        static func adaptive(_ animation: Animation, reduceMotion: Bool) -> Animation {
            reduceMotion ? .easeInOut(duration: 0.15) : animation
        }
    }
}

// MARK: - Verdict presentation

extension SafetyVerdict {
    var color: Color {
        switch self {
        case .green: Theme.Palette.verdictGreen
        case .amber: Theme.Palette.verdictAmber
        case .red: Theme.Palette.verdictRed
        case .needsInspection: Theme.Palette.verdictUnknown
        }
    }

    /// Colour is never the only signal — see `systemImage` on the model, plus
    /// the distinct border weight and pattern used on placards.
    var borderWidth: CGFloat {
        switch self {
        case .red: 3
        case .amber: 2
        default: 1
        }
    }
}

extension DamageStateColors {
    /// Damage states use a graduated scale rather than the verdict colours, so a
    /// storey shaded orange in the simulator is never confused with a building
    /// tagged amber on the map.
    /// Dimmed roughly a fifth from the original ramp.
    ///
    /// These are painted across large solid faces of a 3D model on a near-black
    /// background, which is a very different thing from a few coloured pixels in
    /// a chart: at the old values a damaged tower filled the screen with
    /// saturated orange and was unpleasant to look at for any length of time.
    /// The ordering and the hue steps are unchanged, so the ramp still reads
    /// left to right as increasing damage, and each step still clears the
    /// contrast needed against the background.
    static func color(for state: Int) -> Color {
        switch state {
        case 0: Color(red: 0.29, green: 0.44, blue: 0.60)
        case 1: Color(red: 0.36, green: 0.58, blue: 0.63)
        case 2: Color(red: 0.74, green: 0.63, blue: 0.35)
        case 3: Color(red: 0.75, green: 0.44, blue: 0.28)
        default: Color(red: 0.68, green: 0.25, blue: 0.27)
        }
    }
}

enum DamageStateColors {}

extension ConnectionState {
    var color: Color {
        switch self {
        case .connected: Theme.Palette.accent
        case .simulated: Theme.Palette.accentSecondary
        case .weakSignal: Color(red: 0.80, green: 0.62, blue: 0.42)
        case .reconnecting, .connecting, .scanning: Theme.Palette.textSecondary
        case .disconnected: Theme.Palette.textTertiary
        }
    }

    var systemImage: String {
        switch self {
        case .connected: "antenna.radiowaves.left.and.right"
        case .simulated: "cpu"
        case .weakSignal: "antenna.radiowaves.left.and.right.slash"
        case .connecting, .scanning: "dot.radiowaves.left.and.right"
        case .reconnecting: "arrow.clockwise"
        case .disconnected: "antenna.radiowaves.left.and.right.slash"
        }
    }
}

// MARK: - Shared modifiers

/// The standard panel: a slab of stone with a hairline edge.
///
/// Deliberately flat — no material, no wash, no rim light, no shadow. Depth
/// comes from one step of tone against the navy and a single hairline, the
/// way a printed instrument sheet separates its boxes. It is also the cheapest
/// possible panel to draw, which a scrolling list of ten of them appreciates.
struct InstrumentPanel: ViewModifier {
    var padding: CGFloat = Theme.Metrics.cardPadding
    var cornerRadius: CGFloat = Theme.Metrics.cornerRadius

    func body(content: Content) -> some View {
        content
            .padding(padding)
            .background(shape.fill(Theme.Palette.surface))
            .overlay(shape.strokeBorder(Theme.Palette.hairline, lineWidth: 1))
    }

    private var shape: RoundedRectangle {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
    }
}

extension View {
    func instrumentPanel(padding: CGFloat = Theme.Metrics.cardPadding,
                         cornerRadius: CGFloat = Theme.Metrics.cornerRadius) -> some View {
        modifier(InstrumentPanel(padding: padding, cornerRadius: cornerRadius))
    }

    /// Applies the app's background, edge to edge.
    func seismicBackground() -> some View {
        background(AmbientBackground().ignoresSafeArea())
    }

    /// Caps the content column and centres it.
    ///
    /// Full-width body text on a Max-sized phone runs to about ninety
    /// characters, which is roughly twice a comfortable measure. On an iPad it
    /// is worse. This is the cheapest single thing that stops a layout looking
    /// like a stretched phone app.
    func contentColumn() -> some View {
        frame(maxWidth: Theme.Metrics.contentWidth)
            .frame(maxWidth: .infinity)
    }
}
