# Test de charge LOCAL (jamais en production)
Restaurants fictifs (`is_demo = true`), 20 salariés chacun, un compte par rôle (directeur, chef de cuisine, responsable de salle, salariés « Mon espace »).
1. `pnpm prep` puis `loadtest/fresh-db.sh` (base locale neuve, mot de passe lu dans `.env.local`) puis `N=20 C=5 ALTAIR_PENNYLANE_TRANSPORT=mock npx tsx loadtest/seed-20.ts` (~7 min)
   Réglages de PostgreSQL : ceux de `deploy/docker-compose.prod.yml` (`jit=off` surtout). `fresh-db.sh` coupe `jit` sur `altair_dev` ; à refaire sur toute copie.
2. `pnpm build`, copier `.next/static` et `public` dans `.next/standalone`, `scripts/cluster-server.cjs` en `.next/standalone/cluster.cjs`,
   puis `CPU=0,1 ENTRY=cluster.cjs ALTAIR_APP_WORKERS=2 ALTAIR_APP_WORKER_HEAP_MB=512 loadtest/start-app.sh` (comme le serveur)
3. Identifiants des actions : `.next/server/server-reference-manifest.json` → `loadtest/actions.json` (kioskPunchAction, submitRoundAction, saveSharedCartAction, submitCartAction, quickSaveShift, requestMyAbsenceAction)
4. (facultatif) `/tmp/kiosk.jpg` et `/tmp/sign.png` pour des photos au poids réel, sinon images intégrées ; `node loadtest/load-20.mjs <durée_s> <rythme> <salariés_actifs_par_restaurant> [vague]`
5. Base d'un an : `python3 -I loadtest/vieillir-12-mois.py <tables>` (voir l'en-tête du script), puis relancer l'étape 4.
6. 100 ou 1 000 restaurants : `node loadtest/cloner-restaurants.mjs 1000` recopie en SQL les 20 premiers (~8 min, 9 Go pour 1 000) ;
   `DATABASE_URL=… npx tsx loadtest/planificateur.ts 10:05 2` mesure chaque tâche de fond (durée, nombre de requêtes), réseau coupé.
   Passer `is_demo` à false sur les copies avant : plusieurs tâches ignorent les restaurants de démonstration.
7. Un seul très gros restaurant : `loadtest/gros-restaurant.sql` (trois ans d'historique, ~1 minute, usage en tête du fichier).
   Le même essai pour la cuisine, l'équipe, les achats et le journal : `loadtest/annees-historique.sql` (C12-341).
## L'essai de capacité en une commande (C12-333, 28/12/2026)
`loadtest/capacite.sh rythme | rupture | endurance` : démarre la version construite comme sur le serveur (3 copies, premières
pages déjà ouvertes), charge, affiche le bilan, arrête tout. Lancé en administrateur, il enferme
l'application (2,5 cœurs), la base (1) et l'ensemble (3) dans les plafonds du serveur (`plafonds.sh`). Il faut `pnpm build` et une base `altair_c1000` (étapes 1 et 6 ;
`BASE=…` pour une autre : 60 restaurants suffisent, créés par `cloner-restaurants.mjs 60`). La base neuve d'un autre poste :
`BASE=altair_dev` après l'étape 1. L'application s'y connecte avec le compte `altair_app`, comme en ligne : le créer une fois par
`ALTAIR_APP_DB_USER=altair_app ALTAIR_APP_DB_PASSWORD=apppw_loadtest_0123456789abcdef DATABASE_URL=… pnpm db:migrate`, sinon toutes
les pages répondent 500.
- `rythme` : 300 personnes à la fois, rush ×2 (~34 demandes par seconde), ~4 min. `COPIES=2 PLAFONDS="2.0 1.0 3.0"` pour l'ancien réglage.
- `rupture` : 20 à 60 demandes par seconde envoyées sans attendre les réponses, ~5 min. Chaque relevé de température accepté est
  recherché dans la base : le script sort en erreur s'il en manque un.
- `endurance` : une heure, 300 personnes au rythme normal, travaux de nuit en boucle. `SECONDES=600` pour un essai court.
- Comparer deux versions du serveur : `SERVEUR=/chemin/ancien-cluster-server.cjs`. Alterner les essais (ancien, nouveau, ancien…) :
  d'une heure à l'autre, une machine partagée change de vitesse de moitié, bien plus que ce qu'on cherche à mesurer.
- Chaque essai prend des restaurants que les précédents n'ont pas utilisés : des milliers de relevés dans la même journée alourdissent
  leurs pages. Quand tous ont servi, repartir d'une base neuve.

Anciens outils du test 18 restaurants (13/12) : `seed-18.ts`, `load.mjs`, `trace-writer.ts`.
Rapport du 15/12 : 20 restaurants, 400 salariés (dossier du projet altair-charge/rapport-20-restaurants.md).
