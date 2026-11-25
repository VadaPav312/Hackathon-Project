// The analyst panel: a plain-language explanation of an assessment, and a box
// to ask it a question, with the place each answer ran shown beside it.

import { el, panel, button, field, pill } from './dom.js';
import { askAnalyst } from '../ai/hybrid.js';
import { Speech } from '../platform.js';

const SOURCE = {
  ON_DEVICE: { label: 'On-device', tone: 'green' },
  IN_CLOUD: { label: 'Cloud', tone: 'accent' },
  WRITTEN: { label: 'No model', tone: 'amber' },
};

/** The grounded request for one assessment. Every number here was measured. */
export function assessmentRequest(assessment, building, verdict) {
  const facts = [
    { label: 'Period change', value: `${(assessment.periodChangePercent ?? 0).toFixed(1)} %` },
    { label: 'Peak inter-storey drift', value: `${((assessment.maximumDrift ?? 0) * 100).toFixed(2)} %` },
    { label: 'Confidence in the reading', value: `${Math.round((assessment.confidence ?? 0) * 100)} %` },
  ];
  if (assessment.periodBefore) facts.push({ label: 'Period before', value: `${assessment.periodBefore.toFixed(3)} s` });
  if (assessment.periodAfter) facts.push({ label: 'Period after', value: `${assessment.periodAfter.toFixed(3)} s` });
  if (building?.system) facts.push({ label: 'Structural system', value: String(building.system), source: 'library' });
  return {
    subject: building?.name ?? 'This building',
    facts,
    constraints: [`The verdict is ${verdict.label.toUpperCase()}: ${verdict.meaning}`],
  };
}

export function analystPanel(assessment, building, verdict) {
  const base = assessmentRequest(assessment, building, verdict);
  const answer = el('p.body.prose', { text: 'Thinking…' });
  const badge = el('.row-inline', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } });
  const note = el('p.caption');
  let lastText = '';

  const show = (result) => {
    const s = SOURCE[String(result.source).toUpperCase()] ?? SOURCE.IN_CLOUD;
    lastText = result.text;
    answer.textContent = result.text;
    badge.replaceChildren(pill(s.label, s.tone), pill(result.model), pill(result.mode.replaceAll('_', ' ').toLowerCase()));
    note.textContent = result.note;
  };

  const run = async (task, question) => {
    answer.textContent = 'Thinking…';
    badge.replaceChildren();
    note.textContent = '';
    try {
      show(await askAnalyst({ ...base, task, question }));
    } catch (error) {
      // Never take the Assess screen down over the explanation panel.
      console.warn('[Seismic] analyst panel', error);
      answer.textContent = 'The explanation could not be shown. The verdict and evidence below are unaffected.';
    }
  };

  const { wrapper, input } = field('Ask about this building', {
    placeholder: 'Can I go back in to get my medication?',
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && input.value.trim()) run('question', input.value.trim());
  });

  queueMicrotask(() => run('assessmentNarrative', 'Explain what changed and what to do next.'));

  const node = panel('What this means', [
    badge,
    answer,
    note,
    wrapper,
    el('.stack', { style: { gap: '8px' } }, [
      button('Ask', () => input.value.trim() && run('question', input.value.trim()),
        { kind: 'secondary', block: true, iconName: 'analysis' }),
      button('What do I do right now?', () => run('spokenGuidance', 'What should I do right now?')
        .then(() => Speech.speak(lastText, { urgent: true })),
      { kind: 'secondary', block: true, iconName: 'wave' }),
    ]),
    el('p.caption', {
      text: 'Firebase AI Logic runs each question on this device with Gemini Nano when Chrome has it, '
        + 'and in the cloud with Gemini when it does not. Urgent, short questions try the device first; '
        + 'the longer explanation tries the cloud first. Offline, only the device is used. Either way, '
        + 'an answer that contains a number nobody measured is thrown away.',
    }),
  ], { iconName: 'analysis' });
  node.id = 'analyst-panel';
  return node;
}
