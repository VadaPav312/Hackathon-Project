// The orb dock and the bloom, as Seismic/App/OrbNavigation.swift draws them.
//
// Four tabs in a glass capsule with the orb between them. The orb opens a fan
// of every other section, rows of up to four with the short row at the bottom
// nearest the thumb. Tap a tile, or press, sweep to one and let go.

import { el, icon } from './dom.js';
import { Haptics } from '../platform.js';

const MAX_PER_ROW = 4;

/** The fan geometry: a port of NavigationBloom.Layout. */
function layout(count, width, height) {
  const sizes = [];
  let remaining = count;
  while (remaining > 0) {
    const take = Math.min(MAX_PER_ROW, remaining);
    sizes.push(take);
    remaining -= take;
  }
  const rowSizes = sizes.reverse();
  const widest = Math.max(...rowSizes, 1);
  const usable = Math.min(width, 460) - 28;
  const columnPitch = Math.max(74, Math.min(96, usable / widest));
  const rows = rowSizes.length;
  const orbFromBottom = 10 + 33;
  const available = height - orbFromBottom - 150;
  const rowPitch = Math.max(96, Math.min(148, available / Math.max(rows, 1)));
  const firstRowLift = 118;
  const bow = 16;

  const offset = (index) => {
    let row = 0;
    let column = index;
    for (; row < rowSizes.length; row += 1) {
      if (column < rowSizes[row]) break;
      column -= rowSizes[row];
    }
    const size = rowSizes[Math.min(row, rowSizes.length - 1)];
    const centred = column - (size - 1) / 2;
    const half = Math.max((size - 1) / 2, 0.5);
    const dip = bow * (centred / half) ** 2;
    return { x: centred * columnPitch, y: -(firstRowLift + row * rowPitch) + dip };
  };
  return { offset, orbFromBottom };
}

export function renderDock({ tabs, sections, current, bloomItems, onSelect }) {
  const dock = el('nav.dock', { role: 'tablist', 'aria-label': 'Sections' });
  let bloom = null;

  const tab = (key) => el('button.dock-tab', {
    type: 'button',
    role: 'tab',
    'aria-selected': String(key === current),
    'aria-label': sections[key].title,
    on: {
      click: () => {
        Haptics.selection();
        closeBloom();
        onSelect(key);
      },
    },
  }, [icon(sections[key].icon, { size: 20 }), el('span', { text: sections[key].short ?? sections[key].title })]);

  const orb = el('button.orb', {
    type: 'button',
    'aria-label': 'All sections',
    on: { click: () => { Haptics.selection(); bloom ? closeBloom() : openBloom(); } },
  }, [icon('grid', { size: 20, stroke: 2 })]);

  dock.append(tab(tabs[0]), tab(tabs[1]), orb, tab(tabs[2]), tab(tabs[3]));

  function openBloom() {
    if (bloom) return;
    orb.classList.add('open');
    orb.setAttribute('aria-label', 'Close sections');
    orb.replaceChildren(icon('close', { size: 18, stroke: 2.2 }));
    for (const node of dock.querySelectorAll('.dock-tab')) node.setAttribute('aria-selected', 'false');

    bloom = el('.bloom', { role: 'dialog', 'aria-label': 'All sections' });
    const defaultHint = 'Tap a section · tap outside to close';
    const hint = el('.bloom-hint', { text: defaultHint });
    // Under the hint, what the focused section is for — so nobody has to open
    // a screen just to find out whether it is the one they wanted.
    const purpose = el('.bloom-purpose', { 'aria-live': 'polite' });
    bloom.append(hint, purpose);

    const width = window.innerWidth;
    const height = window.innerHeight;
    const plan = layout(bloomItems.length, width, height);
    const originX = width / 2;
    const safeBottom = parseFloat(getComputedStyle(document.documentElement)
      .getPropertyValue('--sab')) || 0;
    const originY = height - plan.orbFromBottom - safeBottom;

    let focus = bloomItems.indexOf(current);
    const tiles = bloomItems.map((key, index) => {
      const node = el('button.bloom-tile', {
        type: 'button',
        'aria-label': sections[key].title,
        title: sections[key].blurb ?? '',
        style: { left: `${originX}px`, top: `${originY}px`, transitionDelay: `${0.02 + index * 0.03}s` },
        on: {
          click: (event) => { event.stopPropagation(); pick(key); },
          pointerenter: () => { focus = index; paintFocus(); },
        },
      }, [
        el('.tile', {}, [icon(sections[key].icon, { size: 20 })]),
        el('.label', { text: sections[key].short ?? sections[key].title }),
      ]);
      bloom.append(node);
      return node;
    });

    const paintFocus = () => {
      tiles.forEach((tile, i) => tile.classList.toggle('focused', i === focus));
      const key = bloomItems[focus];
      purpose.replaceChildren(...(key ? [
        el('strong', { text: sections[key].title }),
        el('span', { text: sections[key].blurb ?? '' }),
      ] : [
        el('strong', { text: 'Every other screen' }),
        el('span', { text: 'Point at a section, or press and sweep across them, to see what each one is for.' }),
      ]));
      purpose.classList.add('shown');
    };
    paintFocus();

    requestAnimationFrame(() => requestAnimationFrame(() => {
      bloom?.classList.add('open');
      tiles.forEach((tile, i) => {
        const { x, y } = plan.offset(i);
        tile.style.transform = `translate(calc(-50% + ${x}px), calc(-50% + ${y}px)) scale(1)`;
      });
    }));

    // Sweep: press anywhere, drag towards a tile, release to pick it.
    let dragging = false;
    let moved = false;
    bloom.addEventListener('pointerdown', (event) => {
      dragging = true;
      moved = false;
      bloom.setPointerCapture?.(event.pointerId);
    });
    bloom.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const dx = event.clientX - originX;
      const dy = event.clientY - originY;
      if (Math.hypot(dx, dy) < 44) return;
      moved = true;
      let nearest = focus;
      let best = Infinity;
      bloomItems.forEach((_, i) => {
        const o = plan.offset(i);
        const d = Math.hypot(dx - o.x, (dy - o.y) * 0.8);
        if (d < best) { best = d; nearest = i; }
      });
      if (nearest !== focus) {
        focus = nearest;
        paintFocus();
        Haptics.selection();
      }
    });
    bloom.addEventListener('pointerup', (event) => {
      if (!dragging) return;
      dragging = false;
      // The pointer is captured by the bloom, so `event.target` is always the
      // bloom and the tile's own click never fires. Ask what is actually under
      // the finger instead: a tap on a tile opens that tile.
      const under = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('.bloom-tile');
      const tapped = under ? tiles.indexOf(under) : -1;
      if (tapped >= 0) pick(bloomItems[tapped]);
      else if (moved && focus >= 0) pick(bloomItems[focus]);
      else closeBloom();
    });

    document.body.append(bloom);
    document.addEventListener('keydown', escape);
  }

  function escape(event) { if (event.key === 'Escape') closeBloom(); }

  function pick(key) {
    if (!bloom) return;            // already picked by the pointer; ignore the click
    Haptics.selection();
    closeBloom();
    onSelect(key);
  }

  function closeBloom() {
    if (!bloom) return;
    bloom.remove();
    bloom = null;
    document.removeEventListener('keydown', escape);
    orb.classList.remove('open');
    orb.setAttribute('aria-label', 'All sections');
    orb.replaceChildren(icon('grid', { size: 20, stroke: 2 }));
    for (const node of dock.querySelectorAll('.dock-tab')) {
      node.setAttribute('aria-selected', String(node.getAttribute('aria-label') === sections[current]?.title));
    }
  }

  return { dock, openBloom, closeBloom };
}
