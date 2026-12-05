import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  createT2cClient,
  fingerprint,
  USER_AGENT,
  GTFS_URL,
  TRIP_UPDATES_URL,
} from '../src/t2c-api.js';
import {
  fakeT2c,
  GTFS_ZIP,
  makeZip,
  GTFS_URL as TEST_GTFS_URL,
  TRIP_UPDATES_URL as TEST_TRIP_UPDATES_URL,
} from './helpers/fixtures.js';

const urls = {
  gtfsUrl: TEST_GTFS_URL,
  tripUpdatesUrl: TEST_TRIP_UPDATES_URL,
};

test('the official feeds of T2C by default', () => {
  // The stable link of data.gouv.fr (a redirection to the portal of the
  // Métropole) and the stable link of the trip updates (the proxy of
  // transport.data.gouv.fr).
  assert.equal(
    GTFS_URL,
    'https://www.data.gouv.fr/api/1/datasets/r/08e7e625-12cb-4732-9b85-6ee50a7ce733',
  );
  assert.equal(
    TRIP_UPDATES_URL,
    'https://proxy.transport.data.gouv.fr/resource/t2c-clermont-gtfs-rt-trip-update',
  );
  assert.match(USER_AGENT, /^gladys-t2c-clermont\//);
});

test('the timetable, then null while its SHA-1 is unchanged; the feed decoded', async () => {
  const fetch = fakeT2c();
  const api = createT2cClient({ fetch, ...urls });
  const answer = await api.gtfs();
  const sha1 = createHash('sha1').update(GTFS_ZIP).digest('hex');
  assert.equal(answer.version, sha1);
  assert.equal(fingerprint(GTFS_ZIP), sha1);
  assert.equal(answer.zip.length, GTFS_ZIP.length);
  // The portal sends no Last-Modified: the zip is downloaded, then compared.
  assert.equal(await api.gtfs(sha1), null);
  // A new zip is read again.
  fetch.state.zip = makeZip({ 'agency.txt': 'agency_id\n1\n' });
  const changed = await api.gtfs(sha1);
  assert.notEqual(changed.version, sha1);
  assert.equal((await api.tripUpdates()).tripUpdates.length, 9);
  assert.deepEqual(api.requests.byEndpoint, { gtfs: 3, trip_updates: 1 });
  assert.equal(api.requests.notModified, 1);
  assert.deepEqual(
    fetch.calls.map((call) => call.path),
    [TEST_GTFS_URL, TEST_GTFS_URL, TEST_GTFS_URL, TEST_TRIP_UPDATES_URL],
  );
  assert.ok(fetch.calls.every((call) => call.headers['user-agent'] === USER_AGENT));
});

test('errors: unreachable, busy, invalid', async () => {
  const fetch = fakeT2c();
  const api = createT2cClient({ fetch, ...urls });
  fetch.state.fail = 'network';
  await assert.rejects(api.tripUpdates(), { kind: 'unreachable', message: 'ECONNREFUSED' });
  fetch.state.fail = 503;
  await assert.rejects(api.tripUpdates(), { kind: 'busy', status: 503 });
  fetch.state.fail = 404;
  await assert.rejects(api.gtfs(), { kind: 'invalid' });
  fetch.state.fail = null;
  fetch.state.tripUpdates = Buffer.from('<html>oops</html>');
  await assert.rejects(api.tripUpdates(), { kind: 'invalid' });
  assert.equal(api.requests.failed, 4);
});
