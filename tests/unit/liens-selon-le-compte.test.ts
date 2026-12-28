/** C11-175 : un lien ne mène jamais son compte à « Accès refusé ». Robot : lien131.py (13 000 liens, huit comptes). */
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it.each([
  ["rh/fin-de-mois/fin-envoi.tsx", 'hasPermission(ctx, "team.sensitive") ? `/rh/bulletins'],
  ["menus/correspondances/page.tsx", '!hasPermission(s.ctx, "sales.view") ? undefined'],
  ["administration/etablissements/[id]/supprimer/page.tsx", 'voitRestaurants ? "/administration" : "/"'],
  ["administration/societes/[id]/supprimer/page.tsx", 'voitRestaurants ? "/administration" : "/"'],
])("%s vérifie le droit de la page visée", (file, code) => {
  expect(readFileSync(`src/app/(app)/${file}`, "utf8")).toContain(code);
});
