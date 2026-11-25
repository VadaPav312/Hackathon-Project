import SwiftUI
import Combine

/// The guided tour that runs over the real app.
///
/// This is deliberately not more onboarding slides. The introduction explains
/// *why* a building's rhythm changes when it is damaged, which is an idea and
/// belongs on its own screen. This explains *where things are*, which is a
/// place, and the only honest way to show somebody a place is to stand them in
/// it. So the app keeps running underneath: the real tab bar, the real trace,
/// the real building — dimmed, with a hole cut around whatever is being
/// described.
///
/// Every step is skippable and the whole thing is resumable, because a tour
/// interrupted by an actual earthquake must not be the reason somebody cannot
/// find the Assess screen afterwards.
@MainActor
final class TutorialDirector: ObservableObject {

    /// One thing worth pointing at.
    struct Step: Identifiable, Equatable {
        let id: String
        /// Which part of the tour this belongs to, shown above the title.
        let chapter: String
        /// The section to move to before this step is shown.
        let section: AppSection
        let title: String
        let body: String
        /// One thing to do right now. A control somebody has pressed once is a
        /// control they can find again.
        let tryIt: String?
        /// Which highlighted element to cut the spotlight around. Nil puts the
        /// card in the middle with no hole, for steps that describe a screen
        /// rather than a control.
        let anchor: TutorialAnchor?
        /// Where the card sits relative to the hole.
        var prefersCardBelow = true
    }

    @Published private(set) var isRunning = false
    @Published private(set) var index = 0
    /// Frames reported by highlighted views, in global coordinates.
    @Published var anchors: [TutorialAnchor: CGRect] = [:]

    /// Set once the tour has been finished or dismissed, so it never reappears
    /// uninvited. Replayable from Settings.
    @AppStorage("didCompleteTutorial") var didComplete = false

    /// Set when the user asks for the tour again from Settings.
    ///
    /// A separate published flag rather than watching `didComplete`, because
    /// `@AppStorage` inside an observable object does not publish — a Settings
    /// screen that only cleared the stored flag would appear to do nothing
    /// until the next launch.
    @Published var replayRequested = false

    func requestReplay() {
        didComplete = false
        replayRequested = true
    }

    /// Puts the tour back to never-seen, without asking for it to run now.
    ///
    /// Used when a different person signs in on this phone: the introduction
    /// comes first and the tour follows it, so requesting a replay here would
    /// start the tour on top of the introduction.
    func reset() {
        didComplete = false
        replayRequested = false
    }

    private var navigate: ((AppSection) -> Void)?

    let steps: [Step] = [
        // Getting started
        Step(id: "welcome", chapter: "Getting started", section: .home,
             title: "Welcome — here is how Seismic works",
             body: "Seismic watches one building and answers one question after an earthquake: "
                 + "is it safe to be inside? This short tour shows you where everything is. It "
                 + "takes about two minutes, and you can leave at any point with Skip.",
             tryIt: "Tap Next to continue, or Back to go over a step again.",
             anchor: nil),
        // Your building
        Step(id: "home", chapter: "Your building", section: .home,
             title: "Home is your building at a glance",
             body: "Every screen has its name at the top and a line saying what it is for, so "
                 + "you always know where you are. Home shows the building you are watching.",
             tryIt: "Scroll down Home after the tour to see everything on it.",
             anchor: nil),
        Step(id: "verdict", chapter: "Your building", section: .home,
             title: "The answer, in one line",
             body: "After an earthquake this card turns green (safe), amber (use with care) or "
                 + "red (do not enter). Until then it says the building has not been assessed. "
                 + "Colour is never the only signal — the words always say it too.",
             tryIt: "Once there is a verdict, tap this card to see which measurements produced it.",
             anchor: .homeVerdict),
        Step(id: "baseline", chapter: "Your building", section: .home,
             title: "The baseline: your building\u{2019}s heartbeat",
             body: "Every building sways at its own natural rhythm, called its period. Seismic "
                 + "measures it on a quiet day so it has something to compare against. Damage "
                 + "makes a building softer, and a softer building sways more slowly.",
             tryIt: "Look for \u{201C}Measured period\u{201D} on Home — it settles as the sensor listens.",
             anchor: nil),
        Step(id: "sensor", chapter: "Your building", section: .home,
             title: "The sensor watching it",
             body: "A small node bolted to the building feels every movement and reports to this "
                 + "phone. Without hardware, a simulated node stands in and behaves identically, "
                 + "so you can try everything.",
             tryIt: "\u{201C}Armed\u{201D} means it will react to an earthquake on its own.",
             anchor: nil),
        // Watching and testing
        Step(id: "monitor", chapter: "Watching and testing", section: .monitor,
             title: "Monitor: the live trace",
             body: "Three lines of ground motion straight from the sensor — north–south, "
                 + "east–west and vertical. The strip underneath is the trigger ratio: when it "
                 + "crosses the line, Seismic decides an earthquake has started.",
             tryIt: "Gently shake or tap the table near the node and watch the lines jump.",
             anchor: nil),
        Step(id: "freeze", chapter: "Watching and testing", section: .monitor,
             title: "Freeze what just happened",
             body: "The interesting moment is always the one that has just scrolled away. Freeze "
                 + "holds the picture still so you can look properly. The node keeps recording "
                 + "either way.",
             tryIt: "Tap Freeze now — the highlighted area still responds — then tap it again.",
             anchor: .monitorFreeze, prefersCardBelow: true),
        Step(id: "simulator", chapter: "Watching and testing", section: .simulator,
             title: "Simulator: shake your own building",
             body: "Pick a real historic earthquake — El Centro, Northridge, Kobe — and watch what "
                 + "it would do to this exact building in 3D. The sway is exaggerated so you can "
                 + "see it, and the screen tells you by how much.",
             tryIt: "After the tour, press Shake and drag the model to turn it around.",
             anchor: nil),
        // After an earthquake
        Step(id: "map", chapter: "After an earthquake", section: .map,
             title: "Map: what is happening around you",
             body: "Recent earthquakes and, after an event, buildings near you as other people "
                 + "assess them. Your exact position is blurred before anything is shared.",
             tryIt: "Tap any marker to see what it is.",
             anchor: nil),
        Step(id: "assess", chapter: "After an earthquake", section: .home,
             title: "Assess: can I go back in?",
             body: "After an event, Assess explains the verdict in plain language: what changed, "
                 + "by how much, and what to do next. If the evidence is not clear it says so and "
                 + "asks for an inspection rather than guessing.",
             tryIt: "Assess lives on the coral button — you will meet it in a moment.",
             anchor: nil),
        Step(id: "takeover", chapter: "After an earthquake", section: .home,
             title: "When the ground starts shaking",
             body: "If the node detects an earthquake, the whole screen turns into a countdown "
                 + "with one instruction: drop, cover, hold on. It can shut off gas and water and "
                 + "help you call emergency services. You do not need to find anything.",
             tryIt: "Say \u{201C}help\u{201D} to the microphone button to place an emergency call.",
             anchor: nil),
        Step(id: "prepare", chapter: "After an earthquake", section: .home,
             title: "Preparedness: before the next one",
             body: "A short checklist for your household — water, a go-bag, where to shelter, how "
                 + "to turn off the gas. The best time to read it is now, not during the shaking.",
             tryIt: "Open Prepare from the coral button and tick off what you already have.",
             anchor: nil),
        // Finding your way
        Step(id: "dock", chapter: "Finding your way", section: .home,
             title: "The four main screens",
             body: "Home, Monitor, Simulator and Map are always one tap away along the bottom. "
                 + "The coral underline shows which one you are on.",
             tryIt: "Tap any of the four to jump straight there.",
             anchor: .navigationDock, prefersCardBelow: false),
        Step(id: "more", chapter: "Finding your way", section: .home,
             title: "Everything else is in the coral button",
             body: "Press it and the other screens fan out around your thumb — Assess, Analysis, "
                 + "Hardware, Library, Preparedness, Household and the rest. A card at the top "
                 + "tells you what each one is for before you open it.",
             tryIt: "Keep your thumb down and sweep across the sections to read about each.",
             anchor: .navigationDock, prefersCardBelow: false),
        Step(id: "help", chapter: "Finding your way", section: .home,
             title: "Lost? You can always come back here",
             body: "The question-mark menu at the top right starts this tour again from any "
                 + "screen. The microphone listens for voice commands, and the gear opens Settings.",
             tryIt: "That is the tour. Tap Done to start exploring.",
             anchor: nil),
    ]

    var current: Step? { steps.indices.contains(index) ? steps[index] : nil }
    var isLastStep: Bool { index >= steps.count - 1 }
    var progress: Double {
        guard !steps.isEmpty else { return 1 }
        return Double(index + 1) / Double(steps.count)
    }

    func start(navigate: @escaping (AppSection) -> Void) {
        self.navigate = navigate
        index = 0
        isRunning = true
        moveToCurrentSection()
    }

    func advance() {
        guard isRunning else { return }
        if isLastStep {
            finish()
        } else {
            index += 1
            moveToCurrentSection()
        }
    }

    func back() {
        guard isRunning, index > 0 else { return }
        index -= 1
        moveToCurrentSection()
    }

    func finish() {
        isRunning = false
        didComplete = true
        navigate = nil
    }

    private func moveToCurrentSection() {
        guard let step = current else { return }
        navigate?(step.section)
    }

    /// The hole to cut, in global coordinates, or nil for a centred card.
    ///
    /// Returns nil rather than a guess when the anchor has not reported a frame
    /// yet: a spotlight around a rectangle that is not there reads as a bug,
    /// whereas a plain dimmed screen with a card on it reads as intentional.
    func spotlight(for step: Step) -> CGRect? {
        guard let anchor = step.anchor, let frame = anchors[anchor],
              frame.width > 1, frame.height > 1 else { return nil }
        return frame.insetBy(dx: -8, dy: -8)
    }
}

/// The parts of the interface the tour can point at.
///
/// An enum rather than free strings so a renamed step cannot silently point at
/// nothing — the highlight and the step have to agree at compile time.
enum TutorialAnchor: String, Hashable, CaseIterable {
    case homeVerdict
    case monitorFreeze
    case navigationDock
}

// MARK: - Reporting a frame

private struct TutorialAnchorKey: PreferenceKey {
    static var defaultValue: [TutorialAnchor: CGRect] { [:] }
    static func reduce(value: inout [TutorialAnchor: CGRect],
                       nextValue: () -> [TutorialAnchor: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}

extension View {
    /// Marks this view as something the tutorial can point at.
    ///
    /// Uses a preference rather than a binding so a view deep inside a
    /// navigation stack can report upward without knowing the director exists.
    /// `.global` coordinates because the overlay is drawn over everything,
    /// including the tab bar, which shares no coordinate space with the screen
    /// content.
    func tutorialAnchor(_ anchor: TutorialAnchor) -> some View {
        background(
            GeometryReader { proxy in
                Color.clear.preference(key: TutorialAnchorKey.self,
                                       value: [anchor: proxy.frame(in: .global)])
            }
        )
    }

    func collectsTutorialAnchors(into director: TutorialDirector) -> some View {
        onPreferenceChange(TutorialAnchorKey.self) { [weak director] frames in
            Task { @MainActor in
                guard let director else { return }
                for (anchor, frame) in frames { director.anchors[anchor] = frame }
            }
        }
    }
}

// MARK: - The overlay

struct TutorialOverlay: View {
    @ObservedObject var director: TutorialDirector
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { proxy in
            if let step = director.current {
                let hole = director.spotlight(for: step)

                ZStack(alignment: .topLeading) {
                    dimming(hole: hole, in: proxy.size)
                        // The hole is a real hole: taps inside it reach the app
                        // underneath, so somebody can try the control being
                        // described while it is being described.
                        .allowsHitTesting(false)

                    if let hole {
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(Theme.Palette.accent, lineWidth: 2)
                            .frame(width: hole.width, height: hole.height)
                            .position(x: hole.midX, y: hole.midY)
                            .allowsHitTesting(false)
                    }

                    card(step, hole: hole, in: proxy.size)
                }
                .ignoresSafeArea()
                .animation(reduceMotion ? nil : Theme.Motion.standard, value: director.index)
            }
        }
        .transition(.opacity)
    }

    /// A dimmed screen with a rectangle cut out of it.
    private func dimming(hole: CGRect?, in size: CGSize) -> some View {
        Canvas { context, canvasSize in
            context.fill(Path(CGRect(origin: .zero, size: canvasSize)),
                         with: .color(.black.opacity(0.78)))
            guard let hole else { return }
            // `.clear` with the copy blend mode punches through what has already
            // been drawn rather than painting transparent black over it.
            context.blendMode = .copy
            context.fill(Path(roundedRect: hole, cornerRadius: 12), with: .color(.clear))
        }
        .frame(width: size.width, height: size.height)
    }

    private func card(_ step: TutorialDirector.Step, hole: CGRect?, in size: CGSize) -> some View {
        let cardWidth = min(size.width - 32, 400)

        return VStack(alignment: .leading, spacing: Theme.Metrics.spacing) {
            HStack(alignment: .firstTextBaseline) {
                Text(step.chapter.uppercased())
                    .font(Theme.Typography.label)
                    .tracking(1.4)
                    .foregroundStyle(Theme.Palette.accent)
                Spacer()
                Text("\(director.index + 1) / \(director.steps.count)")
                    .font(Theme.Typography.label)
                    .tracking(1)
                    .foregroundStyle(Theme.Palette.textTertiary)
            }

            HStack(spacing: 4) {
                ForEach(director.steps.indices, id: \.self) { index in
                    Capsule()
                        .fill(index <= director.index
                              ? Theme.Palette.accent : Theme.Palette.surfaceHighest)
                        .frame(height: 3)
                }
            }
            .accessibilityHidden(true)

            Text(step.title)
                .font(Theme.Typography.title)
                .foregroundStyle(Theme.Palette.textPrimary)
                .fixedSize(horizontal: false, vertical: true)

            Text(step.body)
                .font(Theme.Typography.callout)
                .foregroundStyle(Theme.Palette.textSecondary)
                .fixedSize(horizontal: false, vertical: true)

            if let tryIt = step.tryIt {
                VStack(alignment: .leading, spacing: 3) {
                    Text("TRY IT")
                        .font(Theme.Typography.label)
                        .tracking(1.4)
                        .foregroundStyle(Theme.Palette.accent)
                    Text(tryIt)
                        .font(Theme.Typography.callout)
                        .foregroundStyle(Theme.Palette.textPrimary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.vertical, 10)
                .padding(.horizontal, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: Theme.Metrics.cornerRadiusSmall, style: .continuous)
                        .fill(Theme.Palette.accentDim)
                )
                .overlay(alignment: .leading) {
                    Rectangle().fill(Theme.Palette.accent).frame(width: 3)
                }
                .clipShape(RoundedRectangle(cornerRadius: Theme.Metrics.cornerRadiusSmall,
                                            style: .continuous))
            }

            // No padding on the labels. The button styles apply their own, and
            // applying it twice made the controls too wide for the card.
            HStack(spacing: Theme.Metrics.spacing) {
                Button {
                    Haptics.shared.play(.selection)
                    withAnimation(Theme.Motion.gentle) { director.finish() }
                } label: {
                    Text(director.isLastStep ? "Close" : "Skip")
                        .font(Theme.Typography.headline)
                        .foregroundStyle(Theme.Palette.accent)
                        .frame(minHeight: Theme.Metrics.minimumTapTarget)
                }
                .accessibilityLabel(director.isLastStep ? "Close the tour" : "Skip the tour")

                Spacer(minLength: 0)

                if director.index > 0 {
                    Button {
                        Haptics.shared.play(.selection)
                        director.back()
                    } label: {
                        Text("Back").lineLimit(1)
                    }
                    .buttonStyle(SecondaryButtonStyle())
                }

                Button {
                    Haptics.shared.play(.selection)
                    withAnimation(Theme.Motion.gentle) { director.advance() }
                } label: {
                    Text(director.isLastStep ? "Done" : "Next").lineLimit(1)
                }
                .buttonStyle(PrimaryButtonStyle())
            }
        }
        .padding(Theme.Metrics.spacingLoose)
        .frame(width: cardWidth, alignment: .leading)
        // Opaque: this card sits over a dimmed screen and has to be the only
        // legible thing on it.
        .background(
            RoundedRectangle(cornerRadius: Theme.Metrics.cornerRadiusLarge, style: .continuous)
                .fill(Theme.Palette.surfaceRaised)
        )
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Metrics.cornerRadiusLarge, style: .continuous)
                .strokeBorder(Theme.Palette.hairlineStrong, lineWidth: 1)
        )
        .shadow(color: .black.opacity(0.5), radius: 24, y: 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity,
               alignment: cardAtTop(hole: hole, in: size) ? .top : .bottom)
        .padding(.top, 64)
        .padding(.bottom, 34)
    }

    /// The card sits at the bottom, out of the way of the screen it describes —
    /// unless the thing being pointed at is itself down there (the dock), in
    /// which case it moves to the top rather than covering it.
    private func cardAtTop(hole: CGRect?, in size: CGSize) -> Bool {
        guard let hole else { return false }
        return hole.midY > size.height * 0.55
    }
}
