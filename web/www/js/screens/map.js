// The community map: a real map, live earthquakes from the USGS, and tags.
//
// Tiles come from Esri's dark grey canvas basemap, which needs no key. Earthquakes come from the USGS real-time feed, which needs no key
// either. Positions shared as tags are still offset before anything is
// shared: a precise location tied to "this building may be unsafe" is an
// invitation to looters, and roughly where and roughly how bad survive the
// offset intact.

import * as L from '../../vendor/leaflet/leaflet-src.esm.js';
import { store } from '../state.js';
import {
  el, panel, button, icon, notice, readout, readoutGrid, relativeTime,
} from '../ui/dom.js';
import { VERDICTS } from '../core/library.js';
import { Haptics } from '../platform.js';

const USGS_WEEK = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson';
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const TILES = `${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`;
const LABELS = `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`;
const ATTRIBUTION = 'Tiles &copy; <a href="https://www.esri.com">Esri</a>, HERE, Garmin, '
  + '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · '
  + 'Earthquakes: <a href="https://earthquake.usgs.gov">USGS</a>';

const VERDICT_COLOURS = { safe: '#6fd3a0', caution: '#f6c453', unsafe: '#ff4f8b' };

let feedCache = null;   // { at, features }

export function renderMap({ navigate, onCleanup }) {
  const container = el('.stack', { style: { gap: '16px' } });
  const tags = store.get('tags');
  const building = store.selectedBuilding;

  const mapNode = el('.quake-map', { role: 'region', 'aria-label': 'Map of recent earthquakes' });
  const status = el('p.caption', { text: 'Loading earthquakes from the USGS…' });
  const stats = el('div');

  container.append(
    panel('Earthquakes near you', [
      mapNode,
      el('.chart-legend', {}, [
        el('span', { style: { color: '#ff6f61' } }, [el('i'), 'Last 24 h']),
        el('span', { style: { color: '#9ec3e6' } }, [el('i'), 'Last 7 days']),
        el('span', { style: { color: '#f4ecdc' } }, [el('i'), 'Your building']),
        el('span', { style: { color: 'var(--verdict-amber)' } }, [el('i'), 'Tagged']),
      ]),
      status,
      stats,
    ], { iconName: 'map' }),

    notice('info', 'Your position is offset before it is shared',
      'Tags are placed on a coarse grid, so a passer-by sees that a building on this '
      + 'street is unsafe without being told which door it is.'),

    tags.length === 0
      ? el('.panel', {}, [
        el('p.body', {
          text: 'No tags yet. After an event, buildings near you appear here as people '
            + 'assess them, including yours if you choose to share it.',
        }),
        button('Tag my building', () => addTag(building, navigate), { block: true }),
      ])
      : panel('Recent tags', [
        el('.stack', {}, tags.slice(0, 20).map((tag) => el('.row', {}, [
          el('.row-icon', { style: { color: `var(--verdict-${VERDICTS[tag.verdict].tone})` } },
            [icon('shield', { size: 20 })]),
          el('.row-text', {}, [
            el('.row-title', { text: tag.label }),
            el('.caption', { text: `${VERDICTS[tag.verdict].label} · ${relativeTime(tag.postedAt)}` }),
          ]),
        ]))),
        button('Tag my building', () => addTag(building, navigate), { block: true }),
      ], { iconName: 'people' }),
  );

  // Leaflet needs the node in the document and laid out before it can size.
  let map = null;
  requestAnimationFrame(() => {
    if (!mapNode.isConnected) return;
    map = buildMap(mapNode, building, tags);
    loadQuakes(map, building, status, stats);
  });
  onCleanup?.(() => { map?.remove(); map = null; });

  return container;
}

function buildMap(node, building, tags) {
  const home = [building?.latitude ?? 37.7749, building?.longitude ?? -122.4194];
  const map = L.map(node, { zoomControl: true, attributionControl: true, worldCopyJump: true })
    .setView(home, 5);
  L.tileLayer(TILES, { maxZoom: 16, attribution: ATTRIBUTION }).addTo(map);
  L.tileLayer(LABELS, { maxZoom: 16, pane: 'shadowPane' }).addTo(map);

  L.circleMarker(home, {
    radius: 9, color: '#ff6f61', weight: 3, fillColor: '#f4ecdc', fillOpacity: 1,
  }).addTo(map).bindPopup(`<strong>${escapeHTML(building?.name ?? 'Your building')}</strong><br>`
    + 'Watched by the simulated Seismic node');

  for (const tag of tags.slice(0, 50)) {
    if (!Number.isFinite(tag.latitude) || !Number.isFinite(tag.longitude)) continue;
    L.circleMarker([tag.latitude, tag.longitude], {
      radius: 7, color: '#0a1324', weight: 1.5,
      fillColor: VERDICT_COLOURS[tag.verdict] ?? '#8090a8', fillOpacity: 0.95,
    }).addTo(map).bindPopup(`<strong>${escapeHTML(tag.label)}</strong><br>`
      + `${VERDICTS[tag.verdict]?.label ?? ''} · ${relativeTime(tag.postedAt)}`);
  }
  return map;
}

async function loadQuakes(map, building, status, stats) {
  try {
    if (!feedCache || Date.now() - feedCache.at > 5 * 60 * 1000) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const response = await fetch(USGS_WEEK, { signal: controller.signal });
      clearTimeout(timer);
      if (!response.ok) throw new Error(`USGS answered ${response.status}`);
      feedCache = { at: Date.now(), features: (await response.json()).features ?? [] };
    }
    if (!map || !map.getContainer().isConnected) return;

    const home = { lat: building?.latitude ?? 37.7749, lon: building?.longitude ?? -122.4194 };
    const quakes = feedCache.features.map((f) => ({
      mag: f.properties.mag ?? 0,
      place: f.properties.place ?? 'Unknown location',
      time: f.properties.time,
      url: f.properties.url,
      lon: f.geometry.coordinates[0],
      lat: f.geometry.coordinates[1],
      depth: f.geometry.coordinates[2],
    })).filter((q) => Number.isFinite(q.lat) && Number.isFinite(q.lon));

    const day = Date.now() - 24 * 3600 * 1000;
    // Largest last, so the biggest circles sit on top.
    for (const q of [...quakes].sort((a, b) => a.mag - b.mag)) {
      const recent = q.time >= day;
      L.circleMarker([q.lat, q.lon], {
        radius: Math.max(3, q.mag * q.mag * 0.75),
        color: recent ? '#ff6f61' : '#9ec3e6',
        weight: 1,
        fillColor: recent ? '#ff6f61' : '#9ec3e6',
        fillOpacity: recent ? 0.55 : 0.32,
      }).addTo(map).bindPopup(
        `<strong>M ${q.mag.toFixed(1)}</strong> · ${escapeHTML(q.place)}<br>`
        + `${new Date(q.time).toLocaleString()} · depth ${q.depth.toFixed(0)} km<br>`
        + `${distanceKm(home, q).toFixed(0)} km from your building`
        + (q.url ? `<br><a href="${q.url}" target="_blank" rel="noopener">USGS event page</a>` : ''),
      );
    }

    const largest = quakes.reduce((best, q) => (q.mag > (best?.mag ?? -1) ? q : best), null);
    const nearest = quakes.reduce((best, q) => {
      const d = distanceKm(home, q);
      return d < (best?.d ?? Infinity) ? { ...q, d } : best;
    }, null);
    const lastDay = quakes.filter((q) => q.time >= day).length;

    status.textContent = `Live from the USGS: ${quakes.length} earthquakes of magnitude 2.5 or more `
      + `in the last 7 days, ${lastDay} of them in the last 24 hours. Tap a circle for details.`;
    stats.replaceChildren(readoutGrid([
      readout('Largest this week', largest ? largest.mag.toFixed(1) : '—', { unit: 'M' }),
      readout('Nearest to you', nearest ? nearest.d.toFixed(0) : '—', { unit: 'km' }),
    ]), el('p.caption', {
      text: [
        largest && `Largest: ${largest.place}.`,
        nearest && `Nearest: M ${nearest.mag.toFixed(1)}, ${nearest.place}.`,
      ].filter(Boolean).join(' '),
    }), button('Show the whole world', () => { Haptics.selection(); map.setView([20, 0], 2); },
      { kind: 'secondary', block: true, iconName: 'globe' }));
  } catch (error) {
    status.textContent = navigator.onLine === false
      ? 'Offline, so live earthquakes cannot be loaded. Your building and tags are still shown.'
      : `Could not load live earthquakes from the USGS (${error.message}).`;
  }
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function escapeHTML(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

function addTag(building, navigate) {
  const assessment = store.latestAssessment;
  if (!assessment) { navigate('assess'); return; }
  const tag = {
    id: `tag-${Date.now()}`,
    buildingId: building.id,
    label: building.name,
    verdict: assessment.verdict,
    // Rounded to roughly a hundred metres, deliberately.
    latitude: Math.round((building.latitude ?? 0) * 1000) / 1000,
    longitude: Math.round((building.longitude ?? 0) * 1000) / 1000,
    postedAt: Date.now(),
    expiresAt: Date.now() + 72 * 3600 * 1000,
  };
  store.set('tags', [tag, ...store.get('tags')]);
  store.enqueueSync('tag', tag.id);
  Haptics.notification('SUCCESS');
  window.seismic.render();
}
