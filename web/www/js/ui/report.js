// The structural report, as a printable page.
//
// The browser's counterpart to Seismic/Reports/PDFExport.swift: one page with
// the building's facts, its baseline, the latest verdict and the evidence
// behind it. Rendered into a print-only element and handed to the print
// dialog, where "Save as PDF" produces the file.

import { el } from './dom.js';
import { store } from '../state.js';
import { VERDICTS, SOILS } from '../core/library.js';
import { buildingPeriod } from './sonify.js';

const MATERIALS = {
  reinforcedConcrete: 'Reinforced concrete', steel: 'Steel', timber: 'Timber',
  masonry: 'Masonry', unreinforcedMasonry: 'Unreinforced masonry', hybrid: 'Hybrid',
};

export function printReport({ link } = {}) {
  const building = store.selectedBuilding;
  const assessment = store.latestAssessment;
  const verdict = assessment ? VERDICTS[assessment.verdict] : VERDICTS.unknown;
  const events = store.eventsForSelected().slice(0, 8);

  const row = (label, value) => el('tr', {}, [el('td', { text: label }), el('td', { text: value ?? '—' })]);

  const sheetNode = el('.report-sheet', {}, [
    el('h1', { text: `Structural report — ${building?.name ?? 'Building'}` }),
    el('div', { text: `Generated ${new Date().toLocaleString()} by Seismic. A screening aid, not an engineering inspection.` }),
    el('.verdict-box', { text: `${verdict.label.toUpperCase()} — ${verdict.meaning}` }),

    el('h2', { text: 'The building' }),
    el('table', {}, [
      row('Address', building?.address),
      row('Storeys', String(building?.storeyCount ?? '—')),
      row('Height', building ? `${building.height} m` : null),
      row('Footprint', building?.footprintArea ? `${building.footprintArea} m²` : null),
      row('Material', MATERIALS[building?.material]),
      row('Built', building?.yearBuilt ? String(building.yearBuilt) : null),
      row('Ground', SOILS[building?.soil]?.label),
      row('Modelled fundamental period', building ? `${buildingPeriod(building).toFixed(3)} s` : null),
    ]),

    el('h2', { text: 'Latest assessment' }),
    assessment
      ? el('table', {}, [
        row('When', new Date(assessment.createdAt).toLocaleString()),
        row('Source', assessment.source),
        row('Period change', `${(assessment.periodChangePercent ?? 0).toFixed(1)} %`),
        assessment.periodBefore && row('Period before → after',
          `${assessment.periodBefore.toFixed(3)} s → ${assessment.periodAfter.toFixed(3)} s`),
        assessment.peakGroundAcceleration !== undefined
          && row('Peak ground acceleration', `${assessment.peakGroundAcceleration.toFixed(3)} g`),
        row('Peak interstorey drift', `${((assessment.maximumDrift ?? 0) * 100).toFixed(2)} %`),
        row('Confidence', `${Math.round((assessment.confidence ?? 0) * 100)} %`),
        assessment.note && row('Notes', assessment.note),
      ])
      : el('p', { text: 'No event has been assessed. There is a baseline and nothing to compare against it yet.' }),

    el('h2', { text: 'Node' }),
    el('table', {}, [
      row('Source', link?.deviceName),
      row('Baseline period (node)', link?.calibration ? `${link.calibration.period.toFixed(3)} s` : null),
      row('Brownouts this session', String(link?.brownouts?.length ?? 0)),
    ]),

    el('h2', { text: 'Recent events' }),
    events.length
      ? el('table', {}, events.map((e) => row(new Date(e.startedAt).toLocaleString(),
        `${e.isDrill ? 'Drill' : 'Event'}${e.magnitude ? ` · M ${e.magnitude.toFixed(1)}` : ''} · ${e.source ?? 'phone'}`)))
      : el('p', { text: 'None recorded.' }),

    el('h2', { text: 'Method' }),
    el('p', {
      text: 'A building sways at a natural period set by its stiffness. Damage reduces stiffness, so '
        + 'the period lengthens — typically 10–30% for significant damage. The measured period is '
        + 'compared with the building\'s own baseline, and cross-checked against permanent tilt, '
        + 'which temperature cannot explain away. Have a qualified engineer confirm any amber or red '
        + 'verdict before relying on it.',
    }),
  ]);

  document.querySelector('.report-sheet')?.remove();
  document.body.append(sheetNode);
  window.print();
}
