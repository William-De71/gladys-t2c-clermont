# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** for T2C, the tram (A) and
buses (the BHNS B and C included) of Clermont-Ferrand (Clermont Auvergne
Métropole, SMTC-AC): a Node.js service (Node 22+, ESM, no
build step) that runs in its own sandboxed Docker container and talks to
Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It reads the official open data of T2C (no
key, Licence Ouverte 2.0): the timetable (GTFS zip, through the stable link
of data.gouv.fr that leads to opendata.clermontmetropole.eu, kept in /data,
asked again daily and read again only when its SHA-1 changed: the portal
sends no Last-Modified nor ETag) and the GTFS-RT trip updates of the whole
network (`proxy.transport.data.gouv.fr/resource/t2c-clermont-gtfs-rt-trip-update`,
one request for every followed stop). T2C publishes no service alerts: the
integration has no traffic part. The passages of the followed stops —
three in the form, up to 10 more added with the "Add a stop" button — come
from the timetable corrected by the real time.
Transport: cloud only.
Dataset: https://transport.data.gouv.fr/datasets/syndicat-mixte-des-transports-en-commun-de-lagglomeration-clermontoise-smtc-ac-reseau-t2c-gtfs-gtfs-rt

## Commands

```bash
npm install
npm test                                  # node --test, the built-in runner
node --test test/widgets.test.js          # one file
DEBUG=gladys-integration-sdk npm test     # with the SDK debug logs
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run format                            # Prettier, fix in place
npx github:GladysAssistant/integration-store . --skip-image-check   # store checks
scripts/build-cover.sh                    # cover.jpg from docs/assets/cover.svg
docs/illustrations/render.sh              # docs/assets/widgets.<lang>.png
node .github/scripts/release.mjs next     # the version the next release would get
```

## Architecture

```
index.js                SDK wiring only (new GladysIntegration + createApp)
src/app.js              every handler, registered before connect(); the timers
src/t2c-api.js          HTTP client of the open data of T2C: GTFS (SHA-1), trip updates, errors
src/gtfs.js             the GTFS zip (central directory + zlib, stop_times streamed) and its CSV
src/gtfs-rt.js          a GTFS Realtime (Protocol Buffers) decoder, without dependency
src/network.js          lines (tram, bus), stops (platforms of one name in one place), the timetable
src/departures.js       timetable + trip updates -> passages (real time, delay, cancelled)
src/events.js           scene trigger transitions, payloads, scene action outputs
src/device.js           the stop devices and their states
src/widgets.js          the departures dashboard widget
src/store.js            /data/t2c-clermont.json: network, `seen` (the zip: /data/t2c-clermont-gtfs.zip)
src/time.js             Paris wall-clock times, times of day (TZ), the service day
src/config.js           configuration (three stops + `added_stops`, interval, language)
src/i18n.js             runtime texts, en / fr / de / es
gladys-assistant-integration.json   manifest
docs/{en,fr,de,es}.md   user documentation, re-hosted by the store
docs/illustrations/     generated widget images (render.sh, gen.mjs, render.js)
test/fixtures/          real open data of T2C, reduced (Licence Ouverte 2.0): GTFS files, one feed
test/helpers/           the fake T2C: a zip writer, a GTFS-RT encoder, fetch
.github/scripts/release.mjs         version, changelog, bump (tested in test/)
```

## Rules

- **External ids are forever**, and so is every key users store: device and
  feature external ids (`stop:<stop code>_<line name>_<direction>`, e.g.
  `stop:jaude_a_les-vergnes`; the stop code is the slug of the stop name,
  another place of the same slug would get "-2", "-3"… in the order of its
  smallest platform id — none today), feature `category` / `type` / `unit` /
  `min` / `max` / `step`, the keys of `config_schema`, `actions`, the widget
  and its settings, scene triggers (fields, options, variables) and scene
  actions (fields, outputs), and the internal config keys `added_stops`
  (`[{ stop, line, direction }]`, stored as stop codes and route ids) and
  `last_language`. `test/structure.test.js` compares them to
  `test/fixtures/discovery.baseline.json`: never update the baseline to make
  a test pass without a documented migration.
- **Category / type pairs.** The next passage is `text` / `text`, the waits
  and the delay `duration` / `integer` in minutes (0-180, 0-120). Without a
  passage the waits are not published (a 0 would announce a bus now); without
  real time the delay is not published.
- **`should_poll` stays false**: the integration reads on its own timer — the
  trip updates of the network in ONE request for every followed stop every
  `interval` (30 s to 5 min, 1 min by default; 10 min while no stop announces
  anything in the next half hour); the timetable daily after 04:00 (the whole
  zip, about 6 MB, compared by SHA-1). A widget or a scene action reuses a
  reading of less than 90 s.
- **Memory.** The container has 256 MB: stop_times.txt (20 MB inflated, from a
  6 MB zip) is inflated as a stream and scanned line by line, never held
  whole, and only the rows of the followed platforms are kept; the heap is
  bounded in the Dockerfile (measure a real reading: `docker run -m 256m`).
  The timetable of the stops lives in memory only (eight service days),
  rebuilt from the zip each day and when a stop is added.
- **Times.** GTFS times count from the noon of the service day in Paris minus
  12 hours (`serviceStart()`), beyond 24:00 after midnight (T2C runs to
  25:39; every night line meets at Jaude at 25:00); GTFS-RT times are Unix
  seconds. Never parse a GTFS time as a wall-clock time.
- **Real time.** A trip update is matched by trip id (the GTFS and the
  GTFS-RT share them, e.g. `1904_1000002_A_1_240800`), a platform by its id
  and the estimate closest to the timetable (a loop calls twice at a
  platform). T2C sends `delay` and `time`, a start_date, and the whole trip,
  the platforms already left included: their estimate is in the past, the
  passage is gone. T2C follows a trip during its run and a little before it
  leaves; a platform missing from a trip update of the same run is `passed`
  only when due within `PASSED_MS` (30 min). A platform without an estimate
  otherwise takes the delay of the platform before it. A cancelled trip or a
  skipped platform (SKIPPED, a diversion: the C skipped Manzats, Germaine Tillion,
  Alouettes and Rosa Bonheur in Cournon on 2026-12-05) is a cancelled passage (left out of the waits,
  shown in the widget, fired once by `departure_cancelled`). Without a trip
  update, the timetable only (say it: "(timetable)"). Never invent a delay.
- **No traffic.** The open data of T2C hold no service alerts (only the
  website t2c.fr shows them, from an undocumented backend): no line device,
  no traffic widget, no line trigger. Do not add one from the website without
  the maintainer's decision.
- **Lines and headsigns.** Route types 0 tram (A), 3 bus (B and C are BHNS,
  type 3). T2C sets `route_sort_order` on every line but A: the lines follow
  it (A first by mode). The route ids are NOT the names ("3" is E1, "L57" is
  NAV, "N-P" is P40): a typed line is looked for by name first, by route id
  last (the added stops store route ids). Devices use the line name ("E1"),
  never the route id. Lines are typed "A", "tram A", "B", "E1", "S12",
  "P30", "NAV", "C.Ben", "110". A call with pickup_type 2 (on demand; T2C
  sends none today) is never a departure. Headsigns are kept as T2C writes
  them ("ROYAT Pl. Allard", "COURNON Allier"). The platforms shown are the
  stop ids ("JAUDA"): the stop_code of T2C repeats the id ("JAUDA|JAUDA").
  The stations (location_type 1) are skipped; platforms are grouped by name
  within 500 m.
- **Events once.** `seen` (in /data) remembers the reminders fired and the
  cancellations reported per stop. The first reading of a stop is a
  baseline: nothing fires. A scene action or a widget never fires an event.
- **Data licence.** Licence Ouverte 2.0: keep "T2C" and the time of the
  reading visible in the widget, and the credit (T2C, Clermont Auvergne
  Métropole) in the README, the docs and NOTICE.
- **The container rootfs is read-only.** Write only under `/data`.
- **Four languages.** Every user-facing text (manifest, runtime messages in
  `src/i18n.js`, `docs/*.md`, README) exists in English, French, German and
  Spanish. `test/i18n.test.js` checks it. Names of stops and destinations stay
  in French.
- **Widget images.** After any change to the content of a widget, run
  `docs/illustrations/render.sh` again and look at the four PNG files.
- **Versions belong to the Release workflow**: never edit `version` in
  `package.json`, the lockfile or the manifest, nor the `docker_image` tag.
  The version stays below 1.0.0 until the maintainer runs the Release workflow
  with `release-as: 1.0.0`.
- **Changelog.** Never edit CHANGELOG.md by hand, it is generated at the
  release. Write the PR title as the line the user will read.
- **Commits and PR titles** follow Conventional Commits, in English: `feat` ->
  minor, `fix` / `perf` -> patch, `!` or `BREAKING CHANGE:` -> major (minor
  below 1.0.0); `docs`, `chore`, `ci`, `test`, `style`, `refactor`, `build`
  release nothing.
- **Manifest.** Texts are objects `{ "en", "fr", "de", "es" }`; the catalog
  `description` holds 10 to 100 characters per language; the file stays under
  100 KB. `gladys_version` is `>=5.3.0` (widgets, scene triggers, catalog
  `keywords` and `countries`). Transport: `["cloud"]`. No permission, no
  secret.
- **Forum drafts** (`.github/forum-*.md`) are never committed.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network (the fake API of
  `test/helpers/fixtures.js`).
