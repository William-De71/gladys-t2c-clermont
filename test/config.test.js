import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeConfig,
  readLanguage,
  readInterval,
  parseAddedStops,
  DEFAULT_INTERVAL,
  MAX_ADDED_STOPS,
} from '../src/config.js';

test('stops, interval and language from the raw config', () => {
  const config = normalizeConfig({
    stop_1: ' Jaude ',
    stop_1_line: 'A',
    stop_1_direction: 'Les Vergnes',
    stop_2: '',
    stop_3: '1er mai',
    // The traffic lines of an older form are ignored: T2C has no alerts.
    lines: 'B, C',
    interval: '30',
    language: 'de',
  });
  assert.deepEqual(config, {
    stops: [
      { slot: 1, stop: 'Jaude', line: 'A', direction: 'Les Vergnes' },
      { slot: 3, stop: '1er mai', line: '', direction: '' },
    ],
    addedStops: [],
    interval: 30,
    language: 'de',
  });
  assert.deepEqual(normalizeConfig(null), {
    stops: [],
    addedStops: [],
    interval: DEFAULT_INTERVAL,
    language: 'auto',
  });
});

test('bounds: the intervals offered, the stored language', () => {
  assert.equal(readInterval(45), DEFAULT_INTERVAL);
  assert.equal(readInterval(300), 300);
  assert.equal(readLanguage({ last_language: 'es' }, 'fr'), 'es');
  assert.equal(readLanguage({ last_language: 'español' }, 'fr'), 'fr');
  assert.equal(readLanguage(undefined, 'en'), 'en');
});

test('the stops added with the buttons follow the three of the form', () => {
  const added = [
    { stop: 'jaude', line: 'A', direction: '' },
    { stop: ' gare-sncf-parvis-1 ', line: '3', direction: 'Gerzat' },
    { stop: '', line: '4' },
    'Carnot',
  ];
  const config = normalizeConfig({ stop_2: 'Carnot', added_stops: added });
  assert.deepEqual(config.stops, [
    { slot: 2, stop: 'Carnot', line: '', direction: '' },
    { slot: null, added: 1, stop: 'jaude', line: 'A', direction: '' },
    { slot: null, added: 2, stop: 'gare-sncf-parvis-1', line: '3', direction: 'Gerzat' },
  ]);
  assert.equal(config.addedStops.length, 2);
  // Stored as JSON text by an older core: read the same.
  assert.deepEqual(parseAddedStops(JSON.stringify(added)), config.addedStops);
  assert.deepEqual(parseAddedStops('not json'), []);
  assert.deepEqual(parseAddedStops(undefined), []);
  const many = Array.from({ length: 20 }, (_, n) => ({ stop: `S${n}` }));
  assert.equal(parseAddedStops(many).length, MAX_ADDED_STOPS);
});
