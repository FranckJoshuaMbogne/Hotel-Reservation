# Hotel Reservation

Réservation de chambres pour hôtels, motels et meublés, pensée d'abord pour le téléphone.

## État

- **Sprint 1 :** comptes, établissements, chambres et calendrier anti-surbooking.
- **Sprint 2 :** page de réservation par établissement (`/r/nom`), blocage de 15 minutes, code USSD marchand,
  saisie de la référence, puis confirmation ou rejet par le gérant.
- **Sprint 3 :** sieste de quelques heures, au comptoir et en ligne, avec des horaires réglables.
- **Sprint 4 :** pass QR signé, scan à la réception, arrivée et départ, état des chambres (prête, occupée, à nettoyer),
  alertes dans le tableau de bord, Wi-Fi et règles affichés au client arrivé.
- **Sprint 5 :** module de réservation à coller sur un site (`/widget.js`), affiche avec QR, annulation d'une
  réservation payée par le gérant.

Il manque encore l'abonnement (volontairement laissé de côté), les alertes par e-mail, la prolongation par le client, la réinitialisation du mot de passe et l'invitation de collègues.

## Développer

Il faut Node.js 22 ou plus.

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev        # application complète sur http://localhost:8787
npm run dev:web    # en plus, dans un second terminal : interface rechargée à chaud
npm run check      # lint, types, tests et build
```

## Architecture

Un seul Worker Cloudflare sert l'interface React (`src/web`) et l'API Hono (`src/worker`), avec une base D1.
Les types et validations communs sont dans `src/shared`.

- **Surbooking.** Chaque nuit occupée est une ligne de `room_nights`, dont la clé primaire est
  `(room_id, night)`. Un séjour et ses nuits s'écrivent dans une même transaction : si une nuit est déjà prise,
  rien n'est enregistré. Tout nouveau parcours de réservation doit passer par cette table.
- **Sieste.** `room_naps` tient les créneaux de la journée. Deux déclencheurs (`room_naps_guard` et
  `room_nights_guard`) refusent tout chevauchement entre une sieste et une nuit, selon les heures d'arrivée et de
  départ de l'établissement.
- **Dates.** Un séjour occupe les nuits de l'arrivée incluse au départ exclu, à l'heure de l'établissement.
- **Paiement.** Il n'y a pas d'agrégateur : l'application ne sait jamais seule si l'argent est arrivé. Le client
  compose le code marchand, saisit sa référence, et le gérant confirme. Une référence ne sert qu'une fois par
  établissement et par opérateur.
- **Retards.** Un client qui déclare son paiement après les 15 minutes récupère sa chambre si elle est libre.
  Sinon son paiement reste suivi jusqu'au remboursement.
- **Pass.** Le QR contient l'adresse `/passe/…` avec l'identifiant du séjour, une échéance et une signature HMAC. Il change
  toutes les 5 minutes. Il ne donne aucun droit seul : il faut être connecté à l'établissement, et un séjour ne passe
  qu'une fois de « confirmé » à « arrivé ».
- **État des chambres.** Des déclencheurs le font suivre l'arrivée et le départ du client. Seul le passage entre « à
  nettoyer » et « prête » se fait à la main.
- **Widget.** `public/widget.js` transforme un lien en choix de dates, puis ouvre notre page dans un nouvel onglet. Le client
  ne paie donc jamais dans la page d'un autre site.
- **Charte.** Les couleurs et le logo d'un établissement sont dans `properties` (`brand_color`, `accent_color`,
  `logo_path`). Celle de Nid Hotel s'applique avec `seeds/nid-hotel.sql`.

## Mettre en ligne sur Cloudflare

1. `npx wrangler login`
2. La base D1 existe déjà ; son identifiant est dans `wrangler.jsonc`.
3. `npm run db:migrate:remote`, avant de fusionner une version qui contient une nouvelle migration.
4. `npm run deploy`
5. Le secret `PASSWORD_PEPPER` se crée une seule fois, avec le Worker. Ne le remplacez pas ensuite et ne supprimez pas le
   Worker : plus aucun mot de passe existant ne fonctionnerait.

L'offre gratuite limite chaque requête à 10 ms de calcul. Le chiffrement des mots de passe peut dépasser cette
limite : testez la connexion juste après la première mise en ligne.
