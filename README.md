# Hotel Reservation

Réservation de chambres pour hôtels, motels et meublés, pensée d'abord pour le téléphone.

## État

- **Sprint 1 :** comptes, établissements, chambres et calendrier anti-surbooking.
- **Sprint 2 :** page de réservation par établissement (`/r/nom`), blocage de 15 minutes, code USSD marchand,
  saisie de la référence, puis confirmation ou rejet par le gérant.

Il manque encore le pass QR, les alertes par e-mail, la réinitialisation du mot de passe et l'invitation de collègues.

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
- **Dates.** Un séjour occupe les nuits de l'arrivée incluse au départ exclu, à l'heure de l'établissement.
- **Paiement.** Il n'y a pas d'agrégateur : l'application ne sait jamais seule si l'argent est arrivé. Le client
  compose le code marchand, saisit sa référence, et le gérant confirme. Une référence ne sert qu'une fois par
  établissement et par opérateur.
- **Retards.** Un client qui déclare son paiement après les 15 minutes récupère sa chambre si elle est libre.
  Sinon son paiement reste suivi jusqu'au remboursement.
- **Charte.** Les couleurs et le logo d'un établissement sont dans `properties` (`brand_color`, `accent_color`,
  `logo_path`). Celle de Nid Hotel s'applique avec `seeds/nid-hotel.sql`.

## Mettre en ligne sur Cloudflare

1. `npx wrangler login`
2. `npx wrangler d1 create hotel-reservation`, puis copier l'identifiant affiché dans `wrangler.jsonc`.
3. `npm run db:migrate:remote`
4. `npm run deploy`
5. `npx wrangler secret put PASSWORD_PEPPER`, avec une longue valeur aléatoire. Conservez-la en lieu sûr :
   si elle change, plus aucun mot de passe ne fonctionne. Tant qu'elle manque, l'inscription échoue.

L'offre gratuite limite chaque requête à 10 ms de calcul. Le chiffrement des mots de passe peut dépasser cette
limite : testez la connexion juste après la première mise en ligne.
