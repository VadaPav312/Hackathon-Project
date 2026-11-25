// The connection to the Arduino node, and everything it has told us.
//
// A port of Seismic/Device/SeismicNodeLink.swift for the browser. One object
// holds the transport, the line framing, the command queue and the device's
// state, because the state *is* the accumulated consequence of the lines that
// arrived.
//
// Three sources, one path:
//
//   simulated  — FirmwareSimulator, always available, the default.
//   bluetooth  — Web Bluetooth to the node's HM-10 / Nordic UART module, the
//                same radio link the iPhone app uses (FFE0 / FFE1).
//   usb        — Web Serial to the Arduino's own USB port at 115200 baud. The
//                firmware's `say()` writes every line to both Serial1 (the BLE
//                module) and Serial (USB), and reads commands from both, so a
//                laptop with the board plugged in gets the whole protocol —
//                except recording chunks, which the firmware sends on Serial1
//                only. That is said on screen rather than discovered.
//
// Nothing below `receive()` knows which one it is talking to.

import {
  GRAVITY, parseLine, wire, expectsAcknowledgement, acknowledgementToken,
  RecordingAssembler, ActuationQueue, FirmwareNarrator, chooseCharacteristics,
  shortName, fullUUID, KNOWN_SERVICES, isArmedState, isEventState, votes as makeVotes,
  Command,
} from './firmware.js';
import { FirmwareSimulator } from './simulator.js';

const TRACE_CAPACITY = 300;
const LOG_CAPACITY = 300;
const COMMENTARY_CAPACITY = 120;

/** Services Web Bluetooth must be told about up front to be allowed to open. */
const OPTIONAL_SERVICES = [
  ...KNOWN_SERVICES,
  'FFF0', 'FFE5', 'FFB0', 'FF00', 'DFB0', // common serial-module vendor services
].map(fullUUID);

export const capabilities = {
  get bluetooth() {
    return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth?.requestDevice);
  },
  get usb() {
    return typeof navigator !== 'undefined' && Boolean(navigator.serial?.requestPort);
  },
  get secureContext() {
    return typeof window === 'undefined' || window.isSecureContext !== false;
  },
};

export const SOURCE_LABELS = {
  simulated: 'Simulated node',
  bluetooth: 'Seismic node (Bluetooth)',
  usb: 'Seismic node (USB)',
};

export class NodeLink {
  constructor() {
    this.listeners = new Set();
    this.queue = new ActuationQueue();
    this.assembler = new RecordingAssembler();
    this.narrator = new FirmwareNarrator();

    this.source = 'simulated';
    this.connection = 'disconnected';
    this.deviceName = null;
    this.log = [];
    this.brownouts = [];
    this.hasAccelerometer = true;

    this.simulator = null;
    this.tickHandle = null;

    // Bluetooth
    this.device = null;
    this.notifyCharacteristic = null;
    this.writeCharacteristic = null;
    this.writeChain = Promise.resolve();
    this.incoming = '';
    this.reconnectAttempt = 0;
    this.reconnectHandle = null;
    this.wantsConnection = false;

    // USB
    this.port = null;
    this.reader = null;
    this.writer = null;

    this.awaitingAck = new Map();
    this.ackTimer = null;
    this.recoveryRounds = 0;
    this.expectsReboot = false;

    this.resetState();
  }

  // ── Observation ──────────────────────────────────────────────────────────

  /** `handler(type, payload)` — types: change, spoken, declared, acceleration. */
  on(handler) {
    this.listeners.add(handler);
    return () => this.listeners.delete(handler);
  }

  emit(type, payload) {
    for (const handler of this.listeners) {
      try { handler(type, payload); } catch (error) { console.error(error); }
    }
  }

  changed() { this.emit('change', this); }

  // ── State ────────────────────────────────────────────────────────────────

  resetState() {
    this.telemetry = null;
    this.phase = null;
    this.countdown = null;
    this.actuators = {};
    this.verifications = {};
    this.lastTrigger = null;
    this.assessment = null;
    this.calibration = null;
    this.transfer = null;
    this.isTransferring = false;
    this.stepperProgress = null;
    this.stepperDegrees = 0;
    this.axes = [];
    this.trace = [];
    this.commandState = {};
    this.commentary = [];
    this.assembler.reset();
    this.narrator.reset();
    this.awaitingAck.clear();
    this.recoveryRounds = 0;
    this.incoming = '';
  }

  get isArmed() { return isArmedState(this.telemetry?.state); }
  get isEventRunning() { return isEventState(this.telemetry?.state); }
  get votes() { return this.telemetry?.votes ?? makeVotes(); }
  get hasSuspectRecording() { return this.brownouts.some((b) => b.duringEvent); }
  get canNudge() { return this.source === 'simulated' && Boolean(this.simulator); }
  get isLive() {
    return this.connection === 'connected' || this.connection === 'simulated';
  }
  get isHardware() { return this.source !== 'simulated'; }

  stateOf(command) {
    return this.commandState[acknowledgementToken(command)] ?? { kind: 'idle' };
  }

  // ── Simulator ────────────────────────────────────────────────────────────

  useSimulator() {
    this.teardownHardware();
    this.resetState();
    this.source = 'simulated';
    this.connection = 'simulated';
    this.deviceName = 'Simulated node';

    const node = new FirmwareSimulator();
    node.onLine = (line) => this.receive(line);
    this.simulator = node;
    node.start();

    clearInterval(this.tickHandle);
    this.tickHandle = setInterval(() => this.simulator?.tick(1 / 20), 50);
    this.note('Simulated node running. Every message the firmware can send is produced here, '
      + 'through the same parser the radio uses.');
    this.changed();
  }

  nudgeSingleChannel() {
    if (!this.canNudge) return;
    this.simulator.nudgeSingleChannel();
    this.note('Nudged the accelerometer alone. The vote should refuse to declare an event.');
    this.changed();
  }

  simulateBrownout() {
    if (!this.canNudge) return;
    this.simulator.simulateBrownout();
  }

  dropNextChunk() {
    if (!this.canNudge) return;
    this.simulator.dropChunkOnNextTransfer = 7;
    this.note('The next recording transfer will lose chunk 7, so the per-chunk recovery can be '
      + 'watched.');
    this.changed();
  }

  // ── Receiving ────────────────────────────────────────────────────────────

  receive(line) {
    const message = parseLine(line);
    if (!message) return;
    this.append(line, 'incoming');
    this.apply(message);
    this.narrate(message);
    this.changed();
  }

  narrate(message) {
    const lines = this.narrator.narrate(message);
    if (!lines.length) return;
    this.commentary.push(...lines);
    if (this.commentary.length > COMMENTARY_CAPACITY) {
      this.commentary.splice(0, this.commentary.length - COMMENTARY_CAPACITY);
    }
    for (const entry of lines) if (entry.isSpoken) this.emit('spoken', entry.text);
  }

  apply(message) {
    switch (message.type) {
      case 'boot':
        this.hasAccelerometer = message.hasAccelerometer;
        if (this.expectsReboot) {
          this.expectsReboot = false;
          this.note('The node restarted, as asked.');
          this.stepperProgress = null;
          return;
        }
        // A boot nobody asked for is a brownout, never an earthquake.
        if (this.telemetry) {
          const duringEvent = isEventState(this.telemetry.state);
          this.brownouts.push({ at: Date.now(), duringEvent });
          this.fault(duringEvent
            ? 'The node restarted during an event. Its supply dipped — most likely two motors '
              + 'moving at once. Any recording around this moment is marked suspect and is not '
              + 'used for a verdict.'
            : 'The node restarted unexpectedly. That is a brownout, not an earthquake.');
        }
        if (!message.hasAccelerometer) {
          this.fault('The accelerometer did not answer. Check the AD0 wire — the firmware expects '
            + 'the MPU at 0x69, which needs AD0 tied to 3.3 V.');
        }
        break;

      case 'telemetry':
        this.telemetry = message.telemetry;
        break;

      case 'acceleration': {
        const scale = GRAVITY / 16384;
        const sample = { x: message.x * scale, y: message.y * scale, z: message.z * scale };
        this.axes.push(sample);
        if (this.axes.length > TRACE_CAPACITY) this.axes.splice(0, this.axes.length - TRACE_CAPACITY);
        this.trace.push(Math.hypot(sample.x, sample.y, sample.z));
        if (this.trace.length > TRACE_CAPACITY) this.trace.splice(0, this.trace.length - TRACE_CAPACITY);
        if (this.telemetry) this.telemetry = { ...this.telemetry, ratio: message.ratio };
        this.emit('acceleration', sample);
        break;
      }

      case 'triggered':
        this.lastTrigger = { ratio: message.ratio, votes: message.votes, isDrill: message.isDrill, at: Date.now() };
        this.assessment = null;
        this.actuators = {};
        this.verifications = {};
        this.emit('declared', { isDrill: message.isDrill, ratio: message.ratio });
        break;

      case 'countdown':
        this.countdown = message.secondsRemaining;
        this.emit('countdown', message.secondsRemaining);
        break;

      case 'phase':
        this.phase = message.phase;
        if (message.phase !== 'warning') this.countdown = null;
        break;

      case 'stepperProgress':
        this.stepperProgress = message.percent >= 100 ? null : message.percent;
        this.stepperDegrees = message.degrees;
        break;

      case 'actuator':
        this.actuators = { ...this.actuators, [message.device]: message.state };
        if (message.state === 'confirmed' && message.device === 'water') this.stepperProgress = null;
        this.emit('actuator', message);
        break;

      case 'verification':
        this.verifications = {
          ...this.verifications,
          [message.device]: {
            before: message.before,
            after: message.after,
            confirmed: message.confirmed,
            delta: Math.abs(message.after - message.before),
          },
        };
        break;

      case 'recordingBegan':
        this.assembler.begin(message.sampleCount, message.sampleRate);
        this.isTransferring = true;
        this.transfer = this.assembler.result();
        break;

      case 'recordingChunk':
        this.assembler.accept(message.index, message.samples, message.checksum);
        this.transfer = this.assembler.result();
        break;

      case 'recordingEnded': {
        this.assembler.end();
        this.isTransferring = false;
        const result = this.assembler.result();
        this.transfer = result;
        if (!result.isComplete) this.recoverMissingChunks(result);
        break;
      }

      case 'assessment':
        this.assessment = message.assessment;
        this.emit('assessment', message.assessment);
        break;

      case 'calibrated':
        this.calibration = {
          gravity: message.gravity,
          soundBaseline: message.soundBaseline,
          period: message.periodMilliseconds / 1000,
          at: Date.now(),
        };
        break;

      case 'note': this.note(message.text); break;
      case 'error': this.fault(message.text); break;

      case 'acknowledged':
        this.awaitingAck.delete(message.command);
        this.commandState = { ...this.commandState, [message.command]: { kind: 'acknowledged', at: Date.now() } };
        break;

      case 'unrecognised':
        this.note(`Unrecognised message type '${message.kind}'. The firmware is newer than this app.`);
        break;

      default:
        break;
    }
  }

  // ── Gap recovery ─────────────────────────────────────────────────────────

  /** Asks for exactly the chunks that went missing, with REC:n, bounded. */
  recoverMissingChunks(result) {
    const missing = result.missingChunks;
    if (!missing.length) return;

    if (this.source === 'usb') {
      this.note(`${result.summary} Recording chunks are sent over the Bluetooth module only, so a `
        + 'USB connection receives the announcement but not the samples. Connect over Bluetooth '
        + 'to retrieve the recording itself.');
      return;
    }

    if (this.recoveryRounds >= 3) {
      this.note(`${result.summary} Three rounds of re-requests did not fill the gaps, so the `
        + 'recording is kept as it is rather than retried indefinitely. A link losing this much '
        + 'will lose the retries too.');
      return;
    }
    this.recoveryRounds += 1;
    this.note(`${missing.length} chunk${missing.length === 1 ? '' : 's'} missing. Asking for `
      + `${missing.length === 1 ? 'it' : 'them'} individually rather than re-sending the whole `
      + 'recording — what already arrived is kept.');

    (async () => {
      for (const index of missing) {
        this.send(Command.resendChunk(index));
        // A chunk is ~160 bytes at 9600 baud: 168 ms of airtime.
        await sleep(220);
      }
      await sleep(600);
      const updated = this.assembler.result();
      this.transfer = updated;
      if (updated.isComplete) {
        this.note(`Recovered. ${updated.summary}`);
        this.recoveryRounds = 0;
      } else {
        this.recoverMissingChunks(updated);
      }
      this.changed();
    })();
  }

  // ── Sending ──────────────────────────────────────────────────────────────

  send(command) {
    if (command.kind === 'reboot') this.expectsReboot = true;
    const token = acknowledgementToken(command);
    this.commandState = { ...this.commandState, [token]: { kind: 'sending' } };
    this.append(wire(command), 'outgoing');

    if (expectsAcknowledgement(command)) {
      this.awaitingAck.set(token, Date.now());
      this.scheduleAckTimeout();
    }
    this.changed();

    this.queue.enqueue(command, (resolved) => this.write(resolved)).then(() => {
      if (!expectsAcknowledgement(command) && this.commandState[token]?.kind === 'sending') {
        this.commandState = { ...this.commandState, [token]: { kind: 'acknowledged', at: Date.now() } };
        this.changed();
      }
    });
  }

  write(command) {
    const text = wire(command);
    const token = acknowledgementToken(command);
    const fail = (reason) => {
      this.awaitingAck.delete(token);
      this.commandState = { ...this.commandState, [token]: { kind: 'failed', reason } };
      this.changed();
    };

    if (this.source === 'simulated') {
      if (!this.simulator) { fail('Not connected.'); return; }
      this.simulator.send(text);
      return;
    }

    if (this.source === 'usb') {
      if (!this.writer) { fail('Not connected.'); return; }
      this.writer.write(new TextEncoder().encode(`${text}\n`)).catch((error) => {
        fail(error.message);
        this.fault(`A command was not accepted by the node: ${error.message}`);
      });
      return;
    }

    // Bluetooth.
    const characteristic = this.writeCharacteristic;
    if (!characteristic) {
      fail(this.notifyCharacteristic ? 'This device does not accept commands.' : 'Not connected.');
      return;
    }
    const bytes = new TextEncoder().encode(`${text}\n`);
    const withResponse = characteristic.properties.write;
    // GATT allows one operation at a time; overlapping writes throw. Each write
    // is chained behind the last and split to 20 bytes, the minimum MTU these
    // modules guarantee — a longer write is rejected outright, not truncated.
    this.writeChain = this.writeChain.then(async () => {
      for (let offset = 0; offset < bytes.length; offset += 20) {
        const slice = bytes.slice(offset, offset + 20);
        if (withResponse && characteristic.writeValueWithResponse) {
          await characteristic.writeValueWithResponse(slice);
        } else if (characteristic.writeValueWithoutResponse) {
          await characteristic.writeValueWithoutResponse(slice);
        } else {
          await characteristic.writeValue(slice);
        }
      }
    }).catch((error) => {
      fail(error.message);
      this.fault(`A command was not accepted by the node: ${error.message}`);
    });
  }

  scheduleAckTimeout() {
    clearTimeout(this.ackTimer);
    this.ackTimer = setTimeout(() => {
      const now = Date.now();
      let changed = false;
      for (const [token, sentAt] of this.awaitingAck) {
        if (now - sentAt >= 3000) {
          this.awaitingAck.delete(token);
          this.commandState = {
            ...this.commandState,
            [token]: { kind: 'failed', reason: 'No acknowledgement in three seconds.' },
          };
          changed = true;
        }
      }
      if (this.awaitingAck.size) this.scheduleAckTimeout();
      if (changed) this.changed();
    }, 3000);
  }

  // ── Bluetooth ────────────────────────────────────────────────────────────

  /**
   * Opens the browser's device chooser. Unfiltered, deliberately: these serial
   * modules usually advertise only a name, and FFE0 is visible only after
   * connecting, so a filtered list is empty next to a working node.
   */
  async connectBluetooth() {
    if (!capabilities.bluetooth) {
      this.fault(bluetoothUnavailableReason());
      this.changed();
      return false;
    }
    const previous = this.source;
    this.connection = 'scanning';
    this.changed();
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: OPTIONAL_SERVICES,
      });
    } catch (error) {
      // Cancelled the chooser: go back to whatever was running.
      this.connection = previous === 'simulated' && this.simulator ? 'simulated' : 'disconnected';
      if (error?.name !== 'NotFoundError') this.fault(`Bluetooth: ${error.message}`);
      else this.note('No node was chosen.');
      this.changed();
      return false;
    }
    await this.openBluetooth(device);
    return true;
  }

  async openBluetooth(device) {
    this.teardownHardware();
    this.resetState();
    this.source = 'bluetooth';
    this.device = device;
    this.deviceName = device.name || 'Unnamed device';
    this.wantsConnection = true;
    this.reconnectAttempt = 0;
    device.addEventListener('gattserverdisconnected', this.onDisconnected);
    try { localStorage.setItem('seismic.node.bluetooth', device.id); } catch { /* ignore */ }
    this.note(`Connecting to ${this.deviceName}.`);
    await this.connectGatt();
  }

  connectGatt = async () => {
    const device = this.device;
    if (!device) return;
    this.connection = this.reconnectAttempt ? 'reconnecting' : 'connecting';
    this.changed();

    try {
      const server = await withTimeout(device.gatt.connect(), 10000,
        'No answer in ten seconds. The usual cause is the module being connected to something '
        + 'else already — its LED is solid rather than blinking when it is.');
      if (this.device !== device) return;

      this.note('Connected. Reading the node\'s services.');
      let services = [];
      try {
        services = await server.getPrimaryServices();
      } catch {
        services = [];
      }
      if (!services.length) {
        this.fault('The node connected but none of its services are ones this page was allowed to '
          + 'open. Serial modules use FFE0 (HM-10, BT05) or Nordic UART; a module in command mode '
          + 'exposes nothing and needs AT+ROLE0 and a power cycle.');
        this.connection = 'connected';
        this.changed();
        return;
      }

      const candidates = [];
      const objects = new Map();
      for (const service of services) {
        let characteristics = [];
        try { characteristics = await service.getCharacteristics(); } catch { /* skip */ }
        for (const characteristic of characteristics) {
          const p = characteristic.properties;
          const canNotify = Boolean(p.notify || p.indicate);
          const canWrite = Boolean(p.write || p.writeWithoutResponse);
          if (!canNotify && !canWrite) continue;
          const candidate = {
            service: service.uuid, characteristic: characteristic.uuid, canNotify, canWrite,
          };
          candidates.push(candidate);
          objects.set(candidate, characteristic);
        }
      }

      const selection = chooseCharacteristics(candidates);
      const notify = selection.notify ? objects.get(selection.notify) : null;
      const write = selection.write ? objects.get(selection.write) : null;
      if (!notify) {
        this.fault('This device has no characteristic that can stream data, so it is not the node '
          + '— it is something else that happened to be nearby. Choose the one your board '
          + 'advertises, usually named HM-10, BT05, or whatever you renamed it to.');
        this.connection = 'connected';
        this.changed();
        return;
      }

      this.notifyCharacteristic = notify;
      this.writeCharacteristic = write;
      notify.addEventListener('characteristicvaluechanged', this.onNotification);
      await notify.startNotifications();

      this.connection = 'connected';
      this.reconnectAttempt = 0;
      const notifyName = shortName(notify.uuid);
      if (write) {
        this.note(`Link open — listening on ${notifyName} and sending on ${shortName(write.uuid)}.`);
      } else {
        this.fault(`Listening on ${notifyName}, but nothing on this device accepts writes — so the `
          + 'node can be watched and not commanded.');
      }
      this.changed();
      this.send(Command.status);
      this.confirmTrafficArrives();
    } catch (error) {
      if (this.device !== device) return;
      this.fault(`Could not connect: ${error.message}`);
      this.scheduleReconnect();
    }
  };

  onNotification = (event) => {
    const value = event.target.value;
    const text = new TextDecoder().decode(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    this.consume(text);
  };

  onDisconnected = () => {
    if (!this.wantsConnection || this.source !== 'bluetooth') return;
    this.notifyCharacteristic = null;
    this.writeCharacteristic = null;
    this.incoming = '';
    this.note('Link dropped. The node carries on and holds its recording; it is retrieved intact '
      + 'when the link comes back.');
    this.scheduleReconnect();
  };

  /** Exponential backoff with jitter, capped at 30 s. */
  scheduleReconnect() {
    if (!this.wantsConnection || this.source !== 'bluetooth') return;
    clearTimeout(this.reconnectHandle);
    this.reconnectAttempt += 1;
    const base = Math.min(2 ** (this.reconnectAttempt - 1), 30);
    const delay = base + Math.random() * base * 0.3;
    this.connection = 'reconnecting';
    this.nextRetryIn = delay;
    this.changed();
    this.reconnectHandle = setTimeout(() => this.connectGatt(), delay * 1000);
  }

  /** Reconnects to a node granted in an earlier visit, where the browser allows it. */
  async reconnectRemembered() {
    if (!navigator.bluetooth?.getDevices) return false;
    let id = null;
    try { id = localStorage.getItem('seismic.node.bluetooth'); } catch { /* ignore */ }
    if (!id) return false;
    try {
      const devices = await navigator.bluetooth.getDevices();
      const device = devices.find((d) => d.id === id);
      if (!device) return false;
      await this.openBluetooth(device);
      return true;
    } catch { return false; }
  }

  // ── USB (Web Serial) ─────────────────────────────────────────────────────

  async connectUSB() {
    if (!capabilities.usb) {
      this.fault('USB serial needs Chrome or Edge on a computer. Safari and Firefox do not '
        + 'support Web Serial.');
      this.changed();
      return false;
    }
    let port;
    try {
      port = await navigator.serial.requestPort();
    } catch (error) {
      if (error?.name !== 'NotFoundError') this.fault(`USB: ${error.message}`);
      else this.note('No port was chosen.');
      this.changed();
      return false;
    }

    this.teardownHardware();
    this.resetState();
    this.source = 'usb';
    this.connection = 'connecting';
    this.deviceName = 'Arduino over USB';
    this.changed();

    try {
      // 115200 is the sketch's Serial.begin; the BLE module runs at 9600.
      await port.open({ baudRate: 115200 });
    } catch (error) {
      this.fault(`Could not open the port: ${error.message}. If the Arduino IDE's serial monitor is `
        + 'open, close it — only one program can hold the port.');
      this.connection = 'disconnected';
      this.changed();
      return false;
    }
    this.port = port;
    this.writer = port.writable.getWriter();
    this.connection = 'connected';
    this.note('USB link open at 115200 baud. Recording chunks travel over the Bluetooth module '
      + 'only, so the recording itself needs a Bluetooth connection; everything else works here.');
    this.changed();
    this.readUSB(port);
    this.send(Command.status);
    this.confirmTrafficArrives();
    return true;
  }

  async readUSB(port) {
    const decoder = new TextDecoder();
    while (this.port === port && port.readable) {
      const reader = port.readable.getReader();
      this.reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) this.consume(decoder.decode(value, { stream: true }));
        }
      } catch (error) {
        if (this.port === port) this.fault(`USB read failed: ${error.message}`);
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
      if (this.port !== port) return;
      // A readable that ended means the board was unplugged.
      this.note('The USB connection closed. Plug the board back in and connect again.');
      this.connection = 'disconnected';
      this.changed();
      return;
    }
  }

  // ── Shared ───────────────────────────────────────────────────────────────

  /**
   * Reassembles lines from whatever the transport hands over. A BLE
   * notification is ~20 bytes and telemetry is over a hundred, so a line
   * arrives in pieces and two lines can share a packet.
   */
  consume(text) {
    this.incoming += text;
    let newline = this.incoming.indexOf('\n');
    while (newline !== -1) {
      const line = this.incoming.slice(0, newline).replace(/\r$/, '');
      this.incoming = this.incoming.slice(newline + 1);
      if (line) this.receive(line);
      newline = this.incoming.indexOf('\n');
    }
    if (this.incoming.length > 2048) {
      this.incoming = '';
      this.fault('Discarded a malformed partial message.');
      this.changed();
    }
  }

  /** A link with no traffic looks like a quiet node. Four seconds is a fault. */
  confirmTrafficArrives() {
    const source = this.source;
    setTimeout(() => {
      if (this.source !== source || this.telemetry || this.connection !== 'connected') return;
      this.fault(source === 'usb'
        ? 'Connected, but the board has sent nothing in four seconds. Check that this is the '
          + "Arduino's port and that the sketch is running — it should send telemetry every second."
        : 'Connected, but the node has sent nothing in four seconds — it should send telemetry '
          + 'every second. The link is fine; the board is not talking. Check the module is on '
          + 'Serial1 and that its baud rate matches the 9600 in the sketch.');
      this.changed();
    }, 4000);
  }

  disconnect() {
    try { localStorage.removeItem('seismic.node.bluetooth'); } catch { /* ignore */ }
    this.teardownHardware();
    this.connection = 'disconnected';
    this.note('Disconnected.');
    this.changed();
  }

  teardownHardware() {
    clearInterval(this.tickHandle);
    this.tickHandle = null;
    this.simulator = null;

    this.wantsConnection = false;
    clearTimeout(this.reconnectHandle);
    if (this.device) {
      this.device.removeEventListener('gattserverdisconnected', this.onDisconnected);
      try { this.notifyCharacteristic?.removeEventListener('characteristicvaluechanged', this.onNotification); } catch { /* ignore */ }
      try { if (this.device.gatt?.connected) this.device.gatt.disconnect(); } catch { /* ignore */ }
    }
    this.device = null;
    this.notifyCharacteristic = null;
    this.writeCharacteristic = null;
    this.writeChain = Promise.resolve();

    const port = this.port;
    this.port = null;
    if (port) {
      (async () => {
        try { await this.reader?.cancel(); } catch { /* ignore */ }
        try { this.writer?.releaseLock(); } catch { /* ignore */ }
        try { await port.close(); } catch { /* ignore */ }
      })();
    }
    this.reader = null;
    this.writer = null;
  }

  // ── Logging ──────────────────────────────────────────────────────────────

  append(text, kind) {
    this.log.unshift({ id: `${Date.now()}-${Math.random()}`, text, at: Date.now(), kind });
    if (this.log.length > LOG_CAPACITY) this.log.length = LOG_CAPACITY;
  }

  note(text) { this.append(text, 'note'); }
  fault(text) { this.append(text, 'fault'); }
}

export function bluetoothUnavailableReason() {
  if (!capabilities.secureContext) {
    return 'Bluetooth in the browser needs a secure page (https or localhost).';
  }
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua)) {
    return 'Safari on iPhone and iPad does not support Web Bluetooth. Use the Seismic iOS app, '
      + 'or open this page in a Web Bluetooth browser such as Bluefy.';
  }
  if (/Firefox/.test(ua)) {
    return 'Firefox does not support Web Bluetooth. Open this page in Chrome or Edge.';
  }
  if (/Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) {
    return 'Safari does not support Web Bluetooth. Open this page in Chrome or Edge.';
  }
  return 'This browser does not expose Web Bluetooth. Use Chrome or Edge on a computer or '
    + 'Android phone, with Bluetooth switched on.';
}

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

function withTimeout(promise, ms, message) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

export const link = new NodeLink();
