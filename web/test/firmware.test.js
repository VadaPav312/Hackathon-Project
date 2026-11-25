// The browser's copy of the firmware protocol, against the same lines the
// Swift tests use, and the simulator driven through a whole event.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  parseLine, wire, Command, acknowledgementToken, expectsAcknowledgement, movesMotor,
  RecordingAssembler, FirmwareNarrator, chooseCharacteristics, shortName, voteSummary,
  votes, ActuationQueue,
} from '../www/js/device/firmware.js';
import { FirmwareSimulator } from '../www/js/device/simulator.js';

test('telemetry parses with the firmware scaling', () => {
  const message = parseLine('{"t":"tel","st":2,"ratio":137,"tmp":214,"snd":118,"pho":320,'
    + '"tilt":0,"occ":1,"va":1,"vt":0,"vs":1,"votes":2,"pb":432,"thr":45}');
  assert.equal(message.type, 'telemetry');
  const t = message.telemetry;
  assert.equal(t.state, 'monitoring');
  assert.equal(t.ratio, 1.37);
  assert.equal(t.temperatureCelsius, 21.4);
  assert.equal(t.isOccupied, true);
  assert.deepEqual(t.votes, votes(true, false, true));
  assert.equal(t.baselinePeriod, 0.432);
  assert.equal(t.triggerThreshold, 4.5);
});

test('acceleration accepts both the three-axis and the legacy form', () => {
  assert.deepEqual(parseLine('{"t":"acc","x":10,"y":-4,"z":2,"r":120}'),
    { type: 'acceleration', x: 10, y: -4, z: 2, ratio: 1.2 });
  assert.deepEqual(parseLine('{"t":"acc","v":55,"r":100}'),
    { type: 'acceleration', x: 55, y: 0, z: 0, ratio: 1 });
});

test('an unknown verdict letter is never green', () => {
  const message = parseLine('{"t":"assess","pb":432,"pa":500,"pct":157,"pga":310,"tiltp":0,'
    + '"pwr":1,"verdict":"Q"}');
  assert.equal(message.assessment.verdict, 'needsInspection');
  assert.equal(message.assessment.periodChangePercent, 15.7);
});

test('non-JSON is dropped, unknown types are kept', () => {
  assert.equal(parseLine('MPU ok'), null);
  assert.equal(parseLine('{"t":"tel"'), null);
  assert.equal(parseLine('{"t":"wibble"}').type, 'unrecognised');
  assert.equal(parseLine('{"t":"phase","p":"dancing"}').type, 'unrecognised');
});

test('commands produce the exact bytes handleCommand compares', () => {
  assert.equal(wire(Command.drill), 'DRILL');
  assert.equal(wire(Command.calibrate), 'CAL');
  assert.equal(wire(Command.power(false)), 'PWR:1');
  assert.equal(wire(Command.power(true)), 'PWR:0');
  assert.equal(wire(Command.water(true)), 'WTR:1');
  assert.equal(wire(Command.triggerThreshold(4.25)), 'THR:43');
  assert.equal(wire(Command.resendChunk(7)), 'REC:7');
  assert.equal(acknowledgementToken(Command.resendChunk(7)), 'REC');
  assert.equal(expectsAcknowledgement(Command.status), false);
  assert.equal(movesMotor(Command.water(true)), true);
  assert.equal(movesMotor(Command.beep), false);
});

test('the vote summary refuses on one channel', () => {
  assert.equal(voteSummary(votes(true, false, false)), '1 of 3 — not declared');
  assert.equal(voteSummary(votes(true, true, false)), '2 of 3 — event declared');
  assert.equal(voteSummary(votes()), 'No channel is voting');
});

test('characteristic choice prefers FFE1 and a same-service write', () => {
  const ffe1 = { service: '0000ffe0-0000-1000-8000-00805f9b34fb', characteristic: '0000ffe1-0000-1000-8000-00805f9b34fb', canNotify: true, canWrite: true };
  const vendor = { service: '0000abcd-0000-1000-8000-00805f9b34fb', characteristic: '0000abce-0000-1000-8000-00805f9b34fb', canNotify: true, canWrite: true };
  const selection = chooseCharacteristics([vendor, ffe1]);
  assert.equal(selection.notify, ffe1);
  assert.equal(selection.write, ffe1);
  assert.equal(shortName(ffe1.service), 'FFE0');

  const nusNotify = { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', characteristic: '6e400003-b5a3-f393-e0a9-e50e24dcca9e', canNotify: true, canWrite: false };
  const nusWrite = { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', characteristic: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', canNotify: false, canWrite: true };
  const nus = chooseCharacteristics([nusWrite, nusNotify]);
  assert.equal(nus.notify, nusNotify);
  assert.equal(nus.write, nusWrite);
});

test('the assembler rejects a bad checksum and reports what is missing', () => {
  const assembler = new RecordingAssembler();
  assembler.begin(45, 50);
  assert.equal(assembler.accept(0, Array(20).fill(1), 20), true);
  assert.equal(assembler.accept(1, Array(20).fill(2), 999), false);
  assembler.end();
  let result = assembler.result();
  assert.equal(result.expectedChunks, 3);
  assert.deepEqual(result.missingChunks, [1, 2]);
  assert.deepEqual(result.corruptChunks, [1]);
  assert.equal(result.isComplete, false);

  assembler.accept(1, Array(20).fill(2), 40);
  assembler.accept(2, Array(5).fill(3), 15);
  result = assembler.result();
  assert.equal(result.isComplete, true);
  assert.equal(result.samples.length, 45);
  assert.ok(Math.abs(result.samples[0] - 9.80665 / 16384) < 1e-12);
});

test('the queue holds motor commands 800 ms apart and lets others through', async () => {
  const sent = [];
  const sleeps = [];
  const queue = new ActuationQueue({ sleep: async (ms) => { sleeps.push(ms); } });
  await Promise.all([
    queue.enqueue(Command.power(false), (c) => sent.push(wire(c))),
    queue.enqueue(Command.water(true), (c) => sent.push(wire(c))),
    queue.enqueue(Command.beep, (c) => sent.push(wire(c))),
  ]);
  assert.deepEqual(sent.slice().sort(), ['BEEP', 'PWR:1', 'WTR:1']);
  assert.deepEqual(sleeps, [800, 800]);
});

test('the narrator speaks only when something changed', () => {
  const narrator = new FirmwareNarrator();
  const tel = (va) => ({
    type: 'telemetry',
    telemetry: { votes: votes(va, false, false), soundLevel: 118, ratio: 1 },
  });
  assert.equal(narrator.narrate(tel(false)).length, 0);
  const refusal = narrator.narrate(tel(true));
  assert.equal(refusal.length, 1);
  assert.match(refusal[0].text, /only 1 of my 3 sensors/);
  assert.equal(narrator.narrate(tel(true)).length, 0);
  assert.match(narrator.narrate(tel(false))[0].text, /settled down/);

  const spoken = narrator.narrate({ type: 'actuator', device: 'power', state: 'commanded' });
  assert.equal(spoken[0].isSpoken, true);
  assert.equal(narrator.narrate({ type: 'actuator', device: 'power', state: 'commanded' }).length, 0);
});

test('the simulator runs a whole drill and every line parses', () => {
  const simulator = new FirmwareSimulator();
  const messages = [];
  simulator.onLine = (line) => {
    const message = parseLine(line);
    assert.ok(message, `unparseable line ${line}`);
    assert.notEqual(message.type, 'unrecognised', line);
    messages.push(message);
  };
  simulator.start();
  for (let i = 0; i < 20; i += 1) simulator.tick(0.05);
  simulator.send('DRILL');
  for (let i = 0; i < 20 * 30; i += 1) simulator.tick(0.05);

  const types = new Set(messages.map((m) => m.type));
  for (const type of ['boot', 'calibrated', 'telemetry', 'acceleration', 'triggered', 'countdown',
    'phase', 'actuator', 'verification', 'stepperProgress', 'recordingBegan', 'recordingChunk',
    'recordingEnded', 'assessment', 'acknowledged', 'note']) {
    assert.ok(types.has(type), `simulator never produced ${type}`);
  }

  const assembler = new RecordingAssembler();
  for (const m of messages) {
    if (m.type === 'recordingBegan') assembler.begin(m.sampleCount, m.sampleRate);
    if (m.type === 'recordingChunk') assembler.accept(m.index, m.samples, m.checksum);
  }
  assert.equal(assembler.result().isComplete, true);
  assert.equal(assembler.result().samples.length, 500);

  const trigger = messages.find((m) => m.type === 'triggered');
  assert.equal(trigger.isDrill, true);
  const verdict = messages.find((m) => m.type === 'assessment');
  assert.ok(['green', 'amber', 'red'].includes(verdict.assessment.verdict));
});

test('a dropped chunk is recoverable with REC:n', () => {
  const simulator = new FirmwareSimulator();
  const assembler = new RecordingAssembler();
  simulator.onLine = (line) => {
    const m = parseLine(line);
    if (m.type === 'recordingBegan') assembler.begin(m.sampleCount, m.sampleRate);
    if (m.type === 'recordingChunk') assembler.accept(m.index, m.samples, m.checksum);
  };
  simulator.start();
  simulator.dropChunkOnNextTransfer = 7;
  simulator.send('DRILL');
  for (let i = 0; i < 20 * 30; i += 1) simulator.tick(0.05);
  assert.deepEqual(assembler.result().missingChunks, [7]);
  simulator.send('REC:7');
  assert.equal(assembler.result().isComplete, true);
});
