import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  zipEntries,
  readEntry,
  splitCsvLine,
  eachRow,
  gtfsSeconds,
  serviceDates,
  readGtfs,
} from '../src/gtfs.js';
import { GTFS_ZIP, makeZip, gtfsFiles } from './helpers/fixtures.js';

test('a zip, deflated or stored, read through its central directory', async () => {
  for (const store of [false, true]) {
    const zip = makeZip({ 'a.txt': 'héllo', 'dir/b.txt': 'b' }, { store });
    const entries = zipEntries(zip);
    assert.deepEqual([...entries.keys()], ['a.txt', 'b.txt']);
    assert.equal((await readEntry(zip, entries, 'a.txt')).toString('utf8'), 'héllo');
    assert.equal(await readEntry(zip, entries, 'none.txt'), null);
  }
  assert.throws(() => zipEntries(Buffer.from('not a zip at all, not at all')), {
    kind: 'invalid',
  });
});

test('CSV: quotes, CRLF, a byte order mark', () => {
  assert.deepEqual(splitCsvLine('a,"b, c",d'), ['a', 'b, c', 'd']);
  assert.deepEqual(splitCsvLine('"say ""hi""",x'), ['say "hi"', 'x']);
  const rows = [];
  eachRow(Buffer.from('﻿id,name\r\n1,"Gare, Clermont"\r\n\r\n2,Jaude\r\n'), (row, column) =>
    rows.push([row[column('id')], row[column('name')]]),
  );
  assert.deepEqual(rows, [
    ['1', 'Gare, Clermont'],
    ['2', 'Jaude'],
  ]);
  eachRow(null, () => assert.fail('no row'));
});

test('GTFS times beyond midnight; the dates of the services', () => {
  assert.equal(gtfsSeconds('06:43:00'), 6 * 3600 + 43 * 60);
  assert.equal(gtfsSeconds('25:10:30'), 25 * 3600 + 10 * 60 + 30);
  assert.equal(gtfsSeconds('soon'), null);
  const calendar = Buffer.from(
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'WEEK,1,1,1,1,1,0,0,20261001,20261231\n',
  );
  const dates = Buffer.from(
    'service_id,date,exception_type\nWEEK,20261028,2\nSUN,20261101,1\nOLD,20250101,1\n',
  );
  assert.deepEqual(Object.fromEntries(serviceDates(calendar, dates, '20261026', '20261102')), {
    WEEK: ['20261026', '20261027', '20261029', '20261030', '20261102'],
    SUN: ['20261101'],
  });
});

test('the GTFS of T2C: reference data, then the departures of some platforms', async () => {
  const reference = await readGtfs(GTFS_ZIP);
  // The routes in the order of the file: an order on every line but the tram
  // A; the route ids are not the names (3 is E1, 8 is S12).
  assert.deepEqual(
    reference.routes.map((route) => [route.id, route.shortName, route.type, route.sortOrder]),
    [
      ['A', 'A', 0, null],
      ['B', 'B', 3, 2],
      ['C', 'C', 3, 3],
      ['3', 'E1', 3, 5],
      ['4', 'E2', 3, 6],
      ['9', 'E4', 3, 8],
      ['36', 'E5', 3, 9],
      ['10', 'S11', 3, 13],
      ['8', 'S12', 3, 14],
      ['12', 'S14', 3, 16],
    ],
  );
  // The platforms only: the stations (location_type 1) are skipped.
  assert.equal(reference.stops.length, 591);
  assert.ok(!reference.stops.some((stop) => stop.id === 'JAUD'));
  assert.equal(reference.timetable, null);
  // Jaude: the tram on its platforms, the BHNS and the E4 on the street.
  assert.deepEqual(reference.linesByStop.JAUDA, ['A']);
  assert.deepEqual(reference.linesByStop.JAUDB, ['B', 'C', '9']);
  assert.deepEqual(reference.linesByStop.CARNA, ['B', 'C', '10', '36', '4', '8', '9']);
  // A station has no line.
  assert.equal(reference.linesByStop.JAUD, undefined);
  const ids = ['JAUDA', 'JAUDB', 'JAUDR', 'JAUDS'];
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(ids),
    from: '20261204',
    to: '20261205',
  });
  assert.equal(timetable.rows.length, 63);
  assert.deepEqual(
    ids.map((id) => timetable.rows.filter((row) => row[1] === id).length),
    [13, 19, 11, 20],
  );
  // Friday night (service 1), then the Saturday morning (4, 8, 10).
  assert.deepEqual(timetable.services, {
    1: ['20261204'],
    4: ['20261205'],
    8: ['20261205'],
    10: ['20261205'],
  });
  for (const [tripId, stopId, seconds] of timetable.rows) {
    assert.ok(ids.includes(stopId));
    // The night ends with the rendez-vous of 25:00.
    assert.ok(seconds >= 5 * 3600 && seconds <= 25 * 3600, `${tripId} ${seconds}`);
    const trip = timetable.trips[tripId];
    assert.ok(timetable.services[trip[1]].length > 0, tripId);
  }
  // A terminus is an arrival, never a departure: the last stop of a trip
  // (its highest stop_sequence).
  const files = gtfsFiles();
  const rows = files['stop_times.txt']
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  const tripId = rows.at(-1)[0];
  const last = rows
    .filter((row) => row[0] === tripId)
    .sort((a, b) => Number(b[2]) - Number(a[2]))[0];
  const { timetable: end } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set([last[1]]),
    from: '20261203',
    to: '20261210',
  });
  assert.ok(!end.rows.some(([id]) => id === last[0]));
});

test('on demand (pickup_type 2): never a departure', async () => {
  // T2C sends no call on demand today: a night tram A at Jaude turned into
  // one by hand.
  const files = gtfsFiles();
  const trip = '1904_1000002_A_VE.PG_240200';
  const onDemand = files['stop_times.txt'].replace(
    /^(1904_1000002_A_VE\.PG_240200,JAUDA,20,24:30:00,24:30:00,),0,/m,
    '$1,2,',
  );
  assert.notEqual(onDemand, files['stop_times.txt']);
  const stopIds = new Set(['JAUDA', 'JAUDR']);
  const range = { stopIds, from: '20261204', to: '20261204' };
  const { timetable: regular } = await readGtfs(GTFS_ZIP, range);
  const { timetable } = await readGtfs(makeZip({ ...files, 'stop_times.txt': onDemand }), range);
  assert.ok(regular.rows.some(([tripId]) => tripId === trip));
  assert.ok(!timetable.rows.some(([tripId]) => tripId === trip));
  assert.equal(timetable.rows.length, regular.rows.length - 1);
});

test('headsigns: "Direction_X" loses its prefix, "Aller" / "Retour" take the last stop', async () => {
  const files = {
    'routes.txt': 'route_id,route_short_name,route_type\nR,9,3\n',
    'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\nS1,Un,45.77,3.08\nS2,Deux,45.78,3.08\n',
    'trips.txt':
      'route_id,service_id,trip_id,trip_headsign\nR,W,t1,Direction_Deux\nR,W,t2,Aller\nR,W,t3,\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'W,1,1,1,1,1,1,1,20261201,20261231\n',
    'stop_times.txt':
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type\n' +
      't1,08:00:00,08:00:00,S1,1,0\nt1,08:05:00,08:05:00,S2,2,0\n' +
      't2,09:00:00,09:00:00,S1,1,\nt2,09:05:00,09:05:00,S2,2,\n' +
      't3,10:00:00,10:00:00,S1,1,2\nt3,10:05:00,10:05:00,S2,2,2\n',
  };
  const zip = makeZip(files);
  const reference = await readGtfs(zip);
  assert.deepEqual(reference.linesByStop, { S1: ['R'], S2: ['R'] });
  const { timetable } = await readGtfs(zip, {
    stopIds: new Set(['S1']),
    from: '20261203',
    to: '20261203',
  });
  assert.deepEqual(
    timetable.rows.map(([tripId]) => [tripId, timetable.trips[tripId][2]]),
    [
      ['t1', 'Deux'],
      ['t2', 'Deux'],
    ],
  );
  // A line on demand everywhere is no line.
  const onDemand = await readGtfs(
    makeZip({
      ...files,
      'stop_times.txt': files['stop_times.txt'].replace(/,0\n/g, ',2\n').replace(/,\n/g, ',2\n'),
    }),
  );
  assert.deepEqual(onDemand.routes, []);
});

test('a GTFS without its files is refused', async () => {
  await assert.rejects(readGtfs(makeZip({ 'agency.txt': 'agency_id\n1\n' })), {
    kind: 'invalid',
  });
});
