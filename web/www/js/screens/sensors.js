// Sensors: the node's six channels, and the vote that turns them into a decision.
//
// A port of Seismic/Screens/SensorChannelsScreen.swift. The fusion verdict
// first — "1 of 3 — not declared" is the most informative thing this app can
// show — then the live trace, the three shake channels, and the supporting
// channels that change what the answer is *for*.

import { el, panel, icon, pill, notice, readout, readoutGrid, setChildren } from '../ui/dom.js';
import { Haptics } from '../platform.js';
import { voteSummary, isDeclared, NODE_STATE_LABELS, isArmedState } from '../device/firmware.js';
import { connectionBadge } from './hardware.js';

export function renderSensors({ link, navigate, onCleanup }) {
  const container = el('.stack', { style: { gap: '20px' } });
  const fusion = el('section.panel');
  const traceCanvas = el('canvas.chart');
  const traceCaption = el('p.caption');
  const channels = el('.stack', { style: { gap: '20px' } });

  container.append(
    fusion,
    panel('Live motion', [traceCanvas, traceCaption], { iconName: 'wave' }),
    channels,
  );

  const drawFusion = () => {
    const v = link.votes;
    const t = link.telemetry;
    setChildren(fusion, [
      el('.hstack', {}, [
        el('.panel-label', { style: { flex: '1' } }, ['Is this an earthquake']),
        connectionBadge(link),
      ]),
      el(`.fusion-summary${isDeclared(v) ? '.declared' : ''}`, { text: voteSummary(v) }),
      el('.vote-lamps', {}, [
        lamp('Accelerometer', 'wave', v.accelerometer),
        lamp('Tilt', 'tilt', v.tilt),
        lamp('Sound', 'speaker', v.sound),
      ]),
      el('p.body.center', {
        text: isDeclared(v)
          ? 'Two of the three shake channels agreed inside six hundred milliseconds, so the node '
            + 'declared an event and began its sequence.'
          : 'An event needs at least two of the three to agree within six hundred milliseconds. '
            + 'One channel on its own is a lorry, a slammed door or somebody leaning on the bench — '
            + 'and rejecting those is what the vote is for.',
      }),
      link.canNudge && el('button.btn.btn-secondary.block', {
        type: 'button',
        on: { click: () => { link.nudgeSingleChannel(); Haptics.selection(); } },
      }, 'Fire one channel only'),
      !link.isHardware && el('button.btn.btn-quiet', {
        type: 'button', on: { click: () => navigate('device') },
      }, 'Connect the real node →'),
      t && el('.hstack', { style: { borderTop: '1px solid var(--hairline)', paddingTop: '12px' } }, [
        pill(NODE_STATE_LABELS[t.state], isArmedState(t.state) ? 'accent' : ''),
        el('.spacer'),
        t.isOccupied && pill('OCCUPIED', 'amber'),
      ]),
    ]);
  };

  const drawTrace = () => {
    const samples = link.trace;
    if (samples.length <= 4) {
      traceCanvas.style.display = 'none';
      traceCaption.textContent = 'Waiting for samples. The node streams several a second while '
        + 'it is monitoring or disarmed, and stops while it is running an event — the recording '
        + 'is transferred whole afterwards instead.';
      return;
    }
    traceCanvas.style.display = 'block';
    traceCaption.textContent = `${samples.length} samples · m/s², gravity removed`;
    const ratio = window.devicePixelRatio || 1;
    const width = traceCanvas.clientWidth || 600;
    const height = 130;
    traceCanvas.width = width * ratio;
    traceCanvas.height = height * ratio;
    traceCanvas.style.height = `${height}px`;
    const ctx = traceCanvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, width, height);
    const peak = Math.max(...samples, 0.01);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let i = 1; i < 4; i += 1) {
      ctx.beginPath(); ctx.moveTo(0, (height / 4) * i); ctx.lineTo(width, (height / 4) * i); ctx.stroke();
    }
    ctx.strokeStyle = '#ff6f61';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    samples.forEach((value, i) => {
      const x = (i / (samples.length - 1)) * width;
      const y = height - 6 - (value / peak) * (height - 12);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = 'rgba(244,236,220,0.44)';
    ctx.font = '11px "DM Mono", ui-monospace, monospace';
    ctx.fillText(`${peak.toFixed(3)} m/s²`, 6, 14);
  };

  const drawChannels = () => {
    const t = link.telemetry;
    const v = link.votes;
    const ratio = t?.ratio ?? 1;
    const threshold = t?.triggerThreshold ?? 4;
    const scale = Math.max(threshold * 1.5, 1);
    const level = t?.soundLevel ?? 0;
    const baseline = link.calibration?.soundBaseline ?? 118;
    const temperatureOk = t ? t.temperatureCelsius > -50 : false;
    const photoOk = t ? t.photoresistor > 2 && t.photoresistor < 1021 : false;
    const absent = [!temperatureOk && 'the thermistor', !photoOk && 'the photoresistor'].filter(Boolean);
    const verdict = link.assessment?.verdict;

    setChildren(channels, [
      channel('1 · Accelerometer', 'Primary shake channel', 'wave', v.accelerometer,
        'A short-term average of the motion divided by a long-term one. At rest the two are the same '
          + 'and the ratio sits near 1.0; shaking drives the short-term average up and the ratio with '
          + 'it. Comparing a signal against its own recent history is what makes this work in a '
          + 'noisy building instead of needing a fixed threshold per site.', [
          readoutGrid([
            readout('Trigger ratio', ratio.toFixed(2), { unit: '×', large: true, tint: ratio >= threshold ? 'var(--verdict-amber)' : null }),
            readout('Votes at', threshold.toFixed(1), { unit: '×', large: true }),
          ]),
          meter(Math.min(ratio / scale, 1), Math.min(threshold / scale, 1), ratio >= threshold),
        ]),
      channel('2 · Tilt switch', 'Independent shake confirmation', 'tilt', v.tilt,
        'A ball in a tube. It rattles when the bench moves, which is a completely different physical '
          + 'principle from the accelerometer — so the two failing together needs two unrelated '
          + 'things to go wrong at once. After an event, a tilt that is still there once the shaking '
          + 'has stopped is a building that ended up leaning, and that forces a red verdict on its own.', [
          el('div', {}, [pill(t?.isTilted ? 'ACTIVE' : 'AT REST', t?.isTilted ? 'amber' : '')]),
          link.assessment?.hasPermanentTilt && notice('critical', 'Permanent tilt',
            'The switch is still active after the shaking stopped. The structure ended up leaning, '
            + 'which no temperature effect can explain and which is enough for a red verdict by itself.'),
        ]),
      channel('3 · Sound sensor', 'Independent shake confirmation', 'speaker', v.sound,
        'Earthquakes are loud: structures creak, contents rattle, and a building resonates. A silent '
          + 'event is almost always electrical noise on the analogue input rather than anything '
          + 'mechanical — so this channel is cheap and rejects a whole class of false trigger the '
          + 'accelerometer cannot.', [
          readoutGrid([
            readout('Level', String(level), { large: true, unit: '/1023' }),
            readout('Learned quiet floor', String(baseline), { large: true }),
          ]),
          meter(Math.min(level / 1023, 1), Math.min(baseline / 1023, 1), level > baseline + 60),
        ]),
      channel('4 · Occupancy', 'Alert escalation', 'walk', null,
        'A passive infrared sensor. It takes no part in the vote — motion is not evidence of an '
          + 'earthquake — but it changes what the answer is for: an empty building that needs '
          + 'evacuating is a notification, and an occupied one is an emergency.', [
          el('div', {}, [pill(t?.isOccupied ? 'SOMEBODY IS PRESENT' : 'CLEAR', t?.isOccupied ? 'amber' : '')]),
          t?.isOccupied && (verdict === 'red' || verdict === 'amber') && notice('critical',
            'Occupied, and just tagged unsafe',
            'Motion was detected after a verdict that says this building should not be occupied. '
            + 'Somebody may still be inside.'),
        ]),
      temperatureOk && channel('5 · Thermistor', 'Period correction', 'temperature', null,
        'Cold concrete is stiffer, so a building genuinely sways faster on a January morning than on '
          + 'a July afternoon — by about as much as real damage would. The temperature is what lets '
          + 'the period be normalised so winter does not look like an earthquake.', [
          readoutGrid([readout('Temperature', t.temperatureCelsius.toFixed(1), { unit: '°C', large: true })]),
        ]),
      photoOk && channel('6 · Photoresistor', 'Actuator confirmation', 'bolt', null,
        'Watches the test lamp on the switched circuit. When the power is cut the lamp goes dark and '
          + 'the reading jumps — and only that jump lets the node say POWER CUT CONFIRMED rather than '
          + 'merely commanded.', [
          readoutGrid([readout('Light reading', String(t.photoresistor), { unit: '/1023', large: true })]),
          meter(t.photoresistor / 1023, null, false),
        ]),
      absent.length > 0 && el('p.caption', {
        text: `${capitalise(absent.join(' and '))} ${absent.length > 1 ? 'are' : 'is'} not reporting, so `
          + `${absent.length > 1 ? 'those channels are' : 'that channel is'} not shown. They appear `
          + 'here the moment the board starts sending values for them.',
      }),
    ]);
  };

  const paint = () => { drawFusion(); drawTrace(); drawChannels(); };
  paint();

  let pending = false;
  const unsubscribe = link.on((type) => {
    if (type !== 'change' || pending) return;
    pending = true;
    setTimeout(() => { pending = false; if (container.isConnected) paint(); }, 200);
  });
  onCleanup(unsubscribe);
  return container;
}

function lamp(name, iconName, on) {
  return el(`.vote-lamp${on ? '.on' : ''}`, {}, [
    el('.lamp', {}, [icon(iconName, { size: 20 })]),
    el('.name', { text: name }),
    el('.yes', { text: on ? 'YES' : '—' }),
  ]);
}

function channel(title, subtitle, iconName, voting, explanation, body) {
  return el('section.panel', {}, [
    el('.hstack', {}, [
      el('.row-icon', {}, [icon(iconName, { size: 20 })]),
      el('.stack-tight', { style: { flex: '1', gap: '1px' } }, [
        el('.headline', { text: title }),
        el('.caption', { text: subtitle }),
      ]),
      voting !== null && pill(voting ? 'VOTING' : 'quiet', voting ? 'amber' : ''),
    ]),
    ...body,
    el('p.caption', { text: explanation }),
  ]);
}

function meter(fraction, mark, hot) {
  return el('.meter', {}, [
    el(`.fill${hot ? '.hot' : ''}`, { style: { width: `${Math.max(0, fraction) * 100}%` } }),
    mark !== null && el('.mark', { style: { left: `${mark * 100}%` } }),
  ]);
}

function capitalise(text) { return text ? text[0].toUpperCase() + text.slice(1) : text; }
