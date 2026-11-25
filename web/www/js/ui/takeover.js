// The event takeover, as Seismic/Screens/EventTakeoverView.swift draws it.
//
// Life safety outranks everything. During an event this covers the entire
// screen: the countdown, the instruction, the node's own live commentary, the
// actuator strip, the simulated call as one line at the top, and — once the
// node has re-measured the building — whether it is safe to go back in.

import { el, icon, setChildren } from './dom.js';
import { emergencyNumber } from './emergency.js';

const PHONE_LABELS = { mainsPower: 'Building power', waterMain: 'Water main' };
const NODE_LABELS = { power: 'Building power', water: 'Water main' };
const NODE_ICONS = { power: 'bolt', water: 'drop' };

export function renderTakeover(root, { event, link, call, phoneActuators, onSafe, onDismiss }) {
  const elapsed = (Date.now() - event.startedAt) / 1000;
  const total = event.warningSeconds;
  const arrived = total === null || total === undefined || elapsed >= total;
  const remaining = arrived ? 0 : Math.max(Math.ceil(total - elapsed), 0);

  wireActions(root, { onSafe, onDismiss });
  root.classList.toggle('drill', event.isDrill);
  root.classList.toggle('arrived', arrived && !event.isDrill);

  const fromNode = event.source === 'node';
  const assessment = fromNode ? link.assessment : null;
  const lastLine = fromNode ? link.commentary[link.commentary.length - 1] : null;
  const showLive = lastLine && (!arrived || link.isEventRunning);

  // Actuators: the node's own report when the node declared it, otherwise the
  // phone-side simulation's.
  const strip = fromNode
    ? Object.keys(NODE_LABELS).map((key) => ({
      key, label: NODE_LABELS[key], iconName: NODE_ICONS[key], state: link.actuators[key] ?? 'idle',
    }))
    : Object.keys(PHONE_LABELS).map((key) => {
      const raw = phoneActuators?.[key]?.state ?? 'idle';
      const state = raw === 'confirmed' ? 'confirmed'
        : raw === 'inProgress' || raw === 'queued' ? 'commanded'
          : raw === 'unconfirmed' || raw === 'failed' ? 'failed' : 'idle';
      return { key, label: PHONE_LABELS[key], iconName: key === 'mainsPower' ? 'bolt' : 'drop', state };
    });

  // Two levels of update. The caller ticks every 50 ms to keep the countdown
  // exact. Rebuilding the screen on every change restarted its animations (the
  // throbbing SHAKING NOW sign, the commentary sliding in), which read as
  // flicker. So the layout is rebuilt only when its shape changes, and the
  // text that changes often (the countdown, the node's commentary, the call,
  // the safety actions) is patched in place.
  const structureKey = JSON.stringify([
    arrived, event.isDrill, event.acknowledged, event.magnitude,
    assessment?.verdict, assessment?.periodAfter, Boolean(showLive), call.isActive,
  ]);
  const callText = call.stage === 'acknowledged'
    ? `${emergencyNumber()} HAS THE REPORT` : `CALLING ${emergencyNumber()}`;
  const actuatorNodes = () => strip.map((s) => el(`div.${s.state}`, {}, [
    icon(s.state === 'confirmed' ? 'check' : s.iconName, { size: 13, stroke: 2.2 }),
    el('span', { text: s.label }),
  ]));
  const actuatorLabel = `Safety actions: ${strip.map((s) => `${s.label} ${s.state}`).join(', ')}`;

  if (root.dataset.structure === structureKey && root.firstChild) {
    const set = (selector, text) => {
      const node = root.querySelector(selector);
      if (node && node.textContent !== text) node.textContent = text;
    };
    if (!arrived) {
      set('.takeover-count .number', String(remaining));
      set('.takeover-count .unit', remaining === 1 ? 'SECOND UNTIL STRONG SHAKING' : 'SECONDS UNTIL STRONG SHAKING');
      root.querySelector('.takeover-count')?.setAttribute('aria-label', `${remaining} seconds until strong shaking`);
    }
    if (showLive) set('.takeover-live span', lastLine.text);
    if (call.isActive) set('.takeover-call .call-text', callText);
    const actuators = root.querySelector('.takeover-actuators');
    if (actuators && actuators.getAttribute('aria-label') !== actuatorLabel) {
      actuators.setAttribute('aria-label', actuatorLabel);
      actuators.replaceChildren(...actuatorNodes());
    }
    return;
  }
  root.dataset.structure = structureKey;

  setChildren(root, el('.takeover-inner', {}, [
    el('.takeover-header', {}, [
      el('.hstack', { style: { gap: '6px' } }, [
        icon(event.isDrill ? 'walk' : 'warning', { size: 16, stroke: 2.4 }),
        el('span', { text: event.isDrill ? 'DRILL — NOT A REAL EVENT' : 'EARTHQUAKE DETECTED' }),
      ]),
      event.magnitude && el('.mag', {}, [`M ${event.magnitude.toFixed(1)}`, el('small', { text: 'estimated' })]),
    ]),

    call.isActive && el('.takeover-call', { 'aria-label': 'Calling emergency services. This is simulated.' }, [
      el('span.dot', {}, [icon('phone', { size: 12, stroke: 2.4 })]),
      el('span.call-text', { text: callText }),
      el('small', { text: '· simulated' }),
    ]),

    el('.takeover-count', {
      'aria-label': arrived ? 'Strong shaking now' : `${remaining} seconds until strong shaking`,
    }, arrived
      ? [el('.now', { text: 'SHAKING NOW' })]
      : [
        el('.number', { text: String(remaining) }),
        el('.unit', { text: remaining === 1 ? 'SECOND UNTIL STRONG SHAKING' : 'SECONDS UNTIL STRONG SHAKING' }),
      ]),

    assessment && el(`.takeover-verdict${assessment.verdict === 'green' ? '.safe' : ''}`, {}, [
      el('h2', { text: assessment.verdict === 'green' ? 'SAFE TO GO BACK IN' : 'DO NOT GO BACK IN' }),
      el('p', { text: reEntryReason(assessment), style: { opacity: '0.9', marginTop: '6px' } }),
    ]),

    showLive && el('.takeover-live', {}, [
      icon('sensor', { size: 14, stroke: 2.2 }),
      el('span', { text: lastLine.text }),
    ]),

    el('.takeover-instruction', {}, [
      el('h2', { text: arrived ? 'STAY DOWN' : 'DROP, COVER, HOLD ON' }),
      el('p', {
        text: arrived
          ? 'Stay where you are until the shaking stops. Do not run outside.'
          : 'Get under a sturdy table. Cover your head and neck. Hold on until it stops.',
      }),
    ]),

    el('.takeover-actuators', { 'aria-label': actuatorLabel }, actuatorNodes()),

    event.acknowledged
      ? el('.stack', {}, [
        el('.takeover-safe', {}, [
          icon('check', { size: 20, stroke: 2.4 }),
          el('span', { text: 'Marked safe. Your household has been told.' }),
        ]),
        el('button.takeover-quiet', { type: 'button', dataset: { action: 'dismiss' } }, 'Dismiss'),
      ])
      : el('.stack', {}, [
        el('button.btn-emergency', { type: 'button', dataset: { action: 'safe' } }, "I'M SAFE"),
        event.isDrill && el('button.takeover-quiet', { type: 'button', dataset: { action: 'dismiss' } }, 'End drill'),
      ]),
  ]));
}

// The takeover is rebuilt whenever its layout changes. A listener on each
// button would die with it: the button pressed is not the
// button released, and the browser never fires `click`. So the actions are
// handled once, on the container that survives, and on `pointerup` as well as
// `click` (which still covers the keyboard), de-duplicated.
function wireActions(root, handlers) {
  root.takeoverHandlers = handlers;
  if (root.takeoverWired) return;
  root.takeoverWired = true;
  let last = 0;
  const act = (event) => {
    const target = event.target.closest?.('[data-action]');
    if (!target || !root.contains(target)) return;
    const now = Date.now();
    if (now - last < 400) return;
    last = now;
    const { onSafe, onDismiss } = root.takeoverHandlers;
    (target.dataset.action === 'safe' ? onSafe : onDismiss)?.();
  };
  root.addEventListener('pointerup', act);
  root.addEventListener('click', act);
}

function reEntryReason(a) {
  const before = a.periodBefore.toFixed(2);
  const after = a.periodAfter.toFixed(2);
  const change = Math.abs(a.periodChangePercent).toFixed(0);
  switch (a.verdict) {
    case 'green':
      return `The building sways as it did before — ${before} s then ${after} s. No stiffness was `
        + 'lost, so nothing structural has changed.';
    case 'amber':
      return `Sway went from ${before} s to ${after} s, ${change}% slower. Something has softened. `
        + 'Have it looked at before you stay in it.';
    case 'red':
      return `Sway went from ${before} s to ${after} s — ${change}% slower. A building loses `
        + 'stiffness when it is damaged, and that much means structural damage. Stay out.';
    default:
      return 'The measurement is not clear enough to call either way, and a guess is worse than '
        + 'nothing here. Treat it as unsafe until somebody qualified has looked.';
  }
}
