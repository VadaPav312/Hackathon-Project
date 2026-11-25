// The grounded prompt and the grounding check, ported from
// SeismicKit/Sources/SeismicServices/AIAnalyst.swift so the browser and the
// iPhone hold a model to exactly the same rule: it may explain the
// measurements, it may not invent one.
//
// Pure functions with no Firebase in them, so `npm test` covers them offline.

export const TASKS = {
  assessmentNarrative: {
    words: 180,
    // Longer write-ups prefer the larger cloud model, and fall back to the
    // device when there is no signal.
    prefersOnDevice: false,
    brief: 'Write a single paragraph explaining what changed, what it means and what '
      + 'the person should do next. Name the single strongest piece of evidence and '
      + 'say what would change the conclusion.',
  },
  spokenGuidance: {
    words: 45,
    // On the critical path, short, and the network is the first thing an
    // earthquake takes away: the device goes first.
    prefersOnDevice: true,
    brief: 'This answer will be spoken aloud during or immediately after an earthquake. '
      + 'Write at most two short sentences. Say what to do first. Use no numbers unless '
      + 'a number changes the action.',
  },
  question: {
    words: 90,
    prefersOnDevice: true,
    brief: 'Answer the person\'s question directly in one short paragraph, using only the '
      + 'facts. If the facts cannot answer it, say what would.',
  },
};

const COMMON = `You are the structural analyst inside SEISMIC, an earthquake safety app. \
You explain measurements to a person who is standing outside a building \
wondering whether it is safe to go back in.

Rules, in order of importance:
1. Use only the facts supplied below. Never introduce a number, a date, a \
material, a code reference or a building name that is not in them.
2. Never contradict a stated constraint. The safety verdict has already \
been computed from the evidence; you are explaining it, not revising it.
3. Never tell anyone a building is safe to occupy. You are not an inspection.
4. If the evidence is thin or contradictory, say so plainly.
5. Write in plain English, in complete sentences. No bullet points, \
no headings, no markdown, no emoji.
6. Do not begin with a preamble. Start with the substance.
7. Write every number in digits, exactly as it appears in the facts (for example 0.427 s or 16.5 %). Never spell a number out in words.`;

export function systemPrompt(task) {
  return `${COMMON}\n\n${TASKS[task].brief}`;
}

export function userPrompt({ task, subject, facts, constraints = [], question }) {
  const lines = [`SUBJECT: ${subject}`, '', 'FACTS (the only information you have):'];
  if (!facts.length) lines.push('- none were measured');
  for (const f of facts) lines.push(`- ${f.label}: ${f.value}  [${f.source ?? 'measured'}]`);
  if (constraints.length) {
    lines.push('', 'CONSTRAINTS (must not be contradicted):');
    for (const c of constraints) lines.push(`- ${c}`);
  }
  lines.push('', `TASK: ${question}`, `Answer in at most ${TASKS[task].words} words.`);
  return lines.join('\n');
}

const BENIGN = new Set(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '100']);

export function numericTokens(text) {
  return (String(text).match(/\d[\d.]*/g) ?? []).map((t) => t.replace(/\.+$/, ''));
}

// A number written out in words would slip past a digits-only check, so any
// spelled-out number above ten, or a spelled decimal ("zero point four"), fails.
const SPELLED = /\b(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b|\bpoint (zero|one|two|three|four|five|six|seven|eight|nine)\b/i;

export function hasSpelledNumbers(text) {
  return SPELLED.test(String(text));
}

/** True when every number in the answer was in the facts, constraints or subject. */
export function passesGrounding(answer, request) {
  if (hasSpelledNumbers(answer)) return false;
  const supplied = new Set(
    [...request.facts.map((f) => f.value), ...(request.constraints ?? []), request.subject]
      .flatMap(numericTokens),
  );
  for (const token of numericTokens(answer)) {
    if (BENIGN.has(token) || supplied.has(token)) continue;
    // A rounded restatement is fine: 0.94 for 0.9412, 12 for 12.4.
    if ([...supplied].some((s) => s.startsWith(token) || token.startsWith(s))) continue;
    return false;
  }
  return true;
}

/**
 * Where to run a prompt, as a Firebase AI Logic InferenceMode name.
 *
 * Offline there is only one place it can run. Otherwise short, urgent tasks go
 * to the device first and longer write-ups to the cloud first, each with the
 * other as the fallback. A prompt too long for the on-device context window
 * (Gemini Nano in Chrome) skips the device.
 */
export function chooseMode(task, { online, promptLength }) {
  if (!online) return 'ONLY_ON_DEVICE';
  if (promptLength > 24_000) return 'ONLY_IN_CLOUD';
  return TASKS[task].prefersOnDevice ? 'PREFER_ON_DEVICE' : 'PREFER_IN_CLOUD';
}

/** The answer when no model is available or one invented a figure. */
export function writtenNarrative({ subject, facts, constraints = [] }) {
  const verdict = constraints[0] ?? 'No verdict has been computed.';
  const evidence = facts.slice(0, 3).map((f) => `${f.label.toLowerCase()} ${f.value}`).join(', ');
  return `${verdict} For ${subject}, the measurements are ${evidence || 'not yet available'}. `
    + 'This paragraph was assembled from the measurements rather than written by a model, '
    + 'and it is not an inspection: a qualified engineer should look at anything that changed.';
}
