// Hardware: the Arduino node, connected and commanded.
//
// A port of Seismic/Screens/DeviceControlScreen.swift. Connection (Bluetooth,
// USB or the simulator), Test earthquake, the node's live commentary, the
// seven-step event sequence, arm/disarm, the actuator console, maintenance,
// live tuning, the recording transfer and brownouts.
//
// The screen is built once and its live parts are repainted in place, at most
// a few times a second: rebuilding it on every telemetry line would reset a
// slider mid-drag and jump the commentary's scroll position.

import {
  el, panel, icon, pill, notice, readout, readoutGrid, setChildren, toggleRow,
} from '../ui/dom.js';
import { Haptics } from '../platform.js';
import { capabilities, bluetoothUnavailableReason, SOURCE_LABELS } from '../device/link.js';
import {
  Command, wire, voteSummary, FIRMWARE_ACTUATORS, ACTUATOR_STATE_LABELS,
  VERDICT_PLACARDS, VERDICT_TONES, NODE_STATE_LABELS,
} from '../device/firmware.js';

let showsRaw = false;
try { showsRaw = localStorage.getItem('device.showsRawProtocol') === '1'; } catch { /* ignore */ }

export function renderHardware({ link, onCleanup }) {
  const container = el('.stack', { style: { gap: '20px' } });

  const slots = {
    connection: el('.stack'),
    log: el('div'),
    test: el('.stack-tight'),
    commentary: el('div'),
    sequence: el('div'),
    arm: el('.stack'),
    actuators: el('.stack'),
    maintenance: el('.stack'),
    tuningConfirm: el('p.caption'),
    transfer: el('div'),
    faults: el('div'),
  };

  // ── Connection ──────────────────────────────────────────────────────────
  const drawConnection = () => {
    const btAvailable = capabilities.bluetooth;
    const usbAvailable = capabilities.usb;
    setChildren(slots.connection, [
      el('.panel-header', {}, [
        el('.panel-label', {}, [icon('sensor', { size: 15 }), 'Node']),
        connectionBadge(link),
      ]),
      el('.hstack', {}, [
        el('.stack-tight', { style: { flex: '1', minWidth: '0' } }, [
          el('.headline', { text: link.deviceName ?? SOURCE_LABELS[link.source] }),
          el('.caption', {
            text: link.telemetry
              ? `${NODE_STATE_LABELS[link.telemetry.state]} · ratio ${link.telemetry.ratio.toFixed(2)}`
              : 'Waiting for telemetry',
          }),
        ]),
        pill(link.source === 'simulated' ? 'SIMULATED' : link.source === 'usb' ? 'USB' : 'BLUETOOTH',
          link.source === 'simulated' ? 'violet' : 'accent'),
      ]),
      link.connection === 'reconnecting' && el('p.caption', {
        text: `Attempt ${link.reconnectAttempt}, retrying in ${Math.round(link.nextRetryIn ?? 1)} s. `
          + 'The node keeps running while the link is down and holds its recording; nothing is '
          + 'lost by waiting.',
      }),
      !link.hasAccelerometer && notice('critical', 'Accelerometer not responding',
        'The firmware expects the MPU6050 at 0x69, which needs AD0 tied to 3.3 V. Without it the '
        + 'node cannot detect anything and will not leave its boot loop.'),
      el('.cmd-row', {}, [
        el('button.cmd', {
          type: 'button',
          on: { click: () => { Haptics.selection(); link.connectBluetooth(); } },
        }, [el('span.cmd-title', {}, [icon('bluetooth', { size: 16 }), 'Bluetooth'])]),
        el('button.cmd', {
          type: 'button',
          on: { click: () => { Haptics.selection(); link.connectUSB(); } },
        }, [el('span.cmd-title', {}, [icon('usb', { size: 16 }), 'USB cable'])]),
        el('button.cmd', {
          type: 'button',
          on: { click: () => { Haptics.selection(); link.useSimulator(); } },
        }, [el('span.cmd-title', {}, [icon('cpu', { size: 16 }), 'Simulator'])]),
      ]),
      link.isHardware && link.connection !== 'disconnected' && el('button.btn.btn-quiet', {
        type: 'button', on: { click: () => link.disconnect() },
      }, 'Disconnect'),
      !btAvailable && notice('warning', 'Bluetooth is not available in this browser',
        bluetoothUnavailableReason()
          + (usbAvailable ? ' A USB cable to the Arduino works here instead.' : '')),
      el('p.caption', {
        text: link.source === 'simulated'
          ? 'The simulated node emits the same lines the firmware does, through the same parser. '
            + 'Every control on this screen works identically against it — including Test '
            + 'earthquake.'
          : 'The browser lists everything nearby, not only devices advertising the node\'s '
            + 'service — these serial modules usually advertise a name and nothing else. Pick '
            + 'the one named HM-10, BT05, or whatever you renamed it to.',
      }),
    ]);
  };

  // ── Connection log (hardware only) ──────────────────────────────────────
  const drawLog = () => {
    const entries = link.log.filter((e) => e.kind === 'note' || e.kind === 'fault').slice(0, 8);
    if (!link.isHardware || !entries.length) { setChildren(slots.log, []); return; }
    setChildren(slots.log, panel('Connection', [
      el('.stack-tight', {}, entries.map((entry) => el('.hstack', { style: { alignItems: 'flex-start' } }, [
        el('.caption.mono', { text: time(entry.at), style: { flex: 'none', color: 'var(--text-ghost)' } }),
        el('.caption', {
          text: entry.text,
          style: { color: entry.kind === 'fault' ? 'var(--verdict-amber)' : 'var(--text-secondary)' },
        }),
      ]))),
    ], { iconName: 'bluetooth' }));
  };

  // ── Test earthquake ─────────────────────────────────────────────────────
  const drawTest = () => {
    const state = link.stateOf(Command.drill);
    setChildren(slots.test, [
      el('button.test-quake', {
        type: 'button',
        disabled: link.isEventRunning || state.kind === 'sending',
        on: { click: () => { Haptics.notification('WARNING'); link.send(Command.drill); } },
      }, [
        icon('wave', { size: 30, stroke: 2.2 }),
        el('.big', { text: 'TEST EARTHQUAKE' }),
        el('.small', { text: link.isEventRunning ? 'Running — follow it below' : "Runs the node's complete event sequence" }),
      ]),
      commandStateLabel(state, false),
    ]);
  };

  // ── Commentary ──────────────────────────────────────────────────────────
  let feedNode = null;
  let lastCount = -1;
  const drawCommentary = () => {
    if (!link.commentary.length && !(showsRaw && link.log.length)) {
      setChildren(slots.commentary, []);
      feedNode = null;
      return;
    }
    const count = showsRaw ? link.log.length + link.log[0]?.at : link.commentary.length;
    if (feedNode && count === lastCount && feedNode.isConnected) return;
    lastCount = count;
    const wasAtBottom = !feedNode || feedNode.scrollHeight - feedNode.scrollTop - feedNode.clientHeight < 40;

    feedNode = showsRaw
      ? el('.raw-feed', {}, link.log.slice(0, 120).map((entry) => el(`div.${entry.kind}`, {
        text: `${entry.kind === 'outgoing' ? '▲' : '▼'} ${entry.text}`,
      })))
      : el('.commentary', {}, link.commentary.map((line) => el(`.commentary-line.${line.tone}`, {}, [
        el(`.dot.${line.tone}`),
        el('div', {}, [
          el('.text', { text: line.text }),
          line.isSpoken && el('.spoken', { text: '🔊 said aloud' }),
        ]),
      ])));

    setChildren(slots.commentary, panel(showsRaw ? 'Raw protocol' : 'Live commentary', [
      feedNode,
      el('p.caption', {
        text: showsRaw
          ? 'Every line exactly as it arrives, newest first. This is the protocol in arduino.ino — '
            + 'newline-delimited JSON in, plain text commands out.'
          : 'The same stream, read a second time in plain English. A sentence appears only when '
            + 'something changed.',
      }),
    ], {
      iconName: showsRaw ? 'code' : 'bubble',
      trailing: el('.hstack', { style: { gap: '8px' } }, [
        link.isEventRunning && pill('LIVE', 'red'),
        el('button.pill.accent', {
          type: 'button',
          on: {
            click: () => {
              showsRaw = !showsRaw;
              try { localStorage.setItem('device.showsRawProtocol', showsRaw ? '1' : '0'); } catch { /* ignore */ }
              feedNode = null;
              drawCommentary();
            },
          },
        }, showsRaw ? 'Plain' : 'Raw'),
      ]),
    }));
    if (!showsRaw && wasAtBottom) requestAnimationFrame(() => { feedNode.scrollTop = feedNode.scrollHeight; });
  };

  // ── Event sequence ──────────────────────────────────────────────────────
  const drawSequence = () => {
    if (!link.lastTrigger && !link.isEventRunning && !link.assessment) {
      setChildren(slots.sequence, []);
      return;
    }
    const order = ['warning', 'acting', 'recording', 'assessing', 'verdict'];
    const reached = (phase) => {
      const a = order.indexOf(link.phase);
      const b = order.indexOf(phase);
      return a < 0 || b < 0 ? Boolean(link.assessment) : a >= b;
    };
    const verification = (device) => {
      const v = link.verifications[device];
      if (!v) return link.actuators[device] ? ACTUATOR_STATE_LABELS[link.actuators[device]] : 'Waiting';
      return v.confirmed
        ? `Confirmed — light went ${v.before} → ${v.after}`
        : `Not confirmed — light barely moved (${v.before} → ${v.after})`;
    };
    const waterDetail = {
      confirmed: 'Stepper completed its travel',
      failed: 'Unavailable — stepper disabled to save current',
      commanded: 'Turning',
    }[link.actuators.water] ?? 'Waiting for the 800 ms gap after the power cut';

    const a = link.assessment;
    setChildren(slots.sequence, panel('Event sequence', [
      link.lastTrigger && step(1, 'Event declared',
        `Ratio ${link.lastTrigger.ratio.toFixed(1)} · ${voteSummary(link.lastTrigger.votes)}`, true, false),
      link.countdown !== null
        ? step(2, 'Countdown', `${link.countdown} — buzzer and display counting`, false, true, String(link.countdown))
        : reached('acting') && step(2, 'Countdown', 'Five seconds, buzzer accelerating', true, false),
      step(3, 'Power cut', verification('power'),
        link.actuators.power === 'confirmed', link.actuators.power === 'commanded'),
      link.stepperProgress !== null && valveDial(link.stepperProgress, link.stepperDegrees),
      step(4, 'Water main closed', waterDetail,
        link.actuators.water === 'confirmed', link.actuators.water === 'commanded'),
      step(5, 'Recording', link.transfer?.summary ?? 'Ten seconds at 50 Hz',
        Boolean(link.transfer?.isComplete), link.isTransferring || link.phase === 'recording'),
      step(6, 'Period re-measured',
        a ? `${a.periodBefore.toFixed(3)} s → ${a.periodAfter.toFixed(3)} s` : 'Counting zero crossings, about six seconds',
        Boolean(a), link.phase === 'assessing'),
      step(7, 'Verdict',
        a ? `${VERDICT_PLACARDS[a.verdict]} · period ${a.periodChangePercent >= 0 ? '+' : ''}${a.periodChangePercent.toFixed(1)}%` : 'Waiting',
        Boolean(a), link.phase === 'verdict'),
      a && assessmentSummary(a, link),
    ], {
      iconName: 'checklist',
      trailing: link.lastTrigger?.isDrill ? pill('DRILL', 'accent') : null,
    }));
  };

  // ── Arm ─────────────────────────────────────────────────────────────────
  const drawArm = () => {
    setChildren(slots.arm, [
      el('.panel-header', {}, [
        el('.panel-label', {}, [icon('shield', { size: 15 }), 'Armed state']),
        pill(link.isArmed ? 'ARMED — reacting to shaking' : 'DISARMED — ignoring shaking',
          link.isArmed ? 'accent' : ''),
      ]),
      el('.cmd-row', {}, [
        commandButton(link, 'Arm', 'shield', Command.arm, { prominent: !link.isArmed }),
        commandButton(link, 'Disarm', 'close', Command.disarm, { prominent: link.isArmed }),
      ]),
      el('p.caption', {
        text: 'Keep it disarmed until the moment of the demonstration. A lorry outside or a knock '
          + 'on the bench is enough to satisfy two channels, and the node cannot tell that from an '
          + 'earthquake — which is the point being made.',
      }),
    ]);
  };

  // ── Actuators ───────────────────────────────────────────────────────────
  const drawActuators = () => {
    setChildren(slots.actuators, [
      el('.panel-label', {}, [icon('bolt', { size: 15 }), 'Actuators']),
      ...Object.entries(FIRMWARE_ACTUATORS).map(([key, spec]) => {
        const state = link.actuators[key] ?? 'idle';
        const v = link.verifications[key];
        return el('.stack-tight', { style: { padding: '4px 0' } }, [
          el('.hstack', {}, [
            icon(spec.icon, { size: 18 }),
            el('.headline', { text: spec.label, style: { flex: '1' } }),
            pill(ACTUATOR_STATE_LABELS[state], state === 'confirmed' ? 'accent' : state === 'failed' ? 'amber' : ''),
          ]),
          v && el('p.caption', {
            style: { color: v.confirmed ? 'var(--text-secondary)' : 'var(--verdict-amber)' },
            text: v.confirmed
              ? `Confirmed by the photoresistor: the light went from ${v.before} to ${v.after}, a `
                + `change of ${v.delta}. That is the difference between POWER CUT CONFIRMED and `
                + 'merely POWER CUT COMMANDED.'
              : `Not confirmed. The light moved only ${v.delta}, which is below the threshold — so `
                + 'the command was sent and its effect was not observed.',
          }),
          el('.cmd-row', {}, key === 'power'
            ? [commandButton(link, 'Cut power', 'bolt', Command.power(false)),
              commandButton(link, 'Restore', 'refresh', Command.power(true))]
            : [commandButton(link, 'Close water', 'drop', Command.water(true)),
              commandButton(link, 'Open', 'refresh', Command.water(false))]),
        ]);
      }),
      el('p.caption', {
        text: 'One motor at a time, eight hundred milliseconds apart. The board runs on USB — about '
          + 'five hundred milliamps — and two motors moving together brown it out. Commands are '
          + 'queued to keep that gap even if you tap quickly, which is also why each action can be '
          + 'followed separately. That budget is also why there is no gas valve: a servo and the '
          + 'stepper together want 500 mA of a supply that has already spent 180 on the board.',
      }),
    ]);
  };

  // ── Maintenance ─────────────────────────────────────────────────────────
  const drawMaintenance = () => {
    const c = link.calibration;
    setChildren(slots.maintenance, [
      el('.panel-label', {}, [icon('wrench', { size: 15 }), 'Maintenance']),
      el('.cmd-row', {}, [
        commandButton(link, 'Calibrate', 'scope', Command.calibrate),
        commandButton(link, 'Reset', 'refresh', Command.reset),
      ]),
      el('.cmd-row', {}, [
        commandButton(link, 'Resend recording', 'document', Command.resendRecording),
        commandButton(link, 'Refresh', 'refresh', Command.status),
      ]),
      el('.cmd-row', {}, [
        commandButton(link, 'Restart the board', 'bolt', Command.reboot, { warn: true }),
        commandButton(link, 'Beep', 'speaker', Command.beep),
      ]),
      el('p.caption', {
        text: 'Reset puts the actuators back and clears the state machine. Restart reboots the '
          + 'microcontroller outright — the same as pulling the USB lead, and what you want when '
          + 'the board has wedged. It comes back in about two seconds and reconnects on its own.',
      }),
      link.telemetry?.state === 'calibrating'
        ? notice('info', 'Calibrating', 'About twelve seconds: relearning gravity, the quiet sound '
          + 'floor and the building\'s baseline period. Keep the surface still.')
        : c && el('p.caption', {
          style: { color: 'var(--text-secondary)' },
          text: `Last calibration: gravity ${c.gravity} counts, quiet floor ${c.soundBaseline}, `
            + `baseline period ${c.period.toFixed(3)} s.`,
        }),
      link.canNudge && el('.stack-tight', {}, [
        el('.panel-label', { style: { marginTop: '6px' } }, ['Demonstration faults (simulator only)']),
        el('.cmd-row', {}, [
          el('button.cmd', { type: 'button', on: { click: () => link.dropNextChunk() } },
            [el('span.cmd-title', { text: 'Drop a chunk' })]),
          el('button.cmd.warn', { type: 'button', on: { click: () => link.simulateBrownout() } },
            [el('span.cmd-title', { text: 'Brown out' })]),
        ]),
      ]),
    ]);
  };

  // ── Tuning (built once; only the confirmation repaints) ─────────────────
  let threshold = link.telemetry?.triggerThreshold ?? 4.0;
  let loadedThreshold = Boolean(link.telemetry);
  const tuning = panel('Tuning', [
    slider('Trigger sensitivity', threshold, 1.5, 12, 0.1, (v) => `${v.toFixed(1)}×`,
      'The STA/LTA ratio at which the accelerometer votes. Lower is more sensitive and catches '
        + 'more traffic; the fusion vote is what stops that becoming a false alarm.',
      (v) => { threshold = v; link.send(Command.triggerThreshold(v)); }, slots.tuningConfirm),
    slider('Stepper travel', 1024, 128, 2048, 64, (v) => `${Math.round(v)} steps`,
      'How far the valve turns. A 28BYJ-48 is 2048 steps per revolution in half-step mode.',
      (v) => link.send(Command.stepCount(v))),
    slider('Stepper speed', 3000, 1200, 6000, 100, (v) => `${Math.round(v)} µs/step`,
      'Microseconds between steps. Faster draws more current, and the budget is the reason this '
        + 'is adjustable rather than fixed.',
      (v) => link.send(Command.stepDelay(v))),
    slider('Confirmation threshold', 600, 100, 900, 10, (v) => String(Math.round(v)),
      'How much the photoresistor reading must change before a power cut counts as confirmed. Set '
        + 'it from your own room — the current light level is on the Sensors screen.',
      (v) => link.send(Command.photoThreshold(v))),
    toggleRow('Water stepper enabled', 'Turn off to run in reduced-power mode: the water main '
      + 'reports unavailable instead of moving.', true, (on) => link.send(Command.stepperEnabled(on))),
  ], { iconName: 'slider', trailing: el('.caption', { text: 'live, no re-upload' }) });

  const drawTuning = () => {
    const confirmed = link.telemetry?.triggerThreshold;
    if (confirmed === undefined) { slots.tuningConfirm.textContent = ''; return; }
    if (!loadedThreshold) {
      loadedThreshold = true;
      threshold = confirmed;
      const input = tuning.querySelector('input[type=range]');
      if (input) { input.value = String(confirmed); input.dispatchEvent(new Event('input')); }
    }
    const ok = Math.abs(confirmed - threshold) < 0.1;
    slots.tuningConfirm.textContent = ok
      ? `Node confirms ${confirmed.toFixed(1)}×.` : `Node still reports ${confirmed.toFixed(1)}×.`;
    slots.tuningConfirm.style.color = ok ? 'var(--accent)' : 'var(--verdict-amber)';
  };

  // ── Transfer ────────────────────────────────────────────────────────────
  const drawTransfer = () => {
    const t = link.transfer;
    if (!t || t.expectedChunks === 0) { setChildren(slots.transfer, []); return; }
    const fraction = t.receivedChunks / Math.max(t.expectedChunks, 1);
    setChildren(slots.transfer, panel('Recording transfer', [
      el('.headline', { text: t.isComplete ? 'Complete' : 'Transferring' }),
      el('.meter', {}, [el('.fill', { style: { width: `${fraction * 100}%` } })]),
      el('p.caption', { text: t.summary }),
      t.missingChunks.length > 0 && el('p.caption', {
        style: { color: 'var(--verdict-amber)' },
        text: `Missing chunks: ${t.missingChunks.slice(0, 12).join(', ')}${t.missingChunks.length > 12 ? '…' : ''}. `
          + 'Each is re-requested individually with REC:n rather than re-sending the whole '
          + 'recording, and what already arrived is kept.',
      }),
      t.missingChunks.length > 0 && el('button.btn.btn-secondary.block', {
        type: 'button', on: { click: () => link.send(Command.resendRecording) },
      }, 'Re-send the whole recording'),
      t.samples && t.isComplete && miniTrace(t.samples),
    ], { iconName: 'document', trailing: el('.caption.mono', { text: `${t.receivedChunks}/${t.expectedChunks}` }) }));
  };

  // ── Brownouts ───────────────────────────────────────────────────────────
  const drawFaults = () => {
    if (!link.brownouts.length) { setChildren(slots.faults, []); return; }
    setChildren(slots.faults, panel('Brownouts', [
      el('p.caption', {
        style: { color: 'var(--text-secondary)' },
        text: 'The node restarted without being asked to. That is its supply dipping — almost '
          + 'always two motors moving at once — and it is a distinct fault rather than a seismic '
          + 'trigger. A restart produces a burst of every message at once, which is exactly what a '
          + 'naive reader would take for a large earthquake.',
      }),
      ...link.brownouts.slice(-5).map((b) => el('.hstack', {}, [
        icon('warning', { size: 16 }),
        el('.caption.mono', { text: time(b.at), style: { flex: '1' } }),
        b.duringEvent && el('.caption', { text: 'during an event — recording suspect', style: { color: 'var(--verdict-red)' } }),
      ])),
    ], { iconName: 'warning', trailing: el('.caption', { text: String(link.brownouts.length) }) }));
  };

  container.append(
    el('section.panel', {}, [slots.connection]),
    slots.log,
    slots.test,
    slots.commentary,
    slots.sequence,
    el('section.panel', {}, [slots.arm]),
    el('section.panel', {}, [slots.actuators]),
    el('section.panel', {}, [slots.maintenance]),
    tuning,
    slots.transfer,
    slots.faults,
  );

  const paint = () => {
    drawConnection(); drawLog(); drawTest(); drawCommentary(); drawSequence();
    drawArm(); drawActuators(); drawMaintenance(); drawTuning(); drawTransfer(); drawFaults();
  };
  paint();

  // Throttled: telemetry, acceleration and log lines arrive several times a
  // second and four repaints a second is more than anyone can read.
  let pending = false;
  let last = 0;
  const unsubscribe = link.on((type) => {
    if (type !== 'change' || pending) return;
    pending = true;
    const wait = Math.max(0, 250 - (Date.now() - last));
    setTimeout(() => { pending = false; last = Date.now(); if (container.isConnected) paint(); }, wait);
  });
  onCleanup(unsubscribe);
  return container;
}

// ── Pieces ─────────────────────────────────────────────────────────────────

export function connectionBadge(link) {
  const labels = {
    connected: link.source === 'usb' ? 'USB connected' : 'Connected',
    simulated: 'Simulated',
    connecting: 'Connecting…',
    reconnecting: 'Reconnecting…',
    scanning: 'Choosing a node…',
    disconnected: 'Not connected',
  };
  return el(`span.connection-badge.${link.connection}`, {}, [el('i'), labels[link.connection] ?? link.connection]);
}

function commandStateLabel(state, compact = true) {
  switch (state.kind) {
    case 'sending': return el('.command-state.sending', { text: 'Sending…' });
    case 'acknowledged':
      return el('.command-state.acknowledged', { text: compact ? 'Acknowledged' : `Acknowledged at ${time(state.at)}` });
    case 'failed':
      return el('.command-state.failed', { text: compact ? 'Failed' : `Failed — ${state.reason}` });
    default:
      return compact ? null : el('.command-state', { text: 'Ready' });
  }
}

function commandButton(link, title, iconName, command, { prominent = false, warn = false } = {}) {
  const state = link.stateOf(command);
  return el(`button.cmd${prominent ? '.prominent' : ''}${warn ? '.warn' : ''}`, {
    type: 'button',
    disabled: state.kind === 'sending',
    title: wire(command),
    on: { click: () => { Haptics.selection(); link.send(command); } },
  }, [
    el('span.cmd-title', {}, [icon(iconName, { size: 15 }), title]),
    commandStateLabel(state, true),
  ]);
}

function step(number, title, detail, done, active, badge = null) {
  return el(`.step${done ? '.done' : ''}${active ? '.active' : ''}`, {}, [
    el('.badge', {}, [done ? icon('check', { size: 13, stroke: 2.6 }) : (badge ?? String(number))]),
    el('.stack-tight', { style: { gap: '2px', minWidth: '0' } }, [
      el('.step-title', { text: title }),
      el('.caption', { text: detail }),
    ]),
  ]);
}

function valveDial(progress, degrees) {
  const r = 26;
  const circumference = 2 * Math.PI * r;
  const svg = `<svg class="dial" viewBox="0 0 62 62">
    <circle cx="31" cy="31" r="${r}" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="6"/>
    <circle cx="31" cy="31" r="${r}" fill="none" stroke="var(--accent)" stroke-width="6" stroke-linecap="round"
      stroke-dasharray="${circumference}" stroke-dashoffset="${circumference * (1 - progress / 100)}"
      transform="rotate(-90 31 31)"/>
  </svg>`;
  return el('.hstack', { style: { padding: '6px 0' } }, [
    el('div', { html: svg }),
    el('.stack-tight', { style: { gap: '2px' } }, [
      el('.headline', { text: 'Turning the water valve' }),
      el('.mono', { text: `${degrees}° of 360 · ${progress}%`, style: { color: 'var(--accent)' } }),
      el('.caption', { text: 'A full revolution of the handle, 4096 half-steps.' }),
    ]),
  ]);
}

function assessmentSummary(a, link) {
  const tone = VERDICT_TONES[a.verdict];
  const colour = tone ? `var(--verdict-${tone})` : 'var(--verdict-grey)';
  return el('.stack', { style: { borderTop: '1px solid var(--hairline)', paddingTop: '12px' } }, [
    el('.hstack', { style: { alignItems: 'baseline' } }, [
      el('span', {
        text: `${a.periodChangePercent >= 0 ? '+' : ''}${a.periodChangePercent.toFixed(1)}`,
        style: { fontSize: '46px', fontWeight: '700', color: colour, fontFamily: 'var(--font-rounded)' },
      }),
      el('span.title', { text: '%', style: { color: 'var(--text-secondary)' } }),
      el('.spacer'),
      pill(VERDICT_PLACARDS[a.verdict], tone),
    ]),
    el('p.caption', {
      style: { color: 'var(--text-secondary)' },
      text: 'A structure sways at a period set by its stiffness. Damage reduces stiffness while the '
        + 'mass stays the same, so the period gets longer — typically ten to thirty per cent when '
        + 'the damage is significant. The node measured it before and after.',
    }),
    readoutGrid([
      readout('Peak ground accel.', a.peakGroundAcceleration.toFixed(3), { unit: 'g' }),
      readout('Permanent tilt', a.hasPermanentTilt ? 'Yes' : 'No', { tint: a.hasPermanentTilt ? 'var(--verdict-red)' : null }),
      readout('Power cut', a.powerCutConfirmed ? 'Confirmed' : 'Not confirmed'),
      readout('Period', `${a.periodBefore.toFixed(3)} → ${a.periodAfter.toFixed(3)}`, { unit: 's' }),
    ]),
    link.hasSuspectRecording && notice('warning', 'Marked suspect', 'The node restarted around this '
      + 'event, which means its supply dipped. Measurements taken across a brownout are not '
      + 'trustworthy and this verdict should not be relied on.'),
    el('p.caption', {
      text: 'This is a screening aid. It narrows down where a qualified structural engineer should '
        + 'look first; it does not replace an inspection.',
    }),
  ]);
}

function slider(title, value, min, max, stepSize, format, explanation, commit, confirmSlot = null) {
  const valueLabel = el('.mono', { text: format(value), style: { color: 'var(--accent)' } });
  const input = el('input', { type: 'range', min, max, step: stepSize, value });
  input.addEventListener('input', () => { valueLabel.textContent = format(Number(input.value)); });
  // Sent when the drag ends, not on every pixel of it.
  input.addEventListener('change', () => commit(Number(input.value)));
  return el('.stack-tight', { style: { gap: '4px', padding: '4px 0' } }, [
    el('.hstack', {}, [el('.body', { text: title, style: { flex: '1', color: 'var(--text-primary)' } }), valueLabel]),
    input,
    confirmSlot,
    el('p.caption', { text: explanation }),
  ]);
}

function miniTrace(samples) {
  const width = 600;
  const height = 80;
  const peak = Math.max(...samples.map(Math.abs), 1e-6);
  const points = samples.map((v, i) => `${(i / (samples.length - 1)) * width},${height / 2 - (v / peak) * (height / 2 - 4)}`).join(' ');
  return el('div', {
    html: `<svg viewBox="0 0 ${width} ${height}" style="width:100%;height:80px" preserveAspectRatio="none">
      <polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`,
  });
}

function time(at) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
