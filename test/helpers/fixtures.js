// A fake T2C for the tests, served through the `fetch` option of the
// integration. Its answers are real ones, read on 2026-12-05 at 00:27:41
// (Paris): the GTFS of T2C published on 2026-12-02, reduced to the trips
// calling at Jaude, Carnot, 1er Mai, Delille-Montlosier, Gare SNCF Parvis 1
// and Les Vergnes between 23:00 and 26:00 on the service day of the 4th
// (the night "rendez-vous" of Jaude at 25:00 included) and between 05:30 and
// 07:00 on the 5th, every stop of those trips kept, the stations
// (location_type 1) of their platforms too; and the GTFS-RT trip updates of
// that minute (9 trips of the tram A and of the BHNS B and C: delays, a
// start date, the whole trip with the platforms already left, the trip ids
// and stop_sequence of the GTFS, and stops skipped by the C). Open data of
// T2C (Clermont Auvergne Métropole), Licence Ouverte 2.0. Tests never touch
// the network: the zip is built here, and feeds of other moments are
// written by `encodeFeed()`.

import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { readGtfs } from '../../src/gtfs.js';
import { groupStops, lineOf } from '../../src/network.js';
import { decodeFeed } from '../../src/gtfs-rt.js';
import { buildPassages, indexTripUpdates } from '../../src/departures.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);
// The time of the reading of the fixture: 2026-12-05 00:27:41 in Paris
// (24:27:41 of the service day of the 4th).
const NOW = 1796426861 * 1000;
const TZ = 'Europe/Paris';
const GTFS_URL = 'https://gtfs.test/gtfs.zip';
const TRIP_UPDATES_URL = 'https://feed.test/t2c-clermont-gtfs-rt-trip-update';

const silent = { info() {}, warn() {}, error() {}, debug() {} };

/**
 * @description A temporary path for the file kept in /data.
 * @returns {string} The path (its directory exists, the file does not).
 */
const storePath = () => join(mkdtempSync(join(tmpdir(), 't2c-clermont-')), 't2c-clermont.json');

// --- Zip ------------------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

/**
 * @description The CRC-32 of some bytes.
 * @param {Buffer} buf - The bytes.
 * @returns {number} The CRC.
 */
function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * @description A zip archive.
 * @param {object} files - `{ name: text | Buffer }`.
 * @param {object} [options] - `{ store }`: no compression.
 * @returns {Buffer} The archive.
 */
function makeZip(files, { store = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const packed = store ? data : deflateRawSync(data);
    const nameBytes = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(store ? 0 : 8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * @description The files of the GTFS fixture.
 * @returns {object} `{ "stops.txt": text, … }`.
 */
function gtfsFiles() {
  const dir = new URL('gtfs/', FIXTURES);
  return Object.fromEntries(
    readdirSync(dir).map((name) => [name, readFileSync(new URL(name, dir), 'utf8')]),
  );
}

const GTFS_ZIP = makeZip(gtfsFiles());

// --- Protocol Buffers -----------------------------------------------------------------

/**
 * @description A varint.
 * @param {number|bigint} value - The value (negative: 64-bit two's complement).
 * @returns {Buffer} The bytes.
 */
function varint(value) {
  let rest = BigInt.asUintN(64, BigInt(value));
  const bytes = [];
  do {
    let byte = Number(rest & 0x7fn);
    rest >>= 7n;
    if (rest > 0n) {
      byte |= 0x80;
    }
    bytes.push(byte);
  } while (rest > 0n);
  return Buffer.from(bytes);
}

const tag = (field, wire) => varint(field * 8 + wire);
const num = (field, value) =>
  value === undefined || value === null ? [] : [tag(field, 0), varint(value)];
const len = (field, bytes) => {
  if (bytes === undefined || bytes === null) {
    return [];
  }
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), 'utf8');
  return [tag(field, 2), varint(data.length), data];
};
const msg = (parts) => Buffer.concat(parts.flat());
const translated = (text) =>
  text === undefined ? null : msg([len(1, msg([len(1, text), len(2, 'fr')]))]);

/**
 * @description A GTFS-RT feed, written like T2C writes it.
 * @param {object} feed - `{ timestamp (s), tripUpdates: [{ tripId, routeId,
 * directionId, startDate, cancelled, stops: [{ stopId, time, delay,
 * skipped }] }],
 * alerts: [{ id, periods: [{ start, end }], routeIds, stopIds, effect,
 * header, description, url }] }`.
 * @returns {Buffer} The FeedMessage.
 */
function encodeFeed({ timestamp = NOW / 1000, tripUpdates = [], alerts = [] } = {}) {
  const header = msg([len(1, '2.0'), num(2, 0), num(3, timestamp)]);
  const entities = [
    ...tripUpdates.map((update, index) => {
      const trip = msg([
        len(1, update.tripId),
        len(3, update.startDate),
        num(4, update.cancelled ? 3 : 0),
        len(5, update.routeId),
        num(6, update.directionId),
      ]);
      const stops = (update.stops ?? []).map((stop) => {
        const event = msg([num(1, stop.delay), num(2, stop.time)]);
        return len(
          2,
          msg([
            stop.skipped ? [] : len(2, event),
            stop.skipped ? [] : len(3, event),
            len(4, stop.stopId),
            num(5, stop.skipped ? 1 : 0),
          ]),
        );
      });
      return len(
        2,
        msg([len(1, `tu-${index}`), len(3, msg([len(1, trip), ...stops, num(4, timestamp)]))]),
      );
    }),
    ...alerts.map((alert) =>
      len(
        2,
        msg([
          len(1, alert.id),
          len(
            5,
            msg([
              ...(alert.periods ?? []).map((period) =>
                len(1, msg([num(1, period.start), num(2, period.end)])),
              ),
              ...(alert.routeIds ?? []).map((routeId) => len(5, msg([len(2, routeId)]))),
              ...(alert.stopIds ?? []).map((stopId) => len(5, msg([len(5, stopId)]))),
              num(7, alert.effect),
              len(8, translated(alert.url)),
              len(10, translated(alert.header)),
              len(11, translated(alert.description)),
            ]),
          ),
        ]),
      ),
    ),
  ];
  return msg([len(1, header), ...entities]);
}

const TRIP_UPDATES = readFileSync(new URL('trip-updates.pb', FIXTURES));

/**
 * @description An instant of the service day of the fixtures (the 4th), in
 * Paris.
 * @param {string} time - "23:50", "24:30:00" (after midnight), "29:40" (the
 * morning of the 5th).
 * @returns {number} The instant (ms).
 */
function paris(time) {
  const [hours, minutes, seconds = 0] = time.split(':').map(Number);
  // 2026-12-04 in Paris is UTC+1.
  return Date.parse('2026-12-04T00:00:00+01:00') + ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

/**
 * @description A passage, as buildPassages() writes it.
 * @param {object} [fields] - What differs from a tram A towards Les Vergnes,
 * scheduled at 24:40, followed in real time and on time. `time` the
 * scheduled Paris time, `delay` minutes.
 * @returns {object} The passage.
 */
function passage({
  time = '24:40',
  delay = 0,
  line = 'A',
  destination = 'Les Vergnes',
  realtime = true,
  cancelled = false,
  trip,
} = {}) {
  const scheduled = paris(time);
  return {
    // The route ids of T2C are not the names: E1 is the route "3".
    lineId: { E1: '3', E2: '4', E4: '9', S12: '8' }[line] ?? line,
    line,
    destination,
    terminus: destination,
    at: scheduled + (realtime ? delay : 0) * 60000,
    scheduled,
    realtime,
    delay: realtime ? delay : 0,
    cancelled,
    occupancy: null,
    trip: trip ?? `${line}-${time}`,
    platform: 'JAUDA',
  };
}

/**
 * @description The passages of a stop of the fixtures, at the time of the
 * fixtures: the reduced GTFS corrected by the real trip updates.
 * @param {string} name - The stop name ("Jaude").
 * @param {object} [filter] - `{ lineId, direction, realtime }`: `realtime`
 * false for the timetable only.
 * @returns {Promise<object[]>} The passages.
 */
async function fixturePassages(name, { lineId = '', direction = '', realtime = true } = {}) {
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find((s) => s.name === name);
  const lines = new Map(reference.routes.map((route) => [route.id, lineOf(route)]));
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261203',
    to: '20261210',
  });
  return buildPassages({
    timetable,
    stop,
    realtime: realtime ? indexTripUpdates(decodeFeed(TRIP_UPDATES)) : null,
    now: NOW,
    lineId,
    direction,
    lineName: (id) => lines.get(id)?.name ?? id,
  });
}

/**
 * @description The fake T2C.
 * @returns {Function} A fetch function, with `.calls` and `.state`.
 */
function fakeT2c() {
  const state = {
    zip: GTFS_ZIP,
    tripUpdates: TRIP_UPDATES,
    // 'network', or an HTTP status, for every request; `failRealtime` for
    // the trip updates alone.
    fail: null,
    failRealtime: null,
  };
  const calls = [];

  /**
   * @description The fetch function.
   * @param {string} url - The URL.
   * @param {object} [init] - The request options.
   * @returns {Promise<Response>} The answer.
   */
  async function fetchFn(url, init = {}) {
    const path = url;
    calls.push({ path, headers: init.headers ?? {} });
    if (state.fail === 'network') {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    }
    if (typeof state.fail === 'number') {
      return new Response('Service Unavailable', { status: state.fail });
    }
    switch (path) {
      case GTFS_URL:
        // The portal sends neither Last-Modified nor ETag.
        return new Response(state.zip, {
          status: 200,
          headers: { 'content-type': 'application/zip' },
        });
      case TRIP_UPDATES_URL:
        if (state.failRealtime) {
          return new Response('Bad Gateway', { status: state.failRealtime });
        }
        return new Response(state.tripUpdates, {
          status: 200,
          headers: { 'content-type': 'application/binary; charset=utf-8' },
        });
      default:
        return new Response('Not Found', { status: 404 });
    }
  }
  fetchFn.calls = calls;
  fetchFn.state = state;
  return fetchFn;
}

/**
 * @description A minimal Gladys client for the pure builders.
 */
const fakeGladys = {
  externalIds: (type, id) => ({
    device: `ext:t2c-clermont:${type}:${id}`,
    feature: (key) => `ext:t2c-clermont:${type}:${id}:${key}`,
  }),
};

export {
  NOW,
  TZ,
  GTFS_URL,
  TRIP_UPDATES_URL,
  GTFS_ZIP,
  TRIP_UPDATES,
  silent,
  storePath,
  crc32,
  makeZip,
  gtfsFiles,
  varint,
  encodeFeed,
  paris,
  passage,
  fixturePassages,
  fakeT2c,
  fakeGladys,
};
