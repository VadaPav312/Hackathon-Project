// The first thing a visitor to the web build sees: what this is, what is
// simulated, and one button that runs everything. And, once they are in, a
// Simulate button that stays available.

import { el, icon } from './dom.js';
import { store } from '../state.js';
import { Command } from '../device/firmware.js';
import { Haptics } from '../platform.js';

const SEEN_KEY = 'seismic.webWelcomeSeen';

function seen() {
  try { return localStorage.getItem(SEEN_KEY) === '1'; } catch { return false; }
}
function markSeen() {
  try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* private window: show again next time */ }
}

/**
 * Starts a simulated earthquake straight away, from anywhere, including before
 * sign-in and onboarding: the simulated node runs its complete sequence (three
 * sensors vote, power and water are cut and verified, the emergency call, the
 * recording, the re-measurement). When the person closes the earthquake
 * screen, the app opens Assess on the new verdict.
 */
export function simulateEarthquake({ navigate, link, render }) {
  Haptics.selection();
  if (!store.get('account')) store.set('account', { id: 'guest', name: 'Guest', isGuest: true });
  store.set('didCompleteOnboarding', true);
  store.set('didCompleteTutorial', true);
  window.seismic?.endEvent?.();
  render();
  navigate('home');
  link.send(Command.drill);
}

const POINTS = [
  ['cpu', 'Built for iPhone and hardware',
    'Seismic is a native iOS app that pairs with a physical sensor node (an Arduino bolted to the '
    + 'building). This web version lets you try it without either.'],
  ['sensor', 'A simulated node stands in for the hardware',
    'It speaks the same protocol as the real board and runs the same sequence: three sensors vote, '
    + 'power and water are cut and verified, the recording is sent, and the building is re-measured.'],
  ['globe', 'Driven by real earthquakes',
    'Buildings are shaken by ground motions modelled on real historic earthquakes (El Centro, '
    + 'Northridge, Kobe, Tōhoku) from their published peak acceleration, duration and period. The '
    + 'Feed shows live earthquakes from the USGS.'],
  ['analysis', 'Real hybrid AI',
    'The analyst runs on Firebase AI Logic: Gemini Nano on this device when Chrome has it, Gemini '
    + 'in the cloud when it does not.'],
];

/** Shows the welcome once per browser, or always with `?welcome=1`. */
export function maybeShowWelcome(context) {
  const force = new URLSearchParams(location.search).get('welcome') === '1';
  if (!force && seen()) return;
  showWelcome(context);
}

export function showWelcome(context) {
  if (document.querySelector('.welcome-backdrop')) return;
  const backdrop = el('.welcome-backdrop', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'welcome-title' });
  const close = () => { markSeen(); backdrop.remove(); };

  backdrop.append(el('.welcome-card', {}, [
    el('.welcome-alert', {}, [
      icon('warning', { size: 34, stroke: 2.4 }),
      el('h2#welcome-title', { text: 'PLEASE READ' }),
    ]),
    el('p.welcome-lead', {
      text: 'Seismic is a native iOS app that needs its hardware sensor. On this website, a '
        + 'simulated node is used instead, and everything you see is simulated.',
    }),
    el('.welcome-badge', { text: 'WEB DEMO · EVERYTHING IS SIMULATED' }),
    el('.welcome-points', {}, POINTS.map(([iconName, title, body]) => el('.welcome-point', {}, [
      el('.welcome-icon', {}, [icon(iconName, { size: 18 })]),
      el('div', {}, [el('strong', { text: title }), el('p', { text: body })]),
    ]))),
    el('button.btn.btn-primary.block', {
      type: 'button',
      on: { click: () => { close(); simulateEarthquake(context); } },
    }, [icon('play', { size: 18 }), 'Simulate an earthquake']),
    el('button.btn.btn-secondary.block', { type: 'button', on: { click: close } }, 'Explore on my own'),
    el('p.welcome-foot', {
      text: 'You can simulate another earthquake at any time with the Simulate button at the bottom right.',
    }),
  ]));
  document.addEventListener('keydown', function escape(event) {
    if (event.key === 'Escape') { close(); document.removeEventListener('keydown', escape); }
  });
  document.body.append(backdrop);
}

/** The floating Simulate button, shown once onboarding and the tour are done. */
export function simulateButton(context) {
  if (!store.get('didCompleteTutorial') || store.get('activeEvent')) return null;
  return el('button.simulate-fab', {
    type: 'button',
    'aria-label': 'Simulate an earthquake',
    on: { click: () => simulateEarthquake(context) },
  }, [icon('play', { size: 16 }), el('span', { text: 'Simulate' })]);
}
