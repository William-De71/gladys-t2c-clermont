# T2C Clermont-Ferrand

## Présentation

Cette intégration amène le **réseau T2C** dans Gladys : le tram A, les lignes à haut niveau de service B et C et les bus de Clermont Auvergne Métropole. Elle donne les **prochains départs, corrigés en temps réel, avec leur retard**, aux arrêts que vous choisissez (trois dans le formulaire, jusqu’à 10 de plus avec un bouton), filtrés par ligne et par direction. Chaque arrêt devient un appareil à afficher sur un tableau de bord et à utiliser dans des scènes.

Les données viennent de l’**open data officiel du réseau T2C**, publié par Clermont Auvergne Métropole sous Licence Ouverte 2.0 (Etalab) : ni compte ni clé. Les **horaires** (GTFS) sont redemandés une fois par jour, relus seulement s’ils ont changé, et gardés par l’intégration. Le **temps réel** (GTFS-RT) de tout le réseau est lu en **une seule requête pour tous les arrêts suivis**, chaque minute par défaut (toutes les 10 minutes quand aucun arrêt n’annonce rien dans la demi-heure, la nuit).

T2C suit ses trams et ses bus **pendant leur course et un peu avant leur départ** : ces départs ont leur heure estimée et leur retard. Les autres sont les **horaires théoriques**, marqués « (théorique) ». Les **courses supprimées** et les **arrêts non desservis** (déviations) sont signalés ; un tram ou un bus déjà passé n’est plus annoncé, même s’il était en avance.

T2C ne publie **pas d’info trafic** dans son open data (ni alertes, ni travaux, ni déviations annoncées) : l’intégration n’en montre donc pas. Les messages de perturbation restent sur [t2c.fr](https://www.t2c.fr/se-deplacer/infos-trafic).

C’est une intégration **cloud** : elle contacte `www.data.gouv.fr` et `opendata.clermontmetropole.eu` (horaires), et `proxy.transport.data.gouv.fr` (temps réel, le relais de transport.data.gouv.fr qui publie celui de T2C). Rien d’autre ne quitte votre réseau.

## Prérequis

- Gladys Assistant 5.3.0 ou plus récent.
- Rien d’autre : l’open data de T2C ne demande ni compte ni clé.

## Configuration

| Champ                 | Quoi saisir                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Arrêt 1, 2, 3         | Le nom de l’arrêt tel qu’écrit dessus (« Jaude », « Delille-Montlosier ») ou l’identifiant d’un quai (« JAUDA »). |
| Ligne                 | Seulement cette ligne : « A », « tram A », « B », « E1 » ou « S12 ». Vide : toutes les lignes de l’arrêt.         |
| Direction             | Seulement les destinations qui contiennent ces mots : « Les Vergnes », « Royat \| Aulnat ». Vide : les deux sens. |
| Lecture du temps réel | Toutes les 30 secondes, chaque minute, toutes les 2 minutes ou toutes les 5 minutes.                              |
| Langue des textes     | Noms des appareils, résumés et sorties des scènes. Les noms d’arrêts et les destinations restent en français.     |

Un arrêt réunit les quais d’un même nom au même endroit : « Jaude » donne les deux sens du tram et des bus qui y passent. Le bouton **Chercher un arrêt** donne les arrêts qui contiennent quelques mots, avec les identifiants de leurs quais et leurs lignes (« Jaude [JAUDA, JAUDB, JAUDR, JAUDS] → A, B, C, E4 »). Quelques mots suffisent quand un seul arrêt les contient. **Tester la connexion** redemande les horaires et lit aussitôt chaque arrêt.

Une ligne s’écrit comme sur le véhicule : « A » (« tram A » marche aussi), « B », « C », « E1 » à « E7 », « S10 » à « S15 », « P30 » à « P84 », « NAV », « C.Ben », « 110 » à « 430 ». Les lignes scolaires sont gardées.

Plus d’arrêts que les trois du formulaire (domicile, travail, école…) : **Ajouter un arrêt** prend les trois mêmes champs — arrêt, ligne, direction — et suit jusqu’à 10 arrêts de plus. **Lister les arrêts** montre tous les arrêts suivis, numérotés ; **Retirer un arrêt** prend ce numéro (ou le nom). Les arrêts ajoutés sont gardés dans la configuration de Gladys, donc dans ses sauvegardes.

## Utilisation

### Appareils

Dans l’onglet **Découvrir**, créez les appareils voulus : **T2C \<arrêt\>**, avec le prochain départ en texte (« A → Les Vergnes · 3 min (+2 min de retard) »), l’attente du prochain départ et du suivant (minutes), et le retard du prochain (minutes, publié seulement quand il est suivi en temps réel).

La nuit, sans départ dans les trois heures, l’appareil donne le premier départ du matin. Les départs de 1 h à Jaude (le rendez-vous de nuit de toutes les lignes) sont bien donnés à 1 h.

### Widget du tableau de bord

![Le widget des départs T2C à Jaude (illustration générée, pas une capture d’écran)](https://raw.githubusercontent.com/William-De71/gladys-t2c-clermont/main/docs/assets/widgets.fr.png)

**Départs T2C** : les prochains départs d’un arrêt, en compact. Une ligne par ligne et destination, avec ses deux prochains départs, chacun avec son unité (« 2 min · 17 min » ; l’heure au-delà d’une heure d’attente : « 23:55 · 00:05 »). Un départ d’un autre jour donne son jour (« demain 05:30 ») et s’affiche alors seul. Les courses supprimées dans l’heure et les arrêts non desservis sont affichés (« 7 min · supprimé 18:58 · 22 min ») et passent la ligne en orange, comme un retard de 5 minutes ou plus. Quand une ligne est trop longue, le départ d’après part en premier, puis les suppressions : le prochain départ reste toujours. Le réglage **Trajets affichés** fixe le nombre de lignes. Choisissez un arrêt suivi, ou saisissez n’importe quel arrêt (et une ligne) dans les réglages du widget. Avec **Plusieurs arrêts**, un widget montre plusieurs appareils d’arrêt : ceux d’un même arrêt sont réunis sous son nom ; pour des arrêts différents, chaque arrêt commence par une ligne à son nom.

### Scènes

Déclencheurs, une fois par changement (la première lecture sert seulement de référence) :

- **T2C : départ bientôt** : un départ d’un arrêt suivi part dans 2, 3, 5, 10, 15 ou 20 minutes, compté sur son estimation en temps réel.
- **T2C : départ supprimé** : une course de l’heure à venir d’un arrêt suivi est supprimée, ou ne dessert pas l’arrêt (déviation).

Chacun donne une phrase toute prête, `{{triggerEvent.data.summary}}`, et ses valeurs (ligne, destination, heure, retard…). L’action **T2C : prochains départs** renvoie le même genre de valeurs, à mettre dans un message ou à tester dans une condition.

Exemples :

- Quand le tram A vers Les Vergnes part de Jaude dans 10 minutes → passer la lampe de l’entrée en vert.
- Quand un départ de votre arrêt est supprimé → envoyer le résumé sur votre téléphone avant de partir.
- Chaque jour de semaine à 7 h 30 → lire les prochains départs de votre arrêt et les faire annoncer par l’enceinte de la cuisine.

### Transport

Cloud uniquement : les données viennent d’internet. Les horaires une fois par jour, le temps réel de tout le réseau en une requête.

## Dépannage

- **« Inconnu ou ambigu »** : utilisez **Chercher un arrêt**, puis copiez le nom exact ou un identifiant de quai ; pour une ligne, son nom comme sur le véhicule (« A », « B », « E1 », « S12 »).
- **« (théorique) » après un départ** : la course n’est pas encore suivie en temps réel (T2C la suit pendant sa course et un peu avant son départ) ; l’heure est celle des horaires.
- **Aucun départ dans la direction saisie** : les destinations sont celles écrites sur les véhicules (« Les Vergnes », « La Pardieu Gare », « ROYAT Pl. Allard », « COURNON Allier ») ; videz la direction pour toutes les voir.
- **Pas d’info trafic** : T2C ne la publie pas dans son open data ; consultez t2c.fr.
- **« L’open data du réseau T2C ne répond pas »** : l’intégration réessaie à chaque lecture ; en attendant, les départs viennent des horaires gardés.
- **Pour signaler un problème** : appuyez sur **Diagnostic**, puis copiez les lignes commençant par « T2C diagnostic » de l’onglet Journaux dans une issue GitHub ou une réponse sur le forum, avec les versions de Gladys et de l’intégration.
