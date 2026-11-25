// Hybrid inference with Firebase AI Logic.
//
// One call, two places it can run. Chrome's built-in Gemini Nano answers on
// the device when it is present: free, private, and working with no signal,
// which after an earthquake is the normal case. Otherwise Firebase AI Logic
// sends the same prompt to Gemini in the cloud, behind App Check, with no API
// key in this code.
//
// Every answer, from either side, goes through the same grounding check as on
// the iPhone. A model that invents a measurement is not shown.

import { initializeApp } from '../../vendor/firebase/firebase-app.js';
import { initializeAppCheck, ReCaptchaEnterpriseProvider, CustomProvider }
  from '../../vendor/firebase/firebase-app-check.js';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode }
  from '../../vendor/firebase/firebase-ai.js';
import { firebaseConfig, appCheckConfig, CLOUD_MODEL } from './firebase-config.js';
import {
  TASKS, systemPrompt, userPrompt, passesGrounding, chooseMode, writtenNarrative,
} from './grounding.js';

let ai = null;

export const isFirebaseConfigured = () => Boolean(firebaseConfig.apiKey && firebaseConfig.appId);

function firebase() {
  if (ai || !isFirebaseConfigured()) return ai;
  const app = initializeApp(firebaseConfig);
  if (appCheckConfig.debugToken) {
    // Must be set before App Check initialises.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = appCheckConfig.debugToken;
  }
  const provider = appCheckConfig.recaptchaEnterpriseSiteKey
    ? new ReCaptchaEnterpriseProvider(appCheckConfig.recaptchaEnterpriseSiteKey)
    // With a debug token set, App Check never calls the provider; it still
    // needs one to be constructed.
    : new CustomProvider({ getToken: () => Promise.reject(new Error('No App Check provider')) });
  initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true });
  ai = getAI(app, { backend: new GoogleAIBackend() });
  return ai;
}

/** What the browser's on-device model can do right now. */
export async function onDeviceStatus() {
  if (!('LanguageModel' in self)) return 'unavailable';
  try {
    return await self.LanguageModel.availability({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
  } catch {
    return 'unavailable';
  }
}

function model(mode, system, words) {
  return getGenerativeModel(firebase(), {
    mode: InferenceMode[mode],
    inCloudParams: {
      model: CLOUD_MODEL,
      systemInstruction: system,
      generationConfig: { maxOutputTokens: words * 4 },
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
        initialPrompts: [{ role: 'system', content: system }],
      },
    },
  });
}

/**
 * Starts the on-device model download. Chrome only allows it from a user
 * gesture, so this is called from a button.
 */
export async function downloadOnDeviceModel(onProgress) {
  if (!isFirebaseConfigured()) throw new Error('Firebase is not configured.');
  const m = model('PREFER_ON_DEVICE', systemPrompt('question'), 90);
  await m.initializeDeviceModel?.((fraction) => onProgress?.(fraction));
}

/**
 * Asks the analyst. Never throws: the result always has text, and says
 * honestly who wrote it.
 *
 * @returns {Promise<{text: string, source: 'ON_DEVICE'|'IN_CLOUD'|'WRITTEN',
 *   mode: string, model: string, note: string}>}
 */
const answers = new Map();

export async function askAnalyst(request) {
  const key = JSON.stringify(request);
  if (answers.has(key)) return answers.get(key);
  const result = await askUncached(request);
  if (result.source !== 'WRITTEN') answers.set(key, result);
  return result;
}

async function askUncached(request) {
  const system = systemPrompt(request.task);
  const user = userPrompt(request);
  const mode = chooseMode(request.task, {
    online: navigator.onLine !== false,
    promptLength: system.length + user.length,
  });
  const written = (note) => ({
    text: writtenNarrative(request), source: 'WRITTEN', mode, model: 'Written from the measurements', note,
  });

  if (!isFirebaseConfigured()) {
    return written('Firebase AI Logic is not configured in this build.');
  }

  try {
    const result = await model(mode, system, TASKS[request.task].words).generateContent(user);
    const text = result.response.text().trim();
    // The SDK reports 'on_device' / 'in_cloud' (InferenceSource values);
    // normalised here so the rest of the app has one spelling.
    const reported = String(result.response.inferenceSource ?? '').toUpperCase();
    const source = reported === 'ON_DEVICE' || reported === 'IN_CLOUD'
      ? reported
      : (mode === 'ONLY_ON_DEVICE' ? 'ON_DEVICE' : 'IN_CLOUD');
    const modelName = source === 'ON_DEVICE' ? 'Gemini Nano in Chrome' : CLOUD_MODEL;
    if (!text) return written('The model returned nothing.');
    if (!passesGrounding(text, request)) {
      return written(`${modelName} wrote a figure that was never measured, so its answer was not used.`);
    }
    return {
      text, source, mode, model: modelName,
      note: source === 'ON_DEVICE'
        ? 'Ran on this device. Nothing was sent anywhere.'
        : 'Ran in the cloud through Firebase AI Logic.',
    };
  } catch (error) {
    console.warn('[Seismic] analyst', error);
    return written(navigator.onLine === false
      ? 'Offline, and this browser has no on-device model.'
      : 'Neither the on-device model nor the cloud answered.');
  }
}
