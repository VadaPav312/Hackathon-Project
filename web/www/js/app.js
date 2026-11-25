// The shell: what is on screen, and what drives it.
//
// Two things run underneath every screen:
//
//   * the phone-side simulated sensor (core/node.js), which feeds the monitor,
//     the period measurement and the simulator, and
//   * the link to the Arduino node (device/link.js) — simulated, Bluetooth or
//     USB — which feeds the Hardware and Sensors screens and can declare an
//     earthquake on its own.
//
// Either can start the event takeover. The node snapshot is deliberately *not*
// broadcast to every screen — only screens that draw live motion subscribe.

import { store } from './state.js';
import { SimulatedNode } from './core/node.js';
import { configureChrome, Haptics, Speech, setHapticsEnabled } from './platform.js';
import { el, clear, icon, append } from './ui/dom.js';
import { startTour, isTourDue } from './ui/tour.js';
import { renderDock } from './ui/orb.js';
import { renderTakeover } from './ui/takeover.js';
import { emergencyCall, buildReport, syncCallScreen } from './ui/emergency.js';
import { link } from './device/link.js';
import { Command } from './device/firmware.js';
import { voice } from './ui/voice.js';
import { maybeShowWelcome, simulateButton } from './ui/welcome.js';

import { renderHome } from './screens/home.js';
import { renderMonitor } from './screens/monitor.js';
import { renderSimulator } from './screens/simulator.js';
import { renderMap } from './screens/map.js';
import { renderLibrary } from './screens/library.js';
import { renderAssess } from './screens/assess.js';
import { renderAnalysis } from './screens/analysis.js';
import { renderNode } from './screens/node.js';
import { renderFeed } from './screens/feed.js';
import { renderPrepare } from './screens/prepare.js';
import { renderHousehold } from './screens/household.js';
import { renderNetwork } from './screens/network.js';
import { renderShakeTable } from './screens/shaketable.js';
import { renderSettings } from './screens/settings.js';
import { renderHardware } from './screens/hardware.js';
import { renderSensors } from './screens/sensors.js';
import { renderAuth } from './screens/auth.js';
import { renderOnboarding } from './screens/onboarding.js';

/** The same sixteen sections as AppSection in RootView.swift. */
const SECTIONS = {
  home: { title: 'Home', icon: 'home', blurb: 'Your building at a glance: its verdict, its rhythm and the sensor watching it.', render: renderHome },
  monitor: { title: 'Monitor', icon: 'wave', blurb: 'Live ground motion from the sensor. A spike on the lower strip means shaking.', render: renderMonitor },
  simulator: { title: 'Simulator', icon: 'cube', blurb: 'Shake your building with a real historic earthquake and watch it respond.', render: renderSimulator },
  map: { title: 'Map', icon: 'map', blurb: 'Earthquakes near you, and how nearby buildings were assessed after one.', render: renderMap },
  assess: { title: 'Assess', icon: 'shield', blurb: 'Is it safe to go back in? The verdict after an event, and why.', render: renderAssess },
  device: { title: 'Hardware', icon: 'cpu', blurb: 'The sensor node: connect it, test it and watch its sensors vote.', render: renderHardware },
  channels: { title: 'Sensors', icon: 'chart', blurb: 'Each sensor on its own, so you can see which one saw what.', render: renderSensors },
  analysis: { title: 'Analysis', short: 'Analyse', icon: 'analysis', blurb: 'The engineering detail behind a verdict, for anyone who wants it.', render: renderAnalysis },
  library: { title: 'Library', icon: 'building', blurb: 'Every building you have added, plus ten real ones to learn from.', render: renderLibrary },
  feed: { title: 'Feed', icon: 'globe', blurb: 'Live earthquakes worldwide from the USGS, updated every few minutes.', render: renderFeed },
  prepare: { title: 'Preparedness', short: 'Prepare', icon: 'checklist', blurb: 'A checklist for before the next one, so you are ready when it comes.', render: renderPrepare },
  household: { title: 'Household', icon: 'people', blurb: 'Share your building and its verdict with the people you live with.', render: renderHousehold },
  network: { title: 'Network', icon: 'network', blurb: 'Several sensors working together to pinpoint where shaking began.', render: renderNetwork },
  shakeTable: { title: 'Shake table', short: 'Shake', icon: 'slider', blurb: 'Compare what the model predicted with what a shake table measured.', render: renderShakeTable },
  node: { title: 'Node', icon: 'sensor', blurb: 'The raw state of the sensor node, for troubleshooting.', render: renderNode },
  settings: { title: 'Settings', icon: 'gear', blurb: 'Units, sound, voice, your account, and replaying this tour.', render: renderSettings },
};

const PRIMARY = ['home', 'monitor', 'simulator', 'map'];
const BLOOM = ['assess', 'device', 'channels', 'analysis', 'library', 'feed', 'prepare',
  'household', 'network', 'shakeTable', 'node', 'settings'];

const ALIASES = { hardware: 'device', sensors: 'channels', prepare: 'prepare', shake: 'shakeTable' };

const app = {
  section: 'home',
  cleanup: null,
  node: null,
  tickHandle: null,
};

// ── Rendering ──────────────────────────────────────────────────────────────

export function navigate(section) {
  const key = SECTIONS[section] ? section : ALIASES[section];
  if (!SECTIONS[key]) return;
  app.section = key;
  render();
  document.getElementById('screen')?.scrollTo({ top: 0 });
}

export function currentSection() { return app.section; }

export function render() {
  const root = document.getElementById('app');
  if (!root) return;

  // A screen that set up timers, observers or a WebGL context must be given
  // the chance to tear them down, or a renderer leaks per navigation.
  app.cleanup?.();
  app.cleanup = null;
  clear(root);

  if (!store.get('account')) {
    append(root, renderAuth({ onDone: render }));
    return;
  }
  if (!store.get('didCompleteOnboarding')) {
    append(root, renderOnboarding({ node: app.node, onDone: render }));
    return;
  }

  const section = SECTIONS[app.section];
  // The staggered reveal plays when you arrive at a section, not every time a
  // screen re-renders itself in place, or live updates would replay it.
  const arriving = app.revealed !== app.section;
  app.revealed = app.section;
  const screen = el(arriving ? 'main.arriving#screen' : 'main#screen');
  const cleanups = [];
  const context = {
    node: app.node,
    link,
    navigate,
    rerender: render,
    onCleanup: (fn) => { cleanups.push(fn); },
  };
  app.cleanup = () => { for (const fn of cleanups) fn(); };

  const { dock } = renderDock({
    tabs: PRIMARY,
    sections: SECTIONS,
    current: app.section,
    bloomItems: BLOOM,
    onSelect: navigate,
  });

  append(root, [navbar(section), screen, dock, simulateButton({ navigate, link, render })]);
  append(screen, el('.screen-inner', {}, [section.render(context)]));

  requestAnimationFrame(() => {
    if (isTourDue()) startTour({ navigate });
  });
}

function navbar(section) {
  return el('header.navbar', {}, [
    el('.navbar-title', {}, [
      el('h1', { text: section.title }),
      section.blurb && el('p.navbar-blurb', { text: section.blurb }),
    ]),
    el('.navbar-actions', {}, [
      el('button.icon-button', {
        type: 'button',
        'aria-label': 'Show me around',
        title: 'Show me around',
        id: 'help-button',
        on: { click: () => { Haptics.selection(); startTour({ navigate }); } },
      }, [el('span.help-glyph', { text: '?' })]),
      voice.isSupported && el('button.icon-button', {
        type: 'button',
        'aria-label': 'Voice command',
        id: 'voice-button',
        on: { click: () => voice.listen() },
      }, [icon('mic', { size: 20 })]),
      el('button.icon-button', {
        type: 'button',
        'aria-label': 'Hardware',
        on: { click: () => { Haptics.selection(); navigate('device'); } },
      }, [icon('cpu', { size: 20 })]),
      el('button.icon-button', {
        type: 'button',
        'aria-label': 'Settings',
        id: 'more-button',
        on: { click: () => { Haptics.selection(); navigate('settings'); } },
      }, [icon('gear', { size: 20 })]),
    ]),
  ]);
}

// ── The event takeover ─────────────────────────────────────────────────────

let takeoverNode = null;
let lastCountdownSecond = null;
let callTimer = null;

/**
 * Begins an event. `source: 'node'` when the Arduino (or its simulator)
 * declared it; otherwise the phone-side sensor or a drill started it.
 */
export function beginEvent(details) {
  if (store.get('activeEvent')) return;
  const event = {
    id: `event-${Date.now()}`,
    startedAt: Date.now(),
    warningSeconds: details.warningSeconds ?? null,
    magnitude: details.magnitude ?? null,
    distanceKm: details.distanceKm ?? null,
    isDrill: Boolean(details.isDrill),
    source: details.source ?? 'phone',
    acknowledged: false,
  };
  store.set('activeEvent', event, { persist: false });
  Haptics.notification('WARNING');

  const seconds = event.warningSeconds;
  if (event.source !== 'node') {
    Speech.speak(event.isDrill
      ? 'This is a drill. Drop, cover, hold on.'
      : seconds && seconds > 2
        ? `Earthquake detected. Strong shaking expected in ${Math.round(seconds)} seconds. `
          + 'Drop, cover and hold on.'
        : 'Earthquake detected. Drop, cover and hold on.', { urgent: true });
  }

  // The safety actions on the phone-side sensor: power first, then water, one
  // motor at a time. A drill rehearses the warning without moving anything.
  if (event.source === 'phone' && !event.isDrill) {
    app.node.fire('mainsPower');
    setTimeout(() => app.node.fire('waterMain'), 1000);
  }

  showTakeover();

  // The call, a beat later for a phone event — the warning has to be heard
  // first. A node event places it straight away, as AppEnvironment does.
  clearTimeout(callTimer);
  callTimer = setTimeout(placeEmergencyCall, event.source === 'node' ? 300 : 6000);

  store.set('events', [...store.get('events'), {
    id: event.id,
    buildingId: store.get('selectedBuildingId'),
    startedAt: event.startedAt,
    magnitude: event.magnitude,
    isDrill: event.isDrill,
    source: event.source,
  }]);
}

function placeEmergencyCall() {
  const event = store.get('activeEvent');
  if (!event || emergencyCall.isActive) return;
  const report = buildReport({
    event,
    building: store.selectedBuilding,
    occupied: link.telemetry ? link.telemetry.isOccupied : null,
    householdSize: store.get('household')?.members?.length ?? 0,
    actuators: event.source === 'node'
      ? link.actuators
      : Object.fromEntries(Object.entries(store.get('node')?.actuators ?? {}).map(([k, a]) => [
        k === 'mainsPower' ? 'power' : k === 'waterMain' ? 'water' : k,
        a.state === 'confirmed' ? 'confirmed' : a.state === 'unconfirmed' ? 'failed' : a.state,
      ])),
  });
  emergencyCall.place(report);
}

function showTakeover() {
  if (!takeoverNode) {
    takeoverNode = el('.takeover', { role: 'alertdialog', 'aria-modal': 'true' });
    document.body.append(takeoverNode);
  }
  updateTakeover();
}

function updateTakeover() {
  const event = store.get('activeEvent');
  if (!event || !takeoverNode) return;

  renderTakeover(takeoverNode, {
    event,
    link,
    call: emergencyCall,
    phoneActuators: store.get('node')?.actuators,
    onSafe: acknowledgeEvent,
    onDismiss: endEvent,
  });

  // One haptic per whole second, escalating.
  const elapsed = (Date.now() - event.startedAt) / 1000;
  if (event.warningSeconds !== null && elapsed < event.warningSeconds) {
    const second = Math.ceil(event.warningSeconds - elapsed);
    if (second !== lastCountdownSecond) {
      lastCountdownSecond = second;
      Haptics.countdown(second);
    }
  }

  // Clears itself once acknowledged and the shaking is long over.
  if (event.acknowledged && elapsed > 45) endEvent();
}

function acknowledgeEvent() {
  const event = store.get('activeEvent');
  if (!event) return;
  store.set('activeEvent', { ...event, acknowledged: true }, { persist: false });
  Haptics.selection();
  emergencyCall.hangUp();
  Speech.stop();
  // The board stands down with the person: RESET restores the actuators and
  // clears its latched event state, so the hardware stops saying "danger" the
  // moment the phone says "fine".
  if (link.isLive && event.source === 'node') link.send(Command.reset);
  updateTakeover();
  syncCalls();
}

export function endEvent() {
  const ended = store.get('activeEvent');
  store.set('activeEvent', null, { persist: false });
  clearTimeout(callTimer);
  // Ending a drill ends its simulated call too, so the verdict is what is left
  // on screen rather than the call transcript.
  if (ended?.isDrill) { emergencyCall.hangUp(); emergencyCall.dismiss(); }
  takeoverNode?.remove();
  takeoverNode = null;
  lastCountdownSecond = null;
  syncCalls();
  // The earthquake screen just closed on an event that produced a verdict:
  // open it, rather than leaving the person on whatever was underneath.
  const latest = store.latestAssessment;
  if (ended && latest && latest.createdAt >= ended.startedAt) navigate('assess');
  else render();
}

function syncCalls() {
  syncCallScreen({ takeoverVisible: Boolean(store.get('activeEvent')) });
}

// ── The node link ──────────────────────────────────────────────────────────

function wireLink() {
  link.on((type, payload) => {
    switch (type) {
      case 'declared':
        beginEvent({ warningSeconds: 5, isDrill: payload.isDrill, source: 'node', magnitude: null });
        break;
      case 'spoken':
        // Four kinds of sentence are important enough to be said aloud. The
        // takeover speaks its own warning for phone events; for a node event
        // the node's narration is the voice.
        if (store.get('settings').speaksAutomatically !== false) Speech.speak(payload);
        break;
      case 'countdown':
        Haptics.countdown(payload);
        break;
      case 'assessment':
        recordNodeAssessment(payload);
        break;
      case 'change':
        if (takeoverNode) updateTakeover();
        break;
      default:
        break;
    }
  });
  emergencyCall.on(() => {
    if (takeoverNode) updateTakeover();
    syncCalls();
  });
}

/** The node's verdict becomes the building's assessment, with its evidence. */
function recordNodeAssessment(a) {
  const verdict = { green: 'safe', amber: 'caution', red: 'unsafe' }[a.verdict] ?? 'caution';
  const assessment = {
    id: `node-${Date.now()}`,
    buildingId: store.get('selectedBuildingId'),
    createdAt: Date.now(),
    verdict,
    confidence: link.hasSuspectRecording ? 0.3 : 0.8,
    periodChangePercent: a.periodChangePercent,
    maximumDrift: 0,
    peakGroundAcceleration: a.peakGroundAcceleration,
    periodBefore: a.periodBefore,
    periodAfter: a.periodAfter,
    source: link.isHardware ? 'node' : 'simulated node',
    note: `Measured by the ${link.isHardware ? 'Seismic node' : 'simulated node'}: period `
      + `${a.periodBefore.toFixed(3)} s → ${a.periodAfter.toFixed(3)} s, peak ground acceleration `
      + `${a.peakGroundAcceleration.toFixed(3)} g, permanent tilt ${a.hasPermanentTilt ? 'yes' : 'no'}, `
      + `power cut ${a.powerCutConfirmed ? 'confirmed' : 'not confirmed'}.`
      + (link.hasSuspectRecording ? ' The node browned out around this event, so it is marked '
        + 'suspect.' : '')
      + (a.verdict === 'needsInspection' ? ' The node could not call it either way.' : ''),
  };
  store.set('assessments', [...store.get('assessments'), assessment]);
  store.enqueueSync('assessment', assessment.id);
}

// ── The tick ───────────────────────────────────────────────────────────────

function startTicking() {
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    const delta = Math.min((now - last) / 1000, 0.25);
    last = now;

    app.node.tick(delta);
    store.set('node', app.node.snapshot(), { persist: false });

    if (store.get('activeEvent')) updateTakeover();
    app.tickHandle = setTimeout(tick, 50);
  };
  tick();
}

// ── Launch ─────────────────────────────────────────────────────────────────

async function boot() {
  await configureChrome();
  await store.load();
  setHapticsEnabled(store.get('settings').hapticsEnabled !== false);

  document.body.prepend(el('.ambient', { 'aria-hidden': 'true' }, [el('i'), el('i'), el('i')]));

  app.node = new SimulatedNode({ building: store.selectedBuilding });
  app.node.connect();
  app.node.on((type) => {
    if (type === 'triggered') {
      beginEvent({
        warningSeconds: app.node.event?.sArrival ?? null,
        magnitude: app.node.event?.magnitude ?? null,
        distanceKm: app.node.event?.distanceKm ?? null,
      });
    }
    if (type === 'connection') store.set('nodeLog', app.node.log.slice(), { persist: false });
  });
  store.subscribe('selectedBuildingId', () => app.node.setBuilding(store.selectedBuilding));

  wireLink();
  link.useSimulator();
  // A board granted on an earlier visit reconnects without a tap, where the
  // browser allows it (Chrome with persistent Bluetooth permissions).
  link.reconnectRemembered();

  voice.attach({ navigate, link, beginEvent });

  startTicking();

  const params = new URLSearchParams(location.search);
  if (params.get('guest') === '1' && !store.get('account')) {
    store.set('account', { id: 'guest', name: 'Guest', isGuest: true });
  }
  if (params.get('onboarded') === '1') {
    store.set('didCompleteOnboarding', true);
    store.set('didCompleteTutorial', params.get('tour') !== '1');
  }
  render();
  const tab = params.get('tab');
  if (tab) navigate(tab);
  maybeShowWelcome({ navigate, link, render });
  // The Simulate button appears once the tour is finished.
  store.subscribe('didCompleteTutorial', () => render());
  if (params.get('demoEvent') === '1') setTimeout(() => link.send(Command.drill), 2000);
}

window.addEventListener('DOMContentLoaded', boot);

// Exposed for the tour and screens that reach the shell.
window.seismic = {
  navigate, render, beginEvent, endEvent, store, link,
  get node() { return app.node; },
  sections: SECTIONS,
};
