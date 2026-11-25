// Settings, and an honest account of what this build can and cannot do.

import { store } from '../state.js';
import {
  el, panel, button, toggleRow, notice, readout, readoutGrid, pill, icon,
} from '../ui/dom.js';
import { setHapticsEnabled, isNative, Notifications, Speech } from '../platform.js';
import { simulateEarthquake, showWelcome } from '../ui/welcome.js';
import { printReport } from '../ui/report.js';
import { capabilities, SOURCE_LABELS } from '../device/link.js';
import { isFirebaseConfigured, onDeviceStatus, downloadOnDeviceModel } from '../ai/hybrid.js';
import { CLOUD_MODEL } from '../ai/firebase-config.js';

export function renderSettings({ navigate, link }) {
  const settings = store.get('settings');
  const container = el('.stack', { style: { gap: '16px' } });
  const voiceLabel = el('p.caption', { text: `Voice: ${Speech.provider}` });

  const update = (key, value) => {
    store.set('settings', { ...store.get('settings'), [key]: value });
  };

  container.append(
    panel('Voice and feedback', [
      toggleRow('Speak assessments out loud',
        'Uses the device\'s own voice, which works offline — and cannot be delayed by '
        + 'the congested cell tower the earthquake just congested.',
        settings.speaksAutomatically !== false,
        (value) => update('speaksAutomatically', value)),
      toggleRow('Haptics', 'Taps for selections, and an escalating countdown during an event.',
        settings.hapticsEnabled !== false,
        (value) => { update('hapticsEnabled', value); setHapticsEnabled(value); }),
      button('Test the voice', () => {
        Speech.speak('This is how an assessment will be read out. Restricted use. Something '
          + 'changed, and it should be looked at before the building is used normally again.');
        setTimeout(() => { voiceLabel.textContent = `Voice: ${Speech.provider}`; }, 2500);
      }, { kind: 'secondary', block: true, iconName: 'wave' }),
      voiceLabel,
    ], { iconName: 'wave' }),

    panel('Alerts', [
      el('p.body', {
        text: 'Local notifications work with no server and no account. Push alerts for '
          + 'early warning would need both, and this build has neither — so nothing here '
          + 'pretends to give you seconds of warning it cannot deliver.',
      }),
      button('Enable notifications', async () => {
        const granted = await Notifications.request();
        window.alert(granted
          ? 'Notifications enabled.'
          : 'Notifications were declined. Everything else is unaffected.');
      }, { kind: 'secondary', block: true }),
    ], { iconName: 'warning' }),

    aiPanel(),

    panel('Try it', [
      button('Simulate an earthquake', () => {
        simulateEarthquake({ navigate, link, render: window.seismic.render });
      }, { block: true, iconName: 'play' }),
      el('p.caption', {
        text: 'The simulated node runs its complete sequence: three sensors vote, power and water '
          + 'are cut and verified, the emergency call is placed (simulated), the recording is sent '
          + 'and the building is re-measured. Close the earthquake screen to see the verdict.',
      }),
      button('Show the welcome again', () => showWelcome({ navigate, link, render: window.seismic.render }),
        { kind: 'secondary', block: true, iconName: 'info' }),
      button('Replay the introduction', () => {
        store.set('didCompleteOnboarding', false);
        window.seismic.render();
      }, { kind: 'secondary', block: true, iconName: 'refresh' }),
      button('Take the guided tour again', () => {
        store.set('didCompleteTutorial', false);
        navigate('home');
      }, { kind: 'secondary', block: true, iconName: 'hand' }),
    ], { iconName: 'play' }),

    panel('Node', [
      readoutGrid([
        readout('Connected to', SOURCE_LABELS[link.source]),
        readout('Web Bluetooth', capabilities.bluetooth ? 'Available' : 'Not in this browser'),
        readout('Web Serial (USB)', capabilities.usb ? 'Available' : 'Not in this browser'),
      ]),
      button('Open Hardware', () => navigate('device'), { kind: 'secondary', block: true, iconName: 'cpu' }),
    ], { iconName: 'sensor' }),

    panel('Report', [
      el('p.caption', {
        text: 'A one-page structural report for the selected building: its facts, its baseline, '
          + 'the latest verdict and every piece of evidence behind it. Save it as a PDF from the '
          + 'print dialog.',
      }),
      button('Print or save as PDF', () => printReport({ link }), { kind: 'secondary', block: true, iconName: 'print' }),
    ], { iconName: 'document' }),

    panel('Account', [
      readoutGrid([
        readout('Signed in as', store.get('account')?.name ?? '—'),
        readout('Kind', store.get('account')?.isGuest ? 'Guest (this device)' : 'Account'),
      ]),
      button('Sign out', () => {
        store.set('account', null);
        window.seismic.render();
      }, { kind: 'secondary', block: true, iconName: 'user' }),
    ], { iconName: 'user' }),

    panel('This build', [
      readoutGrid([
        readout('Platform', isNative() ? 'Native (Capacitor)' : 'Web'),
        readout('Buildings', String(store.get('buildings').length)),
        readout('Assessments', String(store.get('assessments').length)),
        readout('Queued to sync', String(store.get('syncQueue').length)),
      ]),
      el('p.caption', {
        text: 'Everything runs on this device: the signal processing, the structural '
          + 'solver and the 3D. Nothing here needs a network or an API key.',
      }),
    ], { iconName: 'info' }),

    panel('Browser and phone', [
      ...[
        ['Bluetooth needs Chrome or Edge', 'Web Bluetooth works in Chrome and Edge on a computer '
          + 'or Android. Safari and Firefox do not support it; on an iPhone use the Seismic app or '
          + 'a Web Bluetooth browser such as Bluefy. USB works in Chrome and Edge on a computer.'],
        ['No Lock Screen or widget', 'Live Activities and home-screen widgets are iOS features. '
          + 'The takeover, the voice and the countdown taps do the same job here.'],
        ['No AR placement', 'Placing the model in the room uses ARKit. The 3D simulator itself is '
          + 'identical.'],
        ['Not an engineering assessment', 'It is evidence, and good evidence. It is not a '
          + 'substitute for an engineer where one is available.'],
      ].map(([title, detail]) => el('.stack-tight', {}, [
        el('.hstack', {}, [icon('info', { size: 15 }), el('.headline', { text: title })]),
        el('p.caption', { text: detail }),
      ])),
    ], { iconName: 'document' }),

    panel('Data', [
      button('Reset everything', () => {
        // eslint-disable-next-line no-alert
        if (!window.confirm('This deletes your buildings, assessments and household. '
          + 'It cannot be undone.')) return;
        localStorage.clear();
        location.reload();
      }, { kind: 'danger', block: true }),
    ], { iconName: 'warning' }),
  );

  return container;
}

// Where the analyst can run in this browser, and the one button Chrome needs
// pressed before Gemini Nano will download.
function aiPanel() {
  const status = el('p.body', { text: 'Checking for an on-device model…' });
  const progress = el('p.caption');
  const DESCRIBE = {
    available: 'Gemini Nano is ready in this browser. Short questions run on this device, and keep working offline.',
    downloadable: 'Chrome can download Gemini Nano. Until then every question goes to the cloud.',
    downloading: 'Gemini Nano is downloading. Questions go to the cloud until it finishes.',
    unavailable: 'This browser has no on-device model (it needs desktop Chrome 139+ with the Prompt API). '
      + 'Every question goes to the cloud, and offline the written narrator answers.',
  };
  onDeviceStatus().then((s) => { status.textContent = DESCRIBE[s] ?? DESCRIBE.unavailable; });
  return panel('On-device and cloud AI', [
    readoutGrid([
      readout('Firebase AI Logic', isFirebaseConfigured() ? 'On' : 'Off'),
      readout('Cloud model', CLOUD_MODEL),
    ]),
    status,
    button('Download the on-device model', async () => {
      try {
        await downloadOnDeviceModel((f) => { progress.textContent = `Downloading: ${Math.round(f * 100)}%`; });
        status.textContent = DESCRIBE[await onDeviceStatus()] ?? DESCRIBE.unavailable;
        progress.textContent = '';
      } catch (error) {
        progress.textContent = String(error.message ?? error);
      }
    }, { kind: 'secondary', block: true, iconName: 'analysis' }),
    progress,
  ], { iconName: 'analysis' });
}
