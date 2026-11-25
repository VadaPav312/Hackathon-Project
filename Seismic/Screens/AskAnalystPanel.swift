import SwiftUI
import SeismicCore
import SeismicServices

/// Ask the analyst about this building's assessment.
///
/// The same hybrid path as the narrative: Firebase AI Logic runs the question
/// on the phone with Apple Foundation Models when it can — these are short and
/// often urgent, so the device goes first — and in the cloud with Gemini when
/// it cannot. Every answer is grounded in the assessment's own facts and held
/// to its verdict, and says on screen where it ran.
struct AskAnalystPanel: View {
    let assessment: Assessment
    let building: BuildingModel

    @EnvironmentObject private var services: ServiceHub
    @EnvironmentObject private var voice: VoiceController

    @State private var question = ""
    @State private var answer: Sourced<AnalystAnswer>?
    @State private var asked: String?
    @State private var isWorking = false
    @FocusState private var focused: Bool

    private static let suggestions = [
        "Can I go back in to get my medication?",
        "Is it safe to sleep here tonight?",
        "What would change this verdict?",
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Metrics.spacing) {
            SectionLabel("Ask about this building", systemImage: "bubble.left.and.text.bubble.right")

            HStack(spacing: 8) {
                TextField("Ask a question", text: $question, axis: .vertical)
                    .lineLimit(1...3)
                    .focused($focused)
                    .submitLabel(.send)
                    .onSubmit { ask(question) }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(Theme.Palette.glass, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.Palette.hairline))

                Button { ask(question) } label: {
                    Image(systemName: "arrow.up.circle.fill").font(.system(size: 30))
                }
                .disabled(isWorking || question.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityLabel("Ask")
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.suggestions, id: \.self) { suggestion in
                        Button(suggestion) { question = suggestion; ask(suggestion) }
                            .font(Theme.Typography.caption)
                            .buttonStyle(SecondaryButtonStyle())
                            .disabled(isWorking)
                    }
                }
            }

            Button {
                Task { await guidance() }
            } label: {
                Label("What do I do right now?", systemImage: "speaker.wave.2.fill")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(isWorking)

            if isWorking {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Thinking…")
                        .font(Theme.Typography.caption)
                        .foregroundStyle(Theme.Palette.textSecondary)
                }
            } else if let answer {
                if let asked {
                    Text(asked)
                        .font(Theme.Typography.caption.weight(.semibold))
                        .foregroundStyle(Theme.Palette.textSecondary)
                }
                sourceBadge(answer)
                Text(answer.value.text)
                    .font(Theme.Typography.body)
                    .foregroundStyle(Theme.Palette.textPrimary)
                    .fixedSize(horizontal: false, vertical: true)
                if let note = answer.note {
                    Text(note)
                        .font(Theme.Typography.caption)
                        .foregroundStyle(Theme.Palette.textTertiary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .instrumentPanel()
    }

    @ViewBuilder
    private func sourceBadge(_ answer: Sourced<AnalystAnswer>) -> some View {
        let provider = answer.value.provider
        let onDevice = provider.hasPrefix("On-device") || provider == "Apple Intelligence"
        StatusPill(text: answer.value.isAIGenerated ? provider : "Written from the measurements",
                   systemImage: !answer.value.isAIGenerated ? "doc.text"
                       : onDevice ? "iphone" : "cloud",
                   tint: !answer.value.isAIGenerated ? Theme.Palette.verdictAmber
                       : onDevice ? Theme.Palette.verdictGreen : Theme.Palette.accent)
    }

    private func ask(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !isWorking else { return }
        focused = false
        Task {
            await run(.question(trimmed, about: assessment, building: building), label: trimmed)
        }
    }

    private func guidance() async {
        await run(.guidance(about: assessment, building: building), label: "What do I do right now?")
        if let text = answer?.value.text {
            voice.speak(text, urgency: .normal, force: true)
        }
    }

    private func run(_ request: AnalystRequest, label: String) async {
        isWorking = true
        asked = label
        answer = await services.analyst.answer(request)
        isWorking = false
    }
}
