// The whole integration against the fake Gladys of the SDK
// (`@gladysassistant/integration-sdk/testing`), which checks the discovered
// devices, the states and the scene events like the host API does, and a
// fake T2C serving real (reduced) open data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import { createApp, SCENE_ACTIONS, ACTIONS, IDLE_INTERVAL_MS } from '../src/app.js';
import { WIDGETS } from '../src/widgets.js';
import { TRIGGERS } from '../src/events.js';
import { formatTime } from '../src/time.js';
import {
  fakeT2c,
  storePath,
  silent,
  encodeFeed,
  NOW,
  TZ,
  GTFS_URL,
  TRIP_UPDATES_URL,
} from './helpers/fixtures.js';

const CONFIG = {
  stop_1: '1er Mai',
  stop_1_line: 'tram A',
  stop_1_direction: 'Vergnes',
  stop_2: 'jaude',
  stop_3: 'Nulle part',
  // A field of an older form: T2C has no traffic, it is ignored.
  lines: 'B, C',
  interval: '60',
  language: 'fr',
};
const URLS = { gtfsUrl: GTFS_URL, tripUpdatesUrl: TRIP_UPDATES_URL };
const PREFIX = 'ext:test-integration';
const MAI_A = `${PREFIX}:stop:1er-mai_a_vergnes`;
const JAUDE = `${PREFIX}:stop:jaude`;
const MINUTE = 60 * 1000;
const TRIP_UPDATES = 'trip_updates';

/**
 * @description The integration, connected to a fake Gladys and a fake T2C.
 * @param {object} [options] - `{ config, path, logger }`.
 * @returns {Promise<object>} `{ gladys, app, api, clock, path }`.
 */
async function startApp({ config = CONFIG, path = storePath(), logger = silent } = {}) {
  const clock = { now: NOW };
  const api = fakeT2c();
  const gladys = createFakeGladys({ config });
  const app = createApp(gladys, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger,
  });
  await gladys.connect();
  await app.whenReady();
  return { gladys, app, api, clock, path };
}

/**
 * @description A trip update written like T2C writes it: a time and a delay
 * on its platform, the start date of the service day.
 * @param {object} passage - The passage it updates.
 * @param {object} [fields] - `{ delay }` in minutes, or `{ cancelled }`.
 * @returns {object} For encodeFeed().
 */
const updateOf = (passage, { delay = 0, cancelled = false } = {}) => ({
  tripId: passage.trip.split('@')[0],
  routeId: passage.lineId,
  startDate: passage.trip.split('@')[1],
  cancelled,
  stops: cancelled
    ? []
    : [
        {
          stopId: passage.platform,
          time: (passage.scheduled + delay * MINUTE) / 1000,
          delay: delay * 60,
        },
      ],
});

const created = async (gladys, externalId) => {
  const device = gladys.fake.discoveredDevices.find((d) => d.external_id === externalId);
  assert.ok(device, `${externalId} is offered`);
  await gladys.fake.deviceCreated(device);
  return device;
};
const eventsOf = (gladys, key) => gladys.fake.sceneEvents.filter((event) => event.key === key);
const realtimeReads = (app) => app.api.requests.byEndpoint[TRIP_UPDATES] ?? 0;

test('two stops become two devices; unknown names are reported', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => [device.external_id, device.name]),
    [
      [MAI_A, 'T2C 1er Mai (A → Vergnes)'],
      [JAUDE, 'T2C Jaude'],
    ],
  );
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, true);
  assert.equal(
    status.message.fr,
    'Connecté au réseau T2C : 2 arrêt(s), temps réel lu toutes les 60 s. Inconnu ou ambigu : Nulle part.',
  );
  // The timetable once, the real time of both stops in one request; no alert.
  assert.deepEqual(
    api.calls.map((call) => call.path),
    [GTFS_URL, TRIP_UPDATES_URL],
  );
  // The first readings are a baseline: nothing fires.
  assert.deepEqual(gladys.fake.sceneEvents, []);
});

test('created devices get their states, sent again after the creation', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, MAI_A);
  await created(gladys, JAUDE);
  const [next] = app.getSnapshot('1er-mai_a_vergnes').passages;
  assert.deepEqual(
    [next.trip, next.destination, next.realtime],
    ['1904_1000002_A_1_240800@20261204', 'Les Vergnes', true],
  );
  assert.equal(gladys.fake.lastState(`${MAI_A}:wait`), Math.floor((next.at - NOW) / MINUTE));
  assert.equal(gladys.fake.lastState(`${MAI_A}:next`), 'A → Les Vergnes · 9 min');
  assert.equal(gladys.fake.lastState(`${MAI_A}:delay`), 0);
  // The last tram of the night at Jaude in 2 min, the next at the
  // rendez-vous of 01:00.
  assert.equal(gladys.fake.lastState(`${JAUDE}:next`), 'A → Les Vergnes · 2 min');
  assert.equal(gladys.fake.lastState(`${JAUDE}:following`), 2);
  // The tram gets six minutes late.
  api.state.tripUpdates = encodeFeed({
    timestamp: (NOW + MINUTE) / 1000,
    tripUpdates: [updateOf(next, { delay: 6 })],
  });
  clock.now += MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.lastState(`${MAI_A}:delay`), 6);
  assert.match(gladys.fake.lastState(`${MAI_A}:next`), /\(\+6 min de retard\)$/);
});

test('departure soon: fired close to its mark, once, between two readings too', async (t) => {
  const { gladys, app, api, clock } = await startApp({
    config: {
      stop_1: 'Jaude',
      stop_1_line: 'A',
      stop_1_direction: 'Les Vergnes',
      language: 'en',
    },
  });
  t.after(() => gladys.fake.shutdown());
  // The last A, at the rendez-vous of 01:00.
  const passage = app
    .getSnapshot('jaude_a_les-vergnes')
    .passages.find((entry) => entry.scheduled > NOW + 20 * MINUTE);
  assert.equal(passage.trip, '1904_1000002_A_1_243500@20261204');
  clock.now += MINUTE;
  const at = clock.now + 12 * MINUTE;
  api.state.tripUpdates = encodeFeed({
    timestamp: clock.now / 1000,
    tripUpdates: [updateOf(passage, { delay: (at - passage.scheduled) / MINUTE })],
  });
  await app.readStops({ force: true });
  const ours = () =>
    eventsOf(gladys, TRIGGERS.DEPARTURE_SOON).filter(
      (event) => event.data.time === formatTime(at, TZ),
    );
  assert.deepEqual(ours(), []);
  // Seven minutes later, without a reading: the 5-minute mark (between readings).
  clock.now += 7 * MINUTE + 10000;
  await app.checkReminders();
  assert.deepEqual(
    ours().map((event) => [event.data.minutes, event.data.line, event.data.destination]),
    [['5', 'A', 'Les Vergnes']],
  );
  assert.equal(ours()[0].data.stop, `${PREFIX}:stop:jaude_a_les-vergnes`);
  assert.match(
    ours()[0].data.summary,
    new RegExp(`^A towards Les Vergnes leaves Jaude in 5 min \\(${formatTime(at, TZ)}`),
  );
  await app.checkReminders();
  await app.readStops({ force: true });
  assert.equal(ours().length, 1);
});

test('departure cancelled: fired once per trip of the next hour, kept across a restart', async (t) => {
  const path = storePath();
  const config = { stop_1: 'Jaude', stop_1_line: 'A', language: 'fr' };
  const { gladys, app, api, clock } = await startApp({ config, path });
  t.after(() => gladys.fake.shutdown());
  const [passage] = app
    .getSnapshot('jaude_a')
    .passages.filter((entry) => entry.destination === 'Les Vergnes');
  assert.equal(formatTime(passage.scheduled, TZ), '00:30');
  api.state.tripUpdates = encodeFeed({ tripUpdates: [updateOf(passage, { cancelled: true })] });
  await app.readStops({ force: true });
  await app.readStops({ force: true });
  const cancelled = eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED);
  assert.deepEqual(
    cancelled.map((event) => [event.data.line, event.data.time, event.data.stop]),
    [['A', '00:30', `${PREFIX}:stop:jaude_a`]],
  );
  assert.equal(cancelled[0].data.summary, 'Le A de 00:30 vers Les Vergnes à Jaude est supprimé.');
  // Shown in the widget before the next tram, left out of the waits.
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items
      .filter((item) => item.label === 'A → Les Vergnes')
      .map((item) => [item.value, item.color]),
    [['supprimé 00:30 · 32 min', 'warning']],
  );
  // A restart on the same /data: nothing replayed, nothing downloaded again.
  const second = createFakeGladys({ config });
  t.after(() => second.fake.shutdown());
  const calls = api.calls.length;
  clock.now += MINUTE;
  const restarted = createApp(second, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger: silent,
  });
  await second.connect();
  await restarted.whenReady();
  await restarted.readStops({ force: true });
  assert.deepEqual(eventsOf(second, TRIGGERS.DEPARTURE_CANCELLED), []);
  assert.deepEqual(
    api.calls.slice(calls).map((call) => call.path),
    [TRIP_UPDATES_URL, TRIP_UPDATES_URL],
  );
});

test('the real diversion of the C: the stops skipped are cancelled passages, a baseline', async (t) => {
  const { gladys, app } = await startApp({ config: { stop_1: 'Rosa Bonheur', language: 'fr' } });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:rosa-bonheur`;
  await created(gladys, stop);
  assert.deepEqual(
    app.getSnapshot('rosa-bonheur').passages.map((p) => [formatTime(p.scheduled, TZ), p.cancelled]),
    [
      ['00:28', true],
      ['00:54', true],
      ['01:29', false],
    ],
  );
  // Left out of the waits: the next C that stops, an hour away, timetable.
  assert.equal(gladys.fake.lastState(`${stop}:next`), 'C → COURNON Allier · 01:29 (théorique)');
  // Already cancelled at the first reading: no event.
  await app.readStops({ force: true });
  assert.deepEqual(eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED), []);
  // A route is shown by its next trip that runs: the C towards Durtol has
  // none left in the fixture, its cancellation is not shown.
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items.map((item) => [item.label, item.value]),
    [['C → COURNON Allier', 'supprimé 00:54 · 01:29']],
  );
});

test('without an estimate: the timetable, said so, no delay published', async (t) => {
  const { gladys, app, api } = await startApp({
    config: { stop_1: 'Jaude', stop_1_line: 'A', stop_1_direction: 'Les Vergnes', language: 'fr' },
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:jaude_a_les-vergnes`;
  await created(gladys, stop);
  const delays = () =>
    gladys.fake.states.filter((state) => state.device_feature_external_id === `${stop}:delay`)
      .length;
  const published = delays();
  assert.equal(published, 1);
  api.state.tripUpdates = encodeFeed({ tripUpdates: [] });
  await app.readStops({ force: true });
  assert.equal(gladys.fake.lastState(`${stop}:next`), 'A → Les Vergnes · 2 min (théorique)');
  assert.equal(delays(), published);
});

test('one request for every stop; quiet stops every 10 minutes', async (t) => {
  const { gladys, app, clock } = await startApp({
    config: {
      stop_1: 'Jaude',
      stop_2: 'Carnot',
      stop_2_line: 'E2',
      interval: '30',
      added_stops: [
        { stop: '1er-mai', line: '', direction: '' },
        { stop: 'gare-sncf-parvis-1', line: '3', direction: '' },
      ],
    },
  });
  t.after(() => gladys.fake.shutdown());
  assert.equal(app.getStops().length, 4);
  // The stored route id "3" is the line E1.
  assert.equal(app.getStops()[3].name, 'Gare SNCF Parvis 1 (E1)');
  const before = realtimeReads(app);
  clock.now += 31 * 1000;
  await app.readStops();
  assert.equal(realtimeReads(app), before + 1, 'four devices, one request');
  // The S14 leaves Delille Montlosier at 05:42: read every 10 minutes.
  const night = await startApp({ config: { stop_1: 'Delille Montlosier', stop_1_line: 'S14' } });
  t.after(() => night.gladys.fake.shutdown());
  const quiet = realtimeReads(night.app);
  night.clock.now += 2 * MINUTE;
  await night.app.readStops();
  assert.equal(realtimeReads(night.app), quiet);
  night.clock.now += IDLE_INTERVAL_MS;
  await night.app.readStops();
  assert.equal(realtimeReads(night.app), quiet + 1);
});

test('the open data down: a clear status; without real time, the timetable', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, MAI_A);
  api.state.fail = 503;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /do not answer \(trip_updates: HTTP 503\)/);
  // The timetable kept in /data still gives the departures.
  assert.match(gladys.fake.lastState(`${MAI_A}:next`), /\(théorique\)$/);
  api.state.fail = null;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, true);
  assert.doesNotMatch(gladys.fake.lastState(`${MAI_A}:next`), /théorique/);
  // The real time alone failing (the timetable is kept): the status says it,
  // the timetable meanwhile.
  api.state.failRealtime = 502;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.lastState(`${MAI_A}:next`), /\(théorique\)$/);
});

test('widgets: followed stops, a typed stop; valid in every language', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  for (const language of ['en', 'fr', 'de', 'es']) {
    const answers = [
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stops: [MAI_A, JAUDE] },
        language,
      }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stop_name: 'Gare SNCF Parvis 1', line: 'B' },
        language,
      }),
    ];
    for (const answer of answers) {
      assert.equal(answer.success, true);
      assert.deepEqual(validateWidgetContent(answer.data.content), [], language);
    }
  }
  const typed = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Gare SNCF Parvis 1', line: 'B' },
    language: 'fr',
  });
  const [heading, , status] = typed.data.content.components;
  assert.equal(heading.text, 'Gare SNCF Parvis 1 (B)');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['B → AULNAT St Exupéry', 'À l’approche · 40 min'],
      ['B → ROYAT Pl. Allard', '24 min'],
    ],
  );
  const unknown = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Jaude', line: 'Z9' },
    language: 'en',
  });
  assert.equal(unknown.data.content.components[0].text, 'Unknown or ambiguous: Z9.');
});

test('scene action: the next departures of a stop', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const next = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, { stop: JAUDE });
  assert.equal(next.success, true);
  const { outputs } = next.data;
  assert.deepEqual(
    [outputs.found, outputs.line, outputs.destination, outputs.minutes, outputs.realtime],
    [true, 'A', 'Les Vergnes', 2, true],
  );
  assert.equal(outputs.delay_minutes, 0);
  // The tram the other way follows within the minute.
  assert.equal(
    outputs.summary,
    'Prochain passage à Jaude : A vers Les Vergnes dans 2 min. Le suivant dans 2 min.',
  );
  // No device given: the first stop.
  const first = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {});
  assert.equal(first.data.outputs.stop_name, '1er Mai (A → Vergnes)');
  assert.deepEqual(Object.values(SCENE_ACTIONS), ['get_next_departures']);
});

test('configuration actions: test, find a stop, diagnostic', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  assert.equal(tested.success, true);
  const fr = tested.data.message.fr;
  assert.match(fr, /^Open data T2C joint : 10 lignes, 285 arrêts/);
  assert.match(fr, /1er Mai \(A → Vergnes\) : \d+ passage\(s\), prochain A dans 9 min/);
  assert.match(fr, /Jaude : 10 passage\(s\), prochain A dans 2 min/);
  assert.match(fr, /inconnu ou ambigu : Nulle part$/);
  // The timetable asked again: downloaded, the same SHA-1.
  assert.equal(api.calls.filter((call) => call.path === GTFS_URL).length, 2);
  const found = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'delille' });
  const text = found.data.message.fr;
  assert.match(text, /^Saisissez le nom/);
  // The ids of the platforms, the lines in the order of the network.
  assert.match(text, /\n• Delille Montlosier \[DEMOA, DEMOB, DEMOR, DEMOS\] → A, S14\n/);
  const short = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'r' });
  assert.match(short.data.message.en, /at least two letters/);
  const none = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'zzz' });
  assert.equal(none.data.message.en, 'No stop matches "zzz".');
  const diagnostic = await gladys.fake.action(ACTIONS.DIAGNOSTIC);
  assert.match(diagnostic.data.message.en, /T2C diagnostic/);
});

test('test the connection: the open data unreachable', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  api.state.fail = 'network';
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  // The timetable kept answers for the lines and stops; the real time says
  // the failure.
  assert.match(tested.data.message.fr, /^Open data T2C joint : 10 lignes, 285 arrêts · /);
  assert.match(
    tested.data.message.fr,
    / · Open data T2C : l’open data du réseau T2C ne répond pas · /,
  );
  assert.match(tested.data.message.en, /T2C open data: the open data of T2C do not answer/);
});

test('add, list and remove stops with the buttons, beyond the three of the form', async (t) => {
  const { gladys, app } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const added = await gladys.fake.action(ACTIONS.ADD_STOP, {
    stop: 'carnot',
    line: 'ligne E2',
  });
  assert.match(added.data.message.en, /^Stop added: Carnot \(E2\)\. 3 stop\(s\)/);
  // Stored as resolved: the route id of the E2 ("4").
  assert.deepEqual(gladys.fake.config.added_stops, [{ stop: 'carnot', line: '4', direction: '' }]);
  assert.ok(
    gladys.fake.discoveredDevices.some(
      (device) => device.external_id === `${PREFIX}:stop:carnot_e2`,
    ),
  );
  const snapshot = app.getSnapshot('carnot_e2');
  assert.ok(snapshot.passages.length > 0);
  assert.ok(snapshot.passages.every((p) => p.lineId === '4' && p.line === 'E2'));
  const again = await gladys.fake.action(ACTIONS.ADD_STOP, { stop: 'Carnot', line: 'E2' });
  assert.match(again.data.message.en, /already followed/);
  const unknown = await gladys.fake.action(ACTIONS.ADD_STOP, { stop: 'Nowhere' });
  assert.equal(unknown.data.message.en, 'Unknown or ambiguous: Nowhere.');
  const list = await gladys.fake.action(ACTIONS.LIST_STOPS);
  assert.equal(
    list.data.message.fr,
    '4 arrêt(s) suivi(s) :\n' +
      '1. 1er Mai (A → Vergnes) (formulaire, arrêt 1)\n' +
      '2. Jaude (formulaire, arrêt 2)\n' +
      '3. Nulle part (formulaire, arrêt 3, inconnu ou ambigu)\n' +
      '4. Carnot (E2)',
  );
  const inForm = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '2' });
  assert.match(inForm.data.message.en, /is stop 2 of the form/);
  const removed = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '4' });
  assert.match(removed.data.message.en, /^Stop removed: Carnot \(E2\)/);
  assert.deepEqual(gladys.fake.config.added_stops, []);
  assert.equal(app.getStops().length, 2);
});
