// Builds the widget contents of the illustrations with the integration's own
// code: node gen.mjs <repo> <out.json> (run by render.sh)
//
// The departures widget at Jaude, late on a real Friday night in
// Clermont-Ferrand: the open data of T2C read on 2026-12-05 at 00:27 (Paris)
// and kept in test/fixtures (the GTFS of the night and of the next morning,
// the trip updates of that minute) go through the real code (src/gtfs.js,
// src/departures.js) and the real widget builder (src/widgets.js): the tram A
// and the BHNS B and C in real time, the 01:00 meeting of the night lines.
// One thing is added to show what the widget does: the second tram A towards
// Les Vergnes is marked cancelled (no trip was cancelled at Jaude that night;
// the real cancellations were stops of the C not served in Cournon).
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [repo, out] = process.argv.slice(2);
const load = (path) => import(pathToFileURL(`${repo}/${path}`).href);
const { buildDeparturesWidget } = await load('src/widgets.js');
const { LANGUAGES } = await load('src/i18n.js');
const { NOW, TZ, fixturePassages } = await load('test/helpers/fixtures.js');
const manifest = JSON.parse(readFileSync(`${repo}/gladys-assistant-integration.json`, 'utf8'));

// The vehicles at the platform at that very minute are left out, so the
// picture shows waits rather than "approaching".
const passages = (await fixturePassages('Jaude')).filter((p) => p.at >= NOW + 90 * 1000);
// The second tram A towards Les Vergnes cancelled (added, see above).
const vergnes = passages.filter((p) => p.line === 'A' && p.destination === 'Les Vergnes');
if (vergnes[1]) {
  vergnes[1].cancelled = true;
}

const contents = {};
for (const language of LANGUAGES) {
  contents[language] = {
    departures: buildDeparturesWidget({
      title: 'Jaude',
      passages,
      readAt: NOW,
      count: 8,
      language,
      now: NOW,
      timeZone: TZ,
    }),
  };
}
const widgets = Object.fromEntries(
  manifest.widgets.map((w) => [w.key, { icon: w.icon, label: w.label }]),
);
writeFileSync(out, JSON.stringify({ now: NOW, widgets, contents }));
