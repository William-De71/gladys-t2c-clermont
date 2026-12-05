import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeFeed, readVarint } from '../src/gtfs-rt.js';
import { TRIP_UPDATES, NOW, encodeFeed, varint } from './helpers/fixtures.js';

test('varints, negative ones on 64 bits', () => {
  assert.deepEqual(readVarint(varint(300), 0), [300n, 2]);
  assert.equal(BigInt.asIntN(64, readVarint(varint(-44), 0)[0]), -44n);
  assert.throws(() => readVarint(Buffer.from([0x80]), 0), { kind: 'invalid' });
});

test('the real trip updates of T2C', () => {
  const feed = decodeFeed(TRIP_UPDATES);
  // The trip updates and the time of the fixture are one reading.
  assert.equal(feed.timestamp, NOW / 1000);
  assert.equal(feed.tripUpdates.length, 9);
  assert.deepEqual(feed.alerts, []);
  const [first] = feed.tripUpdates;
  assert.deepEqual(
    [first.tripId, first.routeId, first.directionId, first.startDate],
    ['1880_1000010_C_8_233800', 'C', 1, '20261204'],
  );
  // Times and delays on every call; a start date on every trip.
  const events = feed.tripUpdates.flatMap((update) =>
    update.stops.flatMap((stop) => [stop.arrival, stop.departure].filter(Boolean)),
  );
  assert.equal(events.length, 618);
  assert.ok(events.every((event) => Number.isInteger(event.delay) && Number.isFinite(event.time)));
  assert.ok(feed.tripUpdates.every((update) => update.startDate === '20261204'));
  // The whole trip, from its first stop (the depot, left 12 min early: a
  // negative delay), stop_sequence counted from 1 like the GTFS.
  assert.deepEqual(
    first.stops.slice(0, 2).map((stop) => [stop.sequence, stop.stopId, stop.departure.delay]),
    [
      [1, 'PKDUC', -745],
      [2, 'DUCIR', 136],
    ],
  );
  assert.equal(first.stops.length, 41);
  assert.deepEqual(first.stops.find((stop) => stop.stopId === 'JAUDS').departure, {
    delay: -85,
    time: 1796424815,
  });
  // The C diverted at the end of its trip: four stops skipped, no time.
  assert.deepEqual(
    first.stops
      .filter((stop) => stop.skipped)
      .map((stop) => [stop.sequence, stop.stopId, stop.arrival, stop.departure]),
    [
      [30, 'MANZR', null, null],
      [31, 'GETIR', null, null],
      [32, 'ALOTR', null, null],
      [33, 'ROBOR', null, null],
    ],
  );
});

test('cancelled trips, skipped stops, effects; garbage refused', () => {
  const feed = decodeFeed(
    encodeFeed({
      tripUpdates: [
        { tripId: '1', routeId: 'A', cancelled: true },
        {
          tripId: '2',
          routeId: '3',
          directionId: 1,
          startDate: '20261204',
          stops: [
            { stopId: 'JAUDA', time: 1796426000, delay: -30 },
            { stopId: 'JAUDB', skipped: true },
          ],
        },
      ],
      alerts: [{ id: 'a', routeIds: ['C'], stopIds: ['JAUDA'], effect: 1, url: 'https://x.fr' }],
    }),
  );
  assert.equal(feed.tripUpdates[0].cancelled, true);
  const [arrival, skipped] = feed.tripUpdates[1].stops;
  assert.deepEqual(arrival.departure, { delay: -30, time: 1796426000 });
  assert.equal(feed.tripUpdates[1].startDate, '20261204');
  assert.equal(skipped.skipped, true);
  assert.equal(feed.tripUpdates[1].directionId, 1);
  assert.deepEqual(
    [feed.alerts[0].effect, feed.alerts[0].stopIds, feed.alerts[0].url],
    [1, ['JAUDA'], 'https://x.fr'],
  );
  assert.throws(() => decodeFeed(Buffer.from('<html>Bad Gateway</html>')), { kind: 'invalid' });
  assert.throws(() => decodeFeed(Buffer.alloc(0)), { kind: 'invalid' });
});
