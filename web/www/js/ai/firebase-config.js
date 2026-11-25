// Firebase web configuration.
//
// Paste the `firebaseConfig` object from Firebase console → Project settings →
// Your apps → Web app. These values are not secrets: Firebase identifies the
// project with them, and App Check is what stops anyone else spending its quota.
//
// While `apiKey` is empty, the analyst runs entirely without Firebase and the
// written narrator answers instead, so a fresh clone still works.
export const firebaseConfig = {
  apiKey: 'AIzaSyA8mgZt7-lSThIof4qAIPNALmwa1puiGto',
  authDomain: 'seismic-hybrid.firebaseapp.com',
  projectId: 'seismic-hybrid',
  storageBucket: 'seismic-hybrid.firebasestorage.app',
  messagingSenderId: '1094639050951',
  appId: '1:1094639050951:web:7805560338935ed1395ee2',
};

// App Check. Firebase AI Logic refuses requests without it.
//
// Two options. Fill in one:
//  * `recaptchaEnterpriseSiteKey`: production. Create the key in Firebase
//    console → App Check → your web app → reCAPTCHA Enterprise, and add the
//    Vercel domain to the key's allowed domains.
//  * `debugToken`: quickest. Firebase console → App Check → your web app →
//    ⋮ → Manage debug tokens → Add, then paste the UUID here. Anyone using
//    the hosted demo shares this token, which is acceptable for judging and
//    for nothing else.
export const appCheckConfig = {
  recaptchaEnterpriseSiteKey: '',
  debugToken: '03F5BE8E-F9D6-471F-82D8-DD357238680A',
};

// The Gemini model used when a prompt runs in the cloud.
export const CLOUD_MODEL = 'gemini-3.5-flash-lite';
