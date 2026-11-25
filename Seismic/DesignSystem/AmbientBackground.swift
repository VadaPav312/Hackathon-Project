import SwiftUI

/// What sits behind everything: a geological survey sheet.
///
/// Three layers, all static:
///
/// 1. Navy, a little lighter towards the top-right, with a low coral warmth
///    rising from the bottom-left corner.
/// 2. A faint seismograph grid, fading out down the screen.
/// 3. The contour map of an epicentre just off the top-right corner — the same
///    rings, from the same formula, as `web/www/styles/contours.svg`.
///
/// It is drawn once into a single layer (`drawingGroup`) and never animated
/// beyond a one-off fade on appearance, so it costs nothing while scrolling.
struct AmbientBackground: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var settled = false

    var body: some View {
        ZStack {
            Theme.Palette.background

            // Depth: a lighter navy pooling at the top, where the contours are.
            RadialGradient(
                colors: [Color(red: 0.18, green: 0.32, blue: 0.55).opacity(0.38), .clear],
                center: UnitPoint(x: 0.85, y: -0.1),
                startRadius: 0, endRadius: 560)

            // The warmth. Deliberately not a verdict colour, and dim enough that
            // it reads as warmth rather than as a light source.
            RadialGradient(
                colors: [Theme.Palette.accent.opacity(0.10), .clear],
                center: UnitPoint(x: 0.15, y: 1.15),
                startRadius: 0, endRadius: 520)

            Canvas { context, size in
                drawGrid(in: &context, size: size)
                drawContours(in: &context, size: size)
            }
            .opacity(settled ? 1 : 0)
            .scaleEffect(settled ? 1 : 0.97, anchor: .topTrailing)
        }
        .allowsHitTesting(false)
        .drawingGroup()
        .onAppear {
            if reduceMotion {
                settled = true
            } else {
                withAnimation(.easeOut(duration: 2.0)) { settled = true }
            }
        }
    }

    // MARK: Layers

    private func drawGrid(in context: inout GraphicsContext, size: CGSize) {
        let step: CGFloat = 48
        var x: CGFloat = 0
        while x <= size.width {
            var path = Path()
            path.move(to: CGPoint(x: x, y: 0))
            path.addLine(to: CGPoint(x: x, y: size.height * 0.75))
            context.stroke(path, with: .linearGradient(
                Gradient(colors: [Theme.Palette.cream.opacity(0.04), .clear]),
                startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height * 0.75)),
                lineWidth: 0.5)
            x += step
        }
        var y: CGFloat = 0
        while y <= size.height * 0.75 {
            let fade = 1 - y / (size.height * 0.75)
            var path = Path()
            path.move(to: CGPoint(x: 0, y: y))
            path.addLine(to: CGPoint(x: size.width, y: y))
            context.stroke(path, with: .color(Theme.Palette.cream.opacity(0.04 * fade)),
                           lineWidth: 0.5)
            y += step
        }
    }

    /// Concentric, gently irregular rings — scaled copies of one another with a
    /// slow phase drift, so they never cross, exactly like real isoseismals.
    private func drawContours(in context: inout GraphicsContext, size: CGSize) {
        let centre = CGPoint(x: size.width * 0.88, y: size.height * 0.08)
        let spacing = max(size.width, size.height) / 26
        for ring in 1...30 {
            let r0 = CGFloat(ring) * spacing
            var path = Path()
            let samples = 96
            for k in 0...samples {
                let t = 2 * Double.pi * Double(k) / Double(samples)
                let drift = Double(r0) / Double(spacing) * 38
                let d = 1
                    + 0.07 * sin(3 * t + 0.6 + drift * 0.0015)
                    + 0.045 * sin(5 * t + 1.3)
                    + 0.025 * sin(8 * t + 2.1 + drift * 0.002)
                let point = CGPoint(x: centre.x + r0 * CGFloat(d * cos(t)),
                                    y: centre.y + r0 * CGFloat(d * 0.82 * sin(t)))
                if k == 0 { path.move(to: point) } else { path.addLine(to: point) }
            }
            path.closeSubpath()
            let major = ring % 5 == 0
            context.stroke(path,
                           with: .color(Theme.Palette.cream.opacity(major ? 0.10 : 0.05)),
                           lineWidth: major ? 0.8 : 0.5)
        }
    }
}

#Preview {
    ZStack {
        AmbientBackground().ignoresSafeArea()
        VStack(alignment: .leading, spacing: 12) {
            Text("Survey sheet")
                .font(Theme.Typography.title)
                .foregroundStyle(Theme.Palette.textPrimary)
            Text("Flat stone panels over a contour map.")
                .font(Theme.Typography.callout)
                .foregroundStyle(Theme.Palette.textSecondary)
        }
        .instrumentPanel()
        .padding()
    }
}
