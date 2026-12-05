// The widget contents pass the validator of the SDK (what the core would
// drop or truncate), in every language.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import {
  buildDeparturesWidget,
  messageContent,
  readCount,
  routeValue,
  BOARD_COUNT,
  WIDGETS,
} from '../src/widgets.js';
import { LANGUAGES } from '../src/i18n.js';
import { NOW, TZ, passage, fixturePassages } from './helpers/fixtures.js';

const JAUDE = await fixturePassages('Jaude');
const CARNOT = await fixturePassages('Carnot');
const GARE = await fixturePassages('Gare SNCF Parvis 1');

/**
 * @description Assert that the core would keep the content whole.
 * @param {object} content - The content.
 * @param {string} label - For the message.
 */
function assertValid(content, label) {
  assert.deepEqual(validateWidgetContent(content), [], label);
}

test('one widget only: the departures (T2C publishes no traffic)', () => {
  assert.deepEqual(WIDGETS, { DEPARTURES: 'departures' });
});

test('departures widget: one compact row per route, soonest first, in every language', () => {
  for (const language of LANGUAGES) {
    const content = buildDeparturesWidget({
      title: 'Jaude',
      passages: JAUDE,
      readAt: NOW,
      count: 6,
      language,
      now: NOW,
      timeZone: TZ,
    });
    assertValid(content, language);
    const [heading, caption, status] = content.components;
    assert.equal(heading.text, 'Jaude');
    assert.match(caption.text, /^T2C · .*00:27/);
    assert.equal(status.items.length, 6);
  }
  // The last trams, then every line at the rendez-vous of 01:00; the C
  // towards Durtol announced ten minutes early by T2C.
  const jaude = buildDeparturesWidget({
    title: 'Jaude',
    passages: JAUDE,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    jaude.components[2].items.map((item) => [item.label, item.value]),
    [
      ['A → Les Vergnes', '2 min · 32 min'],
      ['A → La Pardieu Gare', '2 min · 32 min'],
      ['C → DURTOL Clinique', '22 min'],
      ['C → COURNON Allier', '32 min'],
      ['B → ROYAT Pl. Allard', '32 min'],
      ['B → AULNAT St Exupéry', '32 min'],
    ],
  );
  // At 00:27, the first buses of Saturday are today on the clock.
  const carnot = buildDeparturesWidget({
    title: 'Carnot',
    passages: CARNOT,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    carnot.components[2].items.slice(-2).map((item) => [item.label, item.value]),
    [
      ['E2 → Trémonteix Charcot', '05:38'],
      ['S12 → Vallières', '05:52'],
    ],
  );
});

test('departures widget: a cancelled trip and a late one colour their row', () => {
  const passages = [
    passage({ time: '24:32', cancelled: true, trip: 'C1' }),
    passage({ time: '24:40', trip: 'C2' }),
    passage({ time: '24:30', line: 'B', destination: 'ROYAT Pl. Allard', delay: 6 }),
    passage({ time: '24:34', line: 'E1', destination: 'GERZAT Champfleuri' }),
  ].sort((a, b) => a.at - b.at);
  const content = buildDeparturesWidget({
    title: 'Jaude',
    passages,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'troubled');
  assert.deepEqual(
    content.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['E1 → GERZAT Champfleuri', '6 min', 'success'],
      ['B → ROYAT Pl. Allard', '8 min', 'warning'],
      ['A → Les Vergnes', 'supprimé 00:32 · 12 min', 'warning'],
    ],
  );
});

test('departures widget: the two next trips, the cancellations of the hour, the colour of what is shown', () => {
  const rows = (passages) =>
    buildDeparturesWidget({
      title: 'Jaude',
      passages: passages.sort((a, b) => a.at - b.at),
      readAt: NOW,
      count: 6,
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    }).components[2].items.map((item) => [item.label, item.value, item.color]);
  // A short destination: room for two trips and a cancellation.
  const short = (fields) => passage({ destination: 'Royat', ...fields });
  // A cancellation after the two next trips is shown: it explains the orange.
  assert.deepEqual(
    rows([
      short({ time: '24:34' }),
      short({ time: '24:44' }),
      short({ time: '24:54', cancelled: true }),
    ]),
    [['A → Royat', '6 min · 16 min · supprimé 00:54', 'warning']],
  );
  // A cancellation between two trips does not hide the second one.
  assert.deepEqual(
    rows([
      short({ time: '24:34' }),
      short({ time: '24:44', cancelled: true }),
      short({ time: '24:54' }),
    ]),
    [['A → Royat', '6 min · supprimé 00:44 · 26 min', 'warning']],
  );
  // Beyond the hour, the same service day: still two trips.
  assert.deepEqual(rows([short({ time: '25:30' }), short({ time: '25:39' })]), [
    ['A → Royat', '01:30 · 01:39', 'success'],
  ]);
  // Too long for one line: the trip after the next goes first, then the
  // latest cancellations; the next trip that runs always stays.
  const far = (fields) => passage({ destination: 'La Pardieu Gare', ...fields });
  assert.deepEqual(
    rows([
      far({ time: '24:31', cancelled: true }),
      far({ time: '24:32', cancelled: true }),
      far({ time: '24:35' }),
      far({ time: '24:49' }),
    ]),
    [['A → La Pardieu Gare', 'supprimé 00:31 · 7 min', 'warning']],
  );
  // A row cut down to its next trip is no longer orange for what it hides.
  const longest = (fields) =>
    passage({
      destination: 'PONT-DU-CHÂTEAU Chambon Haut / LEMPDES La Rochelle / AULNAT',
      ...fields,
    });
  assert.deepEqual(
    rows([longest({ time: '24:32', cancelled: true }), longest({ time: '24:35' })]).map(
      ([, value, color]) => [value, color],
    ),
    [['7 min', 'success']],
  );
});

test('departures widget: times beyond an hour, the next days, nothing announced', () => {
  const options = { language: 'en', now: NOW, timeZone: TZ };
  const late = [passage({ time: '24:34' }), passage({ time: '25:00', realtime: false })];
  assert.equal(routeValue(late, options), '6 min · 32 min');
  // A night passage of the same service day stays a plain time; so does the
  // morning of the next service day, the same day on the clock (00:27 now).
  assert.equal(routeValue([passage({ time: '25:39' })], options), '01:39');
  const timetable = (time) => passage({ time, realtime: false });
  assert.equal(routeValue([timetable('28:50')], options), '04:50');
  const sunday = buildDeparturesWidget({
    title: 'Les Vergnes',
    passages: [timetable('52:50'), timetable('53:20')],
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(sunday, 'tomorrow');
  assert.equal(sunday.components[2].items[0].value, 'demain 04:50');
  assert.equal(routeValue([timetable('77:10')], options), 'Mon 05:10');
  const empty = buildDeparturesWidget({
    title: 'Les Vergnes',
    passages: [],
    readAt: NOW,
    count: 6,
    language: 'de',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(empty, 'empty');
  assert.equal(empty.components[1].text, 'Keine Abfahrt angekündigt. T2C · aktualisiert um 00:27.');
  assert.equal(empty.ttl_seconds, 300);
});

test('departures widget: several stops in one list, a row per stop then its routes', () => {
  const content = buildDeparturesWidget({
    boards: [
      { title: 'Jaude', label: 'Jaude', passages: JAUDE, readAt: NOW },
      {
        title: 'Gare SNCF Parvis 1',
        label: 'Gare SNCF Parvis 1',
        passages: GARE,
        readAt: NOW - 60000,
      },
      { title: 'Les Vergnes', label: 'Les Vergnes', passages: [], readAt: NOW },
    ],
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'several');
  const [heading, caption, status] = content.components;
  assert.equal(heading.text, 'Jaude · Gare SNCF Parvis 1 · Les Vergnes');
  assert.equal(caption.text, 'T2C');
  assert.equal(status.items[0].icon, 'map-pin');
  assert.equal(status.items[0].value, 'lu à 00:27');
  const gare = status.items.findIndex((item) => item.label === 'Gare SNCF Parvis 1');
  // A bus a few seconds away, five minutes early: "À l’approche".
  assert.deepEqual(
    status.items.slice(gare, gare + 4).map((item) => [item.label, item.value]),
    [
      ['Gare SNCF Parvis 1', 'lu à 00:26'],
      ['B → AULNAT St Exupéry', 'À l’approche · 40 min'],
      ['B → ROYAT Pl. Allard', '24 min'],
      ['Les Vergnes', 'Aucun passage annoncé'],
    ],
  );
  assert.equal(status.items.at(-1).value, 'Aucun passage annoncé');
  assert.ok(status.items.length <= 10);
});

test('messages and settings', () => {
  assertValid(messageContent('Hello'), 'message');
  assert.equal(readCount(undefined, BOARD_COUNT), BOARD_COUNT.default);
  assert.equal(readCount('99', BOARD_COUNT), BOARD_COUNT.max);
  assert.equal(readCount(0, BOARD_COUNT), BOARD_COUNT.min);
});
