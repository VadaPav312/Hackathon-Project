# How Seismic uses Firebase AI Logic

Seismic's structural analyst explains a building's post-earthquake verdict and
answers questions about it. Every request goes through **Firebase AI Logic**
and runs either **on the device** or **in the cloud**, depending on the task,
the prompt size and whether there is a network.

```
                     ┌────────────── Seismic analyst request ──────────────┐
                     │ facts (measured) + verdict (constraint) + question  │
                     └──────────────────────────┬──────────────────────────┘
                                                │
                          routing policy (task · size · online?)
                    ┌───────────────────────────┴───────────────────────────┐
                    ▼                                                       ▼
        On-device (free, private, offline)                  Cloud (Firebase AI Logic + App Check)
   Web: Gemini Nano in Chrome                             Web: gemini-3.5-flash-lite
   iOS: Apple Foundation Models                           iOS: gemini-3.1-flash-lite
                    └───────────────────────────┬───────────────────────────┘
                                                ▼
                    grounding check: any unmeasured number → answer discarded
                                                ▼
                       answer + badge: where it ran, which model, which mode
```

## Firebase products used

| Product | Web | iOS |
|---|---|---|
| **Firebase AI Logic**, Gemini Developer API backend | `firebase/ai` 13.4.0: `getAI`, `getGenerativeModel` with hybrid `mode`, `generateContent`, `inferenceSource`, `initializeDeviceModel` | `FirebaseAILogic` 13.2.0: `FirebaseAI.firebaseAI(backend: .googleAI())`, `geminiLanguageModel(name:)`, `generativeModel(modelName:)` |
| **App Check** (required by AI Logic) | `initializeAppCheck` with a debug token, or a reCAPTCHA Enterprise key | `AppCheckDebugProviderFactory` |
| **Firebase Core** | `initializeApp(firebaseConfig)` | `FirebaseApp.configure()` reading `GoogleService-Info.plist` |

## Routing policy

The same policy runs on both platforms.

| Task | First choice | Fallback | Web `InferenceMode` |
|---|---|---|---|
| "What do I do right now?" (spoken guidance) | Device | Cloud | `PREFER_ON_DEVICE` |
| Typed question | Device | Cloud | `PREFER_ON_DEVICE` |
| Full written assessment | Cloud | Device | `PREFER_IN_CLOUD` |
| Prompt too large for the on-device context window | Cloud | none | `ONLY_IN_CLOUD` |
| No network | Device | Written narrator | `ONLY_ON_DEVICE` |

**Why:** urgent, short answers are on the safety-critical path, and right
after an earthquake the network is the least reliable part of the system. The
longer assessment benefits from a larger model, but it must still work without
signal.

## Web: where it is imported and called

[`web/www/js/ai/hybrid.js`](../web/www/js/ai/hybrid.js)

* **Lines 12–16:** imports `initializeApp`, `initializeAppCheck`, `getAI`,
  `getGenerativeModel`, `GoogleAIBackend` and `InferenceMode` from the bundled
  Firebase JS SDK (`web/www/vendor/firebase/`).
* **Lines 28–39:** `initializeApp(firebaseConfig)`, then
  `initializeAppCheck(...)`, then `getAI(app, { backend: new GoogleAIBackend() })`.
* **Line 57:** `getGenerativeModel(ai, { mode: InferenceMode[mode], inCloudParams, onDeviceParams })`.
  This is the SDK's hybrid inference. `inCloudParams` carries the Gemini model,
  system instruction and token limit; `onDeviceParams` carries the same system
  prompt for Chrome's Prompt API.
* **Line 81:** `initializeDeviceModel(...)` starts the Gemini Nano download from
  a user gesture (the Settings button).
* **Line 107:** `generateContent(user)` makes the call.
* **Line 111:** reads `response.inferenceSource` (`on_device` / `in_cloud`) to
  report where it actually ran.

Called from:
* [`web/www/js/ui/analyst.js`](../web/www/js/ui/analyst.js), the **What this
  means** panel on Assess: `askAnalyst(...)`
* [`web/www/js/screens/settings.js`](../web/www/js/screens/settings.js), the
  on-device model panel: `onDeviceStatus()` and `downloadOnDeviceModel()`

Configuration is in [`web/www/js/ai/firebase-config.js`](../web/www/js/ai/firebase-config.js).
The routing and grounding logic is in [`web/www/js/ai/grounding.js`](../web/www/js/ai/grounding.js),
tested by [`web/test/grounding.test.js`](../web/test/grounding.test.js).

## iOS: where it is imported and called

[`Seismic/Services/FirebaseHybridAnalyst.swift`](../Seismic/Services/FirebaseHybridAnalyst.swift)

* **Lines 2–4:** `import FirebaseCore`, `import FirebaseAppCheck`, `import FirebaseAILogic`.
* **Lines 26–27:** `AppCheck.setAppCheckProviderFactory(AppCheckDebugProviderFactory())`
  then `FirebaseApp.configure()`.
* **Line 96:** on-device, using `LanguageModelSession(model: SystemLanguageModel.default, …)`
  (Apple Foundation Models).
* **Line 107:** `FirebaseAI.firebaseAI(backend: .googleAI())`.
* **Line 112:** cloud on iOS 27+, using `LanguageModelSession(model: ai.geminiLanguageModel(name:), …)`.
  This is Firebase's Gemini model running inside Apple's own Foundation Models
  session API, so the device and cloud paths share one interface.
* **Lines 120–124:** cloud on earlier iOS versions, using `ai.generativeModel(...)` and `generateContent`.

Wired in at [`Seismic/Services/ServiceHub.swift`](../Seismic/Services/ServiceHub.swift)
lines 48–49: `FirebaseSetup.configure()` and
`AIAnalyst(vault:, hybrid: FirebaseHybridAnalyst())`.

The shared analyst is in
[`SeismicKit/Sources/SeismicServices/AIAnalyst.swift`](../SeismicKit/Sources/SeismicServices/AIAnalyst.swift):
the `HybridInferenceBackend` protocol (line 901) and the hybrid-first path in
`answer(_:)` (line 989). It is tried before any other provider and held to the
same grounding check. Tests are `AIAnalystTests.testHybrid*` in
`SeismicKit/Tests/SeismicServicesTests/ServicesTests.swift`.

**Note on iOS hybrid.** Firebase iOS SDK 13 removed its interim `HybridModel`
type. The recommended approach is now to use Firebase's `GeminiLanguageModel`
inside Apple's `LanguageModelSession`. Seismic follows that: the device and
cloud sides use the same session API, and Seismic's router chooses between
them using the policy above.

## The grounding check

A language model never sets the verdict. The verdict is computed from the
measurements and passed in as a constraint. Every answer, on-device or cloud,
is then checked: if it contains a number that does not appear in the supplied
facts, it is discarded, and a paragraph written from the measurements is shown
instead, with the reason on screen. A local model gets privacy and speed from
this design, but no leniency.

* Swift: `GroundingCheck` in `AIAnalyst.swift`
* JavaScript: `passesGrounding` in `web/www/js/ai/grounding.js`

## Using your own Firebase project

1. In the [Firebase console](https://console.firebase.google.com), create a
   project, then go to **AI Logic → Get started → Gemini Developer API**.
2. **Web:** add a Web app, paste its config into
   `web/www/js/ai/firebase-config.js`, and under **App Check → Apps → ⋮ →
   Manage debug tokens** add a token and paste it into `debugToken` there (or
   use a reCAPTCHA Enterprise site key instead).
3. **iOS:** add an iOS app with bundle ID `app.seismic.ios`, replace
   `Seismic/GoogleService-Info.plist` with yours, run the app once, and
   register the `App Check debug token` printed in the Xcode console.
4. **Gemini Nano in Chrome:** desktop Chrome 139+, enable
   `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, then
   Settings → **Download the on-device model**.

Without any Firebase configuration both apps still run: iOS falls back to
Apple's model, and both fall back to the written narrator.
