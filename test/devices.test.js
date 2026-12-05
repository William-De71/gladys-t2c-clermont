// The traps of the Gladys core that the fake Gladys does not catch
// (community feedback, thread 11005): a device is only polled with
// should_poll AND poll_frequency, every feature needs min / max / read_only /
// has_feedback, a wrong category / type pair shows no icon nor label, and a
// single invalid field rejects the whole discovery batch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';

import {
  stopKey,
  followedName,
  idsOf,
  parseExternalId,
  buildStopDevice,
  buildStopStates,
  DEVICE_TYPES,
} from '../src/device.js';
import { LANGUAGES } from '../src/i18n.js';
import { fakeGladys, NOW, TZ, passage } from './helpers/fixtures.js';

const JAUDE_A = {
  stop: { code: 'jaude', name: 'Jaude' },
  line: { id: 'A', name: 'A', mode: 'tram' },
  direction: 'Les Vergnes',
};
JAUDE_A.key = stopKey(JAUDE_A.stop, JAUDE_A.line, JAUDE_A.direction);
JAUDE_A.name = followedName(JAUDE_A);
const CARNOT = {
  stop: { code: 'carnot', name: 'Carnot' },
  line: null,
  direction: '',
};
CARNOT.key = stopKey(CARNOT.stop, null, '');
CARNOT.name = followedName(CARNOT);
// The line E1 is the route "3": the device uses its name.
const MAI_E1 = {
  stop: { code: '1er-mai', name: '1er Mai' },
  line: { id: '3', name: 'E1', mode: 'bus' },
  direction: '',
};
MAI_E1.key = stopKey(MAI_E1.stop, MAI_E1.line, '');
MAI_E1.name = followedName(MAI_E1);
const PASSAGES = [
  passage({ time: '24:40', delay: 1 }),
  passage({ time: '24:55', delay: 0 }),
  passage({ time: '24:36', line: 'E1', destination: 'GERZAT Champfleuri' }),
];
const forStop = (list) => list.filter((entry) => entry.lineId === 'A').sort((a, b) => a.at - b.at);

const devices = (language) => [
  buildStopDevice(fakeGladys, JAUDE_A, language),
  buildStopDevice(fakeGladys, CARNOT, language),
  buildStopDevice(fakeGladys, MAI_E1, language),
];

// Pairs with an icon and a label in the Gladys front (front/src/utils/consts.js).
const PAIRS = [
  [DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, undefined],
  [
    DEVICE_FEATURE_CATEGORIES.DURATION,
    DEVICE_FEATURE_TYPES.DURATION.INTEGER,
    DEVICE_FEATURE_UNITS.MINUTES,
  ],
];
test('devices are never polled by Gladys: the integration has its own timer', () => {
  for (const device of devices('en')) {
    assert.equal(device.should_poll, false, device.external_id);
    assert.equal(device.poll_frequency, undefined);
  }
});

test('every feature carries min, max, read_only and has_feedback, in every language', () => {
  for (const language of LANGUAGES) {
    for (const device of devices(language)) {
      for (const feature of device.features) {
        for (const key of ['min', 'max']) {
          assert.equal(typeof feature[key], 'number', `${feature.external_id}.${key}`);
        }
        assert.ok(feature.min <= feature.max, feature.external_id);
        assert.equal(feature.read_only, true, feature.external_id);
        assert.equal(feature.has_feedback, false, feature.external_id);
        assert.ok(feature.name.length > 0 && feature.name.length <= 255);
      }
      const names = new Set(device.features.map((feature) => feature.name));
      assert.equal(names.size, device.features.length, 'every feature has its own name');
    }
  }
});

test('category / type / unit pairs known to the Gladys front, from the SDK constants', () => {
  for (const feature of devices('en').flatMap((device) => device.features)) {
    assert.ok(
      PAIRS.some(
        ([category, type, unit]) =>
          feature.category === category && feature.type === type && feature.unit === unit,
      ),
      `${feature.external_id}: ${feature.category}/${feature.type}/${feature.unit}`,
    );
  }
});

test('ids from the code of the stop, the line name and the direction; read back', () => {
  const [jaude, carnot, mai] = devices('fr');
  assert.equal(jaude.external_id, 'ext:t2c-clermont:stop:jaude_a_les-vergnes');
  assert.equal(jaude.name, 'T2C Jaude (A → Les Vergnes)');
  assert.equal(jaude.model, 'T2C');
  assert.equal(carnot.external_id, 'ext:t2c-clermont:stop:carnot');
  assert.equal(carnot.name, 'T2C Carnot');
  // The line name ("E1"), never the route id ("3").
  assert.deepEqual(
    [mai.external_id, mai.name],
    ['ext:t2c-clermont:stop:1er-mai_e1', 'T2C 1er Mai (E1)'],
  );
  assert.deepEqual(parseExternalId('ext:t2c-clermont:stop:carnot:wait'), {
    type: 'stop',
    key: 'carnot',
  });
  assert.deepEqual(parseExternalId('ext:t2c-clermont:stop:1er-mai_e1'), {
    type: 'stop',
    key: '1er-mai_e1',
  });
  // No line device: a line id is not ours.
  assert.equal(parseExternalId('ext:t2c-clermont:line:c'), null);
  assert.equal(parseExternalId('something'), null);
  // Other accents or case in the direction: the same device.
  assert.equal(stopKey(JAUDE_A.stop, JAUDE_A.line, 'LES VERGNES'), JAUDE_A.key);
  assert.deepEqual(
    jaude.params.map((param) => [param.name, param.value]),
    [
      ['T2C_STOP', 'Jaude'],
      ['T2C_LINE', 'A'],
      ['T2C_DIRECTION', 'Les Vergnes'],
    ],
  );
  assert.deepEqual(
    carnot.params.map((param) => param.name),
    ['T2C_STOP'],
  );
});

test('stop states: the next passage, the two waits and the delay', () => {
  const states = buildStopStates(fakeGladys, JAUDE_A, forStop(PASSAGES), {
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  const byKey = Object.fromEntries(
    states.map((s) => [s.device_feature_external_id.split(':').pop(), s.state ?? s.text]),
  );
  // 00:27:41: the A of 00:40, 1 min late (00:41), then the one of 00:55.
  assert.equal(byKey.wait, 13);
  assert.equal(byKey.following, 27);
  assert.equal(byKey.delay, 1);
  assert.equal(byKey.next, 'A → Les Vergnes · 13 min (+1 min de retard)');
  // An early one counts 0.
  const early = buildStopStates(fakeGladys, JAUDE_A, [passage({ time: '24:50', delay: -10 })], {
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.equal(early.find((s) => s.device_feature_external_id.endsWith(':delay')).state, 0);
  // The timetable only: no delay published, the text says it.
  const scheduled = buildStopStates(
    fakeGladys,
    JAUDE_A,
    [passage({ time: '24:33', realtime: false })],
    { language: 'en', now: NOW, timeZone: TZ },
  );
  assert.deepEqual(
    scheduled.map((s) => s.device_feature_external_id.split(':').pop()),
    ['next', 'wait'],
  );
  assert.equal(scheduled[0].text, 'A → Les Vergnes · 5 min (timetable)');
  // At 00:27, the first trip of the next service day (04:50 on the 5th) is
  // today on the clock: no "tomorrow".
  const morning = buildStopStates(
    fakeGladys,
    JAUDE_A,
    [passage({ time: '28:50', realtime: false })],
    { language: 'fr', now: NOW, timeZone: TZ },
  );
  assert.equal(morning[0].text, 'A → Les Vergnes · 04:50 (théorique)');
  // Nothing announced: the waits are left untouched.
  const empty = buildStopStates(fakeGladys, CARNOT, [], { language: 'es', now: NOW });
  assert.deepEqual(
    empty.map((s) => s.text),
    ['Ningún paso anunciado'],
  );
});

test('the discovery batch and the states pass the checks of the fake host API', async (t) => {
  const gladys = createFakeGladys({});
  t.after(() => gladys.fake.shutdown());
  await gladys.connect();
  for (const language of LANGUAGES) {
    await gladys.publishDiscoveredDevices([
      buildStopDevice(gladys, JAUDE_A, language),
      buildStopDevice(gladys, MAI_E1, language),
    ]);
  }
  const [stop, other] = gladys.fake.discoveredDevices;
  await gladys.fake.deviceCreated(stop);
  await gladys.fake.deviceCreated(other);
  await gladys.publishStates(
    buildStopStates(gladys, JAUDE_A, forStop(PASSAGES), { language: 'en', now: NOW }),
  );
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, JAUDE_A.key).device, stop.external_id);
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, MAI_E1.key).device, other.external_id);
  assert.equal(gladys.fake.lastState(`${stop.external_id}:wait`), 13);
});
