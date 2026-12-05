# Gladys T2C Clermont-Ferrand

[English](README.md) · **Français** · [Deutsch](README.de.md) · [Español](README.es.md)

[![Licence : Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![Dernière version](https://img.shields.io/github/v/release/William-De71/gladys-t2c-clermont?sort=semver)](https://github.com/William-De71/gladys-t2c-clermont/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/William-De71/gladys-t2c-clermont/release.yml?branch=main&label=CI)](https://github.com/William-De71/gladys-t2c-clermont/actions/workflows/release.yml)
[![Gladys](https://img.shields.io/badge/Gladys-%E2%89%A5%205.3.0-2f6fb5)](https://gladysassistant.com)

![T2C Clermont-Ferrand pour Gladys Assistant](cover.jpg)

Intégration externe [Gladys Assistant](https://gladysassistant.com) pour le **réseau T2C**, le tram et les bus de Clermont-Ferrand : les prochains départs à vos arrêts, corrigés en temps réel, avec leur retard, les courses supprimées et les arrêts non desservis, avec scènes et widget de tableau de bord. Elle lit l’open data officiel de T2C (GTFS et GTFS-RT), sans compte ni clé.

Documentation utilisateur : [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

> Intégration communautaire, ni affiliée ni approuvée par T2C ou Clermont Auvergne Métropole.

## Fonctionnalités

- **Un appareil par arrêt suivi** (trois dans le formulaire, jusqu’à 10 de plus avec le bouton **Ajouter un arrêt**), saisi par son nom ou un identifiant de quai, et filtré par **ligne** et **direction** : prochain départ, attente des deux prochains départs, retard du prochain.
- **Temps réel** : l’heure estimée et le retard des courses que T2C suit (en route et un peu avant leur départ), les horaires théoriques sinon (signalés comme tels), les courses supprimées et les arrêts non desservis (déviations) ; un véhicule déjà passé n’est plus annoncé.
- **2 déclencheurs de scène**, **1 action de scène** et **1 widget de tableau de bord** (ci-dessous).
- **Une seule requête pour tous les arrêts suivis** : le temps réel de tout le réseau chaque minute par défaut (30 s à 5 min, toutes les 10 min la nuit quand rien n’est annoncé), les horaires une fois par jour, relus seulement s’ils ont changé (gardés dans `/data`).
- Boutons de configuration : tester la connexion, chercher un arrêt (identifiants de quais, lignes), ajouter / retirer / lister des arrêts, diagnostic.
- Quatre langues partout : anglais, français, allemand, espagnol.
- Pas d’info trafic : T2C ne publie ni alertes ni perturbations dans son open data (elles restent sur t2c.fr).

## Fonctionnement

![Architecture : Gladys dialogue avec le conteneur de l’intégration, qui lit l’open data de T2C sur internet (illustration)](docs/assets/architecture.svg)

```mermaid
flowchart LR
  G[Gladys Assistant] <-->|REST /api/integration/v1/* + WebSocket| I[gladys-t2c-clermont container]
  I -->|HTTPS, no key| A[www.data.gouv.fr<br/>opendata.clermontmetropole.eu<br/>GTFS zip]
  I -->|HTTPS, no key| R[proxy.transport.data.gouv.fr<br/>trip updates]
  I --- D[(/data<br/>timetable zip, lines, stops, events seen)]
```

Au démarrage, l’intégration télécharge les horaires (le zip GTFS, 6 Mo, par le lien stable de data.gouv.fr, qui renvoie au portail open data de la Métropole) et les garde dans `/data`. Le portail n’envoie ni `Last-Modified` ni `ETag` : les jours suivants, elle redemande le zip et ne le relit que si son empreinte SHA-1 a changé. Elle lit les lignes (`routes.txt` : le tram A, puis les lignes dans l’ordre du réseau, B et C, NAV, E1 à E7, S10 à S15, P30 à P84, C.Ben, 110 à 430) et réunit les quais d’un même nom au même endroit en un arrêt (`stops.txt` : « Jaude » réunit les quais du tram et des bus des deux sens). Elle résout ensuite ce que vous avez saisi : « tram a » est la ligne `A`, « e1 » la ligne E1 (route `3` : les identifiants de route de T2C ne sont pas les noms, le nom passe donc en premier), « jaude » l’arrêt Jaude, « JAUDA » l’arrêt de ce quai. Du zip, elle extrait les départs des arrêts suivis sur huit jours (`stop_times.txt` est décompressé en flux et lu ligne à ligne, sans jamais garder ses 20 Mo en mémoire). Sur sa propre minuterie, elle lit les mises à jour de courses de tout le réseau (une requête quel que soit le nombre d’arrêts) et corrige chaque départ de sa course avec l’estimation du quai (T2C envoie toute la course, quais déjà desservis compris, avec le retard qu’il calcule, et marque les arrêts non desservis). Chaque lecture est comparée à la précédente pour lancer les déclencheurs de scène.

```mermaid
sequenceDiagram
  participant U as User
  participant G as Gladys
  participant I as Integration
  participant A as Open data of T2C
  I->>A: GTFS zip (once a day, read again when its SHA-1 changed)
  I->>G: discovered devices (stops)
  U->>G: creates "T2C Jaude (A → Les Vergnes)"
  G->>I: device-created
  loop every minute
    I->>A: trip updates (whole network)
    A-->>I: GTFS-RT feed
    I->>G: states (next departure, waits, delay)
    I->>G: scene events (leaving soon, cancelled)
  end
  G->>I: widget-get / scene action
  I-->>G: content from the last reading (read again if older than 90 s)
```

### Transport

Cloud uniquement (`"transports": ["cloud"]`) : le catalogue affiche le badge cloud. L’intégration contacte `www.data.gouv.fr` et `opendata.clermontmetropole.eu` (horaires) et `proxy.transport.data.gouv.fr` (temps réel). Il n’existe pas d’accès local, donc pas de bouton « Préférer la connexion locale ».

## Appareils et fonctionnalités

| Appareil      | Fonctionnalité              | Catégorie / type       | Valeurs                                        |
| ------------- | --------------------------- | ---------------------- | ---------------------------------------------- |
| T2C \<arrêt\> | Prochain passage            | `text` / `text`        | « A → Les Vergnes · 3 min (+2 min de retard) » |
| T2C \<arrêt\> | Attente, attente du suivant | `duration` / `integer` | 0 … 180 min                                    |
| T2C \<arrêt\> | Retard du prochain passage  | `duration` / `integer` | 0 … 120 min                                    |

Sans départ dans les trois heures, l’arrêt donne le premier départ du matin, avec son jour (« A → La Pardieu Gare · demain 04:41 (théorique) ») ; le retard n’est publié que pour un départ suivi en temps réel.

## Déclencheurs, actions et widget

![Le widget des prochains départs à Jaude (illustration générée, pas une capture d’écran)](docs/assets/widgets.fr.png)

**Déclencheurs de scène** (une fois par transition ; la première lecture sert de référence et ne déclenche rien) :

- **Départ bientôt** : un départ d’un arrêt suivi part dans 2, 3, 5, 10, 15 ou 20 minutes, sur son estimation en temps réel. Filtres : arrêt, minutes.
- **Départ supprimé** : une course de l’heure à venir d’un arrêt suivi est supprimée ou ne le dessert pas. Filtre : arrêt.

**Action de scène** : **prochains départs** d’un arrêt (ligne, destination, attente, heure, temps réel ou non, retard, le suivant, une phrase).

**Widget** : **Départs T2C** (un arrêt suivi, plusieurs dans une liste, ou n’importe quel arrêt saisi dans les réglages).

Exemples :

- Quand **le tram A vers Les Vergnes part de Jaude dans 10 minutes** → allumer la lampe de l’entrée en vert.
- Quand **un départ de votre arrêt est supprimé** → envoyer `{{triggerEvent.data.summary}}` sur votre téléphone.
- Chaque jour de semaine à 7 h 30 → **lire les prochains départs** de votre arrêt et faire dire le `summary` par l’enceinte de la cuisine.

## Prérequis

- Gladys Assistant **5.3.0** ou plus récent (widgets et déclencheurs de scène des intégrations externes, mots-clés et pays du catalogue de Gladys 5.3). Les instances plus anciennes ne peuvent pas installer l’intégration.
- Rien d’autre : l’open data de T2C ne demande ni compte ni clé.

## Installation

- **Depuis le store** de Gladys (Intégrations → Intégrations externes), en un clic, une fois indexée.
- **Depuis l’URL du dépôt** : `https://github.com/William-De71/gladys-t2c-clermont`.
- **Mode développeur** : construisez l’image en local (`docker build -t gladys-t2c-clermont .`) et installez-la depuis Gladys.

## Configuration

| Champ                 | Description                                                                                              |
| --------------------- | -------------------------------------------------------------------------------------------------------- |
| Arrêt (1 à 3)         | Un nom tel qu’écrit à l’arrêt (« Jaude », « Delille-Montlosier ») ou un identifiant de quai (« JAUDA »). |
| Ligne                 | « A », « tram A », « B », « E1 » ou « S12 ». Vide : toutes les lignes de l’arrêt.                        |
| Direction             | Des mots de la destination : « Les Vergnes », « Royat \| Aulnat ». Vide : les deux.                      |
| Lecture du temps réel | 30 s, 1 min (par défaut), 2 min ou 5 min.                                                                |
| Langue des textes     | Noms des appareils, résumés et sorties des scènes.                                                       |

Boutons : **Tester la connexion**, **Chercher un arrêt** (identifiants de quais et lignes de chaque arrêt trouvé), **Ajouter un arrêt**, **Retirer un arrêt**, **Lister les arrêts** (les arrêts au-delà des trois du formulaire, gardés dans la configuration de Gladys) et **Diagnostic** (écrit les arrêts, horaires gardés, derniers départs, erreurs et requêtes dans l’onglet Journaux).

## Utilisation

1. Saisissez un à trois arrêts — davantage avec **Ajouter un arrêt** — (avec leur ligne et leur direction si vous le souhaitez), puis enregistrez.
2. Dans l’onglet **Découvrir**, créez les appareils « T2C … ».
3. Ajoutez le widget **Départs T2C** à un tableau de bord, et construisez des scènes avec les déclencheurs ci-dessus.

## Développement

```bash
npm install
npm test                       # node --test, ne touche jamais le réseau
npm run lint && npm run format:check
npx github:GladysAssistant/integration-store . --skip-image-check
scripts/build-cover.sh         # cover.jpg depuis docs/assets/cover.svg
docs/illustrations/render.sh   # docs/assets/widgets.<lang>.png
node .github/scripts/release.mjs next
```

En local, le SDK lit `GLADYS_HOST_API_URL`, `GLADYS_INTEGRATION_TOKEN` et `GLADYS_INTEGRATION_SELECTOR` ; `T2C_GTFS_URL` et `T2C_TRIP_UPDATES_URL` dirigent l’intégration vers d’autres sources (un simulateur) ; `DEBUG=gladys-integration-sdk` affiche les journaux du SDK et vérifie chaque contenu de widget. Les tests utilisent de vraies données ouvertes de T2C, réduites (`test/fixtures/`, Licence Ouverte 2.0) : le zip est construit et les flux encodés par `test/helpers/fixtures.js`. Les règles du projet sont dans [CLAUDE.md](CLAUDE.md).

## Processus de release

![Pipeline de release (illustration)](docs/assets/release-pipeline.svg)

Chaque fusion sur `main` lance la CI, puis calcule la version d’après les [Conventional Commits](https://www.conventionalcommits.org/) depuis le dernier tag : `feat` → mineure, `fix` / `perf` → correctif, `!` ou `BREAKING CHANGE` → majeure (une mineure avant 1.0.0) ; `docs`, `chore`, `ci`, `test`, `style`, `refactor`, `build` seuls ne publient rien. La section du changelog est générée, le tag poussé, l’image multi-architecture construite, puis `main` reçoit le commit de release, la GitHub Release est créée et un dernier job vérifie l’image publique, le validateur du store et le topic.

- Le titre de la pull request devient le commit squash, puis la ligne du changelog : écrivez-le en anglais, pour l’utilisateur (`pr-title.yml` le vérifie). N’éditez jamais `CHANGELOG.md` à la main.
- La 1.0.0 est une décision : Actions → Release → Run workflow avec `release-as: 1.0.0`. `dry-run` montre la version et les notes sans rien publier.
- **Branche protégée** : des rulesets imposent une pull request sur `main` et verrouillent les tags `v*` ; seuls le mainteneur et les deploy keys passent. La release pousse avec la deploy key de l’environnement `release` (secret `RELEASE_DEPLOY_KEY`, `main` seulement) : un run lancé depuis une autre branche ne l’obtient jamais. `build.yml` et `github-release.yml` ne démarrent pas sur un tag : la release les appelle, ou lancez-les à la main (Actions → Run workflow, avec `version` pour l’image) pour terminer une release.
- Après la première release, rendez public le paquet `ghcr.io` (Package settings → Change visibility), sinon Gladys ne peut pas le télécharger.

## Dépannage

Voir [docs/fr.md](docs/fr.md#dépannage). Signalez les problèmes avec les versions de Gladys et de l’intégration, l’arrêt concerné, et les lignes du bouton **Diagnostic**.

## Contribuer

Issues et pull requests bienvenues. Lancez `npm run format:check && npm run lint && npm test` avant d’ouvrir une pull request, et gardez inchangés tous les identifiants externes et clés stockées (voir [CLAUDE.md](CLAUDE.md)).

## Sécurité

Voir [SECURITY.md](SECURITY.md) : signalez les vulnérabilités en privé. L’intégration n’a besoin d’aucun secret : elle ne lit que des données ouvertes publiques, et tourne en lecture seule, sous un utilisateur non root, dans son conteneur.

## Captures à venir

Les images ci-dessus sont des illustrations, pas des captures d’écran. Les vraies captures iront dans `docs/assets/screenshots/` (PNG, 1280 × 800) : `configuration.png`, `discovery.png`, `device.png`, `scene.png`.

## Licence

[Licence Apache 2.0](LICENSE) — voir aussi [NOTICE](NOTICE). Les horaires et le temps réel sont des données ouvertes du réseau T2C (Clermont Auvergne Métropole) sous [Licence Ouverte 2.0 (Etalab)](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) : les widgets affichent la source et l’heure de chaque lecture. Merci à la documentation et au SDK de Gladys, et à Clermont Auvergne Métropole de publier ces données en temps réel.
