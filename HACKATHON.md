# SEISMIC — #BuildHybridAI submission

**Platforms:** iOS (Apple Foundation Models) and Web/Chrome (Gemini Nano), both through Firebase AI Logic.

## The problem

After an earthquake, people stand outside their building and ask one question: *is it safe to go back in?* Inspectors take days to arrive. Meanwhile the cell network is congested or down, and that is exactly when a cloud-only AI assistant stops working.

## What SEISMIC does

SEISMIC measures a building's structural behaviour (its natural period and drift, from the phone's sensors or a small Arduino node) before and after shaking. It computes a verdict deterministically from that evidence and explains it. It also lets anyone load a real building into a 3D simulator and shake it with a real earthquake record.

## How it uses Firebase AI Logic hybrid inference

The structural analyst explains the verdict in plain language, answers typed questions ("Can I go back in to get my medication?") and gives spoken guidance ("What do I do right now?"). Every request goes through Firebase AI Logic and runs **wherever makes sense for that request**:

- **Urgent, short questions try the device first:** Apple Foundation Models on iPhone, Gemini Nano in Chrome. They answer instantly, cost nothing, keep the building's data on the phone, and **work with no signal**.
- **The longer written assessment tries the cloud first:** Gemini via Firebase AI Logic, which writes a better paragraph. It falls back to the device when there's no network.
- **Prompts too large for the on-device context window** go straight to the cloud.
- **Offline**, the web build switches to `ONLY_ON_DEVICE`, and on iOS the cloud attempt fails over to Apple's model.
- **Every answer is labelled** with where it ran (On-device / Cloud) and which model wrote it, read from `inferenceSource` on the web.

**Hybrid does not mean trusting the small model more.** Both sides go through the same deterministic grounding check. If an answer contains a number that was never measured, the app discards it and shows a paragraph written from the measurements, and says so on screen. A language model can never change the verdict: the verdict is passed *in* as a constraint.

**Firebase products used:** Firebase AI Logic (Gemini Developer API backend, hybrid inference on web and iOS) and App Check (required; debug provider on iOS, debug token or reCAPTCHA Enterprise on the web).

- iOS: `Seismic/Services/FirebaseHybridAnalyst.swift`. On iOS 27 both sides use Apple's `LanguageModelSession`: `SystemLanguageModel.default` on the device, and Firebase's `ai.geminiLanguageModel(name:)` in the cloud. Older iOS versions use `ai.generativeModel(...)` for the cloud.
- Web: `web/www/js/ai/hybrid.js`, with `getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE | PREFER_IN_CLOUD | ONLY_ON_DEVICE, inCloudParams, onDeviceParams })`.

## Value

People get an explanation of their building's measured condition at the moment it matters, when the network is least likely to be there, without sending that data to anyone unless the cloud is actually needed. One SDK and one routing policy cover two platforms.

## Built during the submission period (existing app)

SEISMIC existed before the competition as an iOS app with a pluggable AI analyst that called third-party APIs with user-supplied keys. During the competition I:

- Built the **web/Chrome version** of the app (Nov 7) and brought it to parity with iOS (Nov 17).
- Integrated **Firebase AI Logic + App Check** on iOS and web, replacing user-supplied API keys as the default AI path.
- Wrote the **hybrid router** (on-device vs cloud by task urgency, prompt size and connectivity) on both platforms.
- Ported the **grounding check** to JavaScript, so web answers from either source meet the same standard as iOS.
- Added the **Assessment analyst panel** on the web (explanation, question box, spoken guidance, source badges) and an **on-device model panel** in Settings (Gemini Nano status and download).
- Added tests: 4 Swift tests for the hybrid path and 8 JS tests for routing and grounding.

## Try it

- Hosted web build: https://seismic-roan-chi.vercel.app/?guest=1&onboarded=1&demoEvent=1
- Demo video: <YOUTUBE URL>
- Repository: https://github.com/VadaPav312/Hackathon-Project (Apache-2.0)
- Judging guide: JUDGING.md · Firebase AI Logic walkthrough: docs/FIREBASE_AI_LOGIC.md
- iOS: `open Seismic.xcodeproj`, then run the **Seismic** scheme.
