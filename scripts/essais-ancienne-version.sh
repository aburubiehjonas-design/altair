#!/usr/bin/env bash
# Rejoue les essais d'intégration d'une version passée sur la base d'aujourd'hui (C12-353). Une mise en ligne applique les
# migrations avant de changer de version : pendant quelques minutes, ou plus si le contrôle d'affichage échoue, l'ancienne
# version travaille sur la nouvelle base. Un essai rouge montre ce qui casserait à ce moment-là.
#
#   scripts/essais-ancienne-version.sh                       la version de main (celle en ligne), toute la suite
#   scripts/essais-ancienne-version.sh v0.3300.0 --shard=1/4 une version donnée, un morceau (une base par morceau)
#   scripts/essais-ancienne-version.sh origin/main tests/integration/x.test.ts
#
# TEST_DATABASE_URL : base d'essai, reconstruite avec les migrations de la branche. À lancer avant une PR avec migration.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=${1:-origin/main}; [ $# -eq 0 ] || shift
: "${TEST_DATABASE_URL:?TEST_DATABASE_URL manquant (base d essai, son nom contient « test »)}"
case " $* " in *" tests/"*) ;; *) set -- tests/integration "$@" ;; esac
ICI=$PWD
ANCIEN=$(mktemp -d "${TMPDIR:-/tmp}/altair-ancienne-XXXXXX")
trap 'git worktree remove --force "$ANCIEN" 2>/dev/null || true' EXIT
git worktree add -q --detach "$ANCIEN" "$VERSION"
rm -r "$ANCIEN/drizzle"; cp -r "$ICI/drizzle" "$ANCIEN/drizzle"
[ ! -f .env.local ] || cp .env.local "$ANCIEN/"
cd "$ANCIEN"
pnpm install --frozen-lockfile --prefer-offline > /dev/null
echo "Code de $VERSION, base de la branche ($(ls drizzle/*.sql | wc -l) migrations)"
DATABASE_URL=$TEST_DATABASE_URL pnpm exec vitest run "$@"
