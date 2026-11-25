// The simulated node: emits the same lines the firmware does.
//
// A port of SeismicKit/Sources/SeismicDevice/FirmwareSimulator.swift. It runs
// the same STA/LTA detector, the same two-of-three vote with its 600 ms window,
// the same 800 ms actuator stagger, and the same chunked recording, and every
// line it produces goes through the same parser the radio uses. A screen that
// works against this works against the board.

/** Deterministic noise, so a demonstration looks the same every time. */
export class SeededRandom {
  constructor(seed = 0x5e15c0de) {
    this.state = seed >>> 0;
    this.spare = null;
  }

  /** mulberry32 — small, fast, and plenty for a noise floor. */
  uniform() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  gaussian(mean = 0, sd = 1) {
    if (this.spare !== null) {
      const value = this.spare;
      this.spare = null;
      return mean + sd * value;
    }
    let u = 0;
    let v = 0;
    while (u === 0) u = this.uniform();
    while (v === 0) v = this.uniform();
    const magnitude = Math.sqrt(-2 * Math.log(u));
    this.spare = magnitude * Math.sin(2 * Math.PI * v);
    return mean + sd * magnitude * Math.cos(2 * Math.PI * v);
  }
}

const STATE_CODES = {
  boot: 0, calibrating: 1, monitoring: 2, disarmed: 3,
  triggered: 4, acting: 5, recording: 6, assessing: 7, verdict: 8,
};

export class FirmwareSimulator {
  constructor({ seed } = {}) {
    this.rng = new SeededRandom(seed);
    this.onLine = null;

    this.state = 'boot';
    this.elapsed = 0;

    this.sta = 0;
    this.lta = 100;
    this.ratio = 1;
    this.triggerThreshold = 4.0;
    this.soundBaseline = 118;
    this.photo = 320;
    this.temperature = 21.4;

    this.voteAccel = false; this.voteTilt = false; this.voteSound = false;
    this.voteAccelAt = -99; this.voteTiltAt = -99; this.voteSoundAt = -99;

    this.baselinePeriod = 0.432;
    this.peakG = 0;
    this.stepperEnabled = true;
    this.powerIsCut = false;
    this.waterIsClosed = false;

    this.event = null;
    this.recording = [];
    this.lastTelemetryAt = -99;
    this.lastAccelAt = -99;

    /** Drop one chunk on the next transfer, so recovery is demonstrable. */
    this.dropChunkOnNextTransfer = null;
  }

  // ── Lifecycle ────────────────────────────────────────────────────────────

  start() {
    this.emit({ t: 'boot', mpu: 1 });
    this.calibrate();
  }

  tick(deltaTime) {
    this.elapsed += deltaTime;
    const now = this.elapsed;

    if (this.event) {
      this.advance(this.event, now, deltaTime);
      if (this.event?.stage === 'done') this.event = null;
    } else {
      this.advanceQuiet();
    }

    // Five three-axis samples a second, as STREAM_HZ and sendAccel produce.
    if (now - this.lastAccelAt >= 0.2) {
      this.lastAccelAt = now;
      if (this.state === 'monitoring' || this.state === 'disarmed') {
        const scalar = this.rng.gaussian(0, 45);
        this.emit({
          t: 'acc',
          x: Math.trunc(scalar),
          y: Math.trunc(scalar * 0.62 * Math.sin(now * 4.7)),
          z: Math.trunc(scalar * 0.34 * Math.sin(now * 7.1 + 1.2)),
          r: Math.trunc(this.ratio * 100),
        });
      }
    }

    if (now - this.lastTelemetryAt >= 1.0) {
      this.lastTelemetryAt = now;
      this.sendTelemetry();
    }
  }

  // ── Commands ─────────────────────────────────────────────────────────────

  send(line) {
    const command = String(line).trim().toUpperCase();
    if (!command) return;

    switch (command) {
      case 'DRILL': this.ack('DRILL'); this.beginEvent(true); break;
      case 'ARM': this.state = 'monitoring'; this.ack('ARM'); this.sendPhase('monitoring'); break;
      case 'DISARM': this.state = 'disarmed'; this.ack('DISARM'); this.sendPhase('disarmed'); break;
      case 'CAL': this.ack('CAL'); this.calibrate(); break;
      case 'RESET':
        this.ack('RESET');
        this.event = null;
        this.powerIsCut = false; this.photo = 320;
        this.emit({ t: 'act', dev: 'power', st: 0 });
        this.waterIsClosed = false;
        this.emit({ t: 'act', dev: 'water', st: 0 });
        this.emit({ t: 'note', m: 'actuators reset' });
        this.voteAccel = false; this.voteTilt = false; this.voteSound = false;
        this.ratio = 1;
        this.state = 'monitoring';
        this.sendPhase('monitoring');
        break;
      case 'REBOOT':
        this.ack('REBOOT');
        this.event = null;
        this.powerIsCut = false; this.waterIsClosed = false; this.photo = 320;
        setTimeout(() => this.start(), 600);
        break;
      case 'SEND': this.ack('SEND'); this.sendRecording(); break;
      case 'STATUS': this.sendTelemetry(); break;
      case 'PWR:1': this.ack('PWR:1'); this.cutPower(); break;
      case 'PWR:0':
        this.ack('PWR:0');
        this.powerIsCut = false; this.photo = 320;
        this.emit({ t: 'act', dev: 'power', st: 0 });
        break;
      case 'WTR:1': this.ack('WTR:1'); this.closeWater(); break;
      case 'WTR:0':
        this.ack('WTR:0');
        if (this.stepperEnabled) this.waterIsClosed = false;
        this.emit({ t: 'act', dev: 'water', st: 0 });
        break;
      case 'NOSTEP': this.stepperEnabled = false; this.ack('NOSTEP'); break;
      case 'YESTEP': this.stepperEnabled = true; this.ack('YESTEP'); break;
      case 'BEEP': this.ack('BEEP'); break;
      default:
        if (command.startsWith('REC:')) {
          this.ack('REC');
          this.sendChunk(parseInt(command.slice(4), 10));
        } else if (command.startsWith('THR:')) {
          const value = parseInt(command.slice(4), 10);
          if (Number.isFinite(value)) this.triggerThreshold = value / 10;
          this.sendTelemetry();
        } else if (command.startsWith('STEP:') || command.startsWith('SPD:')
          || command.startsWith('PHO:')) {
          this.sendTelemetry();
        } else {
          this.emit({ t: 'err', m: 'unknown command' });
        }
    }
  }

  // ── The event ────────────────────────────────────────────────────────────

  injectEarthquake(isDrill = false) { this.beginEvent(isDrill); }

  beginEvent(isDrill) {
    if (this.event) return;
    // The channels vote at different moments: the accelerometer sees the P
    // wave first, sound a fraction later, tilt once the S wave arrives.
    this.voteAccel = true; this.voteAccelAt = this.elapsed;
    this.voteSound = true; this.voteSoundAt = this.elapsed + 0.18;
    this.voteTilt = true; this.voteTiltAt = this.elapsed + 0.34;
    this.ratio = 8.4;

    this.state = 'triggered';
    this.emit({ t: 'trig', ratio: 840, va: 1, vt: 1, vs: 0, drill: isDrill ? 1 : 0 });
    this.sendPhase('warning');

    this.event = {
      isDrill,
      startedAt: this.elapsed,
      stage: 'countdown',
      countdownRemaining: 5,
      nextCountdownAt: this.elapsed,
      stageEntered: this.elapsed,
      recordedSamples: [],
      sampleClock: 0,
      stepperPercent: 0,
    };
  }

  advance(playback, now, deltaTime) {
    switch (playback.stage) {
      case 'countdown':
        if (now >= playback.nextCountdownAt && playback.countdownRemaining >= 1) {
          this.emit({ t: 'count', s: playback.countdownRemaining });
          playback.countdownRemaining -= 1;
          playback.nextCountdownAt = now + 1.0;
        }
        if (playback.countdownRemaining < 1 && now >= playback.nextCountdownAt) {
          playback.stage = 'acting';
          playback.stageEntered = now;
          this.state = 'acting';
          this.sendPhase('acting');
          this.cutPower();
        }
        break;

      case 'acting': {
        // The 800 ms stagger, reproduced: the visible evidence of the budget.
        const sinceEntered = now - playback.stageEntered;
        if (sinceEntered >= 0.8 && !this.waterIsClosed && playback.stepperPercent === 0) {
          if (!this.stepperEnabled) {
            this.closeWater();
            playback.stepperPercent = 100;
          } else {
            this.emit({ t: 'act', dev: 'water', st: 1 });
            playback.stepperPercent = 1;
          }
        }
        // A full revolution, reported in steps of five per cent.
        if (playback.stepperPercent > 0 && playback.stepperPercent < 100) {
          const target = Math.min(100, Math.floor(((sinceEntered - 0.8) / 2.4) * 100));
          while (playback.stepperPercent < target) {
            playback.stepperPercent = Math.min(100, Math.ceil((playback.stepperPercent + 1) / 5) * 5);
            this.emit({ t: 'step', p: playback.stepperPercent, deg: Math.round(playback.stepperPercent * 3.6) });
          }
          if (playback.stepperPercent >= 100) {
            this.waterIsClosed = true;
            this.emit({ t: 'act', dev: 'water', st: 2 });
          }
        }
        if (sinceEntered >= 3.6 && (this.waterIsClosed || !this.stepperEnabled)) {
          playback.stage = 'recording';
          playback.stageEntered = now;
          playback.recordedSamples = [];
          playback.sampleClock = 0;
          this.peakG = 0;
          this.state = 'recording';
          this.sendPhase('recording');
        }
        break;
      }

      case 'recording':
        playback.sampleClock += deltaTime;
        while (playback.sampleClock >= 0.02 && playback.recordedSamples.length < 500) {
          playback.sampleClock -= 0.02;
          const t = playback.recordedSamples.length / 50;
          const value = this.shakingSample(t);
          playback.recordedSamples.push(value);
          this.peakG = Math.max(this.peakG, Math.abs(value) / 16384);
        }
        if (playback.recordedSamples.length >= 500) {
          this.recording = playback.recordedSamples;
          this.sendRecording();
          playback.stage = 'assessing';
          playback.stageEntered = now;
          this.state = 'assessing';
          this.sendPhase('assessing');
        }
        break;

      case 'assessing':
        if (now - playback.stageEntered >= 2.5) {
          this.state = 'verdict';
          this.sendAssessment();
          this.sendPhase('verdict');
          playback.stage = 'done';
          this.voteAccel = false; this.voteTilt = false; this.voteSound = false;
          this.ratio = 1.0;
        }
        break;

      default:
        playback.stage = 'done';
    }
  }

  shakingSample(t) {
    let value = this.rng.gaussian(0, 60);
    if (t >= 0.4) {
      const age = t - 0.4;
      value += 1800 * Math.exp(-age * 1.1) * Math.sin(2 * Math.PI * 6.5 * age);
    }
    if (t >= 2.9) {
      const age = t - 2.9;
      value += 6200 * Math.exp(-age * 0.55) * Math.sin(2 * Math.PI * 2.4 * age)
        + 2100 * Math.exp(-age * 0.8) * Math.sin(2 * Math.PI * 3.7 * age + 1.1);
    }
    return Math.trunc(Math.min(Math.max(value, -32000), 32000));
  }

  // ── Quiet running ────────────────────────────────────────────────────────

  advanceQuiet() {
    const deviation = Math.abs(this.rng.gaussian(0, 45));
    this.sta = 0.20 * deviation + 0.80 * this.sta;
    this.lta = Math.max(0.002 * deviation + 0.998 * this.lta, 60);
    this.ratio = this.sta / this.lta;

    if (this.voteAccel && this.elapsed - this.voteAccelAt > 0.6) this.voteAccel = false;
    if (this.voteTilt && this.elapsed - this.voteTiltAt > 0.6) this.voteTilt = false;
    if (this.voteSound && this.elapsed - this.voteSoundAt > 0.6) this.voteSound = false;

    this.temperature = Math.min(Math.max(this.temperature + this.rng.gaussian(0, 0.004), 15), 28);
  }

  /** Fires the accelerometer alone, so the vote can be seen to refuse. */
  nudgeSingleChannel() {
    this.voteAccel = true;
    this.voteAccelAt = this.elapsed;
    this.ratio = Math.max(this.ratio, this.triggerThreshold + 1.4);
    this.sendTelemetry();
  }

  simulateBrownout() {
    this.emit({ t: 'note', m: 'supply dipped' });
    this.emit({ t: 'boot', mpu: 1 });
    this.event = null;
    this.state = 'calibrating';
    this.sendPhase('calibrating');
    setTimeout(() => this.calibrate(), 1200);
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  cutPower() {
    this.emit({ t: 'act', dev: 'power', st: 1 });
    const before = this.photo;
    this.powerIsCut = true;
    this.photo = 890;
    this.emit({ t: 'act', dev: 'power', st: 2 });
    this.emit({ t: 'verify', dev: 'power', before, after: this.photo, ok: 1 });
  }

  closeWater() {
    if (!this.stepperEnabled) {
      this.emit({ t: 'act', dev: 'water', st: 3 });
      this.emit({ t: 'note', m: 'water main unavailable - reduced power mode' });
      return;
    }
    this.emit({ t: 'act', dev: 'water', st: 1 });
    this.waterIsClosed = true;
    this.emit({ t: 'act', dev: 'water', st: 2 });
  }

  calibrate() {
    this.state = 'calibrating';
    this.sendPhase('calibrating');
    this.emit({ t: 'note', m: 'calibrating - keep the surface still' });
    this.baselinePeriod = 0.432 + this.rng.gaussian(0, 0.004);
    this.soundBaseline = 118;
    this.emit({ t: 'cal', grav: 16384, snd: this.soundBaseline, per: Math.trunc(this.baselinePeriod * 1000) });
    this.state = 'monitoring';
    this.sendPhase('monitoring');
  }

  // ── Emitting ─────────────────────────────────────────────────────────────

  sendTelemetry() {
    const count = (this.voteAccel ? 1 : 0) + (this.voteTilt ? 1 : 0) + (this.voteSound ? 1 : 0);
    this.emit({
      t: 'tel',
      st: STATE_CODES[this.state],
      ratio: Math.trunc(this.ratio * 100),
      tmp: Math.trunc(this.temperature * 10),
      snd: this.soundBaseline + (this.voteSound ? 240 : 0),
      pho: this.photo,
      tilt: this.voteTilt ? 1 : 0,
      occ: this.rng.uniform() > 0.85 ? 1 : 0,
      va: this.voteAccel ? 1 : 0,
      vt: this.voteTilt ? 1 : 0,
      vs: this.voteSound ? 1 : 0,
      votes: count,
      pb: Math.trunc(this.baselinePeriod * 1000),
      thr: Math.trunc(this.triggerThreshold * 10),
    });
  }

  sendChunk(index) {
    const per = 20;
    const chunks = Math.ceil(this.recording.length / per);
    if (!(index >= 0 && index < chunks)) {
      this.emit({ t: 'err', m: 'chunk out of range' });
      return;
    }
    const slice = this.recording.slice(index * per, index * per + per);
    this.emit({ t: 'rec', c: index, d: slice, sum: slice.reduce((a, b) => a + b, 0) });
  }

  sendRecording() {
    if (this.recording.length === 0) {
      this.emit({ t: 'recbegin', n: 0, hz: 50 });
      this.emit({ t: 'recend' });
      return;
    }
    this.emit({ t: 'recbegin', n: this.recording.length, hz: 50 });
    const chunks = Math.ceil(this.recording.length / 20);
    for (let c = 0; c < chunks; c += 1) {
      if (this.dropChunkOnNextTransfer === c) {
        this.dropChunkOnNextTransfer = null;
        continue;
      }
      this.sendChunk(c);
    }
    this.emit({ t: 'recend' });
  }

  /** Driven by the peak the recording reached, so verdict and trace agree. */
  sendAssessment() {
    const severity = Math.min(Math.max((this.peakG - 0.08) / 0.5, 0), 1);
    const after = this.baselinePeriod * (1 + severity * 0.30);
    const changePercent = this.baselinePeriod > 0
      ? ((after - this.baselinePeriod) / this.baselinePeriod) * 100 : 0;
    const tiltPermanent = severity > 0.75;
    const verdict = tiltPermanent || changePercent > 15
      ? 'R' : (changePercent > 5 || this.peakG > 0.30 ? 'A' : 'G');
    this.emit({
      t: 'assess',
      pb: Math.trunc(this.baselinePeriod * 1000),
      pa: Math.trunc(after * 1000),
      pct: Math.trunc(changePercent * 10),
      pga: Math.trunc(this.peakG * 1000),
      tiltp: tiltPermanent ? 1 : 0,
      pwr: this.powerIsCut ? 1 : 0,
      verdict,
    });
  }

  sendPhase(phase) { this.emit({ t: 'phase', p: phase }); }
  ack(command) { this.emit({ t: 'ack', c: command }); }
  emit(object) { this.onLine?.(JSON.stringify(object)); }
}
