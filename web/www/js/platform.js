// The bridge to the device, and what happens when there is no device.
//
// Every capability here has a working path in a plain browser as well as in the
// native shell. That is not only for development convenience: it is the same
// principle the rest of the app follows — nothing is ever a dead end, and a
// missing capability degrades to something that still works rather than to an
// error.
//
// Plugins are reached through `window.Capacitor.Plugins` rather than imported
// from npm, because there is no bundler in this project and the native bridge
// registers them under that global anyway.

const bridge = () => (typeof window !== 'undefined' ? window.Capacitor : undefined);

export const isNative = () => Boolean(bridge()?.isNativePlatform?.());

function plugin(name) {
  return bridge()?.Plugins?.[name] ?? null;
}

// ── Preferences ────────────────────────────────────────────────────────────

export const Preferences = {
  async set({ key, value }) {
    const native = plugin('Preferences');
    if (native) return native.set({ key, value });
    try { localStorage.setItem(key, value); } catch { /* private mode, quota */ }
    return undefined;
  },
  async get({ key }) {
    const native = plugin('Preferences');
    if (native) return native.get({ key });
    try { return { value: localStorage.getItem(key) }; } catch { return { value: null }; }
  },
  async remove({ key }) {
    const native = plugin('Preferences');
    if (native) return native.remove({ key });
    try { localStorage.removeItem(key); } catch { /* ignore */ }
    return undefined;
  },
};

// ── Haptics ────────────────────────────────────────────────────────────────
//
// Silent when unavailable. A missing vibration is never worth an error, and on
// the web there is nothing sensible to fall back to.

let hapticsEnabled = true;
export function setHapticsEnabled(value) { hapticsEnabled = Boolean(value); }

// Chrome refuses vibration until the person has tapped the page, and logs an
// intervention for every refused call. The demonstration and the simulated node
// trigger haptics on their own, so ask first instead of filling the console.
function vibrate(pattern) {
  if (!navigator.vibrate) return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  navigator.vibrate(pattern);
}

export const Haptics = {
  selection() { this.impact('Light'); },
  impact(style = 'Medium') {
    if (!hapticsEnabled) return;
    const native = plugin('Haptics');
    if (native?.impact) native.impact({ style }).catch(() => {});
    else vibrate(style === 'Heavy' ? 24 : 10);
  },
  notification(type = 'SUCCESS') {
    if (!hapticsEnabled) return;
    const native = plugin('Haptics');
    if (native?.notification) native.notification({ type }).catch(() => {});
    else vibrate([12, 40, 12]);
  },
  /** The escalating countdown tick. Closer to zero, harder the tap. */
  countdown(secondsRemaining) {
    if (secondsRemaining <= 3) this.impact('Heavy');
    else if (secondsRemaining <= 6) this.impact('Medium');
    else this.impact('Light');
  },
};

// ── Speech ─────────────────────────────────────────────────────────────────
//
// The device's own voice, always. During an earthquake the local voice is the
// better product regardless of budget: it cannot be delayed by the congested
// cell tower the earthquake just congested.

// ElevenLabs through the site's own /api/tts function (the key never reaches
// the browser), with the best voice the browser has as the fallback: offline,
// before the function is configured, or when ElevenLabs is slow during an
// urgent warning.

const TTS_ENDPOINT = '/api/tts';
const tts = {
  available: null,        // null = untried, false = not configured on this deployment
  cache: new Map(),       // text|urgent -> object URL
  queue: [],
  audio: null,
  generation: 0,          // bumped by stop(), so stale playback is dropped
  busy: false,
};

// Ranked by how natural they sound. The browser default is usually the most
// robotic voice installed, so it is the last resort, not the choice.
const PREFERRED_VOICES = [
  /Natural|Neural|Online/i, /Google UK English (Female|Male)/i, /Google US English/i,
  /^(Serena|Daniel|Kate|Arthur|Martha|Samantha|Ava|Allison|Susan|Zoe|Evan|Nathan)\b/i,
];

function bestBrowserVoice() {
  const voices = (typeof speechSynthesis !== 'undefined' && speechSynthesis.getVoices()) || [];
  const english = voices.filter((v) => /^en(-|_|$)/i.test(v.lang));
  for (const pattern of PREFERRED_VOICES) {
    const match = english.find((v) => pattern.test(v.name));
    if (match) return match;
  }
  return english.find((v) => /en-GB/i.test(v.lang)) ?? english[0] ?? null;
}

function speakWithBrowser(text, urgent) {
  return new Promise((resolve) => {
    if (typeof speechSynthesis === 'undefined') { resolve(); return; }
    try {
      const utterance = new SpeechSynthesisUtterance(text);
      const voice = bestBrowserVoice();
      if (voice) { utterance.voice = voice; utterance.lang = voice.lang; } else utterance.lang = 'en-GB';
      utterance.rate = urgent ? 1.02 : 0.98;
      utterance.onend = resolve;
      utterance.onerror = resolve;
      speechSynthesis.speak(utterance);
    } catch { resolve(); }
  });
}

async function elevenLabsAudio(text, urgent) {
  if (tts.available === false) return null;
  const key = `${urgent ? 1 : 0}|${text}`;
  if (tts.cache.has(key)) return tts.cache.get(key);
  const controller = new AbortController();
  // An urgent warning cannot wait for the network: six seconds, as on iOS.
  const timer = setTimeout(() => controller.abort(), urgent ? 6000 : 15000);
  try {
    const response = await fetch(TTS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, urgent }),
      signal: controller.signal,
    });
    if ([404, 405, 501, 503].includes(response.status)) {
      tts.available = false;    // not configured here; stop asking
      return null;
    }
    if (!response.ok) return null;
    tts.available = true;
    const url = URL.createObjectURL(await response.blob());
    tts.cache.set(key, url);
    return url;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function playUrl(url) {
  return new Promise((resolve, reject) => {
    const audio = new Audio(url);
    tts.audio = audio;
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error('audio failed'));
    audio.play().catch(reject);
  });
}

async function pump() {
  if (tts.busy) return;
  tts.busy = true;
  const generation = tts.generation;
  // A loop belongs to one generation. Once stop() bumps it, this loop exits
  // without touching the queue or the busy flag, which now belong to the next.
  const stale = () => generation !== tts.generation;
  while (tts.queue.length) {
    const { text, urgent } = tts.queue.shift();
    const url = await elevenLabsAudio(text, urgent);
    if (stale()) return;
    try {
      if (url) await playUrl(url); else await speakWithBrowser(text, urgent);
    } catch {
      if (stale()) return;
      await speakWithBrowser(text, urgent);
    }
    if (stale()) return;
  }
  tts.audio = null;
  tts.busy = false;
}

export const Speech = {
  speak(text, { urgent = false } = {}) {
    if (!text) return;
    if (urgent) this.stop();
    tts.queue.push({ text: String(text), urgent });
    pump();
  },
  stop() {
    tts.generation += 1;
    tts.queue = [];
    try { tts.audio?.pause(); } catch { /* ignore */ }
    tts.audio = null;
    try { speechSynthesis?.cancel(); } catch { /* ignore */ }
    tts.busy = false;
  },
  /** Which voice is in use, for Settings. */
  get provider() {
    if (tts.available === true) return 'ElevenLabs';
    const voice = bestBrowserVoice();
    return voice ? `Device voice (${voice.name})` : 'Device voice';
  },
};

// Voices load asynchronously in Chrome; ask early so the first warning has one.
try { speechSynthesis?.getVoices(); } catch { /* ignore */ }

// ── Geolocation ────────────────────────────────────────────────────────────

export const Location = {
  async current() {
    const native = plugin('Geolocation');
    try {
      if (native) {
        const position = await native.getCurrentPosition({ timeout: 8000 });
        return { latitude: position.coords.latitude, longitude: position.coords.longitude };
      }
      if (navigator.geolocation) {
        return await new Promise((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
            reject,
            { timeout: 8000 },
          );
        });
      }
    } catch { /* declined, timed out, or unavailable */ }
    return null;
  },
};

// ── Notifications ──────────────────────────────────────────────────────────

export const Notifications = {
  async request() {
    const native = plugin('LocalNotifications');
    if (!native) return false;
    try {
      const result = await native.requestPermissions();
      return result?.display === 'granted';
    } catch { return false; }
  },
  async post({ title, body }) {
    const native = plugin('LocalNotifications');
    if (!native) return;
    try {
      await native.schedule({
        notifications: [{
          title,
          body,
          // A stable-ish id derived from the clock: two assessments a second
          // apart should not collapse into one notification.
          id: Math.floor(Date.now() / 1000) % 2_000_000_000,
          schedule: { at: new Date(Date.now() + 200) },
        }],
      });
    } catch { /* declined */ }
  },
};

// ── Share ──────────────────────────────────────────────────────────────────

export const Share = {
  async send({ title, text, url }) {
    const native = plugin('Share');
    try {
      if (native) { await native.share({ title, text, url }); return true; }
      if (navigator.share) { await navigator.share({ title, text, url }); return true; }
      await navigator.clipboard?.writeText([text, url].filter(Boolean).join('\n'));
      return true;
    } catch { return false; }
  },
};

// ── Camera ─────────────────────────────────────────────────────────────────

export const Camera = {
  async take() {
    const native = plugin('Camera');
    if (native) {
      try {
        const photo = await native.getPhoto({
          quality: 82,
          resultType: 'dataUrl',
          source: 'PROMPT',
          // 2048 is plenty to see a crack width and small enough that a hundred
          // photographs do not fill somebody's phone.
          width: 2048,
        });
        return photo?.dataUrl ?? null;
      } catch { return null; }
    }
    // In a browser, an ordinary file input does the same job.
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.capture = 'environment';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) { resolve(null); return; }
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      };
      input.click();
    });
  },
};

// ── Status bar ─────────────────────────────────────────────────────────────

export async function configureChrome() {
  const status = plugin('StatusBar');
  if (status) {
    try {
      await status.setStyle({ style: 'DARK' });
      await status.setBackgroundColor({ color: '#0a1324' });
    } catch { /* not every platform supports it */ }
  }
  const splash = plugin('SplashScreen');
  if (splash) {
    try { await splash.hide(); } catch { /* ignore */ }
  }
}

// ── Network ────────────────────────────────────────────────────────────────

export const Network = {
  get online() { return navigator.onLine !== false; },
  onChange(handler) {
    const fire = () => handler(this.online);
    window.addEventListener('online', fire);
    window.addEventListener('offline', fire);
    return () => {
      window.removeEventListener('online', fire);
      window.removeEventListener('offline', fire);
    };
  },
};
