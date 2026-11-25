// You can hear a building.
//
// As Seismic/Audio/Sonification.swift does: the building's period is
// transposed up six octaves — a pure multiplication, so every ratio survives —
// and played. Play the before and after periods together and the change stops
// being a percentage: two tones nine hertz apart beat against each other nine
// times a second, and you hear the damage as a throb.

import { fundamentalPeriod, empiricalPeriod } from '../core/structures.js';

const OCTAVES = 6;
let context = null;

function audio() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return null;
  context ??= new Context();
  if (context.state === 'suspended') context.resume();
  return context;
}

export const toneFor = (periodSeconds) => (2 ** OCTAVES) / periodSeconds;

function play(frequencies, seconds = 3) {
  const ctx = audio();
  if (!ctx) return false;
  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, now);
  master.gain.linearRampToValueAtTime(0.18, now + 0.08);
  master.gain.setValueAtTime(0.18, now + seconds - 0.4);
  master.gain.linearRampToValueAtTime(0, now + seconds);
  master.connect(ctx.destination);
  for (const frequency of frequencies) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    osc.connect(master);
    osc.start(now);
    osc.stop(now + seconds + 0.05);
  }
  return true;
}

export function buildingPeriod(building) {
  try {
    const period = fundamentalPeriod(building);
    if (Number.isFinite(period) && period > 0) return period;
  } catch { /* fall through */ }
  return empiricalPeriod(building);
}

/** One building's own note. */
export function hearBuilding(building) {
  if (!building) return null;
  const period = buildingPeriod(building);
  play([toneFor(period)]);
  return { period, frequency: toneFor(period) };
}

/** Before and after, together: the beat frequency is the damage. */
export function hearChange(periodBefore, periodAfter) {
  const a = toneFor(periodBefore);
  const b = toneFor(periodAfter);
  play([a], 1.6);
  setTimeout(() => play([b], 1.6), 1800);
  setTimeout(() => play([a, b], 4), 3800);
  return { before: a, after: b, beat: Math.abs(a - b) };
}
