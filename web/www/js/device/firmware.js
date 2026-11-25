// The wire protocol the Arduino node actually speaks.
//
// A line-for-line port of SeismicKit/Sources/SeismicDevice/FirmwareProtocol.swift,
// FirmwareRecording.swift, BluetoothSerial.swift and FirmwareNarrator.swift, so
// the browser and the phone agree with the board in exactly the same way.
// Newline-delimited JSON inbound, plain text outbound, over one serial link.
//
// Kept free of any transport so every message the firmware can emit is
// testable in Node against a string literal copied from the serial monitor.

export const GRAVITY = 9.80665;

// ── Node state ─────────────────────────────────────────────────────────────

export const NODE_STATES = [
  'boot', 'calibrating', 'monitoring', 'disarmed',
  'triggered', 'acting', 'recording', 'assessing', 'verdict',
];

export const NODE_STATE_LABELS = {
  boot: 'Starting',
  calibrating: 'Calibrating',
  monitoring: 'Armed',
  disarmed: 'Disarmed',
  triggered: 'Event declared',
  acting: 'Acting',
  recording: 'Recording',
  assessing: 'Measuring',
  verdict: 'Verdict',
};

export const isArmedState = (state) => state === 'monitoring';
export const isEventState = (state) =>
  state === 'triggered' || state === 'acting' || state === 'recording' || state === 'assessing';

export const ACTUATOR_STATES = ['idle', 'commanded', 'confirmed', 'failed'];
export const ACTUATOR_STATE_LABELS = {
  idle: 'Ready',
  commanded: 'Commanded',
  confirmed: 'Physically confirmed',
  failed: 'Failed',
};

/** The two the node has. There is no third that is present-but-disabled. */
export const FIRMWARE_ACTUATORS = {
  power: { label: 'Building power', icon: 'bolt', plain: "the building's power" },
  water: { label: 'Water main', icon: 'drop', plain: 'the water main' },
};

export const PHASES = ['calibrating', 'monitoring', 'disarmed', 'warning', 'acting',
  'recording', 'assessing', 'verdict'];

export const PHASE_LABELS = {
  calibrating: 'Calibrating',
  monitoring: 'Monitoring',
  disarmed: 'Disarmed',
  warning: 'Warning',
  acting: 'Acting',
  recording: 'Recording',
  assessing: 'Measuring the building',
  verdict: 'Verdict',
};

// ── Votes ──────────────────────────────────────────────────────────────────

export const VOTES_REQUIRED = 2;

export function votes(accelerometer = false, tilt = false, sound = false) {
  return { accelerometer: Boolean(accelerometer), tilt: Boolean(tilt), sound: Boolean(sound) };
}

export function voteCount(v) {
  return (v.accelerometer ? 1 : 0) + (v.tilt ? 1 : 0) + (v.sound ? 1 : 0);
}

export const isDeclared = (v) => voteCount(v) >= VOTES_REQUIRED;

/** "1 of 3 — not declared" is the moment somebody understands the vote. */
export function voteSummary(v) {
  const count = voteCount(v);
  if (count === 0) return 'No channel is voting';
  if (count >= VOTES_REQUIRED) return `${count} of 3 — event declared`;
  return `${count} of 3 — not declared`;
}

export const sameVotes = (a, b) => Boolean(a && b)
  && a.accelerometer === b.accelerometer && a.tilt === b.tilt && a.sound === b.sound;

// ── Verdicts ───────────────────────────────────────────────────────────────

/** G, A, R. Anything else is "needs inspection", never green. */
export function verdictFromLetter(letter) {
  switch (String(letter ?? '').toUpperCase()) {
    case 'G': return 'green';
    case 'A': return 'amber';
    case 'R': return 'red';
    default: return 'needsInspection';
  }
}

export const VERDICT_PLACARDS = {
  green: 'APPEARS SAFE',
  amber: 'LIMITED USE',
  red: 'DO NOT ENTER',
  needsInspection: 'NEEDS INSPECTION',
};

export const VERDICT_TONES = { green: 'green', amber: 'amber', red: 'red', needsInspection: '' };

// ── Parsing ────────────────────────────────────────────────────────────────

/**
 * One line from the node, as a message object, or null for a line that is not
 * JSON at all. Anything that parses becomes a message even when its type is
 * unknown, because an unknown type is information and a dropped line is not.
 */
export function parseLine(line) {
  const trimmed = String(line ?? '').trim();
  if (!trimmed.startsWith('{')) return null;
  let object;
  try { object = JSON.parse(trimmed); } catch { return null; }
  if (!object || typeof object !== 'object' || typeof object.t !== 'string') return null;

  const int = (key, fallback = 0) => {
    const value = object[key];
    if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
    if (typeof value === 'string') {
      const parsed = parseInt(value, 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
  };
  const bool = (key) => int(key) !== 0;

  switch (object.t) {
    case 'boot':
      // Absent `mpu` is treated as present, so older firmware is not "broken".
      return { type: 'boot', hasAccelerometer: object.mpu === undefined || bool('mpu') };

    case 'tel':
      return {
        type: 'telemetry',
        telemetry: {
          state: NODE_STATES[int('st')] ?? 'boot',
          ratio: int('ratio', 100) / 100,
          temperatureCelsius: int('tmp') / 10,
          soundLevel: int('snd'),
          photoresistor: int('pho'),
          isTilted: bool('tilt'),
          isOccupied: bool('occ'),
          votes: votes(bool('va'), bool('vt'), bool('vs')),
          baselinePeriod: int('pb') / 1000,
          triggerThreshold: int('thr', 40) / 10,
        },
      };

    case 'acc':
      // `v` is the older single-magnitude form, kept so an un-reflashed board
      // still draws a trace.
      if (object.x === undefined && object.v !== undefined) {
        return { type: 'acceleration', x: int('v'), y: 0, z: 0, ratio: int('r', 100) / 100 };
      }
      return { type: 'acceleration', x: int('x'), y: int('y'), z: int('z'), ratio: int('r', 100) / 100 };

    case 'trig':
      return {
        type: 'triggered',
        ratio: int('ratio', 100) / 100,
        votes: votes(bool('va'), bool('vt'), bool('vs')),
        isDrill: bool('drill'),
      };

    case 'count':
      return { type: 'countdown', secondsRemaining: int('s') };

    case 'phase': {
      if (typeof object.p !== 'string') return null;
      if (!PHASES.includes(object.p)) {
        return { type: 'unrecognised', kind: `phase:${object.p}`, raw: trimmed };
      }
      return { type: 'phase', phase: object.p };
    }

    case 'act': {
      if (!FIRMWARE_ACTUATORS[object.dev]) return { type: 'unrecognised', kind: 'act', raw: trimmed };
      return { type: 'actuator', device: object.dev, state: ACTUATOR_STATES[int('st')] ?? 'idle' };
    }

    case 'verify': {
      if (!FIRMWARE_ACTUATORS[object.dev]) return { type: 'unrecognised', kind: 'verify', raw: trimmed };
      return {
        type: 'verification',
        device: object.dev,
        before: int('before'),
        after: int('after'),
        confirmed: bool('ok'),
      };
    }

    case 'recbegin':
      return { type: 'recordingBegan', sampleCount: int('n'), sampleRate: int('hz', 50) };

    case 'rec': {
      const samples = Array.isArray(object.d)
        ? object.d.filter((v) => typeof v === 'number' && Number.isFinite(v)).map((v) => Math.trunc(v))
        : [];
      return { type: 'recordingChunk', index: int('c'), samples, checksum: int('sum') };
    }

    case 'recend':
      return { type: 'recordingEnded' };

    case 'assess':
      return {
        type: 'assessment',
        assessment: {
          periodBefore: int('pb') / 1000,
          periodAfter: int('pa') / 1000,
          periodChangePercent: int('pct') / 10,
          peakGroundAcceleration: int('pga') / 1000,
          hasPermanentTilt: bool('tiltp'),
          powerCutConfirmed: bool('pwr'),
          verdict: verdictFromLetter(typeof object.verdict === 'string' ? object.verdict : 'G'),
        },
      };

    case 'cal':
      return {
        type: 'calibrated',
        gravity: int('grav'),
        soundBaseline: int('snd'),
        periodMilliseconds: int('per'),
      };

    case 'step':
      return { type: 'stepperProgress', percent: int('p'), degrees: int('deg') };

    case 'note':
      return { type: 'note', text: typeof object.m === 'string' ? object.m : '' };

    case 'err':
      return { type: 'error', text: typeof object.m === 'string' ? object.m : '' };

    case 'ack':
      return { type: 'acknowledged', command: typeof object.c === 'string' ? object.c : '' };

    default:
      return { type: 'unrecognised', kind: object.t, raw: trimmed };
  }
}

// ── Commands ───────────────────────────────────────────────────────────────

/**
 * Everything the app can ask the node to do. Each command is a plain object
 * `{ kind, value? }`; `wire()` gives the exact bytes `handleCommand` compares.
 */
export const Command = {
  drill: { kind: 'drill' },
  arm: { kind: 'arm' },
  disarm: { kind: 'disarm' },
  calibrate: { kind: 'calibrate' },
  reset: { kind: 'reset' },
  reboot: { kind: 'reboot' },
  resendRecording: { kind: 'resendRecording' },
  status: { kind: 'status' },
  beep: { kind: 'beep' },
  resendChunk: (index) => ({ kind: 'resendChunk', value: index }),
  power: (on) => ({ kind: 'power', value: Boolean(on) }),
  water: (closed) => ({ kind: 'water', value: Boolean(closed) }),
  triggerThreshold: (value) => ({ kind: 'triggerThreshold', value }),
  stepCount: (value) => ({ kind: 'stepCount', value }),
  stepDelay: (value) => ({ kind: 'stepDelay', value }),
  photoThreshold: (value) => ({ kind: 'photoThreshold', value }),
  stepperEnabled: (on) => ({ kind: 'stepperEnabled', value: Boolean(on) }),
};

export function wire(command) {
  switch (command.kind) {
    case 'drill': return 'DRILL';
    case 'arm': return 'ARM';
    case 'disarm': return 'DISARM';
    case 'calibrate': return 'CAL';
    case 'reset': return 'RESET';
    case 'reboot': return 'REBOOT';
    case 'resendRecording': return 'SEND';
    case 'resendChunk': return `REC:${command.value}`;
    case 'status': return 'STATUS';
    case 'power': return command.value ? 'PWR:0' : 'PWR:1';
    case 'water': return command.value ? 'WTR:1' : 'WTR:0';
    case 'beep': return 'BEEP';
    case 'triggerThreshold': return `THR:${Math.round(command.value * 10)}`;
    case 'stepCount': return `STEP:${Math.round(command.value)}`;
    case 'stepDelay': return `SPD:${Math.round(command.value)}`;
    case 'photoThreshold': return `PHO:${Math.round(command.value)}`;
    case 'stepperEnabled': return command.value ? 'YESTEP' : 'NOSTEP';
    default: throw new Error(`Unknown command ${command.kind}`);
  }
}

/** Whether this command moves a motor, and so must respect the 800 ms gap. */
export function movesMotor(command) {
  return ['water', 'power', 'drill', 'reset', 'calibrate'].includes(command.kind);
}

/** STATUS and the tuning commands answer with telemetry, not an ack. */
export function expectsAcknowledgement(command) {
  return !['status', 'triggerThreshold', 'stepCount', 'stepDelay', 'photoThreshold']
    .includes(command.kind);
}

/** REC:n acks with the bare word so 25 chunks are not 25 in-flight commands. */
export function acknowledgementToken(command) {
  return command.kind === 'resendChunk' ? 'REC' : wire(command);
}

// ── Choosing serial characteristics ────────────────────────────────────────

export const HM10_SERVICE = 'FFE0';
export const HM10_CHARACTERISTIC = 'FFE1';
export const NORDIC_SERVICE = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E';
export const NORDIC_NOTIFY = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';
export const NORDIC_WRITE = '6E400002-B5A3-F393-E0A9-E50E24DCCA9E';
export const MICROCHIP_SERVICE = '49535343-FE7D-4AE5-8FA9-9FAFD205E455';
export const KNOWN_SERVICES = [HM10_SERVICE, NORDIC_SERVICE, MICROCHIP_SERVICE];

/** FFE0 and 0000ffe0-0000-1000-8000-00805f9b34fb are the same service. */
export function shortName(uuid) {
  const text = String(uuid).toUpperCase();
  const base = '-0000-1000-8000-00805F9B34FB';
  if (text.length === 36 && text.startsWith('0000') && text.endsWith(base)) {
    return text.slice(4, 8);
  }
  return text;
}

export const sameUUID = (a, b) => shortName(a) === shortName(b);

/** The full 128-bit lowercase form Web Bluetooth wants. */
export function fullUUID(uuid) {
  const text = String(uuid).toLowerCase();
  if (/^[0-9a-f]{4}$/.test(text)) return `0000${text}-0000-1000-8000-00805f9b34fb`;
  return text;
}

function rankCandidate(candidate, preferred, nordic) {
  if (sameUUID(candidate.service, HM10_SERVICE) && sameUUID(candidate.characteristic, preferred)) return 3;
  if (sameUUID(candidate.service, NORDIC_SERVICE) && sameUUID(candidate.characteristic, nordic)) return 2;
  if (KNOWN_SERVICES.some((s) => sameUUID(s, candidate.service))) return 1;
  return 0;
}

/**
 * Picks where the stream comes from and where commands go, by properties,
 * with the known serial UUIDs preferred. HM-10 puts both on FFE1; Nordic UART
 * splits them; a clone may do anything. All three work out of this.
 */
export function chooseCharacteristics(candidates) {
  const selection = { notify: null, write: null };
  let bestNotify = -Infinity;
  let bestWrite = -Infinity;
  for (const candidate of candidates) {
    if (candidate.canNotify) {
      const rank = rankCandidate(candidate, HM10_CHARACTERISTIC, NORDIC_NOTIFY);
      if (rank > bestNotify) { bestNotify = rank; selection.notify = candidate; }
    }
    if (candidate.canWrite) {
      const rank = rankCandidate(candidate, HM10_CHARACTERISTIC, NORDIC_WRITE);
      if (rank > bestWrite) { bestWrite = rank; selection.write = candidate; }
    }
  }
  // Prefer a write on the same service as the stream, so an unrelated
  // writable register elsewhere is never sent commands.
  if (selection.notify && selection.write
      && !sameUUID(selection.write.service, selection.notify.service)) {
    const sameService = candidates.find((c) => c.canWrite
      && sameUUID(c.service, selection.notify.service));
    if (sameService) selection.write = sameService;
  }
  return selection;
}

// ── The recording assembler ────────────────────────────────────────────────

export const SAMPLES_PER_CHUNK = 20;

export class RecordingAssembler {
  constructor() { this.reset(); }

  reset() {
    this.chunks = new Map();
    this.corrupt = new Set();
    this.expectedSamples = 0;
    this.sampleRate = 50;
    this.isReceiving = false;
  }

  begin(sampleCount, sampleRate) {
    // A different length is a different recording; the same length is a resend.
    if (this.expectedSamples !== sampleCount) { this.chunks.clear(); this.corrupt.clear(); }
    this.expectedSamples = Math.max(sampleCount, 0);
    this.sampleRate = Math.max(sampleRate, 1);
    this.isReceiving = true;
  }

  /** The firmware's "sum" is the arithmetic sum of the samples, not a CRC. */
  accept(index, samples, checksum) {
    if (index < 0 || samples.length === 0) return false;
    const sum = samples.reduce((a, b) => a + b, 0);
    if (sum !== checksum) { this.corrupt.add(index); return false; }
    this.corrupt.delete(index);
    this.chunks.set(index, samples);
    return true;
  }

  end() { this.isReceiving = false; }

  get expectedChunks() {
    return this.expectedSamples > 0 ? Math.ceil(this.expectedSamples / SAMPLES_PER_CHUNK) : 0;
  }

  get missingChunks() {
    const missing = [];
    for (let i = 0; i < this.expectedChunks; i += 1) if (!this.chunks.has(i)) missing.push(i);
    return missing;
  }

  result() {
    const expectedChunks = this.expectedChunks;
    const missingChunks = this.missingChunks;
    const corruptChunks = [...this.corrupt].sort((a, b) => a - b);
    const receivedChunks = this.chunks.size;
    const isComplete = missingChunks.length === 0 && expectedChunks > 0;

    let samples = null;
    if (this.expectedSamples > 0) {
      samples = new Array(this.expectedSamples).fill(0);
      for (const [index, chunk] of this.chunks) {
        chunk.forEach((value, offset) => {
          const position = index * SAMPLES_PER_CHUNK + offset;
          // Counts at ±2 g full scale, 16384 per g, to m/s².
          if (position < this.expectedSamples) samples[position] = (value / 16384) * GRAVITY;
        });
      }
    }

    let summary;
    if (expectedChunks === 0) summary = 'No recording has arrived.';
    else if (isComplete) {
      summary = `Complete: ${receivedChunks} of ${expectedChunks} chunks, every checksum verified.`;
    } else {
      summary = `${receivedChunks} of ${expectedChunks} chunks. `;
      if (missingChunks.length) summary += `${missingChunks.length} missing. `;
      if (corruptChunks.length) {
        summary += `${corruptChunks.length} failed their checksum and were rejected. `;
      }
      summary += 'Kept as a partial recording and marked incomplete.';
    }

    return {
      samples,
      sampleRate: this.sampleRate,
      receivedChunks,
      expectedChunks,
      missingChunks,
      corruptChunks,
      isComplete,
      summary,
    };
  }
}

// ── The actuation queue ────────────────────────────────────────────────────

/**
 * One motor at a time, 800 ms apart. A USB port supplies 500 mA and two
 * motors together brown the board out. Non-motor commands go straight out.
 */
export class ActuationQueue {
  constructor({ gapMs = 800, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.gapMs = gapMs;
    this.sleep = sleep;
    this.pending = [];
    this.isBusy = false;
  }

  async enqueue(command, send) {
    if (!movesMotor(command)) { send(command); return; }
    this.pending.push({ command, send });
    if (this.isBusy) return;
    this.isBusy = true;
    while (this.pending.length) {
      const next = this.pending.shift();
      next.send(next.command);
      await this.sleep(this.gapMs);
    }
    this.isBusy = false;
  }
}

// ── The narrator ───────────────────────────────────────────────────────────

let lineCounter = 0;
const line = (text, tone, isSpoken = false) => ({
  id: `line-${Date.now().toString(36)}-${(lineCounter += 1)}`,
  text, tone, isSpoken,
});

const capitalise = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

function spokenVotes(v) {
  const parts = [];
  if (v.accelerometer) parts.push('I can feel the building moving');
  if (v.sound) parts.push('I can hear it');
  if (v.tilt) parts.push("I'm being tilted");
  if (parts.length === 0) return 'Nothing is registering';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * The same message stream, read a second time in plain English. A sentence is
 * only emitted when something *changed*, and only a handful are spoken aloud.
 */
export class FirmwareNarrator {
  constructor() { this.reset(); }

  reset() {
    this.lastVotes = null;
    this.lastPhase = null;
    this.lastActuator = {};
    this.hasDeclared = false;
    this.hasWarnedAboutSingleChannel = false;
    this.lastChunkAnnouncement = 0;
    this.lastStepperReport = 0;
    this.soundFloor = null;
    this.soundSamples = 0;
  }

  narrate(message) {
    switch (message.type) {
      case 'boot':
        this.reset();
        return message.hasAccelerometer
          ? [line("I've just started up. Checking my sensors.", 'routine')]
          : [line("I've started up, but my accelerometer isn't answering. I can't detect an "
              + 'earthquake without it.', 'bad', true)];

      case 'telemetry':
        return this.narrateTelemetry(message.telemetry);

      case 'acceleration':
        return [];

      case 'triggered': {
        this.hasDeclared = true;
        if (message.isDrill) {
          return [line("This is a drill. I'm running the whole sequence exactly as I would for "
            + 'a real earthquake, so you can watch it.', 'acting', true)];
        }
        return [line(`Earthquake. ${spokenVotes(message.votes)} — that's `
          + `${voteCount(message.votes)} of my 3 sensors, so I'm declaring it. The shaking is `
          + `${message.ratio.toFixed(1)} times stronger than background.`, 'acting', true)];
      }

      case 'countdown':
        if (message.secondsRemaining >= 5) {
          return [line('The strong shaking is a few seconds away. Take cover now — get under '
            + 'something solid and hold on.', 'acting', true)];
        }
        if (message.secondsRemaining === 1) return [line("It's about to hit.", 'acting')];
        return [];

      case 'phase': {
        const previous = this.lastPhase;
        this.lastPhase = message.phase;
        if (message.phase === previous) return [];
        return this.narratePhase(message.phase);
      }

      case 'actuator': {
        const previous = this.lastActuator[message.device];
        this.lastActuator[message.device] = message.state;
        if (previous === message.state) return [];
        return this.narrateActuator(message.device, message.state);
      }

      case 'stepperProgress': {
        const { percent, degrees } = message;
        if (percent <= 0 || percent % 25 !== 0 || percent === this.lastStepperReport) return [];
        this.lastStepperReport = percent;
        if (percent >= 100) {
          return [line('The valve has turned a full revolution. That is it closed.', 'good')];
        }
        return [line(`Turning the valve — ${degrees} degrees round.`, 'acting')];
      }

      case 'verification': {
        const noun = FIRMWARE_ACTUATORS[message.device].plain;
        if (message.confirmed) {
          return [line(`${capitalise(noun)} is confirmed off. I didn't take my own word for it `
            + `— I watched the light change from ${message.before} to ${message.after} to prove `
            + 'the current actually stopped.', 'good', true)];
        }
        return [line(`I told ${noun} to switch off and the light barely moved `
          + `(${message.before} to ${message.after}). I can't prove it worked, so I'm not going `
          + 'to claim it did.', 'bad', true)];
      }

      case 'recordingBegan': {
        this.lastChunkAnnouncement = 0;
        const seconds = message.sampleRate > 0 ? message.sampleCount / message.sampleRate : 0;
        return [line(`Sending you the ${Math.round(seconds)} seconds of shaking I recorded, so it `
          + 'can be analysed properly.', 'routine')];
      }

      case 'recordingChunk':
        if (message.index < this.lastChunkAnnouncement + 10) return [];
        this.lastChunkAnnouncement = message.index;
        return [line(`Still sending the recording — ${message.index} chunks across so far.`, 'routine')];

      case 'recordingEnded':
        return [line("That's the whole recording across.", 'routine')];

      case 'assessment':
        return this.narrateAssessment(message.assessment);

      case 'calibrated':
        return [line(`Calibrated. This building sways once every `
          + `${(message.periodMilliseconds / 1000).toFixed(2)} seconds when nothing is happening `
          + "to it — that's the number I'll compare against afterwards.", 'routine')];

      case 'note':
        return [line(message.text, 'routine')];

      case 'error':
        return [line(message.text, 'bad', true)];

      default:
        return [];
    }
  }

  narrateTelemetry(telemetry) {
    const lines = [...this.narrateDebris(telemetry)];
    const v = telemetry.votes;
    const previous = this.lastVotes;
    this.lastVotes = v;
    if (sameVotes(v, previous)) return lines;

    if (voteCount(v) === 0) {
      if (previous && !isDeclared(previous) && this.hasWarnedAboutSingleChannel) {
        this.hasWarnedAboutSingleChannel = false;
        lines.push(line("That's settled down. Nothing further — it wasn't an earthquake.", 'routine'));
      }
      return lines;
    }

    if (!isDeclared(v)) {
      if (this.hasWarnedAboutSingleChannel) return lines;
      this.hasWarnedAboutSingleChannel = true;
      lines.push(line(`${spokenVotes(v)} — but that's only ${voteCount(v)} of my 3 sensors and I `
        + 'need 2 that agree. Could be a slammed door or a lorry. I\'m not going to cut anyone\'s '
        + 'power over it.', 'sensing'));
      return lines;
    }

    if (!this.hasDeclared) {
      lines.push(line(`${spokenVotes(v)} — ${voteCount(v)} sensors agreeing. That's an earthquake.`,
        'acting'));
    }
    return lines;
  }

  /** A loud noise with no ground motion under it, during an event, is debris. */
  narrateDebris(telemetry) {
    const level = telemetry.soundLevel;
    if (this.soundFloor === null) {
      this.soundFloor = level;
      this.soundSamples = 1;
      return [];
    }
    const floor = this.soundFloor;
    this.soundSamples += 1;
    this.soundFloor = floor * 0.95 + level * 0.05;
    if (this.soundSamples <= 5) return [];
    if (!this.hasDeclared) return [];
    if (!(level > floor * 2.2 && level > 60 && telemetry.ratio < 2.0)) return [];
    this.soundFloor = level;
    return [line('Something just fell. That was a loud noise with no ground motion underneath '
      + 'it, which means debris rather than shaking — treat the building as unsafe to walk '
      + 'through.', 'bad', true)];
  }

  narratePhase(phase) {
    switch (phase) {
      case 'calibrating':
        return [line('Measuring how this building normally sways. Keep still for a moment.', 'routine')];
      case 'monitoring':
        return [line("Armed and listening. I'll stay quiet until something happens.", 'routine')];
      case 'disarmed':
        return [line("Disarmed. I'm still watching, but I won't act on anything.", 'routine')];
      case 'warning':
        return [line('Warning everyone now, before the strong shaking arrives.', 'acting')];
      case 'acting':
        return [line("Making the building safe. One thing at a time — the board can't power two "
          + 'motors at once without browning out.', 'acting')];
      case 'recording':
        return [line('Recording the shaking as it happens.', 'routine')];
      case 'assessing':
        return [line("Now measuring how the building sways after the earthquake. If it's slower "
          + 'than before, something inside it has been damaged.', 'routine')];
      case 'verdict':
        return [line('Working out the verdict.', 'routine')];
      default:
        return [];
    }
  }

  narrateActuator(device, state) {
    const noun = FIRMWARE_ACTUATORS[device].plain;
    switch (state) {
      case 'commanded': return [line(`Shutting off ${noun} now.`, 'acting', true)];
      case 'confirmed': return [line(`${capitalise(noun)} is off.`, 'good')];
      case 'failed': return [line(`I couldn't shut off ${noun}. Do it by hand.`, 'bad', true)];
      default: return [];
    }
  }

  narrateAssessment(assessment) {
    const change = Math.abs(assessment.periodChangePercent);
    const explanation = `Before the earthquake this building swayed once every `
      + `${assessment.periodBefore.toFixed(2)} seconds. Now it takes `
      + `${assessment.periodAfter.toFixed(2)}.`;
    switch (assessment.verdict) {
      case 'green':
        return [line(`${explanation} That's essentially unchanged, so the structure is behaving as `
          + 'it did before. No sign of damage.', 'good', true)];
      case 'amber':
        return [line(`${explanation} It's swaying ${change.toFixed(0)}% more slowly, which usually `
          + "means something has softened. Have it looked at, and don't ignore new cracks.", 'bad', true)];
      case 'red':
        return [line(`${explanation} That's ${change.toFixed(0)}% slower. A building sways more `
          + 'slowly when it has lost stiffness, and losing that much means real structural '
          + 'damage. Get out and stay out.', 'bad', true)];
      default:
        return [line(`${explanation} I can't tell you either way with confidence, and a guess is `
          + 'worse than nothing here. It needs someone qualified to look at it.', 'bad', true)];
    }
  }
}
