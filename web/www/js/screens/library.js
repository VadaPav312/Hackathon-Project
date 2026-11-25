// The library, and importing any building in the world.
//
// Import is offline-capable by design: the bundled reference library is
// searched first and always answers. A network path would add live facts, but
// its absence must never leave somebody staring at a spinner.

import { store } from '../state.js';
import {
  el, panel, button, row, icon, pill, field, sheet, notice, readoutGrid, readout, setChildren,} from '../ui/dom.js';
import { SEED_BUILDINGS } from '../core/library.js';
import { empiricalPeriod } from '../core/structures.js';
import { polygonFor, parseShape, shapeLabel, allShapes } from '../core/planshape.js';
import { Haptics } from '../platform.js';

export function renderLibrary({ navigate }) {
  const container = el('.stack', { style: { gap: '14px' } });
  let query = '';

  const search = field('', { placeholder: 'Search your library' });
  search.input.setAttribute('type', 'search');
  const list = el('.stack');

  const drawList = () => {
    const buildings = store.get('buildings').filter((b) => {
      if (!query) return true;
      const haystack = `${b.name} ${b.address ?? ''}`.toLowerCase();
      return haystack.includes(query.toLowerCase());
    });

    setChildren(list, [
      ...buildings.map((building) => row({
        iconName: building.storeyCount > 20 ? 'building' : 'building',
        title: building.name,
        subtitle: `${building.storeyCount} storeys · ${building.height} m`
          + ` · T ≈ ${empiricalPeriod(building).toFixed(2)} s`,
        badge: building.id === store.get('selectedBuildingId')
          ? pill('Your building', 'accent') : null,
        trailing: el('button.icon-button', {
          type: 'button',
          'aria-label': `Edit ${building.name}`,
          on: {
            click: (event) => {
              event.stopPropagation();
              showConfirm({ ...building, isEdit: true }, navigate, drawList, () => {});
            },
          },
        }, [icon('edit', { size: 18 })]),
        onClick: () => {
          Haptics.selection();
          store.set('selectedBuildingId', building.id);
          navigate('home');
        },
      })),
      buildings.length === 0 && el('p.body', {
        text: 'Nothing here matches that. Try importing it instead.',
        style: { padding: '16px', textAlign: 'center' },
      }),
    ]);
  };

  search.input.addEventListener('input', () => { query = search.input.value; drawList(); });

  container.append(
    search.wrapper,
    el('button.row', {
      type: 'button',
      on: { click: () => showImport(navigate, drawList) },
    }, [
      el('.row-icon', {}, [icon('globe', { size: 21 })]),
      el('.row-text', {}, [
        el('.row-title', { text: 'Import any building in the world' }),
        el('.caption', {
          text: 'Type a name or an address. Seismic finds its facts, works out how it '
            + 'should behave, and builds it in 3D.',
        }),
      ]),
    ]),
    list,
  );

  drawList();
  return container;
}

function showImport(navigate, refresh) {
  let candidates = [];
  const results = el('.stack');
  const nameField = field('Building name or address', { placeholder: 'e.g. Salesforce Tower' });

  const runSearch = () => {
    const query = nameField.input.value.trim().toLowerCase();
    if (query.length < 2) { setChildren(results, []); return; }

    // The bundled library first — it needs no network and always answers.
    candidates = SEED_BUILDINGS
      .filter((b) => `${b.name} ${b.address}`.toLowerCase().includes(query))
      .map((b) => ({ ...b, provider: 'Bundled library', confidence: 0.9 }));

    // Then a plausible interpretation of what was typed, so a building nobody
    // has catalogued is still importable rather than a dead end.
    candidates.push({
      id: `import-${Date.now()}`,
      name: titleCase(nameField.input.value.trim()),
      address: 'Entered by you',
      storeyCount: 8,
      height: 27,
      footprintArea: 620,
      material: 'reinforcedConcrete',
      system: 'momentFrame',
      soil: 'stiffSoil',
      retrofit: 'none',
      provider: 'Your description',
      confidence: 0.4,
      isNew: true,
    });

    setChildren(results, [...candidates.map((candidate) => row({
      iconName: 'building',
      title: candidate.name,
      subtitle: `${candidate.provider} · ${Math.round(candidate.confidence * 100)}% confidence`,
      onClick: () => showConfirm(candidate, navigate, refresh, close),
    }))]);
  };

  // Live: OpenStreetMap, which needs no key. Debounced, and only once
  // somebody has stopped typing, as Nominatim's usage policy asks.
  let liveTimer = null;
  let liveSeq = 0;
  const liveSlot = el('.stack');
  const runLive = () => {
    clearTimeout(liveTimer);
    const query = nameField.input.value.trim();
    if (query.length < 3) { setChildren(liveSlot, []); return; }
    liveTimer = setTimeout(async () => {
      const seq = (liveSeq += 1);
      setChildren(liveSlot, [el('p.caption', { text: 'Searching OpenStreetMap…' })]);
      try {
        const found = await searchOpenStreetMap(query);
        if (seq !== liveSeq) return;
        setChildren(liveSlot, found.length
          ? [el('.panel-label', {}, ['OpenStreetMap']), ...found.map((candidate) => row({
            iconName: 'globe',
            title: candidate.name,
            subtitle: `${candidate.storeyCount} storeys · ${candidate.height} m · `
              + `${candidate.footprintArea} m² · ${Math.round(candidate.confidence * 100)}% confidence`,
            onClick: () => showConfirm(candidate, navigate, refresh, close),
          }))]
          : [el('p.caption', { text: 'OpenStreetMap has nothing by that name. The bundled library and your own description still work.' })]);
      } catch {
        if (seq !== liveSeq) return;
        setChildren(liveSlot, [el('p.caption', { text: 'OpenStreetMap could not be reached. The bundled library still answers.' })]);
      }
    }, 650);
  };

  nameField.input.addEventListener('input', () => { runSearch(); runLive(); });

  const close = sheet('Import a building', [
    nameField.wrapper,
    notice('info', 'Works without a network',
      'The bundled reference library answers immediately. OpenStreetMap adds the real '
      + 'footprint and height when it is reachable; it is never required.'),
    liveSlot,
    results,
  ]);
}

/**
 * Nominatim with the footprint polygon and the building tags. Height comes
 * from `height`, else `building:levels` × 3.2 m, and the source of each fact
 * is recorded rather than blended.
 */
async function searchOpenStreetMap(query) {
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6'
    + `&extratags=1&polygon_geojson=1&addressdetails=0&q=${encodeURIComponent(query)}`;
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(String(response.status));
  const places = await response.json();
  return places
    .filter((p) => p.geojson && (p.geojson.type === 'Polygon' || p.geojson.type === 'MultiPolygon'))
    .map((p) => {
      const tags = p.extratags ?? {};
      const ring = p.geojson.type === 'Polygon' ? p.geojson.coordinates[0] : p.geojson.coordinates[0][0];
      const area = Math.round(ringAreaSquareMetres(ring));
      const levels = parseInt(tags['building:levels'], 10);
      const tagged = parseFloat(String(tags.height ?? '').replace(/[^0-9.]/g, ''));
      const height = Number.isFinite(tagged) && tagged > 0 ? Math.round(tagged)
        : Number.isFinite(levels) ? Math.round(levels * 3.2) : 12;
      const storeyCount = Number.isFinite(levels) && levels > 0 ? levels : Math.max(1, Math.round(height / 3.2));
      const materialTag = String(tags['building:material'] ?? '').toLowerCase();
      const material = /steel|glass|metal/.test(materialTag) ? 'steel'
        : /wood|timber/.test(materialTag) ? 'timber'
          : /brick|stone|masonry/.test(materialTag) ? 'masonry'
            : height > 60 ? 'steel' : 'reinforcedConcrete';
      const confidence = Math.min(0.95, 0.45 + (Number.isFinite(tagged) ? 0.25 : 0)
        + (Number.isFinite(levels) ? 0.15 : 0) + (area > 0 ? 0.1 : 0));
      return {
        id: `osm-${p.osm_type}-${p.osm_id}`,
        name: p.name || p.display_name.split(',')[0],
        address: p.display_name,
        latitude: Number(p.lat),
        longitude: Number(p.lon),
        storeyCount,
        height,
        footprintArea: area > 10 ? area : 400,
        yearBuilt: parseInt(tags.start_date, 10) || undefined,
        material,
        system: height > 60 ? 'braced' : 'momentFrame',
        soil: 'stiffSoil',
        retrofit: 'none',
        provider: 'OpenStreetMap',
        confidence,
        isNew: true,
        notes: `Imported from OpenStreetMap (${p.osm_type} ${p.osm_id}). Height from `
          + `${Number.isFinite(tagged) ? 'the height tag' : Number.isFinite(levels) ? 'building:levels × 3.2 m' : 'a default assumption'}; `
          + 'footprint from the mapped outline.',
        provenance: {
          height: Number.isFinite(tagged) ? 'openStreetMap' : Number.isFinite(levels) ? 'derived' : 'defaultAssumption',
          storeyCount: Number.isFinite(levels) ? 'openStreetMap' : 'derived',
          footprintArea: 'openStreetMap',
        },
      };
    });
}

function ringAreaSquareMetres(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  const lat0 = ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length;
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  let area = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = [ring[i][0] * mPerDegLon, ring[i][1] * mPerDegLat];
    const [x2, y2] = [ring[i + 1][0] * mPerDegLon, ring[i + 1][1] * mPerDegLat];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area / 2);
}

function showConfirm(candidate, navigate, refresh, closeParent) {
  let shape = candidate.planShape ?? parseShape(candidate.notes ?? '') ?? 'rectangular';

  const storeys = field('Storeys', { type: 'number', value: String(candidate.storeyCount) });
  const height = field('Height (m)', { type: 'number', value: String(candidate.height) });
  const area = field('Footprint area (m²)', {
    type: 'number', value: String(candidate.footprintArea),
  });

  const year = field('Year built', { type: 'number', value: candidate.yearBuilt ? String(candidate.yearBuilt) : '' });
  const materials = {
    reinforcedConcrete: 'Reinforced concrete', steel: 'Steel', timber: 'Timber',
    masonry: 'Masonry', unreinforcedMasonry: 'Unreinforced masonry', hybrid: 'Hybrid',
  };
  const materialField = el('.field', {}, [
    el('label', { text: 'Material' }),
    el('select', {}, Object.entries(materials).map(([value, label]) => el('option', {
      value, selected: value === (candidate.material ?? 'reinforcedConcrete'),
    }, label))),
  ]);
  const shapeRow = el('.stack-tight');
  const drawShapes = () => {
    setChildren(shapeRow, [
      el('label', { text: 'PLAN SHAPE', style: { fontSize: '0.72rem', color: 'var(--text-tertiary)', letterSpacing: '0.08em' } }),
      el('.hstack', { style: { flexWrap: 'wrap', gap: '8px' } },
        allShapes().map((option) => el('button.btn.btn-secondary', {
          type: 'button',
          style: option === shape
            ? { borderColor: 'var(--accent)', color: 'var(--accent)', minHeight: '38px', padding: '0 14px' }
            : { minHeight: '38px', padding: '0 14px' },
          on: { click: () => { shape = option; drawShapes(); } },
        }, shapeLabel(option)))),
      el('p.caption', {
        text: 'Plan irregularity is one of the strongest predictors of earthquake damage '
          + 'there is — re-entrant corners concentrate stress, and mass away from the '
          + 'centre of rigidity twists a building rather than pushing it. Every shape '
          + 'here encloses the same floor area, so choosing one cannot change the mass.',
      }),
    ]);
  };
  drawShapes();

  const close = sheet(candidate.isEdit ? 'Edit the building' : 'Confirm the facts', [
    el('p.body', {
      text: 'Nothing is promoted into the model silently. Change anything that is wrong '
        + '— what you enter outranks what was found.',
    }),
    storeys.wrapper,
    height.wrapper,
    area.wrapper,
    shapeRow,
    year.wrapper,
    materialField,
    button(candidate.isEdit ? 'Save changes' : 'Add to my library', () => {
      const building = {
        ...candidate,
        id: candidate.isEdit ? candidate.id
          : candidate.isNew ? `building-${Date.now()}` : `copy-${Date.now()}`,
        yearBuilt: Number(year.input.value) || undefined,
        material: materialField.querySelector('select').value,
        storeyCount: Math.max(1, Number(storeys.input.value) || 1),
        height: Math.max(2, Number(height.input.value) || 10),
        footprintArea: Math.max(10, Number(area.input.value) || 400),
        planShape: shape,
        footprint: polygonFor(shape, Math.max(10, Number(area.input.value) || 400)),
        isSandbox: candidate.isEdit ? Boolean(candidate.isSandbox) : false,
      };
      delete building.isEdit;
      store.set('buildings', candidate.isEdit
        ? store.get('buildings').map((b) => (b.id === building.id ? building : b))
        : [...store.get('buildings'), building]);
      store.set('selectedBuildingId', building.id);
      store.enqueueSync('building', building.id);
      Haptics.notification('SUCCESS');
      close();
      closeParent();
      if (candidate.isEdit) refresh(); else navigate('simulator');
    }, { block: true }),
  ]);
}

function titleCase(text) {
  return text.replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
}
