# Judging and testing guide

Seismic runs on two platforms, the **web (Chrome)** and **iOS**. Both use
**Firebase AI Logic hybrid inference**: each AI request runs on the device when
it can and in the cloud when it needs to. This guide shows how to see both.

| | Fastest way to test | What you need |
|---|---|---|
| **Web** | The hosted app, no install | Desktop Chrome 139 or later |
| **iOS** | Build from this repo in Xcode | A Mac with Xcode 26+, and an iPhone or Simulator |

---

## 1. Web (hosted, about 3 minutes)

**URL:** https://seismic-roan-chi.vercel.app/?guest=1&onboarded=1&demoEvent=1

The URL parameters skip sign-in and the introduction, and start a simulated
earthquake two seconds after the page loads.

### See the cloud path
1. Open the URL in **desktop Chrome**. Allow sound if asked: the app speaks.
2. A full-screen warning appears and counts down. **Wait about 25 seconds**,
   until a box reads **"DO NOT GO BACK IN"** or **"SAFE TO GO BACK IN"**. That
   is the assessment being recorded.
3. Click **End drill**.
4. Tap the round **orb** at the bottom of the screen, then **Assess**.
5. The **What this means** panel shows a paragraph with three badges:
   * **Cloud**: where the answer ran
   * **gemini-3.5-flash-lite**: the model
   * **prefer in cloud**: the Firebase AI Logic `InferenceMode` chosen for this task

### See the on-device path (Gemini Nano in Chrome)
1. Open `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, set it
   to **Enabled**, and click **Relaunch**.
2. Open the app again, then go to orb → **Settings** → **On-device and cloud AI**,
   and click **Download the on-device model**. It's a one-time download of a few
   GB. When it's done, the panel says Gemini Nano is ready.
3. Go back to **Assess** (run the demo event again if needed), type a question
   such as *"Can I go back in to get my medication?"* and press **Enter**.
4. The badge reads **On-device · Gemini Nano in Chrome · prefer on device**.

### See it work offline
1. **Turn off Wi-Fi.**
2. Ask another question.
3. The badge reads **On-device · only on device**, with the note *"Ran on this
   device. Nothing was sent anywhere."*
4. Turn Wi-Fi back on.

### See the grounding check
Every answer is checked for numbers that were never measured. If a model
invents one, the answer is replaced by a paragraph written from the
measurements, labelled **No model**, with a note saying why.

---

## 2. Web (local)

```bash
git clone https://github.com/VadaPav312/Hackathon-Project.git
cd Hackathon-Project/web
npm run serve            # http://localhost:5173  (Python 3, no dependencies)
npm test                 # 61 tests, including AI routing and grounding
```

Then follow section 1 using `http://localhost:5173/?guest=1&onboarded=1&demoEvent=1`.
There's no build step and no `npm install`. Firebase JS SDK 13.4.0 is included
in `web/www/vendor/firebase/`.

---

## 3. iOS

```bash
git clone https://github.com/VadaPav312/Hackathon-Project.git
cd Hackathon-Project
open Seismic.xcodeproj
```

1. Wait for Xcode to finish **Resolving Package Dependencies**. It pulls
   `firebase-ios-sdk` 13.2.0, pinned by the committed `Package.resolved`.
2. Select the **Seismic** scheme, choose a device, and press **▶ Run**.
3. Create an assessment: on **Assess**, tap **Simulate an event**, or use
   **Settings → Run the full demonstration**.
4. Open **Assess**:
   * **Analysis** shows the written assessment with a badge such as
     **Cloud · gemini-3.1-flash-lite** or **On-device · Apple Foundation Models**.
   * **Ask about this building** has a question box, three suggested
     questions, and **What do I do right now?** (spoken aloud). Each answer has
     a green **On-device**, blue **Cloud**, or amber **Written from the
     measurements** badge.
5. Turn on **airplane mode** and ask again. With Apple Intelligence on, it
   answers **On-device**.

### About App Check on iOS
Firebase AI Logic requires App Check, and the iOS build uses the **App Check
debug provider**. On a new device, the first launch prints a debug token in the
Xcode console. Requests to the cloud only succeed once that token is
registered in the Firebase project.

* **On-device answers work without any setup** on an Apple Intelligence device
  (iPhone 15 Pro or later, iOS 26+, Apple Intelligence on). In the Simulator,
  your Mac also needs Apple Intelligence switched on.
* **To test the cloud path from your own build,** either ask the team to
  register the token your device prints (`App Check debug token: '…'`), or point
  the app at your own Firebase project. See *Using your own Firebase project* in
  [docs/FIREBASE_AI_LOGIC.md](docs/FIREBASE_AI_LOGIC.md). It takes about five
  minutes.
* If the cloud is unavailable, the app does not fail. It falls back to the
  device, then to a paragraph written from the measurements, and labels the
  answer accordingly.

### Tests
```bash
cd SeismicKit && swift test   # 981 tests, including AIAnalystTests.testHybrid*
```

---

## Where to look in the code

| What | File |
|---|---|
| Web: Firebase AI Logic import, App Check, hybrid `InferenceMode`, `generateContent`, `inferenceSource` | [`web/www/js/ai/hybrid.js`](web/www/js/ai/hybrid.js) |
| Web: grounded prompt, on-device/cloud routing policy, grounding check | [`web/www/js/ai/grounding.js`](web/www/js/ai/grounding.js) |
| Web: Assess panel (explanation, questions, source badges) | [`web/www/js/ui/analyst.js`](web/www/js/ui/analyst.js) |
| iOS: Firebase start-up, App Check, on-device/cloud router | [`Seismic/Services/FirebaseHybridAnalyst.swift`](Seismic/Services/FirebaseHybridAnalyst.swift) |
| iOS: where the analyst is created with the Firebase backend | [`Seismic/Services/ServiceHub.swift`](Seismic/Services/ServiceHub.swift) |
| iOS: question panel | [`Seismic/Screens/AskAnalystPanel.swift`](Seismic/Screens/AskAnalystPanel.swift) |
| Shared analyst, grounding check, `HybridInferenceBackend` | [`SeismicKit/Sources/SeismicServices/AIAnalyst.swift`](SeismicKit/Sources/SeismicServices/AIAnalyst.swift) |

A full walkthrough with line numbers is in [docs/FIREBASE_AI_LOGIC.md](docs/FIREBASE_AI_LOGIC.md).
