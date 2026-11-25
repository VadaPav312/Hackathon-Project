// Text to speech for the web build, through ElevenLabs.
//
// A Vercel serverless function, so the ElevenLabs key stays on the server.
// The website is public and so is its source; a key shipped to the browser
// would be copied and spent by strangers within days. The browser posts text
// here and gets MP3 back.
//
// Configure in Vercel → Project → Settings → Environment Variables:
//   ELEVENLABS_API_KEY   required
//   ELEVENLABS_VOICE_ID  optional (defaults to the same voice as the iOS app)
//
// Without a key it answers 503 and the browser falls back to its own voice.

const DEFAULT_VOICE = 'JBFqnCBsd6RMkjVDRZzb';   // the iOS app's default voice
const MODEL = 'eleven_turbo_v2_5';              // lowest latency, as on iOS
const MAX_CHARS = 600;

// Best-effort abuse limits. Per server instance, which is enough to stop a
// script from draining the account through a public endpoint.
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 60;
const hits = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > MAX_PER_WINDOW;
}

function sameSite(req) {
  const host = req.headers.host ?? '';
  const source = req.headers.origin ?? req.headers.referer ?? '';
  if (!source) return false;
  try {
    const { host: from, hostname } = new URL(source);
    return from === host || hostname === 'localhost' || hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function render(text, voice, key, urgent) {
  return fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({
      text,
      model_id: MODEL,
      // Steadier when urgent, a little warmer otherwise, matching iOS.
      voice_settings: { stability: urgent ? 0.75 : 0.5, similarity_boost: 0.7, use_speaker_boost: true },
    }),
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'POST only' });
  }
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return res.status(503).json({ error: 'ElevenLabs is not configured' });
  if (!sameSite(req)) return res.status(403).json({ error: 'Same-site requests only' });

  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || 'unknown';
  if (rateLimited(ip)) return res.status(429).json({ error: 'Too many requests' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const text = String(body?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
  if (!text) return res.status(400).json({ error: 'No text' });
  const urgent = Boolean(body?.urgent);

  try {
    const voice = process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE;
    let upstream = await render(text, voice, key, urgent);
    // A voice the plan is not entitled to: retry once with the default voice.
    if (upstream.status === 402 && voice !== DEFAULT_VOICE) {
      upstream = await render(text, DEFAULT_VOICE, key, urgent);
    }
    if (!upstream.ok) {
      // ElevenLabs explains its refusals (bad voice id, quota, permission);
      // pass the reason on so it can be fixed. It never contains the key.
      let reason = '';
      try {
        const detail = (await upstream.json())?.detail;
        reason = typeof detail === 'string' ? detail : (detail?.message ?? detail?.status ?? '');
      } catch { /* not JSON */ }
      return res.status(502).json({ error: `ElevenLabs answered ${upstream.status}`, reason: String(reason).slice(0, 300) });
    }
    const audio = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.status(200).send(audio);
  } catch (error) {
    return res.status(502).json({ error: 'ElevenLabs could not be reached' });
  }
};
