import Foundation
import FirebaseCore
import FirebaseAppCheck
import FirebaseAILogic
import SeismicServices
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Firebase start-up. Runs once, before anything asks the analyst a question.
///
/// It is a no-op when `GoogleService-Info.plist` is not in the bundle, so a
/// fresh clone still builds and runs with the written narrator and Apple's
/// model, exactly as before.
enum FirebaseSetup {
    private(set) static var isConfigured = false

    static func configure() {
        guard !isConfigured,
              Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil
        else { return }
        // Firebase AI Logic requires App Check. The debug provider is accepted
        // for the competition: its token prints to the Xcode console on first
        // launch and is registered in Firebase console → App Check → Manage
        // debug tokens. App Attest would replace it for an App Store build.
        AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())
        FirebaseApp.configure()
        isConfigured = true
    }
}

/// Hybrid inference through Firebase AI Logic.
///
/// One question, two places it can be answered:
///
/// * **On the device** — Apple Foundation Models. Free, private, and it works
///   with no signal, which after an earthquake is the ordinary case rather
///   than the edge case.
/// * **In the cloud** — Gemini, through Firebase AI Logic, protected by App
///   Check, with no API key shipped in the app.
///
/// Which one goes first depends on the task (`AnalystTask.prefersOnDevice`)
/// and on whether the prompt fits the on-device context window. Whichever
/// goes first, the other is the fallback. On iOS 27 both sides run through the
/// same Foundation Models `LanguageModelSession` API — the cloud model is
/// Firebase's `GeminiLanguageModel` — so the two paths differ only in the model
/// handed to the session.
struct FirebaseHybridAnalyst: HybridInferenceBackend {

    /// Gemini model used in the cloud. Flash-Lite: fastest time to first
    /// token, which is what spoken guidance during shaking needs.
    static let cloudModelName = "gemini-3.1-flash-lite"

    /// Apple's on-device model has a 4,096-token window shared by
    /// instructions, prompt and answer. At roughly four characters a token,
    /// prompts beyond this go to the cloud first.
    static let onDeviceCharacterBudget = 9_000

    var isConfigured: Bool { FirebaseSetup.isConfigured }

    func complete(system: String, user: String, task: AnalystTask) async throws -> HybridCompletion {
        let fitsOnDevice = system.count + user.count + task.maxWords * 6 < Self.onDeviceCharacterBudget
        let deviceFirst = task.prefersOnDevice && fitsOnDevice

        var lastError: Error = HybridError.nothingAvailable
        for side in deviceFirst ? [Side.device, .cloud] : [.cloud, .device] {
            do {
                switch side {
                case .device:
                    if let text = try await onDevice(system: system, user: user) {
                        return HybridCompletion(text: text, source: .onDevice,
                                                model: "Apple Foundation Models")
                    }
                case .cloud:
                    let text = try await inCloud(system: system, user: user, task: task)
                    return HybridCompletion(text: text, source: .inCloud, model: Self.cloudModelName)
                }
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    private enum Side { case device, cloud }

    enum HybridError: Error { case nothingAvailable, empty }

    // MARK: On-device

    /// Nil when this phone has no usable on-device model.
    private func onDevice(system: String, user: String) async throws -> String? {
        #if canImport(FoundationModels)
        guard #available(iOS 26.0, *),
              case .available = SystemLanguageModel.default.availability else { return nil }
        let session = LanguageModelSession(model: SystemLanguageModel.default, instructions: system)
        let response = try await session.respond(to: user, options: GenerationOptions(temperature: 0.3))
        return try Self.nonEmpty(response.content)
        #else
        return nil
        #endif
    }

    // MARK: Cloud

    private func inCloud(system: String, user: String, task: AnalystTask) async throws -> String {
        let ai = FirebaseAI.firebaseAI(backend: .googleAI())

        #if compiler(>=6.4) && canImport(FoundationModels)
        if #available(iOS 27.0, *) {
            // The same session API as the on-device path, with Gemini as the model.
            let session = LanguageModelSession(model: ai.geminiLanguageModel(name: Self.cloudModelName),
                                               instructions: system)
            let response = try await session.respond(to: user)
            return try Self.nonEmpty(response.content)
        }
        #endif

        // Phones that predate iOS 27 use the plain Firebase AI Logic client.
        let model = ai.generativeModel(
            modelName: Self.cloudModelName,
            generationConfig: GenerationConfig(maxOutputTokens: task.maxWords * 4),
            systemInstruction: ModelContent(role: "system", parts: system))
        let response = try await model.generateContent(user)
        return try Self.nonEmpty(response.text ?? "")
    }

    private static func nonEmpty(_ text: String) throws -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { throw HybridError.empty }
        return trimmed
    }
}
