// The guided tour that runs over the real app.
//
// Deliberately not more introduction slides. The introduction explains *why* a
// building's rhythm changes, which is an idea and belongs on its own screen.
// This explains *where things are*, which is a place — and the only honest way
// to show somebody a place is to stand them in it. So the app keeps running
// underneath: the real tab bar, the real trace, the real building, dimmed, with
// a hole cut around whatever is being described.

import { store } from '../state.js';
import { el, icon, setChildren} from './dom.js';
import { Haptics } from '../platform.js';

// Fifteen stops in four chapters. Each one says what you are looking at, why
// it matters, and — in "Try it" — one thing you can do right now, because a
// control somebody has pressed once is a control they can find again.
const STEPS = [
  // ── Chapter 1: Your building ────────────────────────────────────────────
  {
    id: 'welcome', chapter: 'Getting started', section: 'home', anchor: null,
    title: 'Welcome — here is how Seismic works',
    body: 'Seismic watches one building and answers one question after an earthquake: '
      + 'is it safe to be inside? This short tour shows you where everything is. It takes '
      + 'about two minutes, and you can leave at any point with Skip tour or the Esc key.',
    tryIt: 'Use Next and Back, or the arrow keys, to move through the tour.',
  },
  {
    id: 'home', chapter: 'Your building', section: 'home', anchor: '.navbar-title',
    title: 'Home is your building at a glance',
    body: 'Every screen has its name at the top and a one-line description of what it '
      + 'is for underneath, so you always know where you are.',
    tryIt: 'Read the line under "Home". Every screen has one.',
  },
  {
    id: 'verdict', chapter: 'Your building', section: 'home', anchor: '[data-tour="verdict"]',
    title: 'The answer, in one line',
    body: 'After an earthquake this card turns green (safe), amber (use with care) or red '
      + '(do not enter). Until then it says "Not yet assessed". The colour is never the only '
      + 'signal — the words always say it too.',
    tryIt: 'Once there is a verdict, tap this card to see which measurements produced it.',
  },
  {
    id: 'baseline', chapter: 'Your building', section: 'home', anchor: '[data-tour="baseline"]',
    title: 'The baseline: your building’s heartbeat',
    body: 'Every building sways at its own natural rhythm, called its period. Seismic '
      + 'measures it on a quiet day so it has something to compare against. Damage makes '
      + 'a building softer, and a softer building sways more slowly.',
    tryIt: 'Watch "Measured period" settle as the sensor listens.',
  },
  {
    id: 'sensor', chapter: 'Your building', section: 'home', anchor: '[data-tour="sensor"]',
    title: 'The sensor watching it',
    body: 'This shows the sensor node bolted to the building: whether it is armed, how '
      + 'much it is feeling right now, and its power. On the web a simulated node stands in '
      + 'for the real hardware and behaves identically.',
    tryIt: '"Armed" means it will react to an earthquake on its own.',
  },
  // ── Chapter 2: Watching and testing ─────────────────────────────────────
  {
    id: 'monitor', chapter: 'Watching and testing', section: 'monitor', anchor: null,
    title: 'Monitor: the live trace',
    body: 'Three lines of ground motion straight from the sensor — north–south, east–west '
      + 'and vertical. The strip underneath is the trigger ratio: when it crosses the line, '
      + 'Seismic decides an earthquake has started.',
    tryIt: 'Tap North–South, East–West or Vertical to show or hide a line.',
  },
  {
    id: 'freeze', chapter: 'Watching and testing', section: 'monitor', anchor: '[data-tour="freeze"]',
    title: 'Freeze what just happened',
    body: 'The interesting moment is always the one that has just scrolled away. Freeze '
      + 'holds the picture still so you can look properly. The sensor keeps recording either way.',
    tryIt: 'Tap Freeze now, then tap it again to resume.',
  },
  {
    id: 'simulator', chapter: 'Watching and testing', section: 'simulator', anchor: '[data-tour="shake"]',
    title: 'Simulator: shake your own building',
    body: 'Pick a real historic earthquake — El Centro, Northridge, Kobe — and watch what it '
      + 'would do to this exact building in 3D. The sway is exaggerated so you can see it, and '
      + 'the screen tells you by how much.',
    tryIt: 'Tap Shake. Drag the 3D model to turn it around.',
  },
  {
    id: 'simulate', chapter: 'Watching and testing', section: 'home', anchor: '.simulate-fab',
    title: 'Simulate a full earthquake',
    body: 'This button runs the whole emergency sequence end to end: the sensors vote, power '
      + 'and water are shut off, emergency services are called (in simulation), and the building '
      + 'is re-measured to produce a verdict.',
    tryIt: 'Try it after the tour — nothing real is ever switched off or called.',
  },
  // ── Chapter 3: After an earthquake ──────────────────────────────────────
  {
    id: 'map', chapter: 'After an earthquake', section: 'map', anchor: '.quake-map',
    title: 'Map: what is happening around you',
    body: 'Live earthquakes from the USGS — coral for the last day, blue for the last week — '
      + 'and, after an event, buildings near you as other people assess them. Your exact '
      + 'position is blurred before anything is shared.',
    tryIt: 'Tap any circle to see its magnitude, place and time.',
  },
  {
    id: 'assess', chapter: 'After an earthquake', section: 'assess', anchor: null,
    title: 'Assess: can I go back in?',
    body: 'After an event this explains the verdict in plain language: what changed, by how '
      + 'much, and what you should do next. If the evidence is not clear, it says so and asks '
      + 'for an inspection rather than guessing.',
    tryIt: 'Find Assess later by tapping the round coral button at the bottom.',
  },
  {
    id: 'prepare', chapter: 'After an earthquake', section: 'prepare', anchor: null,
    title: 'Preparedness: before the next one',
    body: 'A short checklist for your household — water, a go-bag, where to shelter, how to '
      + 'turn off the gas. The best time to read it is now, not during the shaking.',
    tryIt: 'Tick off anything you already have.',
  },
  // ── Chapter 4: Finding your way ─────────────────────────────────────────
  {
    id: 'dock', chapter: 'Finding your way', section: 'home', anchor: '.dock',
    title: 'The four main screens',
    body: 'Home, Monitor, Simulator and Map are always one tap away along the bottom. The '
      + 'coral underline shows which one you are on.',
    tryIt: 'Tap any of the four to jump straight there.',
  },
  {
    id: 'orb', chapter: 'Finding your way', section: 'home', anchor: '.orb',
    title: 'Everything else is in the coral button',
    body: 'Assess, Hardware, Library, Feed, Preparedness, Household and more fan out when you '
      + 'tap it. Point at any of them and a description appears at the top, so you know what '
      + 'a screen does before you open it.',
    tryIt: 'Tap the coral button, hover over a section, then tap outside to close.',
  },
  {
    id: 'help', chapter: 'Finding your way', section: 'home', anchor: '#help-button',
    title: 'Lost? Tap the question mark',
    body: 'This button starts this tour again from any screen. The microphone next to it '
      + 'listens for voice commands — say "help" during an emergency to place a call — and the '
      + 'gear opens Settings.',
    tryIt: 'That is the tour. Tap Done to start exploring.',
  },
];

let running = false;

export function isTourDue() {
  return !running
    && Boolean(store.get('account'))
    && store.get('didCompleteOnboarding')
    && !store.get('didCompleteTutorial');
}

export function startTour({ navigate }) {
  if (running) return;
  running = true;

  let index = 0;
  const dim = el('canvas.tour-dim');
  const ring = el('.tour-ring');
  const card = el('.tour-card');
  document.body.append(dim, ring, card);

  const finish = () => {
    running = false;
    store.set('didCompleteTutorial', true);
    dim.remove();
    ring.remove();
    card.remove();
    window.removeEventListener('resize', place);
    document.removeEventListener('keydown', keys);
  };

  const step = () => STEPS[index];

  const go = (delta) => {
    Haptics.selection();
    const next = index + delta;
    if (next < 0) return;
    if (next >= STEPS.length) { finish(); return; }
    index = next;
    navigate(step().section);
    // The new screen has to lay out before its anchor can be measured.
    requestAnimationFrame(() => requestAnimationFrame(() => { drawCard(); place(); }));
  };

  function drawCard() {
    setChildren(card, []);
    const current = step();
    card.append(
      el('.tour-meta', {}, [
        el('span.tour-chapter', { text: current.chapter }),
        el('span.tour-count', { text: `${index + 1} / ${STEPS.length}` }),
      ]),
      el('.tour-progress', {}, STEPS.map((_, i) => el(`i${i <= index ? '.done' : ''}`))),
      el('h2.title', { text: current.title }),
      el('p.body', { text: current.body }),
      current.tryIt && el('.tour-try', {}, [
        el('span.tour-try-label', { text: 'Try it' }),
        el('span', { text: current.tryIt }),
      ]),
      el('.hstack', {}, [
        el('button.btn.btn-quiet', {
          type: 'button', on: { click: finish }, style: { paddingLeft: '0' },
        }, index === STEPS.length - 1 ? 'Close' : 'Skip tour'),
        el('.spacer'),
        index > 0 && el('button.btn.btn-secondary', {
          type: 'button', on: { click: () => go(-1) },
        }, 'Back'),
        el('button.btn.btn-primary', {
          type: 'button', on: { click: () => go(1) },
        }, index === STEPS.length - 1 ? 'Done' : 'Next'),
      ]),
    );
  }

  function keys(event) {
    if (event.key === 'ArrowRight' || event.key === 'Enter') { event.preventDefault(); go(1); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); }
    else if (event.key === 'Escape') finish();
  }

  /**
   * Positions the spotlight and the card.
   *
   * The hole is a real hole — the dimming is drawn to a canvas and the target
   * rectangle is cleared out of it, so taps inside reach the app underneath and
   * somebody can try the control while it is being described.
   */
  function place() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;
    dim.width = width * ratio;
    dim.height = height * ratio;
    dim.style.width = `${width}px`;
    dim.style.height = `${height}px`;

    const context = dim.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = 'rgba(6,12,24,0.8)';
    context.fillRect(0, 0, width, height);

    const target = step().anchor ? document.querySelector(step().anchor) : null;
    const box = target?.getBoundingClientRect();
    const valid = box && box.width > 1 && box.height > 1;

    if (valid) {
      const hole = {
        x: box.left - 8, y: box.top - 8, w: box.width + 16, h: box.height + 16,
      };
      context.save();
      // 'destination-out' punches through what is already drawn rather than
      // painting transparent black over it.
      context.globalCompositeOperation = 'destination-out';
      context.beginPath();
      context.roundRect(hole.x, hole.y, hole.w, hole.h, 12);
      context.fill();
      context.restore();

      Object.assign(ring.style, {
        display: 'block',
        left: `${hole.x}px`,
        top: `${hole.y}px`,
        width: `${hole.w}px`,
        height: `${hole.h}px`,
      });

      // Below the hole if there is room, above it if not, centred if neither.
      const cardHeight = card.offsetHeight || 240;
      const below = hole.y + hole.h + 20;
      const above = hole.y - 20 - cardHeight;
      if (below + cardHeight < height - 20) card.style.top = `${below}px`;
      else if (above > 20) card.style.top = `${above}px`;
      else card.style.top = `${Math.max((height - cardHeight) / 2, 20)}px`;
    } else {
      ring.style.display = 'none';
      const cardHeight = card.offsetHeight || 240;
      card.style.top = `${Math.max((height - cardHeight) / 2, 20)}px`;
    }
  }

  navigate(step().section);
  requestAnimationFrame(() => requestAnimationFrame(() => { drawCard(); place(); }));
  window.addEventListener('resize', place);
  document.addEventListener('keydown', keys);
}
