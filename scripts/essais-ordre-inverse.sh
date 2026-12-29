#!/usr/bin/env bash
# Rejoue les essais d'intégration en rendant à l'envers les lectures sans ORDER BY (C12-346) : un essai rouge ici montre
# un écran, un calcul ou un essai qui dépend de l'ordre des lignes, que PostgreSQL ne promet pas.
#
#   scripts/essais-ordre-inverse.sh                         toute la suite (environ 1 heure, une seule base)
#   scripts/essais-ordre-inverse.sh --shard=1/4             un morceau (une base par morceau : TEST_DATABASE_URL)
#   scripts/essais-ordre-inverse.sh tests/integration/x     seulement ces fichiers
#
# À lancer après une migration qui ajoute ou retire un index.
set -euo pipefail
cd "$(dirname "$0")/.."
case " $* " in *" tests/"*) ;; *) set -- tests/integration "$@" ;; esac
exec pnpm exec vitest run --config vitest.ordre-inverse.config.mts "$@"
