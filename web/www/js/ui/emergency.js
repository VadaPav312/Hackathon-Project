// The phone calls emergency services, and does not.
//
// A port of Seismic/App/EmergencyCall.swift and EmergencyCallView.swift. A node
// that has just declared an earthquake knows the address, the height, the
// construction, whether anyone was home and which utilities are already off,
// so the app places the call and reads the report out.
//
// There is no `tel:` URL anywhere in this file. Every stage is a timer and
// every dispatcher line is a script; the banner saying so is the first element
// on the screen and cannot be dismissed. The *report* is real — assembled from
// the actual event, the actual building, and only those actuators whose
// shutoff was physically confirmed.

import { el, icon, setChildren } from './dom.js';
import { Speech, Haptics } from '../platform.js';

const STAGE_LABELS = {
  dialling: 'Dialling',
  ringing: 'Ringing',
  connected: 'Connected',
  reporting: 'Reporting',
  acknowledged: 'Report received',
  ended: 'Call ended',
};

export function emergencyNumber() {
  const region = (navigator.language || 'en-US').split('-')[1]?.toUpperCase();
  switch (region) {
    case 'US': case 'CA': return '911';
    case 'GB': case 'IE': return '999';
    case 'AU': return '000';
    case 'NZ': return '111';
    case 'IN': return '112';
    case 'JP': return '119';
    default: return '112';
  }
}

class EmergencyCall {
  constructor() {
    this.stage = null;
    this.transcript = [];
    this.startedAt = null;
    this.currentLine = null;
    this.timers = [];
    this.listeners = new Set();
  }

  get isActive() { return this.stage !== null && this.stage !== 'ended'; }

  on(handler) { this.listeners.add(handler); return () => this.listeners.delete(handler); }
  changed() { for (const handler of this.listeners) handler(this); }

  place(report) {
    this.cancel();
    this.stage = 'dialling';
    this.startedAt = Date.now();
    this.transcript = [];
    this.changed();

    const at = (ms, fn) => this.timers.push(setTimeout(fn, ms));
    let t = 1400;
    at(t, () => { this.stage = 'ringing'; this.changed(); });
    t += 2600;
    at(t, () => {
      this.stage = 'connected';
      this.say('dispatcher', 'Emergency services. What is your emergency?');
    });
    t += 1600;
    at(t, () => { this.stage = 'reporting'; this.changed(); });
    for (const sentence of report) {
      at(t, () => this.say('app', sentence));
      t += Math.min(6000, 1200 + (sentence.length / 16) * 1000);
    }
    at(t, () => {
      this.stage = 'acknowledged';
      this.say('dispatcher', 'Understood. Units are being dispatched to that address. Stay on '
        + 'the line if you are able to.');
    });
    this.ticker = setInterval(() => this.changed(), 1000);
  }

  hangUp() {
    this.cancel();
    this.stage = 'ended';
    this.currentLine = null;
    this.changed();
  }

  dismiss() {
    this.cancel();
    this.stage = null;
    this.transcript = [];
    this.startedAt = null;
    this.changed();
  }

  cancel() {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    clearInterval(this.ticker);
    this.currentLine = null;
  }

  say(speaker, text) {
    const utterance = { id: `u-${Date.now()}-${this.transcript.length}`, speaker, text };
    this.transcript.push(utterance);
    this.currentLine = utterance.id;
    if (speaker === 'app') Speech.speak(text, { urgent: false });
    this.changed();
  }

  get elapsed() { return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0; }
  get stageLabel() { return STAGE_LABELS[this.stage] ?? ''; }
}

export const emergencyCall = new EmergencyCall();

const MATERIALS = {
  reinforcedConcrete: 'reinforced concrete',
  steel: 'steel',
  timber: 'timber',
  masonry: 'masonry',
  unreinforcedMasonry: 'unreinforced masonry',
  hybrid: 'mixed construction',
};

const list = (items) => (items.length > 1
  ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
  : items[0] ?? '');

/**
 * The report, from the actual event. Only actuators whose shutoff was
 * physically confirmed are reported as off — telling a dispatcher the power
 * is off when it might not be is how a firefighter gets hurt.
 */
export function buildReport({ event, building, occupied, householdSize, actuators }) {
  const lines = [];
  const place = building
    ? `${building.name}, ${building.address && building.address !== 'The one you are in'
      ? building.address
      : `latitude ${building.latitude?.toFixed(5)}, longitude ${building.longitude?.toFixed(5)}`}`
    : 'an address this device could not determine';
  lines.push(`This is an automated report from a seismic monitor at ${place}. This is not a `
    + 'person speaking.');
  if (building?.latitude !== undefined && building?.address
      && building.address !== 'The one you are in') {
    lines.push(`Coordinates are ${building.latitude.toFixed(5)}, ${building.longitude.toFixed(5)}.`);
  }
  if (event.magnitude) {
    lines.push(`An earthquake of estimated magnitude ${event.magnitude.toFixed(1)} was detected `
      + 'by three independent sensors.');
  } else {
    lines.push('An earthquake was detected by three independent sensors.');
  }
  if (building) {
    const age = building.yearBuilt ? ` Built in ${building.yearBuilt}.` : '';
    lines.push(`The building is ${building.storeyCount} storeys of `
      + `${MATERIALS[building.material] ?? 'unknown construction'}.${age}`);
  }
  if (occupied !== null && occupied !== undefined) {
    if (occupied && householdSize > 0) {
      lines.push(`${householdSize} ${householdSize === 1 ? 'person is' : 'people are'} registered `
        + 'as living here and the building was occupied at the time.');
    } else if (occupied) {
      lines.push('The building was occupied at the time.');
    } else {
      lines.push('The building was recorded as unoccupied at the time, though that cannot be '
        + 'confirmed.');
    }
  }
  const labels = { power: 'building power', water: 'the water main', gas: 'the gas supply' };
  const confirmed = Object.entries(actuators ?? {})
    .filter(([, state]) => state === 'confirmed').map(([k]) => labels[k] ?? k).sort();
  if (confirmed.length) {
    lines.push(`The following have been automatically shut off and physically confirmed: `
      + `${list(confirmed)}.`);
  }
  const failed = Object.entries(actuators ?? {})
    .filter(([, state]) => state === 'failed').map(([k]) => labels[k] ?? k).sort();
  if (failed.length) {
    lines.push(`Treat ${list(failed)} as still live. The shutoff could not be confirmed.`);
  }
  lines.push('A structural assessment of this building will follow within a minute of the '
    + 'shaking stopping. End of automated report.');
  return lines;
}

// ── The call screen ────────────────────────────────────────────────────────

let callNode = null;

/** Shows the full call screen only when no takeover is up to fold it into. */
export function syncCallScreen({ takeoverVisible }) {
  const call = emergencyCall;
  if (!call.stage || takeoverVisible) {
    callNode?.remove();
    callNode = null;
    return;
  }
  if (!callNode) {
    callNode = el('.call', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Simulated emergency call' });
    document.body.append(callNode);
  }
  const transcriptNode = el('.call-transcript');
  const total = Math.floor(call.elapsed);
  setChildren(callNode, el('.call-inner', {}, [
    el('.call-banner', {}, [
      icon('warning', { size: 18 }),
      el('div', {}, [
        el('strong', { text: 'SIMULATED CALL' }),
        'No call is being placed. Nothing is dialled and nobody is listening. The report itself '
          + 'is real — it is built from this event.',
      ]),
    ]),
    el('.call-header', {}, [
      el('.ring', {}, [icon('phone', { size: 34, stroke: 2 })]),
      el('h2.title', { text: 'Emergency services' }),
      el('.mono', { text: emergencyNumber(), style: { fontSize: '1.6rem', color: 'var(--text-secondary)' } }),
      el('.body', {
        text: `${call.stageLabel}${total >= 1 ? ` · ${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}` : ''}`,
      }),
    ]),
    transcriptNode,
    el('.stack-tight', {}, [
      call.stage === 'ended'
        ? el('button.btn.btn-secondary.block', {
          type: 'button', style: { minHeight: '56px' }, on: { click: () => call.dismiss() },
        }, 'Close')
        : el('button.btn-hangup', {
          type: 'button',
          on: { click: () => { Haptics.selection(); Speech.stop(); call.hangUp(); } },
        }, 'End call'),
      el('p.caption.center', { text: 'Ending this changes nothing outside the app.' }),
    ]),
  ]));
  for (const utterance of call.transcript) {
    transcriptNode.append(el(`.utterance.${utterance.speaker}${utterance.id === call.currentLine ? '.current' : ''}`, {}, [
      el('.who', { text: utterance.speaker === 'app' ? 'SEISMIC' : 'DISPATCHER' }),
      el('.said', { text: utterance.text }),
    ]));
  }
  requestAnimationFrame(() => { transcriptNode.scrollTop = transcriptNode.scrollHeight; });
}
