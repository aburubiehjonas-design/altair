/**
 * Boutons « restaurant » des pages (audit 360°, chantier 21, tour 17) : le changement ne recharge pas la page. Sans clé, un
 * texte commencé pour un restaurant restait à l'écran de l'autre et pouvait y être enregistré.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const pages = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? pages(join(dir, d.name)) : d.name === "page.tsx" ? [join(dir, d.name)] : [],
  );

it("une page qui change de restaurant par un lien repart de zéro pour chaque restaurant", () => {
  const withLinks = pages("src/app/(app)").filter((p) =>
    /<nav aria-label="Établissement"|<ChoixRestaurant/.test(readFileSync(p, "utf8")),
  );
  // Les seuils ont leur propre formulaire de choix, avec les filtres.
  withLinks.push("src/app/(app)/stocks/seuils/page.tsx");
  expect(withLinks.length).toBeGreaterThanOrEqual(12);
  expect(withLinks.filter((p) => !/<Fragment key=\{est(\.id)?\}>/.test(readFileSync(p, "utf8")))).toEqual([]);
});

it("les pages RH repartent aussi de zéro : le cadre commun porte la clé (C07-129)", () => {
  expect(readFileSync("src/app/(app)/rh/rh-shell.tsx", "utf8")).toContain(
    "<Fragment key={est.id}>{children}</Fragment>",
  );
});

it("le bouton « Restaurant » de l'en-tête fait repartir toutes les pages de zéro (C07-130)", () => {
  expect(readFileSync("src/app/(app)/layout.tsx", "utf8")).toContain(
    "<Fragment key={`${s.org.id}:${chosenRestaurant}`}>{children}</Fragment>",
  );
});
