import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  passesGrounding, chooseMode, userPrompt, systemPrompt, writtenNarrative,
} from '../www/js/ai/grounding.js';

const request = {
  task: 'assessmentNarrative',
  subject: 'Test Tower',
  facts: [{ label: 'Period before', value: '0.912 s' }, { label: 'Period after', value: '1.043 s' }],
  constraints: ['The verdict is RESTRICTED USE.'],
  question: 'Explain what changed.',
};

test('accepts an answer that only restates supplied numbers', () => {
  assert.ok(passesGrounding('The period moved from 0.912 s to 1.043 s.', request));
});

test('accepts a rounded restatement', () => {
  assert.ok(passesGrounding('It lengthened to about 1.04 seconds.', request));
});

test('rejects an invented measurement', () => {
  assert.equal(passesGrounding('Peak drift reached 3.7 per cent.', request), false);
});

test('offline means the device only', () => {
  assert.equal(chooseMode('assessmentNarrative', { online: false, promptLength: 100 }), 'ONLY_ON_DEVICE');
});

test('urgent tasks prefer the device, long write-ups prefer the cloud', () => {
  assert.equal(chooseMode('spokenGuidance', { online: true, promptLength: 100 }), 'PREFER_ON_DEVICE');
  assert.equal(chooseMode('assessmentNarrative', { online: true, promptLength: 100 }), 'PREFER_IN_CLOUD');
});

test('a prompt too long for the device goes to the cloud', () => {
  assert.equal(chooseMode('question', { online: true, promptLength: 50_000 }), 'ONLY_IN_CLOUD');
});

test('the prompt carries every fact and the verdict', () => {
  const text = userPrompt(request);
  assert.match(text, /0\.912 s/);
  assert.match(text, /RESTRICTED USE/);
  assert.match(systemPrompt('spokenGuidance'), /spoken aloud/);
});

test('the written fallback is itself grounded', () => {
  assert.ok(passesGrounding(writtenNarrative(request), request));
});

test('a number spelled out in words cannot slip past the check', () => {
  assert.equal(passesGrounding('The period rose by sixteen and a half percent.', request), false);
  assert.equal(passesGrounding('It moved from zero point nine one two seconds.', request), false);
  assert.ok(passesGrounding('One sensor disagreed, and two agreed.', request));
});
