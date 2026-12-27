/** Audit 360°, chantier 10, tour 62 : une ligne loin de l'écran ne porte pas encore ses champs, que Chrome relit tous à chaque ajout. */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PresDeLecran } from "@/components/ui/pres-de-lecran";

const champ = (
  <select name="reason">
    <option>Consommé</option>
  </select>
);

describe("commandes écrites près de l'écran", () => {
  it("réserve la place, sans champ, et sans rien annoncer aux lecteurs d'écran", () => {
    const html = renderToStaticMarkup(<PresDeLecran className="h-8 w-44">{champ}</PresDeLecran>);
    expect(html).toBe('<span aria-hidden="true" class="block h-8 w-44"></span>');
  });

  it("les premières lignes ont leurs commandes dès la page du serveur", () => {
    const html = renderToStaticMarkup(
      <PresDeLecran className="h-8 w-44" deja>
        {champ}
      </PresDeLecran>,
    );
    expect(html).toContain('<select name="reason">');
  });

  it("Dates limites s'en sert pour ses 900 listes déroulantes", () => {
    const page = readFileSync("src/app/(app)/stocks/dates-limites/lot-table.tsx", "utf8");
    expect(page).toMatch(/<PresDeLecran className="[^"]+" deja=\{debut\}>\s*<ActionForm/);
    expect(page).toContain("debut={i < 30}");
  });
});
