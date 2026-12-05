import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  fold,
  slug,
  lineOf,
  byLine,
  groupStops,
  findLine,
  findStop,
  searchStops,
  gtfsDate,
  createNetwork,
  MODES,
} from '../src/network.js';
import { readGtfs } from '../src/gtfs.js';
import { createT2cClient } from '../src/t2c-api.js';
import { createStore } from '../src/store.js';
import { newDaySince } from '../src/time.js';
import {
  GTFS_ZIP,
  NOW,
  TZ,
  fakeT2c,
  makeZip,
  gtfsFiles,
  GTFS_URL,
  TRIP_UPDATES_URL,
  storePath,
  silent,
} from './helpers/fixtures.js';
import { fingerprint } from '../src/t2c-api.js';

const reference = await readGtfs(GTFS_ZIP);
const lines = reference.routes.map(lineOf).sort(byLine);
const stops = groupStops(reference.stops, reference.linesByStop);

test('names folded for comparisons, slugs for the ids', () => {
  assert.equal(fold('Gare SNCF Parvis 1'), 'gare sncf parvis 1');
  assert.equal(fold('AUBIÈRE Pl. des Ramacles'), 'aubiere pl des ramacles');
  assert.equal(slug('Delille - Montlosier'), 'delille-montlosier');
  // 00:27 on the 5th: the calendar date, not the service day.
  assert.equal(gtfsDate(NOW, TZ), '20261205');
});

test('lines: route id, public name, mode and colour, in the order of T2C', () => {
  // The route "3" is the line E1: the ids are not the names.
  assert.deepEqual(
    lines.find((line) => line.id === '3'),
    { id: '3', name: 'E1', longName: 'E1', mode: MODES.BUS, color: '#FDC300', order: 5 },
  );
  // The BHNS B and C are buses (route_type 3); the tram A has no order and
  // comes first.
  assert.deepEqual(
    lines.map((line) => [line.id, line.name, line.mode]),
    [
      ['A', 'A', 'tram'],
      ['B', 'B', 'bus'],
      ['C', 'C', 'bus'],
      ['3', 'E1', 'bus'],
      ['4', 'E2', 'bus'],
      ['9', 'E4', 'bus'],
      ['36', 'E5', 'bus'],
      ['10', 'S11', 'bus'],
      ['8', 'S12', 'bus'],
      ['12', 'S14', 'bus'],
    ],
  );
  // Without an order: the tram, the numbered lines by number, then the
  // others by name; any other route type is a bus.
  const plan = [
    { id: 'L36', shortName: '110', type: 3 },
    { id: 'L34', shortName: 'C.Ben', type: 3 },
    { id: '13', shortName: 'S10', type: 3 },
    { id: '3', shortName: 'E1', type: 3 },
    { id: 'L57', shortName: 'NAV', type: 3 },
    { id: 'A', shortName: 'A', type: 0 },
    { id: 'X', shortName: 'X', type: 6 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    plan.map((line) => line.name),
    ['A', 'E1', 'S10', '110', 'C.Ben', 'NAV', 'X'],
  );
  assert.equal(plan.find((line) => line.id === 'X').mode, MODES.BUS);
  // A network that sends its order keeps it.
  const ordered = [
    { id: '2', shortName: '2', type: 3, sortOrder: 1 },
    { id: 'T', shortName: 'T', type: 0, sortOrder: 2 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    ordered.map((line) => line.id),
    ['2', 'T'],
  );
});

test('a line is typed the way users read it: its name first, its route id last', () => {
  const id = (typed) => findLine(lines, typed)?.id ?? null;
  assert.equal(id('A'), 'A');
  assert.equal(id('a'), 'A');
  assert.equal(id('tram a'), 'A');
  assert.equal(id('Tramway A'), 'A');
  assert.equal(id('ligne C'), 'C');
  assert.equal(id('bus B'), 'B');
  assert.equal(id('E1'), '3');
  assert.equal(id('e1'), '3');
  assert.equal(id('ligne E2'), '4');
  assert.equal(id('bus s12'), '8');
  // The route ids, as the added stops store them.
  assert.equal(id('3'), '3');
  assert.equal(id('36'), '36');
  // A name before an id: a line named "9" would win over the route "9"
  // (E4).
  const named = [...lines, lineOf({ id: 'L9', shortName: '9', type: 3 })];
  assert.equal(findLine(named, '9').id, 'L9');
  assert.equal(findLine(named, 'E4').id, '9');
  // Not in the fixture, or not a line: unknown.
  assert.equal(id('S10'), null);
  assert.equal(id('5'), null);
  assert.equal(id('tram'), null);
  assert.equal(id(''), null);
});

test('stops: the platforms of one name in one place, their codes and lines', () => {
  assert.equal(stops.length, 285);
  // The tram on its platforms, the BHNS and the E4 on the street; the
  // platforms shown by their ids.
  assert.deepEqual(
    stops.find((stop) => stop.name === 'Jaude'),
    {
      code: 'jaude',
      name: 'Jaude',
      ids: ['JAUDA', 'JAUDB', 'JAUDR', 'JAUDS'],
      platforms: ['JAUDA', 'JAUDB', 'JAUDR', 'JAUDS'],
      lines: ['A', 'B', 'C', '9'],
      lat: 45.77693,
      lon: 3.08139,
    },
  );
  assert.deepEqual(stops.find((stop) => stop.name === '1er Mai').ids, [
    'PRMAA',
    'PRMAB',
    'PRMAR',
    'PRMAS',
  ]);
  // Every code is unique; no homonym today.
  assert.equal(new Set(stops.map((stop) => stop.code)).size, stops.length);
  // A name in two places makes two stops, "-2" for the place of the
  // greater smallest platform id.
  const homonyms = groupStops(
    [
      { id: 'GARA', code: '', name: 'Gare', lat: 45.77, lon: 3.08 },
      { id: 'GARR', code: '', name: 'Gare', lat: 45.7705, lon: 3.0805 },
      { id: 'GAGEA', code: '', name: 'Gare', lat: 45.85, lon: 3.11 },
      { id: 'COAL1', code: '', name: 'Cournon Allier', lat: 0, lon: 0 },
      { id: 'COAL2', code: '', name: 'Cournon - Allier', lat: 0, lon: 0 },
    ],
    {},
  );
  assert.deepEqual(
    homonyms.map((stop) => [stop.code, stop.ids]),
    [
      ['cournon-allier', ['COAL1', 'COAL2']],
      ['gare', ['GAGEA']],
      ['gare-2', ['GARA', 'GARR']],
    ],
  );
});

test('a stop is typed by its name, a few of its words or a platform id', () => {
  const name = (typed) => findStop(stops, typed)?.name ?? null;
  assert.equal(name('jaude'), 'Jaude');
  assert.equal(name('JAUDE'), 'Jaude');
  assert.equal(name('1er mai'), '1er Mai');
  assert.equal(name('delille montlosier'), 'Delille Montlosier');
  assert.equal(name('Delille-Montlosier'), 'Delille Montlosier');
  assert.equal(name('les vergnes'), 'Les Vergnes');
  assert.equal(name('JAUDA'), 'Jaude');
  assert.equal(name('jauds'), 'Jaude');
  assert.equal(name('gare-sncf-parvis-1'), 'Gare SNCF Parvis 1');
  // "Delille Montlosier", "Delille Salford": the user says which.
  assert.equal(name('delille'), null);
  assert.equal(name('gare'), null);
  assert.equal(name('Nulle part'), null);
  assert.equal(name(''), null);
  assert.deepEqual(
    searchStops(stops, 'gare').map((stop) => stop.name),
    ['Gare SNCF Parvis 1', 'La Pardieu Gare', 'Parking Gare SNCF'],
  );
  assert.deepEqual(searchStops(stops, '  '), []);
});

/**
 * @description A network on the fake T2C, with its store.
 * @param {object} [options] - `{ path, clock }`.
 * @returns {Promise<object>} `{ network, api, fetch, store, clock, path }`.
 */
async function network({ path = storePath(), clock = { now: NOW } } = {}) {
  const fetch = fakeT2c();
  const api = createT2cClient({
    fetch,
    now: () => clock.now,
    gtfsUrl: GTFS_URL,
    tripUpdatesUrl: TRIP_UPDATES_URL,
  });
  const store = createStore({ path });
  await store.load();
  return {
    network: createNetwork({
      api,
      store,
      zipPath: join(dirname(path), 't2c-clermont-gtfs.zip'),
      now: () => clock.now,
      isNewDay: (since) => newDaySince(since, clock.now, TZ),
      timeZone: TZ,
      logger: silent,
    }),
    api,
    fetch,
    store,
    clock,
    path,
  };
}

test('the timetable is read once, kept with the zip, read again only when it changed', async () => {
  const first = await network();
  assert.equal((await first.network.lines()).length, 10);
  assert.equal((await first.network.stops()).length, 285);
  await first.network.resolveStop('jaude');
  assert.equal(first.fetch.calls.length, 1);
  assert.equal(first.store.data.network.version, fingerprint(GTFS_ZIP));
  assert.ok(existsSync(join(dirname(first.path), 't2c-clermont-gtfs.zip')));
  // A restart: the store and the zip, nothing downloaded.
  const restart = await network({ path: first.path });
  assert.equal((await restart.network.resolveLine('E1')).id, '3');
  assert.equal(restart.fetch.calls.length, 0);
  // The next day (after 04:00): downloaded again, the same SHA-1: not read.
  restart.clock.now = NOW + 24 * 3600 * 1000;
  await restart.network.lines();
  assert.deepEqual(
    restart.fetch.calls.map((call) => call.path),
    [GTFS_URL],
  );
  assert.equal(restart.api.requests.notModified, 1);
  // A new timetable is read: a line less.
  const files = gtfsFiles();
  restart.fetch.state.zip = makeZip({
    ...files,
    'routes.txt': files['routes.txt']
      .split('\n')
      .filter((line) => !line.startsWith('12,'))
      .join('\n'),
  });
  assert.equal((await restart.network.lines(true)).length, 9);
  assert.notEqual(restart.store.data.network.version, fingerprint(GTFS_ZIP));
  // A failure keeps what is known.
  restart.fetch.state.fail = 503;
  assert.equal((await restart.network.lines(true)).length, 9);
});

test('without anything kept, a failure is an error', async () => {
  const { network: net, fetch } = await network();
  fetch.state.fail = 'network';
  await assert.rejects(net.lines(), { kind: 'unreachable' });
});

test('the timetable of the stops: built from the zip, kept while it holds them', async () => {
  const { network: net } = await network();
  const jaude = await net.resolveStop('jaude');
  const carnot = await net.resolveStop('carnot');
  const first = await net.timetable([jaude]);
  assert.deepEqual(first.codes, ['jaude']);
  // From yesterday (by the calendar) to six days ahead.
  assert.equal(first.from, '20261204');
  assert.equal(first.to, '20261211');
  assert.ok(first.rows.length > 10);
  assert.ok(first.rows.every(([, stopId]) => jaude.ids.includes(stopId)));
  // Kept as is for the same stop.
  assert.equal(await net.timetable([jaude]), first);
  // Another stop: both.
  const both = await net.timetable([carnot]);
  assert.deepEqual(both.codes, ['jaude', 'carnot']);
  assert.equal(net.describeTimetable().stops.length, 2);
  assert.deepEqual(net.linesOfPlatform('JAUDB'), ['A', 'B', 'C', '9']);
  assert.equal(net.peekLine('3').name, 'E1');
  assert.equal(net.peekLine('A').mode, 'tram');
  assert.equal(net.peekLine('B').mode, 'bus');
});
