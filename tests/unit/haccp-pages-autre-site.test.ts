import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

// C01-019 (audit 360° du 23/12) : l'adresse d'un enregistrement d'un autre établissement (lien d'une notification ouvert par
// un gérant d'un autre site) rendait une erreur 500 au lieu de « page introuvable ».
it("une page HACCP qui répond « introuvable » le fait aussi pour un établissement non autorisé", () => {
  const dir = "src/app/(app)/haccp";
  const bad = readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith("page.tsx"))
    .filter((f) => /instanceof HaccpError\) notFound/.test(readFileSync(join(dir, f), "utf8")));
  expect(bad).toEqual([]);
});
