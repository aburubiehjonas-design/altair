#!/usr/bin/env bash
# Rejoue les essais d'intégration à côté d'un restaurant fantôme (tour 189) : chaque fiche créée y a une jumelle, et toute
# jumelle qu'ALTAIR change est relevée avec sa requête, dans le fichier donné par ALTAIR_FANTOME.
#
#   scripts/essais-restaurant-fantome.sh                         toute la suite (environ 1 h 30, une seule base)
#   scripts/essais-restaurant-fantome.sh --shard=1/4             un morceau (une base par morceau : TEST_DATABASE_URL)
#   scripts/essais-restaurant-fantome.sh tests/integration/x     seulement ces fichiers
#
# Seul le relevé compte : des essais échouent exprès, ceux qui comptent toutes les lignes de la base voient aussi les jumelles.
# Voulu : ce qui appartient à toute la société (produit, client, fournisseur), les travaux de nuit et l'effacement d'un compte.
# Essais permanents du même sujet : tests/integration/un-seul-restaurant.test.ts et second-restaurant.test.ts.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${TEST_DATABASE_URL:?adresse de la base à donner}"
export DATABASE_URL="$TEST_DATABASE_URL" ALTAIR_FANTOME="${ALTAIR_FANTOME:-/tmp/restaurant-fantome.jsonl}"
rm -f "$ALTAIR_FANTOME"
trap 'node scripts/restaurant-fantome.mjs retirer' EXIT
# Un premier essai met la base à jour, puis les déclencheurs sont posés.
pnpm exec vitest run tests/integration/stock.test.ts --reporter=dot
node scripts/restaurant-fantome.mjs poser
case " $* " in *" tests/"*) ;; *) set -- tests/integration "$@" ;; esac
pnpm exec vitest run --config vitest.restaurant-fantome.config.mts --reporter=dot "$@" || true
node -e '
const vus = new Map();
let jumelles = 0;
for (const l of require("node:fs").readFileSync(process.env.ALTAIR_FANTOME, "utf8").trim().split("\n")) {
  const { fichier, jumelles: n, modifiees } = JSON.parse(l);
  jumelles += n;
  for (const m of modifiees) vus.set(`${m.t} ${m.op}`, [...(vus.get(`${m.t} ${m.op}`) ?? []), fichier]);
}
console.log(`${jumelles} jumelles suivies ; modifiées :`);
for (const [k, f] of [...vus].sort()) console.log(`  ${k} : ${[...new Set(f)].join(", ")}`);
'
