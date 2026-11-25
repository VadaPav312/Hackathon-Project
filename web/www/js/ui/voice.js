// Out-loud commands, through the browser's own speech recognition.
//
// The same idea as Seismic/Audio/VoiceIO.swift: "show the map", "is it safe",
// "test earthquake". A command that moves something physical needs a tap as
// well as a word, because a misheard sentence must never close a water main.
// Where the browser has no recognition (Firefox, some Safari builds) the
// microphone button simply is not shown.

import { el, button, sheet, notice } from './dom.js';
import { Speech, Haptics } from '../platform.js';
import { store } from '../state.js';
import { Command } from '../device/firmware.js';

const Recognition = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

const PLACES = [
  [/\b(home)\b/, 'home'],
  [/\b(monitor|trace|seismograph)\b/, 'monitor'],
  [/\b(simulat\w*)\b/, 'simulator'],
  [/\b(map)\b/, 'map'],
  [/\b(assess\w*|verdict)\b/, 'assess'],
  [/\b(hardware|device|node|arduino|board)\b/, 'device'],
  [/\b(sensors?|channels?|vote)\b/, 'channels'],
  [/\b(analys\w*|analyz\w*|spectrum)\b/, 'analysis'],
  [/\b(library|buildings?)\b/, 'library'],
  [/\b(feed|earthquakes)\b/, 'feed'],
  [/\b(prepar\w*|checklist)\b/, 'prepare'],
  [/\b(household|family)\b/, 'household'],
  [/\b(network|triangulat\w*)\b/, 'network'],
  [/\b(shake table)\b/, 'shakeTable'],
  [/\b(settings)\b/, 'settings'],
];

class Voice {
  constructor() {
    this.context = null;
    this.listening = false;
  }

  get isSupported() { return Boolean(Recognition); }

  attach(context) { this.context = context; }

  listen() {
    if (!Recognition || this.listening) return;
    const recognition = new Recognition();
    recognition.lang = navigator.language || 'en-GB';
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;
    this.listening = true;
    const button = document.getElementById('voice-button');
    button?.classList.add('listening');
    button?.style.setProperty('color', 'var(--verdict-amber)');
    Haptics.selection();

    recognition.onresult = (event) => {
      const alternatives = Array.from(event.results[0] ?? []).map((r) => r.transcript.toLowerCase());
      this.perform(alternatives);
    };
    recognition.onerror = (event) => {
      if (event.error === 'not-allowed') {
        Speech.speak('The microphone is not allowed for this page.');
      }
    };
    recognition.onend = () => {
      this.listening = false;
      button?.classList.remove('listening');
      button?.style.removeProperty('color');
    };
    try { recognition.start(); } catch { this.listening = false; }
  }

  /** Interprets the first alternative that means something. */
  perform(alternatives) {
    const { navigate, link } = this.context ?? {};
    for (const text of alternatives) {
      if (/\b(is it safe|status|read (the )?assessment|verdict)\b/.test(text)) {
        navigate?.('assess');
        const assessment = store.latestAssessment;
        Speech.speak(assessment
          ? `${{ safe: 'Safe to occupy', caution: 'Restricted use', unsafe: 'Do not occupy' }[assessment.verdict] ?? 'Not yet assessed'}. `
            + `The period changed by ${(assessment.periodChangePercent ?? 0).toFixed(1)} per cent.`
          : 'There is no assessment yet. The building has not been shaken since the baseline was taken.');
        return;
      }
      if (/\b(test earthquake|run a drill|drill)\b/.test(text)) {
        this.confirm('Run the node\'s test earthquake?', () => link.send(Command.drill));
        return;
      }
      if (/\b(cut|shut off|turn off) (the )?power\b/.test(text)) {
        this.confirm('Cut the building power on the node?', () => link.send(Command.power(false)));
        return;
      }
      if (/\b(close|shut) (the )?water\b/.test(text)) {
        this.confirm('Close the water main on the node?', () => link.send(Command.water(true)));
        return;
      }
      if (/\b(arm)\b/.test(text) && !/disarm/.test(text)) { link.send(Command.arm); Speech.speak('Armed.'); return; }
      if (/\bdisarm\b/.test(text)) { link.send(Command.disarm); Speech.speak('Disarmed.'); return; }
      for (const [pattern, section] of PLACES) {
        if (pattern.test(text)) { navigate?.(section); return; }
      }
    }
    Speech.speak(`I heard "${alternatives[0] ?? 'nothing'}", which is not a command I know. Try "show the map" or "is it safe".`);
  }

  confirm(question, action) {
    Speech.speak(`${question} Tap to confirm.`);
    const close = sheet('Confirm out loud command', [
      el('p.body', { text: question }),
      notice('warning', 'This moves something physical',
        'So it needs a tap as well as a word. A misheard sentence must never close a water main.'),
      button('Do it', () => { close(); action(); }, { block: true }),
      button('Cancel', () => close(), { kind: 'secondary', block: true }),
    ]);
  }
}

export const voice = new Voice();
