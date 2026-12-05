import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  directionTerms,
  serviceStart,
  indexTripUpdates,
  applyRealtime,
  buildPassages,
  minutesLeft,
  upcomingPassages,
  cancelledPassages,
  routeOf,
} from '../src/departures.js';
import { decodeFeed } from '../src/gtfs-rt.js';
import {
  NOW,
  TRIP_UPDATES,
  encodeFeed,
  paris,
  passage,
  fixturePassages,
} from './helpers/fixtures.js';

const MINUTE = 60 * 1000;
const index = (tripUpdates) => indexTripUpdates(decodeFeed(encodeFeed({ tripUpdates })));

test('GTFS times count from noon minus 12 hours, even when the clocks change', () => {
  assert.equal(serviceStart('20261204'), Date.parse('2026-12-03T23:00:00Z'));
  // 25 October 2026: back to winter time at 03:00. Noon minus 12 hours is
  // 01:00 summer time, not midnight.
  assert.equal(serviceStart('20261025'), Date.parse('2026-10-24T23:00:00Z'));
  // The time of the fixture is 24:27:41 of the service day of the 4th.
  assert.equal(paris('24:27:41'), NOW);
  assert.deepEqual(directionTerms('Les Vergnes | Royat'), ['les vergnes', 'royat']);
  assert.deepEqual(directionTerms(''), []);
});

test('real time: the estimate of the platform closest to the timetable', () => {
  const scheduled = paris('24:40');
  const at = (minutes) => (scheduled + minutes * MINUTE) / 1000;
  const updates = index([
    {
      // A loop calls twice at one platform.
      tripId: '1',
      stops: [
        { stopId: 'JAUDS', time: at(-40), delay: 0 },
        { stopId: 'CARNR', time: at(-5), delay: 0 },
        { stopId: 'JAUDS', time: at(3), delay: 180 },
        { stopId: 'JAUDS', time: at(2), delay: 120 },
      ],
    },
    { tripId: '2', cancelled: true },
    { tripId: '3', stops: [{ stopId: 'JAUDS', skipped: true }] },
    // The platform before gives its delay to one without an estimate.
    { tripId: '4', stops: [{ stopId: 'CARNR', time: at(-5), delay: 30 }] },
  ]);
  assert.deepEqual(applyRealtime(updates.get('1'), 'JAUDS', scheduled, NOW), {
    at: scheduled + 2 * MINUTE,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  assert.equal(applyRealtime(updates.get('2'), 'JAUDS', scheduled, NOW).cancelled, true);
  // A cancelled trip of today says nothing of tomorrow.
  assert.equal(
    applyRealtime(updates.get('2'), 'JAUDS', scheduled + 24 * 60 * MINUTE, NOW).cancelled,
    false,
  );
  assert.equal(applyRealtime(updates.get('3'), 'JAUDS', scheduled + MINUTE, NOW).cancelled, true);
  // No update, or one of another day: the timetable only.
  assert.deepEqual(applyRealtime(undefined, 'JAUDS', scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  assert.equal(
    applyRealtime(updates.get('1'), 'JAUDS', scheduled + 24 * 60 * MINUTE, NOW).realtime,
    false,
  );
  assert.deepEqual(applyRealtime(updates.get('4'), 'GALAR', scheduled, NOW), {
    at: scheduled + 30000,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  // A platform missing from the update of the run (T2C sends the whole trip:
  // it should not happen), due within half an hour, is passed.
  const missing = index([{ tripId: '5', stops: [{ stopId: 'CARNR', time: at(-5) }] }]);
  assert.deepEqual(applyRealtime(missing.get('5'), 'GALAR', scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: true,
  });
  // Due later, it keeps its timetable.
  assert.deepEqual(applyRealtime(missing.get('5'), 'GALAR', scheduled + 20 * MINUTE, NOW), {
    at: scheduled + 20 * MINUTE,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  // The run of another day (21 hours ago) says nothing of tonight.
  assert.equal(
    applyRealtime(missing.get('5'), 'GALAR', scheduled + 21 * 60 * MINUTE, NOW).passed,
    false,
  );
});

test('the real feed: delays of T2C, platforms already left gone, early ones too', async () => {
  const updates = indexTripUpdates(decodeFeed(TRIP_UPDATES));
  assert.equal(updates.size, 9);
  // The C towards Durtol, at the rendez-vous of Jaude (25:00): ten minutes
  // early on the estimate of T2C.
  const durtol = updates.get('1880_1000010_C_7_241600');
  assert.deepEqual(
    durtol.stops.find((stop) => stop.stopId === 'JAUDB'),
    { stopId: 'JAUDB', at: 1796428221000, delay: -579, skipped: false },
  );
  // Carnot: the C and the B of 00:30 left at 00:26, early: gone, where the
  // timetable alone still announces them.
  const carnot = await fixturePassages('Carnot');
  const timetable = await fixturePassages('Carnot', { realtime: false });
  const trips = (list) => list.map((p) => p.trip.split('@')[0]);
  assert.deepEqual(trips(timetable).slice(0, 2), [
    '1880_1000010_C_8_240800',
    '1880_1000010_B_5_241400',
  ]);
  assert.ok(!trips(carnot).includes('1880_1000010_C_8_240800'));
  assert.ok(!trips(carnot).includes('1880_1000010_B_5_241400'));
  assert.equal(carnot.length, timetable.length - 2);
  assert.ok(timetable.every((p) => !p.realtime && p.delay === 0));
});

test('the passages of a real stop: timetable, real time, filters', async () => {
  const jaude = await fixturePassages('Jaude');
  assert.equal(jaude.length, 10);
  assert.ok(jaude.every((p, i) => i === 0 || jaude[i - 1].at <= p.at));
  // The last trams of the night, followed; the C early at the rendez-vous.
  assert.deepEqual(
    jaude.slice(0, 3).map((p) => [p.line, p.destination, p.realtime, p.delay, minutesLeft(p, NOW)]),
    [
      ['A', 'Les Vergnes', true, 0, 2],
      ['A', 'La Pardieu Gare', true, 0, 2],
      ['C', 'DURTOL Clinique', true, -10, 22],
    ],
  );
  // The rendez-vous of 25:00 (after midnight, on the service day of the 4th):
  // every line at once, the buses not followed yet.
  const rendezVous = jaude.filter((p) => p.scheduled === paris('25:00'));
  assert.deepEqual(rendezVous.map((p) => [p.line, p.destination, p.realtime]).sort(), [
    ['A', 'La Pardieu Gare', true],
    ['A', 'Les Vergnes', true],
    ['B', 'AULNAT St Exupéry', false],
    ['B', 'ROYAT Pl. Allard', false],
    ['C', 'COURNON Allier', false],
    ['C', 'DURTOL Clinique', true],
  ]);
  // A line silent for three hours: its first departure of the next 24 hours
  // (the E4 on Saturday morning, service day of the 5th).
  assert.deepEqual(
    jaude.slice(-2).map((p) => [p.line, p.trip.split('@')[1], p.realtime]),
    [
      ['E4', '20261205', false],
      ['E4', '20261205', false],
    ],
  );
  assert.ok(jaude.every((p) => p.at > NOW - 30000 && p.at <= NOW + 24 * 60 * MINUTE));
  const routes = Map.groupBy(jaude, routeOf);
  assert.ok([...routes.values()].every((list) => list.length <= 8));
  // Filters: the tram A towards Les Vergnes, the C both ways.
  const tramA = await fixturePassages('Jaude', { lineId: 'A', direction: 'vergnes' });
  assert.deepEqual(
    tramA.map((p) => [p.trip.split('@')[0], p.realtime, p.delay]),
    [
      ['1904_1000002_A_1_240800', true, 0],
      ['1904_1000002_A_1_243500', true, 0],
    ],
  );
  const lineC = await fixturePassages('Jaude', { lineId: 'C' });
  assert.deepEqual(
    lineC.map((p) => [p.destination, p.realtime, p.delay]),
    [
      ['DURTOL Clinique', true, -10],
      ['COURNON Allier', false, 0],
    ],
  );
  assert.deepEqual(buildPassages({ timetable: null, stop: { ids: [] }, now: NOW }), []);
});

test('stops skipped by a diverted C: cancelled passages', async () => {
  // The C diverted around Cournon: Rosa Bonheur and Germaine Tillion not
  // served by the two trips followed, the next one (not followed) runs.
  const rosa = await fixturePassages('Rosa Bonheur');
  assert.deepEqual(
    rosa.map((p) => [p.destination, p.cancelled, p.realtime]),
    [
      ['DURTOL Clinique', true, false],
      ['COURNON Allier', true, false],
      ['COURNON Allier', false, false],
    ],
  );
  assert.deepEqual(
    cancelledPassages(rosa, NOW).map((p) => p.trip.split('@')[0]),
    ['1880_1000010_C_7_241600', '1880_1000010_C_8_240800'],
  );
  assert.deepEqual(upcomingPassages(rosa, NOW).length, 1);
  // Manzats, before the diversion, is served.
  const manzats = await fixturePassages('Manzats');
  assert.ok(manzats.every((p) => !p.cancelled));
  assert.deepEqual(
    manzats.slice(0, 2).map((p) => [p.destination, p.realtime, p.delay]),
    [
      ['DURTOL Clinique', true, 2],
      ['COURNON Allier', true, -9],
    ],
  );
});

test('an early vehicle gone from the platform is not announced', () => {
  const timetable = {
    services: { W: ['20261204'] },
    trips: { t1: ['A', 'W', 'Les Vergnes', 0], t2: ['A', 'W', 'Les Vergnes', 0] },
    rows: [
      ['t1', 'JAUDR', (24 * 60 + 29) * 60],
      ['t2', 'JAUDR', (24 * 60 + 44) * 60],
    ],
  };
  const realtime = index([
    // t1 is ahead of its time: Jaude is already left (T2C keeps the platform,
    // its estimate in the past).
    { tripId: 't1', stops: [{ stopId: 'JAUDR', time: NOW / 1000 - 60, delay: -139 }] },
    { tripId: 't2', stops: [{ stopId: 'JAUDR', time: (NOW + 16 * MINUTE) / 1000 + 19, delay: 0 }] },
  ]);
  const list = buildPassages({ timetable, stop: { ids: ['JAUDR'] }, realtime, now: NOW });
  assert.deepEqual(
    list.map((p) => [p.trip, p.realtime, p.delay]),
    [['t2@20261204', true, 0]],
  );
  // Without real time, the timetable.
  assert.equal(buildPassages({ timetable, stop: { ids: ['JAUDR'] }, now: NOW }).length, 2);
});

test('a trip leaving from two platforms of one stop is listed once', () => {
  const timetable = {
    services: { W: ['20261204'] },
    trips: { t1: ['3', 'W', 'GERZAT Champfleuri', 0] },
    rows: [
      ['t1', 'PRMAB', (24 * 60 + 40) * 60],
      ['t1', 'PRMAS', (24 * 60 + 42) * 60],
    ],
  };
  const list = buildPassages({
    timetable,
    stop: { ids: ['PRMAB', 'PRMAS'] },
    now: NOW,
    lineName: (id) => ({ 3: 'E1' })[id] ?? id,
  });
  assert.deepEqual(
    list.map((p) => [p.line, p.platform]),
    [['E1', 'PRMAS']],
  );
});

test('waits, the passages to come, the cancelled ones', () => {
  const list = [
    passage({ time: '24:26:50' }),
    passage({ time: '24:35', cancelled: true }),
    passage({ time: '24:39' }),
  ];
  assert.equal(minutesLeft(list[2], NOW), 11);
  assert.equal(minutesLeft(list[0], NOW), 0);
  assert.deepEqual(
    upcomingPassages(list, NOW).map((p) => p.trip),
    ['A-24:39'],
  );
  assert.deepEqual(
    cancelledPassages(list, NOW).map((p) => p.trip),
    ['A-24:35'],
  );
  assert.equal(routeOf(list[0]), 'A|les vergnes');
  assert.equal(passage({ line: 'E1' }).lineId, '3');
});
